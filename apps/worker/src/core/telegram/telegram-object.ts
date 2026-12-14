// One Telegram group ("tg:<chat id>"; decision 2026-12-14 "Telegram groups for outside
// assistants"): the messages the bot has seen there since someone linked the group to their
// account, and who linked it. Telegram's Bot API can't fetch older messages later, so they
// are kept here as they arrive. Only the people who linked the group can read it or post
// through it; anything else is 404. Before anyone links it, nothing is kept.
import { DurableObject } from "cloudflare:workers";
import { ulid } from "@assistant/shared";
import {
  BASE_TABLES,
  audit,
  getMeta,
  hashOf,
  idempotent,
  migrate,
  nowIso,
  setMeta,
  wipeStorage,
  type Actor,
  type Migrations,
} from "../objects/storage.ts";
import { ObjectError } from "../objects/errors.ts";
import {
  TelegramError,
  botInfo,
  botIsAdmin,
  createTopic,
  editKeyboard,
  isMember,
  pinMessage,
  sendMessage,
  sendPoll,
  type Keyboard,
} from "./client.ts";

const MIGRATIONS: Migrations = [
  BASE_TABLES,
  `alter table _audit add column change_id text;
   create index _audit_change_idx on _audit (change_id);`,
  `
  create table owners (
    user_id text primary key,
    linked_at text not null
  ) without rowid;
  create table messages (
    id text primary key,
    tg_id integer not null,
    at text not null,
    from_id text,
    from_name text not null,
    kind text not null,
    text text not null,
    reply_to integer,
    edited_at text,
    by_user_id text
  ) without rowid;
  create unique index messages_tg_idx on messages (tg_id);
  create table sends (
    key text primary key,
    request_hash text not null,
    state text not null,
    response_json text,
    created_at text not null
  ) without rowid;
  create index sends_created_idx on sends (created_at);
  `,
  // Topics (a group with topics turned on): which topic a message is in, and the topics seen.
  `
  alter table messages add column topic integer;
  create index messages_topic_idx on messages (topic, tg_id);
  create table topics (
    tg_id integer primary key,
    id text not null,
    name text not null,
    closed integer not null default 0,
    created_at text not null
  );
  create unique index topics_id_idx on topics (id);
  `,
  // Telegram's notices about a topic can arrive late or twice: each kind of news remembers
  // the number of the notice it came from, and only a later one replaces it. And the look
  // for an open topic's name has its own index.
  `
  alter table topics add column name_seq integer not null default 0;
  alter table topics add column closed_seq integer not null default 0;
  create index topics_open_name_idx on topics (lower(name)) where closed = 0;
  `,
  // Buttons under the bot's messages (links, and choices people tap) and Telegram's polls.
  `
  alter table messages add column buttons text;
  create table answers (
    tg_id integer not null,
    from_id text not null,
    from_name text not null,
    -- Null: they took their choice back (the row stays, so the same tap delivered again is known).
    choice integer,
    tap_id text not null,
    at text not null,
    primary key (tg_id, from_id)
  ) without rowid;
  create table polls (
    tg_id integer primary key,
    poll_id text not null,
    options text not null,
    multiple integer not null
  );
  create unique index polls_poll_idx on polls (poll_id);
  create table poll_votes (
    poll_id text not null,
    from_id text not null,
    from_name text not null,
    options text not null,
    at text not null,
    primary key (poll_id, from_id)
  ) without rowid;
  `,
  // Taps and votes can arrive twice and out of order: every tap counted is remembered for a
  // day, and a vote carries the number of the delivery it came in. And a new poll is noted as
  // not yet findable by its votes until the small object that points here has been told.
  `
  create table taps (
    tap_id text primary key,
    -- What the tap came to: 1 noted, 0 taken back.
    noted integer not null,
    at text not null
  ) without rowid;
  create index taps_at_idx on taps (at);
  alter table poll_votes add column seq integer not null default 0;
  alter table polls add column pointed integer not null default 1;
  create index polls_unpointed_idx on polls (tg_id) where pointed = 0;
  `,
  // Two taps by one person can also arrive the wrong way round: each tap is kept (for a day)
  // with the number of its delivery, and the person's choice is those taps played in that
  // order on top of what stood before them (`base`). And a message whose buttons need
  // drawing again says so, until Telegram has taken the drawing.
  `
  drop table taps;
  create table taps (
    tap_id text primary key,
    tg_id integer not null,
    from_id text not null,
    choice integer not null,
    seq integer not null,
    at text not null
  ) without rowid;
  create index taps_at_idx on taps (at);
  create index taps_person_idx on taps (tg_id, from_id, seq);
  alter table answers add column base integer;
  alter table messages add column redraw integer not null default 0;
  create index messages_redraw_idx on messages (tg_id) where redraw > 0;
  `,
  // Pages: something to read, opened inside Telegram by the people in the group.
  `
  create table pages (
    id text primary key,
    title text not null,
    body text not null,
    tg_id integer,
    topic integer,
    by_user_id text not null,
    created_at text not null,
    updated_at text not null,
    deleted_at text
  ) without rowid;
  create index pages_live_idx on pages (id) where deleted_at is null;
  `,
];

/** The newest messages kept per group; older ones are dropped as new ones arrive. */
export const KEEP_MESSAGES = 5000;
const TEXT_MAX = 4096;
/** How long a counted tap is remembered, so the same one delivered again changes nothing. */
const TAP_MEMORY_MS = 24 * 60 * 60 * 1000;
/** How many times a failed drawing of a message's buttons is tried again before it is left. */
const REDRAW_TRIES = 8;
/** Votes held for a poll whose group isn't known yet: at most this many people. */
const HELD_VOTES = 500;
type HeldVote = { name: string; options: number[]; seq: number };
const SEND_TTL_MS = 24 * 3600_000;

export interface TelegramChat {
  id: string;
  title: string;
  type: string;
  /** The group has topics turned on. */
  forum?: boolean;
}

const TOPIC_NAME_MAX = 128;

/** Where the page that Telegram opens lives in this app (the address to give BotFather). */
export const TELEGRAM_APP_PATH = "/api/telegram/app";

/**
 * What a page's link carries after "startapp=": the group's key and the page's id (Telegram
 * allows letters, digits, "_" and "-"; a chat id's minus sign is written "n"). Neither is a
 * secret: the page is shown only to people Telegram says are in the group.
 */
export const pageParam = (key: string, pageId: string) => `${key.replace("-", "n")}_${pageId}`;
export function readPageParam(param: string | null): { key: string; pageId: string } | null {
  const m = /^(n?)(\d{1,20})_([0-9A-HJKMNP-TV-Z]{26})$/.exec(param ?? "");
  return m ? { key: `${m[1] ? "-" : ""}${m[2]}`, pageId: m[3]! } : null;
}

/** The start of every page link for a group; a page's id is added to it. */
export const pageLinkBase = (bot: string, key: string) =>
  `https://t.me/${bot}?startapp=${pageParam(key, "")}`;

/** What a page says: a title and sections of plain lines. Words only, drawn by the page itself. */
export interface PageBody {
  sections: { heading?: string; items: string[] }[];
}

export interface TelegramPageView {
  id: string;
  title: string;
  /** The link that opens it inside Telegram (for people in the group). */
  link: string;
  /** The topic its post is in; null outside topics. */
  topic_id: string | null;
  updated_at: string;
}

/** A button under a message: with a `url` it opens that link; without, it is a choice to tap. */
export type ButtonInput = { text: string; url?: string };

/**
 * The buttons as Telegram draws them: each link on its own row, the choices side by side
 * (up to three; more go one per row), each choice with how many people picked it.
 */
export function keyboardOf(buttons: ButtonInput[], counts: Map<number, number>): Keyboard {
  const links: Keyboard = [];
  const choices: Keyboard[number] = [];
  buttons.forEach((b, i) => {
    if (b.url) return void links.push([{ text: b.text, url: b.url }]);
    const n = counts.get(i) ?? 0;
    choices.push({ text: n ? `${b.text} · ${n}` : b.text, callback_data: `c:${i}` });
  });
  const rows = choices.length <= 3 ? (choices.length ? [choices] : []) : choices.map((c) => [c]);
  return [...rows, ...links];
}

/** A message as Telegram delivered it, already reduced to what is kept. */
export interface IncomingMessage {
  tgId: number;
  at: string;
  fromId: string | null;
  fromName: string;
  kind: string;
  text: string;
  replyTo: number | null;
  editedAt: string | null;
  /** Telegram's number for the topic it is in; null outside topics. */
  topic?: number | null;
  /** That topic's name as this message carried it (the name it was made with), if it did. */
  topicName?: string | null;
}

