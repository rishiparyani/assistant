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
import { TelegramError, sendMessage } from "./client.ts";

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
];

/** The newest messages kept per group; older ones are dropped as new ones arrive. */
export const KEEP_MESSAGES = 5000;
const TEXT_MAX = 4096;
const SEND_TTL_MS = 24 * 3600_000;

export interface TelegramChat {
  id: string;
  title: string;
  type: string;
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
}

export type Incoming =
  | { type: "message"; message: IncomingMessage }
  | { type: "title"; title: string }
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
}

export interface TelegramGroupSummary {
  title: string;
  type: string;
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
      const m = ev.message;
      this.sql.exec(
        `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, edited_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      );
      this.prune();
    });
    return "kept";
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
      this.sql.exec(`delete from messages`);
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
        this.sql.exec(`delete from messages`);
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

  private prune() {
    this.sql.exec(
      `delete from messages where tg_id <= coalesce(
         (select tg_id from messages order by tg_id desc limit 1 offset ?), -1)`,
      KEEP_MESSAGES,
    );
  }

  async summary(userId: string): Promise<TelegramGroupSummary> {
    this.need(userId);
    const stats = this.sql
      .exec<{ n: number; last: string | null }>(`select count(*) as n, max(at) as last from messages`)
      .one();
    return {
      title: getMeta(this.sql, "title") ?? "",
      type: getMeta(this.sql, "type") ?? "group",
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
    return rows.map((r) => ({
      id: r.id,
      at: r.at,
      from: r.from_name,
      from_bot: r.by_user_id !== null,
      kind: r.kind,
      text: r.text,
      reply_to: r.reply_to === null ? null : (ids.get(r.reply_to) ?? null),
      edited: r.edited_at !== null,
    }));
  }

  /**
   * Messages, oldest first. With nothing else, the newest `limit`; `before` pages back from a
   * message, `after` gives what came since one (for "anything new?").
   */
  async read(
    userId: string,
    o: { limit: number; before?: string; after?: string },
  ): Promise<{ messages: TelegramMessageView[]; more: boolean }> {
    this.need(userId);
    const tgOf = (id: string) => {
      const row = this.sql
        .exec<{ tg_id: number }>(`select tg_id from messages where id = ?`, id)
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such message in this group (it may be too old)");
      return row.tg_id;
    };
    const cols = `id, tg_id, at, from_name, kind, text, reply_to, edited_at, by_user_id`;
    let rows: Row[];
    if (o.after) {
      rows = this.sql
        .exec<Row>(
          `select ${cols} from messages where tg_id > ? order by tg_id asc limit ?`,
          tgOf(o.after),
          o.limit + 1,
        )
        .toArray();
      const more = rows.length > o.limit;
      return { messages: this.view(rows.slice(0, o.limit)), more };
    }
    rows = this.sql
      .exec<Row>(
        `select ${cols} from messages where tg_id < ? order by tg_id desc limit ?`,
        o.before ? tgOf(o.before) : Number.MAX_SAFE_INTEGER,
        o.limit + 1,
      )
      .toArray();
    const more = rows.length > o.limit;
    return { messages: this.view(rows.slice(0, o.limit).reverse()), more };
  }

  /**
   * Posts in the group as the bot. Once per key (architecture rule 8): the key is taken
   * before Telegram is called, so a second request with it never posts again, and the result
   * is kept with it. Sending waits on Telegram, so this can't be one SQLite transaction.
   */
  async send(
    actor: Actor,
    input: { text: string; replyTo?: string },
    key: string | null,
  ): Promise<TelegramMessageView> {
    const userId = actor.userId ?? "";
    this.need(userId);
    const hash = await hashOf({ text: input.text, replyTo: input.replyTo ?? null });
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
        if (taken.state === "sent" && taken.response_json)
          return JSON.parse(taken.response_json) as TelegramMessageView;
        // Still "sending": on its way right now, or its outcome was never learnt (Telegram's
        // answer was lost, or this object stopped mid-way). Either way it is never sent again
        // for this key: a second copy in front of the whole group is worse than a missing one.
        throw new ObjectError(
          "conflict",
          "This message may already have been posted (Telegram's answer didn't arrive). Read the group to check; to post it again, send it as a new request.",
          { reason: "send_outcome_unknown" },
        );
      }
    }
    // Only a new post needs the bot in the group; one already answered above stays answered.
    if (getMeta(this.sql, "left_at") !== null)
      throw new ObjectError("conflict", "The bot is no longer in this group. Add it again to post.");
    const chatId = getMeta(this.sql, "chat_id");
    if (!chatId) throw new ObjectError("not_found", "No such Telegram group");
    // Only now the message replied to: a request already answered above must stay answered
    // even when that message has since gone (pruned, or the group got a new id).
    let replyTg: number | null = null;
    if (input.replyTo) {
      const row = this.sql
        .exec<{ tg_id: number }>(`select tg_id from messages where id = ?`, input.replyTo)
        .toArray()[0];
      if (!row) throw new ObjectError("not_found", "No such message to reply to in this group");
      replyTg = row.tg_id;
    }
    // The key is taken before Telegram is called (nothing waits between here and the look above).
    if (key)
      this.sql.exec(
        `insert into sends (key, request_hash, state, created_at) values (?, ?, 'sending', ?)`,
        key,
        hash,
        nowIso(),
      );
    // What a finished send must still find true (an unlink meanwhile erases and bumps this).
    const linked = getMeta(this.sql, "linked_gen") ?? "0";
    let sent: { messageId: number; at: string };
    try {
      sent = await sendMessage(this.env, chatId, input.text, replyTg);
    } catch (err) {
      const kind = err instanceof TelegramError ? err.kind : "unreachable";
      // No answer (a timeout, a dropped connection): Telegram may have posted it. The key
      // stays taken, so the same request is never sent a second time.
      if (kind === "unreachable")
        throw new ObjectError(
          "conflict",
          "Telegram didn't answer, so the message may or may not have been posted. Read the group to check before posting it again.",
          { reason: "send_outcome_unknown" },
        );
      // Telegram said no: nothing was posted, so the same request can be tried again.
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
      throw new ObjectError("internal", "Telegram didn't take the message. Nothing was posted.");
    }
    return this.ctx.storage.transactionSync(() => {
      // The group was taken off while Telegram was answering: what was erased stays erased.
      if ((getMeta(this.sql, "linked_gen") ?? "0") !== linked || !this.owners().includes(userId))
        throw new ObjectError(
          "conflict",
          "The group was taken off your account while this was being sent. It was posted in Telegram, and nothing of it is kept here.",
        );
      const id = ulid();
      // The group got a new id while Telegram was answering: this was posted under the old
      // numbers, which are no longer kept (the request is still answered and remembered).
      if (getMeta(this.sql, "chat_id") === chatId) {
        this.sql.exec(
          `insert into messages (id, tg_id, at, from_id, from_name, kind, text, reply_to, by_user_id)
           values (?, ?, ?, null, 'Bot', 'text', ?, ?, ?)
           on conflict (tg_id) do nothing`,
          id,
          sent.messageId,
          sent.at,
          input.text,
          replyTg,
          userId,
        );
        this.prune();
      }
      audit(this.sql, actor, {
        action: "telegram.send",
        entityType: "telegram_message",
        entityId: id,
        // Never the words: the audit says that a message was posted, not what it said.
        after: { tg_id: sent.messageId, chars: input.text.length },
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
      };
      if (key)
        this.sql.exec(
          `update sends set state = 'sent', response_json = ? where key = ?`,
          JSON.stringify(view),
          key,
        );
      return view;
    });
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
        this.sql.exec(`delete from messages`);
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