export type Incoming =
  | { type: "message"; message: IncomingMessage }
  | { type: "title"; title: string }
  /**
   * A topic was made, renamed, closed or opened again (only what is given changes). `seq` is
   * Telegram's number for the notice, which orders them however they arrive.
   */
  | { type: "topic"; topic: number; seq: number; name?: string; closed?: boolean }
  | { type: "left" }
  | { type: "joined" };

export interface TelegramMessageView {
  id: string;
  at: string;
  from: string;
  /** Posted through this app (by one of the people who linked the group). */
  from_bot: boolean;
  kind: string;
  text: string;
  reply_to: string | null;
  edited: boolean;
  /** The topic it is in (an id from the topics list); null outside topics. */
  topic_id: string | null;
  /** Link buttons under it. */
  links?: { text: string; url: string }[];
  /** Choice buttons under it, each with the people who picked it (one choice per person). */
  choices?: { text: string; people: string[] }[];
  /** A poll posted through here: its options, each with the people who voted for it. */
  poll?: { question: string; multiple: boolean; options: { text: string; people: string[] }[] };
}

export interface TelegramTopicView {
  id: string;
  name: string;
  closed: boolean;
  messages: number;
  last_message_at: string | null;
}

export interface TelegramGroupSummary {
  title: string;
  type: string;
  /** The group has topics turned on. */
  topics: boolean;
  /** The bot is no longer in the group: nothing new arrives and nothing can be posted. */
  left: boolean;
  messages: number;
  last_message_at: string | null;
}

type Row = {
  id: string;
  tg_id: number;
  at: string;
  from_name: string;
  kind: string;
  text: string;
  reply_to: number | null;
  edited_at: string | null;
  by_user_id: string | null;
  topic: number | null;
  buttons: string | null;
};

type SendReceipt = {
  key: string;
  request_hash: string;
  state: string;
  response_json: string | null;
  created_at: string;
};

type WriteReceipt = { key: string; request_hash: string; response_json: string; created_at: string };
type Receipts = { sends: SendReceipt[]; writes: WriteReceipt[] };

/** How long a used link code is remembered here (codes last ten minutes; re-deliveries, hours). */
const CODE_MEMORY_MS = 3 * 24 * 60 * 60 * 1000;

export class TelegramGroupObject extends DurableObject<Env> {
  /** The test-phase reset: erases everything this object holds (core/objects/storage.ts). */
  async wipe(): Promise<boolean> {
    return wipeStorage(this.ctx);
  }

  private sql: SqlStorage;
  /**
   * Names of topics on their way to Telegram right now (lower case). Held in memory: it only
   * matters while this object is waiting on Telegram, and the object stays up for that long.
   */
  private topicsBeingMade = new Set<string>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      migrate(this.sql, MIGRATIONS);
    });
  }

  private owners(): string[] {
    return this.sql
      .exec<{ user_id: string }>(`select user_id from owners`)
      .toArray()
      .map((r) => r.user_id);
  }

  /** Authorization lives here (architecture rule 3): only someone who linked this group. */
  private need(userId: string) {
    const row = this.sql.exec(`select 1 from owners where user_id = ?`, userId).toArray()[0];
    if (!row) throw new ObjectError("not_found", "No such Telegram group");
  }

  /**
   * Counts every change to who has this group linked. The list of groups (D1) is written with
   * this number and keeps only the newest, so a late or repeated write never undoes a newer one.
   */
  private linkSeq(): number {
    return Number(getMeta(this.sql, "link_seq") ?? "0");
  }

  private bumpLinkSeq() {
    setMeta(this.sql, "link_seq", String(this.linkSeq() + 1));
  }

  private setChat(chat: TelegramChat) {
    // A late word from the id the group had before it moved never puts that id back.
    if (getMeta(this.sql, "moved_from") === chat.id) return;
    if (getMeta(this.sql, "chat_id") !== chat.id) setMeta(this.sql, "chat_id", chat.id);
    if (chat.title && getMeta(this.sql, "title") !== chat.title) setMeta(this.sql, "title", chat.title);
    if (chat.type && getMeta(this.sql, "type") !== chat.type) setMeta(this.sql, "type", chat.type);
    if (chat.forum !== undefined && (getMeta(this.sql, "forum") === "1") !== chat.forum)
      setMeta(this.sql, "forum", chat.forum ? "1" : "0");
  }

  /**
   * Links the group to a person's account (they sent a link code in the group). `code` names
   * the redemption: the same one is applied here once, so a delivery of it that comes again
   * later (after the person took the group off) never puts the link back.
   */
  async link(
    userId: string,
    chat: TelegramChat,
    code?: string,
    /** For someone brought over in a move: whether the group has yet to be told about them. */
    untold?: boolean,
  ): Promise<{ title: string; already: boolean; key: string | null; seq: number; linked: boolean }> {
    const home = this.home();
    if (home) {
      // A code applied here before this became another name for the group stays applied: the
      // person was brought over then, so its repeat only asks how things stand.
      if (code && getMeta(this.sql, `code:${code}`) !== null)
        return { ...(await home.stub.linkState(userId)), key: home.key };
      return { ...(await home.stub.link(userId, chat, code, untold)), key: home.key };
    }
    return this.ctx.storage.transactionSync(() => {
      const state = (already: boolean) => ({
        title: getMeta(this.sql, "title") ?? "",
        already,
        key: null,
        seq: this.linkSeq(),
        linked: this.owners().includes(userId),
      });
      if (code) {
        this.sql.exec(
          `delete from _meta where key like 'code:%' and value < ?`,
          new Date(Date.now() - CODE_MEMORY_MS).toISOString(),
        );
        if (getMeta(this.sql, `code:${code}`) !== null) return state(this.owners().includes(userId));
        setMeta(this.sql, `code:${code}`, nowIso());
      }
      this.setChat(chat);
      // The bot is plainly in the group again if a code was read there.
      this.sql.exec(`delete from _meta where key = 'left_at'`);
      const already = this.owners().includes(userId);
      if (!already) {
        this.sql.exec(`insert into owners (user_id, linked_at) values (?, ?)`, userId, nowIso());
        this.bumpLinkSeq();
        // The group is told before anything said there is kept (a move brings people who
        // were already told, unless it says otherwise).
        if (code && (untold ?? !code.startsWith("move:"))) this.setUntold([...this.untold(), userId]);
        audit(
          this.sql,
          { userId, source: "system" },
          {
            action: "telegram.link",
            entityType: "telegram_group",
            entityId: chat.id,
            after: { user_id: userId },
          },
        );
      }
      return state(already);
    });
  }

  /**
   * People whose linking the group has not been told about yet (the bot's message there could
   * not be sent). Until it is, nothing said in the group is kept.
   */
  private untold(): string[] {
    return JSON.parse(getMeta(this.sql, "untold") ?? "[]") as string[];
  }

  private setUntold(ids: string[]) {
    const still = [...new Set(ids)].filter((id) => this.owners().includes(id));
    if (still.length) setMeta(this.sql, "untold", JSON.stringify(still));
    else this.sql.exec(`delete from _meta where key = 'untold'`);
  }

  async unannounced(): Promise<string[]> {
    const home = this.home();
    if (home) return home.stub.unannounced();
    return this.untold().filter((id) => this.owners().includes(id));
  }

  async announced(userId: string): Promise<void> {
    const home = this.home();
    if (home) return home.stub.announced(userId);
    this.setUntold(this.untold().filter((id) => id !== userId));
  }

  /** How things stand for this person, changing nothing. */
  async linkState(
    userId: string,
  ): Promise<{ title: string; already: boolean; key: string | null; seq: number; linked: boolean }> {
    const linked = this.owners().includes(userId);
    return {
      title: getMeta(this.sql, "title") ?? "",
      already: linked,
      key: null,
      seq: this.linkSeq(),
      linked,
    };
  }

  /**
   * Telegram gives a group a new chat id when it becomes a "supergroup". The group stays in
   * the object it was linked in (its people, its posting keys and its audit stay in one place,
   * so nothing has to be copied and no late request can undo another); the object under the
   * new id only points here and passes on what Telegram sends it.
   */
  private home(): { key: string; stub: DurableObjectStub<TelegramGroupObject> } | null {
    const key = getMeta(this.sql, "alias_of");
    return key ? { key, stub: this.env.TELEGRAM.getByName(`tg:${key}`) } : null;
  }

  /**
   * Something happened in the group. Kept only while someone has it linked; a repeat or an
   * out-of-order delivery is harmless (a message is one row by Telegram's id, and an older
   * copy never replaces a newer edit).
   */
  async receive(chat: TelegramChat, ev: Incoming): Promise<"kept" | "ignored" | "untold"> {
    const home = this.home();
    if (home) return home.stub.receive(chat, ev);
    if (!this.owners().length) return "ignored";
    // Nothing said is kept until the group has been told its messages are (the caller tries
    // to tell it again, then sends this once more).
    if (ev.type === "message" && this.untold().some((id) => this.owners().includes(id))) return "untold";
    // A late word from the id the group had before it moved changes nothing.
    if (getMeta(this.sql, "moved_from") === chat.id) return "ignored";
    this.ctx.storage.transactionSync(() => {
      this.setChat(chat);
      if (ev.type === "left") return setMeta(this.sql, "left_at", nowIso());
      if (ev.type === "joined") return void this.sql.exec(`delete from _meta where key = 'left_at'`);
      if (ev.type === "title") return setMeta(this.sql, "title", ev.title);
      if (ev.type === "topic") return this.seeTopic(ev.topic, ev);
      const m = ev.message;
      // A topic is known from the first thing said in it (its name may come later).
      if (m.topic != null) this.seeTopic(m.topic, { found: m.topicName ?? "" });
      this.sql.exec(
        `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, edited_at, topic)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         on conflict (tg_id) do update set
           text = excluded.text, kind = excluded.kind, edited_at = excluded.edited_at
         where excluded.edited_at is not null
           and (messages.edited_at is null or excluded.edited_at > messages.edited_at)`,
        ulid(),
        m.tgId,
        m.at,
        m.fromId,
        m.fromName.slice(0, 200),
        m.kind,
        m.text.slice(0, TEXT_MAX),
        m.replyTo,
        m.editedAt,
        m.topic ?? null,
      );
      this.prune();
    });
    return "kept";
  }

  /**
   * Notes a topic. `name` and `closed` are news from Telegram, numbered by `seq` (the notice's
   * own number): each replaces what is known only when it is later than the news already
   * taken, so a notice that arrives late or again changes nothing. `found` is the name a
   * message carried (the one the topic was made with), used only while no news of a name has
   * come. Returns the topic's id here.
   */
  private seeTopic(
    topic: number,
    o: { seq?: number; name?: string; closed?: boolean; found?: string },
  ): string {
    this.sql.exec(
      `insert into topics (tg_id, id, name, created_at) values (?, ?, '', ?) on conflict (tg_id) do nothing`,
      topic,
      ulid(),
      nowIso(),
    );
    const seq = o.seq ?? 0;
    if (o.name !== undefined)
      this.sql.exec(
        `update topics set name = ?, name_seq = ? where tg_id = ? and name_seq < ?`,
        o.name.slice(0, TOPIC_NAME_MAX),
        seq,
        topic,
        seq,
      );
    else if (o.found)
      this.sql.exec(
        `update topics set name = ? where tg_id = ? and name = '' and name_seq = 0`,
        o.found.slice(0, TOPIC_NAME_MAX),
        topic,
      );
    if (o.closed !== undefined)
      this.sql.exec(
        `update topics set closed = ?, closed_seq = ? where tg_id = ? and closed_seq < ?`,
        o.closed ? 1 : 0,
        seq,
        topic,
        seq,
      );
    return this.sql.exec<{ id: string }>(`select id from topics where tg_id = ?`, topic).one().id;
  }

  /**
   * The group has a new chat id (and its message numbers start again there, so what was kept
   * under the old numbers is let go). A repeat changes nothing. False when nobody linked it.
   */
  async movedTo(to: TelegramChat): Promise<boolean> {
    return this.ctx.storage.transactionSync(() => {
      const was = getMeta(this.sql, "chat_id");
      // Already moved: a repeat goes on (someone may still be waiting to be brought over),
      // even if everyone here has since taken the group off.
      if (was === to.id && getMeta(this.sql, "moved_from") !== null) return true;
      if (!this.owners().length) return false;
      this.forgetMessages();
      if (was) setMeta(this.sql, "moved_from", was);
      this.setChat(to);
      return true;
    });
  }

  /**
   * This id becomes only another name for a group kept elsewhere. Anyone who linked the group
   * under this id in the meantime is handed over (returned here, and again on a repeat until
   * `handedOver`), so the group is one object: what this one kept is let go.
   */
  async aliasTo(key: string): Promise<{ userId: string; untold: boolean }[]> {
    return this.ctx.storage.transactionSync(() => {
      if (getMeta(this.sql, "alias_of") !== null)
        return JSON.parse(getMeta(this.sql, "handover") ?? "[]") as { userId: string; untold: boolean }[];
      const waiting = this.untold();
      const owners = this.owners().map((userId) => ({ userId, untold: waiting.includes(userId) }));
      if (owners.length) {
        this.sql.exec(`delete from owners`);
        this.forgetMessages();
        this.sql.exec(`delete from pages`);
        this.bumpLinkSeq();
        setMeta(this.sql, "linked_gen", String(Number(getMeta(this.sql, "linked_gen") ?? "0") + 1));
        setMeta(this.sql, "handover", JSON.stringify(owners));
        this.sql.exec(`delete from _meta where key = 'untold'`);
      }
      setMeta(this.sql, "alias_of", key);
      return owners;
    });
  }

  async handedOver(): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(`delete from _meta where key = 'handover'`);
      this.sql.exec(`delete from sends`);
    });
  }

  /**
   * What was posted through this id before it became another name for the group: the keys go
   * with the people, so the same request sent again is answered, not posted again.
   */
  async receipts(): Promise<Receipts> {
    return {
      sends: this.sql
        .exec<SendReceipt>(`select key, request_hash, state, response_json, created_at from sends`)
        .toArray(),
      // Finished writes too (taking the group off): the same request sent again after the
      // group is brought together must be answered, not applied to a newer link.
      writes: this.sql
        .exec<WriteReceipt>(`select key, request_hash, response_json, created_at from _idempotency`)
        .toArray(),
    };
  }

  async adoptReceipts(rows: Receipts): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      for (const r of rows.sends)
        this.sql.exec(
          `insert into sends (key, request_hash, state, response_json, created_at)
           values (?, ?, ?, ?, ?) on conflict (key) do nothing`,
          r.key,
          r.request_hash,
          r.state,
          r.response_json,
          r.created_at,
        );
      for (const r of rows.writes)
        this.sql.exec(
          `insert into _idempotency (key, request_hash, response_json, created_at)
           values (?, ?, ?, ?) on conflict (key) do nothing`,
          r.key,
          r.request_hash,
          r.response_json,
          r.created_at,
        );
    });
  }

  /** Everything kept of what was said and done in the group (not who linked it). */
  private forgetMessages() {
    for (const table of ["messages", "topics", "answers", "taps", "polls", "poll_votes"])
      this.sql.exec(`delete from ${table}`);
  }

  private prune() {
    const cut = this.sql
      .exec<{ tg_id: number }>(
        `select tg_id from messages order by tg_id desc limit 1 offset ?`,
        KEEP_MESSAGES,
      )
      .toArray()[0];
    if (!cut) return;
    this.sql.exec(
      `delete from poll_votes where poll_id in (select poll_id from polls where tg_id <= ?)`,
      cut.tg_id,
    );
    for (const table of ["messages", "answers", "taps", "polls"])
      this.sql.exec(`delete from ${table} where tg_id <= ?`, cut.tg_id);
  }

  async summary(userId: string): Promise<TelegramGroupSummary> {
    this.need(userId);
    const stats = this.sql
      .exec<{ n: number; last: string | null }>(`select count(*) as n, max(at) as last from messages`)
      .one();
    return {
      title: getMeta(this.sql, "title") ?? "",
      type: getMeta(this.sql, "type") ?? "group",
      topics: getMeta(this.sql, "forum") === "1",
      left: getMeta(this.sql, "left_at") !== null,
      messages: stats.n,
      last_message_at: stats.last,
    };
  }

  private view(rows: Row[]): TelegramMessageView[] {
    const wanted = [...new Set(rows.map((r) => r.reply_to).filter((x): x is number => x !== null))];
    const ids = new Map<number, string>();
    for (const tg of wanted) {
      const hit = this.sql.exec<{ id: string }>(`select id from messages where tg_id = ?`, tg).toArray()[0];
      if (hit) ids.set(tg, hit.id);
    }
    const topics = new Map<number, string>();
    for (const tg of new Set(rows.map((r) => r.topic).filter((x): x is number => x !== null))) {
      const hit = this.sql.exec<{ id: string }>(`select id from topics where tg_id = ?`, tg).toArray()[0];
      if (hit) topics.set(tg, hit.id);
    }
    return rows.map((r) => ({
      id: r.id,
      at: r.at,
      from: r.from_name,
      from_bot: r.by_user_id !== null,
      kind: r.kind,
      text: r.text,
      reply_to: r.reply_to === null ? null : (ids.get(r.reply_to) ?? null),
      edited: r.edited_at !== null,
      topic_id: r.topic === null ? null : (topics.get(r.topic) ?? null),
      ...(r.buttons ? this.buttonsView(r.tg_id, JSON.parse(r.buttons) as ButtonInput[]) : {}),
      ...(r.kind === "poll" ? this.pollView(r.tg_id, r.text) : {}),
    }));
  }

  /** Who picked what under a message: choice index → names, in the order they tapped. */
  private answersOf(tgId: number): Map<number, string[]> {
    const picked = new Map<number, string[]>();
    for (const a of this.sql
      .exec<{
        choice: number;
        from_name: string;
      }>(
        `select choice, from_name from answers where tg_id = ? and choice is not null order by at, from_id`,
        tgId,
      )
      .toArray())
      picked.set(a.choice, [...(picked.get(a.choice) ?? []), a.from_name]);
    return picked;
  }

  private buttonsView(tgId: number, buttons: ButtonInput[]): Pick<TelegramMessageView, "links" | "choices"> {
    const picked = this.answersOf(tgId);
    const links = buttons.flatMap((b) => (b.url ? [{ text: b.text, url: b.url }] : []));
    const choices = buttons.flatMap((b, i) => (b.url ? [] : [{ text: b.text, people: picked.get(i) ?? [] }]));
    return { ...(links.length ? { links } : {}), ...(choices.length ? { choices } : {}) };
  }

  private pollView(tgId: number, question: string): Pick<TelegramMessageView, "poll"> {
    const poll = this.sql
      .exec<{
        poll_id: string;
        options: string;
        multiple: number;
      }>(`select poll_id, options, multiple from polls where tg_id = ?`, tgId)
      .toArray()[0];
    // A poll someone else posted in the group: only that it was one (its question is the text).
    if (!poll) return {};
    const people = (JSON.parse(poll.options) as string[]).map(() => [] as string[]);
    for (const v of this.sql
      .exec<{
        from_name: string;
        options: string;
      }>(`select from_name, options from poll_votes where poll_id = ? order by at, from_id`, poll.poll_id)
      .toArray())
      for (const i of JSON.parse(v.options) as number[]) people[i]?.push(v.from_name);
    return {
      poll: {
        question,
        multiple: poll.multiple === 1,
        options: (JSON.parse(poll.options) as string[]).map((text, i) => ({ text, people: people[i]! })),
      },
    };
  }

  /** The buttons under a message as they should be drawn now; null when it has none. */
  private keyboardNow(tgId: number): { chatId: string; keyboard: Keyboard } | null {
    const row = this.sql
      .exec<{ buttons: string | null }>(`select buttons from messages where tg_id = ?`, tgId)
      .toArray()[0];
    const chatId = getMeta(this.sql, "chat_id");
    if (!row?.buttons || !chatId) return null;
    const counts = new Map([...this.answersOf(tgId)].map(([i, names]) => [i, names.length]));
    return { chatId, keyboard: keyboardOf(JSON.parse(row.buttons) as ButtonInput[], counts) };
  }

  /**
   * Draws the buttons under a message again if they are waiting for it (a tap changed the
   * counts). Two people tapping at once each draw; the look at the counts after a drawing
   * decides whether it was the last word, so a slower one never leaves an older count
   * showing. A drawing that didn't reach Telegram stays waiting, and the alarm tries again.
   */
  async redraw(tgId: number): Promise<void> {
    const home = this.home();
    if (home) return home.stub.redraw(tgId);
    // One drawing of a message at a time: the next waits, then draws what stands then.
    const mine = (this.drawing.get(tgId) ?? Promise.resolve()).then(() => this.redrawNow(tgId));
    this.drawing.set(tgId, mine);
    try {
      await mine;
    } finally {
      if (this.drawing.get(tgId) === mine) this.drawing.delete(tgId);
    }
  }

  private drawing = new Map<number, Promise<void>>();

  private async redrawNow(tgId: number): Promise<void> {
    const waiting = () =>
      this.sql.exec<{ redraw: number }>(`select redraw from messages where tg_id = ?`, tgId).toArray()[0]
        ?.redraw ?? 0;
    try {
      for (let i = 0; i < 3 && waiting() > 0; i++) {
        const now = this.keyboardNow(tgId);
        if (!now) return void this.sql.exec(`update messages set redraw = 0 where tg_id = ?`, tgId);
        const drawn = JSON.stringify(now.keyboard);
        await editKeyboard(this.env, now.chatId, tgId, now.keyboard);
        const after = this.keyboardNow(tgId);
        if (!after || JSON.stringify(after.keyboard) === drawn)
          return void this.sql.exec(`update messages set redraw = 0 where tg_id = ?`, tgId);
      }
    } catch {
      // Left after a number of tries: the next tap draws it anyway.
      this.sql.exec(
        `update messages set redraw = case when redraw >= ? then 0 else redraw + 1 end where tg_id = ?`,
        REDRAW_TRIES,
        tgId,
      );
    }
    if (waiting() > 0) await this.ctx.storage.setAlarm(Date.now() + 30_000);
  }

  /** A person's choice under a message: their kept taps, played in Telegram's order. */
  private played(tgId: number, fromId: string, base: number | null) {
    let choice = base;
    const noted = new Map<string, boolean>();
    for (const t of this.sql
      .exec<{
        tap_id: string;
        choice: number;
      }>(`select tap_id, choice from taps where tg_id = ? and from_id = ? order by seq`, tgId, fromId)
      .toArray()) {
      choice = choice === t.choice ? null : t.choice;
      noted.set(t.tap_id, choice !== null);
    }
    return { choice, noted };
  }

  /**
   * Taps older than a day are let go; what they came to becomes what stood before the rest.
   * Only from the front of a person's taps in Telegram's order: an old tap that comes after
   * a newer-kept one in that order stays until that one goes too, so the order still holds.
   */
  private settleOldTaps() {
    const cut = new Date(Date.now() - TAP_MEMORY_MS).toISOString();
    for (const t of this.sql
      .exec<{
        tap_id: string;
        tg_id: number;
        from_id: string;
        choice: number;
      }>(
        `select tap_id, tg_id, from_id, choice from taps as t where at < ?1 and not exists (
           select 1 from taps as n
           where n.tg_id = t.tg_id and n.from_id = t.from_id and n.seq < t.seq and n.at >= ?1
         ) order by seq`,
        cut,
      )
      .toArray()) {
      this.sql.exec(
        `update answers set base = case when base is ? then null else ? end where tg_id = ? and from_id = ?`,
        t.choice,
        t.choice,
        t.tg_id,
        t.from_id,
      );
      this.sql.exec(`delete from taps where tap_id = ?`, t.tap_id);
    }
  }

  /**
   * Someone in the group tapped a choice under one of the bot's messages. One choice per
   * person per message: another tap moves it, the same one again takes it back. Returns the
   * few words they see. Telegram can deliver a tap twice, and two taps the wrong way round:
   * each is counted once (by Telegram's id for it), in Telegram's order (`seq`, the number
   * of the delivery), whenever it arrives.
   */
  async tap(
    chat: TelegramChat,
    tgId: number,
    from: { id: string; name: string },
    data: string,
    tapId: string,
    seq: number,
  ): Promise<{ toast: string; changed: boolean }> {
    const home = this.home();
    if (home) return home.stub.tap(chat, tgId, from, data, tapId, seq);
    const gone = { toast: "These buttons are no longer in use.", changed: false };
    if (!this.owners().length || getMeta(this.sql, "moved_from") === chat.id) return gone;
    const done = this.ctx.storage.transactionSync(() => {
      const row = this.sql
        .exec<{ buttons: string | null }>(`select buttons from messages where tg_id = ?`, tgId)
        .toArray()[0];
      const index = /^c:(\d{1,2})$/.exec(data)?.[1];
      const buttons = row?.buttons ? (JSON.parse(row.buttons) as ButtonInput[]) : [];
      const button = index === undefined ? undefined : buttons[Number(index)];
      if (!button || button.url) return gone;
      const words = (noted: boolean) =>
        (noted ? `Noted: ${button.text}` : `Taken back: ${button.text}`).slice(0, 190);
      this.settleOldTaps();
      const had = this.sql
        .exec<{
          choice: number | null;
          base: number | null;
        }>(`select choice, base from answers where tg_id = ? and from_id = ?`, tgId, from.id)
        .toArray()[0];
      const base = had?.base ?? null;
      // The same tap delivered again, however many taps came since: already counted.
      const before = this.played(tgId, from.id, base);
      if (before.noted.has(tapId)) return { toast: words(before.noted.get(tapId)!), changed: false };
      const at = nowIso();
      this.sql.exec(
        `insert into taps (tap_id, tg_id, from_id, choice, seq, at) values (?, ?, ?, ?, ?, ?)
         on conflict (tap_id) do nothing`,
        tapId,
        tgId,
        from.id,
        Number(index),
        seq,
        at,
      );
      const now = this.played(tgId, from.id, base);
      this.sql.exec(
        `insert into answers (tg_id, from_id, from_name, choice, tap_id, at) values (?, ?, ?, ?, ?, ?)
         on conflict (tg_id, from_id) do update set
           choice = excluded.choice, from_name = excluded.from_name, tap_id = excluded.tap_id, at = excluded.at`,
        tgId,
        from.id,
        from.name.slice(0, 200),
        now.choice,
        tapId,
        at,
      );
      const changed = now.choice !== (had?.choice ?? null);
      if (changed) this.sql.exec(`update messages set redraw = max(redraw, 1) where tg_id = ?`, tgId);
      return { toast: words(now.noted.get(tapId) ?? false), changed };
    });
    // Should the drawing that follows never be asked for, the alarm does it.
    if (done.changed && (await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 20_000);
    return done;
  }

  /**
   * Someone voted in a poll posted through here (or took their vote back: no options).
   * Telegram sends the whole vote each time, with a number that grows with each delivery:
   * the vote with the highest number stands, whatever order they arrive in. A vote taken
   * back keeps its row (with nothing picked), so an older one arriving late stays out.
   */
  async vote(
    pollId: string,
    from: { id: string; name: string },
    options: number[],
    seq: number,
  ): Promise<void> {
    const home = this.home();
    if (home) return home.stub.vote(pollId, from, options, seq);
    if (!this.owners().length) return;
    this.ctx.storage.transactionSync(() => {
      const poll = this.sql
        .exec<{ options: string }>(`select options from polls where poll_id = ?`, pollId)
        .toArray()[0];
      if (!poll) return;
      const count = (JSON.parse(poll.options) as string[]).length;
      const picked = [...new Set(options)].filter((i) => Number.isInteger(i) && i >= 0 && i < count);
      this.sql.exec(
        `insert into poll_votes (poll_id, from_id, from_name, options, at, seq) values (?, ?, ?, ?, ?, ?)
         on conflict (poll_id, from_id) do update set
           options = excluded.options, from_name = excluded.from_name, seq = excluded.seq
         where excluded.seq > poll_votes.seq`,
        pollId,
        from.id,
        from.name.slice(0, 200),
        JSON.stringify(picked),
        nowIso(),
        seq,
      );
    });
  }

  /**
   * A small object named for a poll ("poll:<Telegram's poll id>") only remembers which group
   * the poll is in: Telegram's word of a vote names the poll, never the group. Votes that
   * arrived before it knew are kept here, and handed to the group now.
   */
  async pointPoll(key: string, pollId: string): Promise<void> {
    if (getMeta(this.sql, "poll_of") !== key) setMeta(this.sql, "poll_of", key);
    const held = JSON.parse(getMeta(this.sql, "held") ?? "{}") as Record<string, HeldVote>;
    const group = this.env.TELEGRAM.getByName(`tg:${key}`);
    // Handing one over twice is harmless (the group goes by each vote's number), so they are
    // let go only once all are there.
    for (const [id, v] of Object.entries(held))
      await group.vote(pollId, { id, name: v.name }, v.options, v.seq);
    this.ctx.storage.transactionSync(() => {
      const now = JSON.parse(getMeta(this.sql, "held") ?? "{}") as Record<string, HeldVote>;
      for (const [id, v] of Object.entries(held)) if (now[id]?.seq === v.seq) delete now[id];
      if (Object.keys(now).length) setMeta(this.sql, "held", JSON.stringify(now));
      else this.sql.exec(`delete from _meta where key = 'held'`);
    });
  }

  /**
   * Asked of the small object for a poll when a vote arrives: the group to give it to, or,
   * while that isn't known yet, the vote is kept here (the latest per person) and null comes
   * back.
   */
  async pollHomeOrHold(
    from: { id: string; name: string },
    options: number[],
    seq: number,
  ): Promise<string | null> {
    const key = getMeta(this.sql, "poll_of");
    if (key) return key;
    const held = JSON.parse(getMeta(this.sql, "held") ?? "{}") as Record<string, HeldVote>;
    const had = held[from.id];
    if (had ? had.seq >= seq : Object.keys(held).length >= HELD_VOTES) return null;
    held[from.id] = { name: from.name.slice(0, 200), options: options.slice(0, 12), seq };
    setMeta(this.sql, "held", JSON.stringify(held));
    return null;
  }

  /**
   * Tells the small object of each poll not yet findable where the poll is. Called right
   * after a poll is posted, and again by the alarm until it has worked.
   */
  private async pointPolls(): Promise<void> {
    const key = getMeta(this.sql, "chat_id");
    if (!key) return;
    try {
      for (;;) {
        const rows = this.sql
          .exec<{ poll_id: string }>(`select poll_id from polls where pointed = 0 order by tg_id limit 20`)
          .toArray();
        if (!rows.length) return;
        for (const { poll_id } of rows) {
          await this.env.TELEGRAM.getByName(`poll:${poll_id}`).pointPoll(key, poll_id);
          this.sql.exec(`update polls set pointed = 1 where poll_id = ?`, poll_id);
        }
      }
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + 30_000);
    }
  }

  override async alarm(): Promise<void> {
    await this.pointPolls();
    for (const { tg_id } of this.sql
      .exec<{ tg_id: number }>(`select tg_id from messages where redraw > 0 order by tg_id limit 20`)
      .toArray())
      await this.redraw(tg_id);
    // More than one lot was waiting (or one came in meanwhile): the next lot soon.
    const more = this.sql.exec(`select 1 from messages where redraw > 0 limit 1`).toArray().length > 0;
    if (more && (await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 1000);
  }

  /** The topic with this id; 404 when there is none. */
  private topicOf(id: string): { tg_id: number; name: string; closed: number } {
    const row = this.sql
      .exec<{ tg_id: number; name: string; closed: number }>(
        `select tg_id, name, closed from topics where id = ?`,
        id,
      )
      .toArray()[0];
    if (!row) throw new ObjectError("not_found", "No such topic in this group");
    return row;
  }

  /** The topics seen in this group (made here, or with something said in them since linking). */
  async topics(userId: string): Promise<{ topics: TelegramTopicView[] }> {
    this.need(userId);
    const rows = this.sql
      .exec<{ id: string; name: string; closed: number; n: number; last: string | null }>(
        `select t.id, t.name, t.closed,
           (select count(*) from messages m where m.topic = t.tg_id) as n,
           (select max(at) from messages m where m.topic = t.tg_id) as last
         from topics t order by t.tg_id`,
      )
      .toArray();
    return {
      topics: rows.map((r) => ({
        id: r.id,
        name: r.name,
        closed: r.closed === 1,
        messages: r.n,
        last_message_at: r.last,
      })),
    };
  }

  /**
   * Messages, oldest first. With nothing else, the newest `limit`; `before` pages back from a
   * message, `after` gives what came since one (for "anything new?").
   */
  async read(
    userId: string,
    o: { limit: number; before?: string; after?: string; topic?: string },
  ): Promise<{ messages: TelegramMessageView[]; more: boolean }> {
    this.need(userId);
    // Only one topic's messages ("general": the ones outside every topic).
    const where =
      o.topic === undefined
        ? { sql: "", args: [] as number[] }
        : o.topic === "general"
          ? { sql: " and topic is null", args: [] as number[] }
          : { sql: " and topic = ?", args: [this.topicOf(o.topic).tg_id] };
    const tgOf = (id: string) => {
      const row = this.sql
        .exec<{ tg_id: number }>(`select tg_id from messages where id = ?`, id)
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such message in this group (it may be too old)");
      return row.tg_id;
    };
    const cols = `id, tg_id, at, from_name, kind, text, reply_to, edited_at, by_user_id, topic, buttons`;
    let rows: Row[];
    if (o.after) {
      rows = this.sql
        .exec<Row>(
          `select ${cols} from messages where tg_id > ?${where.sql} order by tg_id asc limit ?`,
          tgOf(o.after),
          ...where.args,
          o.limit + 1,
        )
        .toArray();
      const more = rows.length > o.limit;
      return { messages: this.view(rows.slice(0, o.limit)), more };
    }
    rows = this.sql
      .exec<Row>(
        `select ${cols} from messages where tg_id < ?${where.sql} order by tg_id desc limit ?`,
        o.before ? tgOf(o.before) : Number.MAX_SAFE_INTEGER,
        ...where.args,
        o.limit + 1,
      )
      .toArray();
    const more = rows.length > o.limit;
    return { messages: this.view(rows.slice(0, o.limit).reverse()), more };
  }

  /**
   * Something done in Telegram as the bot, once per key (architecture rule 8): the key is
   * taken before Telegram is called, so a second request with it never does it again, and the
   * result is kept with it. It waits on Telegram, so this can't be one SQLite transaction.
   * `prepare` checks what a new request needs (a request already answered stays answered
   * without it); `keep` writes what Telegram did, and is told whether the group still has the
   * chat id it was done under.
   */
  private async outward<P, S, T>(o: {
    userId: string;
    key: string | null;
    hash: string;
    /** What it was, for the words of a failure: "message" / "posted", "topic" / "made". */
    thing: string;
    done: string;
    prepare: () => P;
    call: (chatId: string, p: P) => Promise<S>;
    keep: (s: S, p: P, sameChat: boolean) => T;
  }): Promise<T> {
    const { userId, key, hash, thing, done } = o;
    this.need(userId);
    if (key) {
      const taken = this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          `delete from sends where created_at < ?`,
          new Date(Date.now() - SEND_TTL_MS).toISOString(),
        );
        const row = this.sql
          .exec<{
            request_hash: string;
            state: string;
            response_json: string | null;
          }>(`select request_hash, state, response_json from sends where key = ?`, key)
          .toArray()[0];
        return row ?? null;
      });
      if (taken) {
        if (taken.request_hash !== hash)
          throw new ObjectError("conflict", "This Idempotency-Key was already used for a different request", {
            reason: "idempotency_key_reused",
          });
        if (taken.state === "sent" && taken.response_json) return JSON.parse(taken.response_json) as T;
        // Still "sending": on its way right now, or its outcome was never learnt (Telegram's
        // answer was lost, or this object stopped mid-way). Either way it is never sent again
        // for this key: a second copy in front of the whole group is worse than a missing one.
        throw new ObjectError(
          "conflict",
          `This ${thing} may already have been ${done} (Telegram's answer didn't arrive). Read the group to check; to do it again, send it as a new request.`,
          { reason: "send_outcome_unknown" },
        );
      }
    }
    // Only a new request needs the bot in the group; one already answered above stays answered.
    if (getMeta(this.sql, "left_at") !== null)
      throw new ObjectError("conflict", "The bot is no longer in this group. Add it again to post.");
    const chatId = getMeta(this.sql, "chat_id");
    if (!chatId) throw new ObjectError("not_found", "No such Telegram group");
    // Only now what the request names (a message replied to, a topic): a request already
    // answered above must stay answered even when that has since gone.
    const prepared = o.prepare();
    // The key is taken before Telegram is called (nothing waits between here and the look above).
    if (key)
      this.sql.exec(
        `insert into sends (key, request_hash, state, created_at) values (?, ?, 'sending', ?)`,
        key,
        hash,
        nowIso(),
      );
    // What a finished call must still find true (an unlink meanwhile erases and bumps this).
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    let result: S;
    try {
      result = await o.call(chatId, prepared);
    } catch (err) {
      // Refused before Telegram was asked to do anything: nothing was done, the key is free.
      if (err instanceof ObjectError) {
        if (key) this.sql.exec(`delete from sends where key = ? and state = 'sending'`, key);
        throw err;
      }
      const kind = err instanceof TelegramError ? err.kind : "unreachable";
      // No answer (a timeout, a dropped connection): Telegram may have done it. The key
      // stays taken, so the same request is never sent a second time.
      if (kind === "unreachable")
        throw new ObjectError(
          "conflict",
          `Telegram didn't answer, so the ${thing} may or may not have been ${done}. Read the group to check before doing it again.`,
          { reason: "send_outcome_unknown" },
        );
      // Telegram said no: nothing was done, so the same request can be tried again.
      if (key) this.sql.exec(`delete from sends where key = ? and state = 'sending'`, key);
      if (kind === "gone") {
        setMeta(this.sql, "left_at", nowIso());
        throw new ObjectError("conflict", "The bot is no longer in this group. Add it again to post.");
      }
      if (kind === "busy")
        throw new ObjectError(
          "rate_limited",
          "Telegram is limiting the bot right now. Try again in a minute.",
        );
      if (kind === "not_set_up") throw new ObjectError("conflict", "Telegram isn't set up for this app yet.");
      throw err;
    }
    return this.ctx.storage.transactionSync(() => {
      // The group was taken off while Telegram was answering: what was erased stays erased.
      if ((getMeta(this.sql, "linked_gen") ?? "0") !== linked || !this.owners().includes(userId))
        throw new ObjectError(
          "conflict",
          `The group was taken off your account while this was being done. The ${thing} was ${done} in Telegram, and nothing of it is kept here.`,
        );
      const view = o.keep(result, prepared, getMeta(this.sql, "chat_id") === chatId);
      if (key)
        this.sql.exec(
          `update sends set state = 'sent', response_json = ? where key = ?`,
          JSON.stringify(view),
          key,
        );
      return view;
    });
  }

  /** Posts in the group as the bot, in one of its topics when given. */
  async send(
    actor: Actor,
    input: { text: string; replyTo?: string; topic?: string; buttons?: ButtonInput[] },
    key: string | null,
  ): Promise<TelegramMessageView> {
    const userId = actor.userId ?? "";
    try {
      return await this.outward({
        userId,
        key,
        hash: await hashOf({
          text: input.text,
          replyTo: input.replyTo ?? null,
          ...(input.topic ? { topic: input.topic } : {}),
          ...(input.buttons?.length ? { buttons: input.buttons } : {}),
        }),
        thing: "message",
        done: "posted",
        prepare: () => {
          let replyTg: number | null = null;
          let topicTg: number | null = null;
          if (input.replyTo) {
            const row = this.sql
              .exec<{
                tg_id: number;
                topic: number | null;
              }>(`select tg_id, topic from messages where id = ?`, input.replyTo)
              .toArray()[0];
            if (!row) throw new ObjectError("not_found", "No such message to reply to in this group");
            replyTg = row.tg_id;
            // A reply goes where the message replied to is.
            topicTg = row.topic;
          }
          if (input.topic) {
            const topic = this.openTopic(input.topic);
            if (input.replyTo && topic !== topicTg)
              throw new ObjectError("conflict", "The message replied to is not in that topic");
            topicTg = topic;
          }
          return { replyTg, topicTg };
        },
        call: (chatId, p) =>
          sendMessage(
            this.env,
            chatId,
            input.text,
            p.replyTg,
            p.topicTg,
            input.buttons?.length ? keyboardOf(input.buttons, new Map()) : null,
          ),
        keep: (sent, p, sameChat) => {
          const id = ulid();
          // The group got a new id while Telegram was answering: this was posted under the old
          // numbers, which are no longer kept (the request is still answered and remembered).
          if (sameChat) {
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, by_user_id, topic, buttons)
               values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?, ?)
               on conflict (tg_id) do nothing`,
              id,
              sent.messageId,
              sent.at,
              input.text,
              p.replyTg,
              userId,
              p.topicTg,
              input.buttons?.length ? JSON.stringify(input.buttons) : null,
            );
            this.prune();
          }
          audit(this.sql, actor, {
            action: "telegram.send",
            entityType: "telegram_message",
            entityId: id,
            // Never the words: the audit says that a message was posted, not what it said.
            after: {
              tg_id: sent.messageId,
              chars: input.text.length,
              ...(input.buttons?.length ? { buttons: input.buttons.length } : {}),
            },
          });
          const view: TelegramMessageView = {
            id,
            at: sent.at,
            from: "Bot",
            from_bot: true,
            kind: "text",
            text: input.text,
            reply_to: input.replyTo ?? null,
            edited: false,
            topic_id:
              p.topicTg === null
                ? null
                : (this.sql
                    .exec<{ id: string }>(`select id from topics where tg_id = ?`, p.topicTg)
                    .toArray()[0]?.id ?? null),
            ...(input.buttons?.length ? this.buttonsView(sent.messageId, input.buttons) : {}),
          };
          return view;
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError("internal", "Telegram didn't take the message. Nothing was posted.");
      throw err;
    }
  }

  /** The topic a new post is for: Telegram's number, or null; refuses a closed or unknown one. */
  private openTopic(id: string | undefined): number | null {
    if (!id) return null;
    const topic = this.topicOf(id);
    if (topic.closed)
      throw new ObjectError("conflict", "This topic is closed. Open it again in Telegram to post.");
    return topic.tg_id;
  }

  /**
   * Posts one of Telegram's own polls in the group, never anonymous (so the votes can be read
   * back here). Also returns Telegram's id for the poll, which the caller uses to find this
   * group when a vote arrives.
   */
  async poll(
    actor: Actor,
    input: { question: string; options: string[]; multiple: boolean; topic?: string },
    key: string | null,
  ): Promise<{ message: TelegramMessageView; poll_id: string }> {
    const userId = actor.userId ?? "";
    try {
      // Set before anything is posted: should this stop right after the poll is kept, the
      // alarm still makes it findable by its votes.
      if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 20_000);
      const made = await this.outward({
        userId,
        key,
        hash: await hashOf({
          poll: input.question,
          options: input.options,
          multiple: input.multiple,
          topic: input.topic ?? null,
        }),
        thing: "poll",
        done: "posted",
        prepare: () => this.openTopic(input.topic),
        call: (chatId, topicTg) => sendPoll(this.env, chatId, input, topicTg),
        keep: (sent, topicTg, sameChat) => {
          const id = ulid();
          if (sameChat) {
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic)
               values (?, ?, ?, null, 'Bot', 'poll', ?, ?, ?)
               on conflict (tg_id) do nothing`,
              id,
              sent.messageId,
              sent.at,
              input.question,
              userId,
              topicTg,
            );
            this.sql.exec(
              `insert into polls (tg_id, poll_id, options, multiple, pointed) values (?, ?, ?, ?, 0)
               on conflict (tg_id) do nothing`,
              sent.messageId,
              sent.pollId,
              JSON.stringify(input.options),
              input.multiple ? 1 : 0,
            );
            this.prune();
          }
          audit(this.sql, actor, {
            action: "telegram.poll",
            entityType: "telegram_message",
            entityId: id,
            // Never the words: only that a poll was posted, and its size.
            after: { tg_id: sent.messageId, options: input.options.length },
          });
          const message: TelegramMessageView = {
            id,
            at: sent.at,
            from: "Bot",
            from_bot: true,
            kind: "poll",
            text: input.question,
            reply_to: null,
            edited: false,
            topic_id:
              topicTg === null
                ? null
                : (this.sql
                    .exec<{ id: string }>(`select id from topics where tg_id = ?`, topicTg)
                    .toArray()[0]?.id ?? null),
            poll: {
              question: input.question,
              multiple: input.multiple,
              options: input.options.map((text) => ({ text, people: [] })),
            },
          };
          return { message, poll_id: sent.pollId };
        },
      });
      await this.pointPolls();
      return made;
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError("internal", "Telegram didn't take the poll. Nothing was posted.");
      throw err;
    }
  }

  /**
   * Makes a topic in the group (it must have topics turned on, and the bot must be an admin
   * there who may manage topics). A name already in use by an open topic is refused, with
   * that topic's id, so nothing is posted to a look-alike by mistake.
   */
  async createTopic(actor: Actor, input: { name: string }, key: string | null): Promise<TelegramTopicView> {
    const userId = actor.userId ?? "";
    const name = input.name.trim().slice(0, TOPIC_NAME_MAX);
    let reserved = false;
    try {
      return await this.outward({
        userId,
        key,
        hash: await hashOf({ topic: name }),
        thing: "topic",
        done: "made",
        prepare: () => {
          // Two requests for one name at the same moment: the second finds the first on its
          // way (Telegram is still answering, so there is no topic to point at yet).
          if (this.topicsBeingMade.has(name.toLowerCase()))
            throw new ObjectError("conflict", "A topic with this name is being made right now", {
              reason: "name_taken",
            });
          const same = this.sql
            .exec<{
              id: string;
            }>(`select id from topics where lower(name) = lower(?) and closed = 0 limit 1`, name)
            .toArray()[0];
          if (same)
            throw new ObjectError("conflict", "A topic with this name already exists in the group", {
              reason: "name_taken",
              topic_id: same.id,
            });
          this.topicsBeingMade.add(name.toLowerCase());
          reserved = true;
          return null;
        },
        call: (chatId) => createTopic(this.env, chatId, name),
        keep: (made, _p, sameChat) => {
          // Telegram's own notice of the new topic may have arrived first: one row either way
          // (the notice that a topic was made carries the topic's own number).
          const id = sameChat ? this.seeTopic(made.topic, { seq: made.topic, name }) : ulid();
          audit(this.sql, actor, {
            action: "telegram.topic_create",
            entityType: "telegram_topic",
            entityId: id,
            // Never the name: only that a topic was made.
            after: { tg_id: made.topic, chars: name.length },
          });
          return { id, name, closed: false, messages: 0, last_message_at: null };
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError(
          "conflict",
          "Telegram didn't make the topic. The group needs topics turned on (group settings in Telegram), and the bot must be an admin there who may manage topics.",
          { reason: "topics_unavailable" },
        );
      throw err;
    } finally {
      if (reserved) this.topicsBeingMade.delete(name.toLowerCase());
    }
  }

  private pageView(
    r: { id: string; title: string; topic: number | null; updated_at: string },
    linkBase: string,
  ): TelegramPageView {
    return {
      id: r.id,
      title: r.title,
      link: `${linkBase}${r.id}`,
      topic_id:
        r.topic === null
          ? null
          : (this.sql.exec<{ id: string }>(`select id from topics where tg_id = ?`, r.topic).toArray()[0]
              ?.id ?? null),
      updated_at: r.updated_at,
    };
  }

  /** The start of this group's page links (the bot's name is noted when a page is posted). */
  private linkBase(groupKey: string): string {
    return pageLinkBase(getMeta(this.sql, "bot") ?? "", groupKey);
  }

  /** The pages posted in this group that are still up. */
  async pages(userId: string, groupKey: string): Promise<{ pages: TelegramPageView[] }> {
    this.need(userId);
    const linkBase = this.linkBase(groupKey);
    const rows = this.sql
      .exec<{
        id: string;
        title: string;
        topic: number | null;
        updated_at: string;
      }>(`select id, title, topic, updated_at from pages where deleted_at is null order by id`)
      .toArray();
    return { pages: rows.map((r) => this.pageView(r, linkBase)) };
  }

  /**
   * Puts a page up and posts it in the group: a message with one button that opens the page
   * inside Telegram. Once per key, like any post. Pinning is asked of Telegram after the post
   * and may be refused (the bot must be an admin who may pin); the post stands either way.
   */
  async postPage(
    actor: Actor,
    input: { title: string; body: PageBody; text?: string; topic?: string; pin: boolean },
    key: string | null,
    /** The name this group's object goes by (the page's link carries it). */
    groupKey: string,
  ): Promise<{ page: TelegramPageView; message: TelegramMessageView; pinned: boolean }> {
    const userId = actor.userId ?? "";
    const text = input.text ?? input.title;
    try {
      return await this.outward({
        userId,
        key,
        hash: await hashOf({
          page: input.title,
          body: input.body,
          text,
          topic: input.topic ?? null,
          pin: input.pin,
        }),
        thing: "page",
        done: "posted",
        // The page's id is made before the post: the button under the post carries its link.
        prepare: () => ({ pageId: ulid(), topicTg: this.openTopic(input.topic) }),
        call: async (chatId, p) => {
          // Asked of Telegram for each new post (a request already answered never gets here):
          // the page can't open until the bot's page inside Telegram is turned on in
          // BotFather, and a post whose button does nothing helps nobody.
          const bot = await botInfo(this.env).catch(() => {
            throw new ObjectError("conflict", "Telegram can't be reached right now. Nothing was posted.");
          });
          if (!bot.miniApp)
            throw new ObjectError(
              "conflict",
              `The bot's page inside Telegram isn't turned on yet. In Telegram, open @BotFather: /mybots, choose @${bot.username}, Bot Settings, Configure Mini App, Enable Mini App, and give it this address: ${this.env.BASE_URL}${TELEGRAM_APP_PATH}`,
              { reason: "mini_app_off" },
            );
          // Only the group's people may read a page, and Telegram only promises to say who
          // they are to a bot that is an admin there.
          const admin = await botIsAdmin(this.env, chatId).catch(() => {
            throw new ObjectError("conflict", "Telegram can't be reached right now. Nothing was posted.");
          });
          if (!admin)
            throw new ObjectError(
              "conflict",
              `The bot must be an admin in this group before a page can be posted: only then can it check that whoever opens the page is in the group. In the group's settings in Telegram, open Administrators and add @${bot.username}.`,
              { reason: "bot_not_admin" },
            );
          const linkBase = pageLinkBase(bot.username, groupKey);
          const button = { text: "Open", url: `${linkBase}${p.pageId}` };
          const sent = await sendMessage(
            this.env,
            chatId,
            text,
            null,
            p.topicTg,
            keyboardOf([button], new Map()),
          );
          const pinned = input.pin ? await pinMessage(this.env, chatId, sent.messageId) : false;
          return { ...sent, pinned, button, linkBase, bot: bot.username };
        },
        keep: (sent, p, sameChat) => {
          const id = ulid();
          const now = nowIso();
          if (getMeta(this.sql, "bot") !== sent.bot) setMeta(this.sql, "bot", sent.bot);
          this.sql.exec(
            `insert into pages (id, title, body, tg_id, topic, by_user_id, created_at, updated_at)
             values (?, ?, ?, ?, ?, ?, ?, ?)`,
            p.pageId,
            input.title,
            JSON.stringify(input.body),
            sameChat ? sent.messageId : null,
            p.topicTg,
            userId,
            now,
            now,
          );
          if (sameChat) {
            this.sql.exec(
              `insert into messages (id, tg_id, at, from_id, from_name, kind, text, by_user_id, topic, buttons)
               values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?, ?)
               on conflict (tg_id) do nothing`,
              id,
              sent.messageId,
              sent.at,
              text,
              userId,
              p.topicTg,
              JSON.stringify([sent.button]),
            );
            this.prune();
          }
          audit(this.sql, actor, {
            action: "telegram.page_post",
            entityType: "telegram_page",
            entityId: p.pageId,
            // Never the words: only that a page went up, and its size.
            after: { tg_id: sent.messageId, sections: input.body.sections.length, pinned: sent.pinned },
          });
          const page = this.pageView(
            { id: p.pageId, title: input.title, topic: p.topicTg, updated_at: now },
            sent.linkBase,
          );
          const message: TelegramMessageView = {
            id,
            at: sent.at,
            from: "Bot",
            from_bot: true,
            kind: "text",
            text,
            reply_to: null,
            edited: false,
            topic_id: page.topic_id,
            links: [sent.button],
          };
          return { page, message, pinned: sent.pinned };
        },
      });
    } catch (err) {
      if (err instanceof TelegramError)
        throw new ObjectError("internal", "Telegram didn't take the post. Nothing was posted.");
      throw err;
    }
  }

  /** Replaces what a page says; its link and its post in the group stay as they are. */
  async updatePage(
    actor: Actor,
    input: { pageId: string; title: string; body: PageBody },
    key: string | null,
    groupKey: string,
  ): Promise<{ page: TelegramPageView }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ page_update: input }), () => {
      this.need(userId);
      const row = this.sql
        .exec<{ topic: number | null }>(
          `select topic from pages where id = ? and deleted_at is null`,
          input.pageId,
        )
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such page in this group");
      const now = nowIso();
      this.sql.exec(
        `update pages set title = ?, body = ?, updated_at = ? where id = ?`,
        input.title,
        JSON.stringify(input.body),
        now,
        input.pageId,
      );
      audit(this.sql, actor, {
        action: "telegram.page_update",
        entityType: "telegram_page",
        entityId: input.pageId,
        after: { sections: input.body.sections.length },
      });
      return {
        page: this.pageView(
          { id: input.pageId, title: input.title, topic: row.topic, updated_at: now },
          this.linkBase(groupKey),
        ),
      };
    });
  }

  /** Takes a page down: its link then says it is no longer there. The post in the group stays. */
  async removePage(actor: Actor, pageId: string, key: string | null): Promise<{ removed: true }> {
    const userId = actor.userId ?? "";
    return idempotent(this.ctx.storage, key, await hashOf({ page_remove: pageId }), () => {
      this.need(userId);
      const row = this.sql
        .exec(`select 1 from pages where id = ? and deleted_at is null`, pageId)
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such page in this group");
      this.sql.exec(`update pages set deleted_at = ? where id = ?`, nowIso(), pageId);
      audit(this.sql, actor, {
        action: "telegram.page_remove",
        entityType: "telegram_page",
        entityId: pageId,
      });
      return { removed: true as const };
    });
  }

  /**
   * A page as someone who opened it inside Telegram sees it. Authorization lives here
   * (architecture rule 3): the page must be up, the group still linked, and Telegram must say
   * this person is in the group right now. Anything else is null (the caller answers 404).
   */
  async viewPage(
    pageId: string,
    viewerTgId: string,
  ): Promise<{ title: string; group: string; sections: PageBody["sections"]; updated_at: string } | null> {
    const home = this.home();
    if (home) return home.stub.viewPage(pageId, viewerTgId);
    const read = () =>
      this.owners().length
        ? (this.sql
            .exec<{
              title: string;
              body: string;
              updated_at: string;
            }>(`select title, body, updated_at from pages where id = ? and deleted_at is null`, pageId)
            .toArray()[0] ?? null)
        : null;
    const chatId = getMeta(this.sql, "chat_id");
    if (!read() || !chatId || getMeta(this.sql, "left_at") !== null) return null;
    if (!(await isMember(this.env, chatId, viewerTgId))) return null;
    // Read again after waiting on Telegram: it may have been taken down meanwhile.
    const page = read();
    if (!page) return null;
    return {
      title: page.title,
      group: getMeta(this.sql, "title") ?? "",
      sections: (JSON.parse(page.body) as PageBody).sections,
      updated_at: page.updated_at,
    };
  }

  /**
   * A person takes the group off their account. When nobody has it linked any more, the
   * kept messages go too (they were kept only for those people).
   */
  async unlink(
    actor: Actor,
    key: string | null,
  ): Promise<{ unlinked: true; messages_removed: boolean; linked_now: boolean; seq: number }> {
    const userId = actor.userId ?? "";
    const done = await idempotent(this.ctx.storage, key, await hashOf({ unlink: userId }), () => {
      this.need(userId);
      this.sql.exec(`delete from owners where user_id = ?`, userId);
      this.bumpLinkSeq();
      const last = this.owners().length === 0;
      if (last) {
        this.forgetMessages();
        this.sql.exec(`delete from pages`);
        this.sql.exec(`delete from sends`);
        // A send still waiting on Telegram finds this changed and keeps nothing.
        setMeta(this.sql, "linked_gen", String(Number(getMeta(this.sql, "linked_gen") ?? "0") + 1));
      }
      audit(this.sql, actor, {
        action: "telegram.unlink",
        entityType: "telegram_group",
        entityId: getMeta(this.sql, "chat_id") ?? "",
        before: { user_id: userId },
      });
      return { unlinked: true as const, messages_removed: last };
    });
    // Read now, not remembered: a repeat of an old request says whether they are linked today.
    return { ...done, linked_now: this.owners().includes(userId), seq: this.linkSeq() };
  }
}

export const telegramGroupOf = (
  objects: { TELEGRAM: DurableObjectNamespace<TelegramGroupObject> },
  chatId: string,
) => objects.TELEGRAM.getByName(`tg:${chatId}`);
