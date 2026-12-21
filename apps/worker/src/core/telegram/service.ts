// Telegram groups for outside assistants (decision 2026-12-14): linking a group to an
// account, and reading and posting through the group's own object. D1 holds only the index
// of who linked which group; access is decided inside the group's object.
import { ulid } from "@assistant/shared";
import type { OpUserCtx } from "../operations.ts";
import type { UserCtx } from "../context.ts";
import { AppError } from "../errors.ts";
import { toAppError } from "../objects/errors.ts";
import { getSetting } from "../settings.ts";
import { hashToken } from "../tokens.ts";
import { telegramGroupOf, type ButtonInput, type PageBody, type TelegramChat } from "./telegram-object.ts";
import type { FormSpec } from "./forms.ts";
import { blocksProblem } from "./pages.ts";
import { setMemberPolls, TelegramError, type TelegramClientEnv } from "./client.ts";

const CODE_MINUTES = 10;
/** No look-alikes (0/O, 1/I/L), so a code read off a screen types right. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;
/** Codes one person can hold at once. */
const MAX_CODES = 5;

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH * 2));
  let out = "";
  // Rejection sampling, so every letter is equally likely.
  for (const b of bytes) {
    if (out.length === CODE_LENGTH) break;
    if (b < ALPHABET.length * 8) out += ALPHABET[b % ALPHABET.length];
  }
  return out.length === CODE_LENGTH ? out : newCode();
}

export const normalizeCode = (raw: string) =>
  raw
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");

/**
 * A new one-use code for this person, good for so many minutes. A code is kept only as its
 * hash, so a repeated request can't be answered with the same code again. Instead every code
 * given stays good for its time: a retry, or two answers arriving out of order, never leaves
 * the person holding a dead one. At most a few at a time (the oldest go first).
 */
async function issueCode(ctx: UserCtx, minutes: number): Promise<{ code: string; expires: string }> {
  const code = newCode();
  const expires = new Date(Date.now() + minutes * 60_000).toISOString();
  await ctx.d1.batch([
    ctx.d1.prepare(`delete from telegram_link_codes where expires_at < ?`).bind(new Date().toISOString()),
    ctx.d1
      .prepare(
        `delete from telegram_link_codes where user_id = ? and code_hash not in (
           select code_hash from telegram_link_codes where user_id = ? order by expires_at desc limit ?)`,
      )
      .bind(ctx.user.id, ctx.user.id, MAX_CODES - 1),
    ctx.d1
      .prepare(`insert into telegram_link_codes (code_hash, user_id, expires_at) values (?, ?, ?)`)
      .bind(await hashToken(code), ctx.user.id, expires),
  ]);
  return { code, expires };
}

/** A code to send in the group, and what to do with it. */
export async function linkCode(ctx: UserCtx) {
  const { code, expires } = await issueCode(ctx, CODE_MINUTES);
  const bot = await getSetting(ctx.d1, "telegram_bot_username");
  return {
    code,
    expires_at: expires,
    bot: bot ? `@${bot}` : null,
    steps: [
      bot
        ? `Add @${bot} to the Telegram group.`
        : "Add this app's Telegram bot to the group (the bot isn't set up yet; ask the app team).",
      `Send this in the group within ${CODE_MINUTES} minutes: /link ${code}`,
      "To let it see every message, not only commands, turn the bot's privacy mode off in BotFather (Bot Settings, Group Privacy), then remove the bot from the group and add it again.",
    ],
  };
}

/**
 * A "/link CODE" arrived in a group (from the webhook, so no signed-in person: the code names
 * them). One use. Returns whose account it now belongs to, or null for a bad or old code.
 */
export async function redeemCode(
  env: Pick<Env, "DB" | "TELEGRAM">,
  rawCode: string,
  chat: TelegramChat,
  /** The Telegram account that sent the code: the one "/persona" is later taken from. */
  fromTgId: string | null = null,
  /** The caller has more to do with this code (a setup to copy) and uses it up itself: `spendCode`. */
  keep = false,
): Promise<{ name: string; already: boolean; userId: string; key: string; hash: string } | null> {
  const code = normalizeCode(rawCode);
  if (code.length !== CODE_LENGTH) return null;
  const hash = await hashToken(code);
  // The code is used up last: if a step below fails, Telegram's re-delivery of the same
  // message finds it still good and finishes the link (each step can be repeated).
  // One statement gives the code to the first group it is sent in; that group may come back
  // to finish, any other group finds it taken.
  const row = await env.DB.prepare(
    `update telegram_link_codes set chat_id = ?
     where code_hash = ? and expires_at > ? and (chat_id is null or chat_id = ?) returning user_id`,
  )
    .bind(chat.id, hash, new Date().toISOString(), chat.id)
    .first<{ user_id: string }>();
  if (!row) return null;
  const person = await env.DB.prepare(`select name from "user" where id = ?`)
    .bind(row.user_id)
    .first<{ name: string }>();
  if (!person) return null;
  const linked = await telegramGroupOf(env, chat.id).link(row.user_id, chat, hash);
  if (!linked.linked) {
    // This code was already used here and the person has since taken the group off: a late
    // delivery of it is not a new request to link.
    await env.DB.prepare(`delete from telegram_link_codes where code_hash = ?`).bind(hash).run();
    return null;
  }
  if (fromTgId) await telegramGroupOf(env, chat.id).noteLinker(row.user_id, fromTgId);
  // Telegram suggests the group's commands from here on (it works without, so never held up).
  await telegramGroupOf(env, chat.id)
    .syncCommands()
    .catch(() => false);
  // A group that got a new id from Telegram is still listed under the one it was linked with.
  const key = linked.key ?? chat.id;
  const listed = await env.DB.prepare(
    `select 1 as x from telegram_links where chat_id = ? and user_id = ? and deleted_at is null`,
  )
    .bind(key, row.user_id)
    .first();
  await listLink(env.DB, key, row.user_id, { linked: true, seq: linked.seq, title: chat.title });
  if (!keep) await spendCode(env, hash);
  // "Already" only when it was whole before: a link finished by a re-delivery is new to them.
  return { name: person.name, already: linked.already && !!listed, userId: row.user_id, key, hash };
}

const spendCode = (env: Pick<Env, "DB">, hash: string) =>
  env.DB.prepare(`delete from telegram_link_codes where code_hash = ?`).bind(hash).run();

const SETUP_MINUTES = 60;
/** What the bot is made admin for by a setup link: topics, pins, deleting, and members' permissions. */
const SETUP_RIGHTS = "manage_topics+pin_messages+delete_messages+restrict_members";
const SETUP_PARAM = /^([0-9A-Z]{8})_([0-9A-HJKMNP-TV-Z]{26})(_n)?$/;

/** What a setup link carries after "startgroup=": the code, the group copied from, and whether members keep their polls. */
export function readSetupParam(raw: string): { code: string; from: string; memberPolls: boolean } | null {
  const m = SETUP_PARAM.exec(raw);
  return m ? { code: m[1]!, from: m[2]!, memberPolls: !m[3] } : null;
}

/**
 * A link that adds the bot to another Telegram group as an admin, links that group to me, and
 * copies this group's setup into it (its forms, voices and whether the bot answers). One use.
 */
export async function setupLink(ctx: UserCtx, i: { group_id: string; member_polls?: boolean | null }) {
  const link = await myLink(ctx, i.group_id);
  // Asked of the group itself first: a group I can no longer read gives no link.
  await telegramGroupOf(ctx.objects, link.chat_id).setup(ctx.user.id);
  const bot = await getSetting(ctx.d1, "telegram_bot_username");
  if (!bot) throw new AppError("conflict", "The Telegram bot isn't set up yet. Ask the app team.");
  const { code, expires } = await issueCode(ctx, SETUP_MINUTES);
  const param = `${code}_${link.id}${i.member_polls === false ? "_n" : ""}`;
  return {
    link: `https://t.me/${bot}?startgroup=${param}&admin=${SETUP_RIGHTS}`,
    expires_at: expires,
    copies_from: link.title,
    steps: [
      "In Telegram, make the new group (and turn on Topics in its settings if the forms make topics).",
      `Open the link within ${SETUP_MINUTES} minutes, pick the new group, and confirm the bot's admin rights.`,
      "The bot then says the group is linked, copies the setup, and posts what people can send there. The link works once: ask for a new one for each group.",
    ],
  };
}

/**
 * The rest of a setup link, after the group was linked and told: this person's other group's
 * setup is copied in, members' polls turned off if asked, and the group told what it can
 * send. Every step can be repeated (Telegram delivers again when one fails), and the code is
 * used up last.
 */
export async function finishSetup(
  env: Pick<Env, "DB" | "TELEGRAM"> & TelegramClientEnv,
  linked: { userId: string; key: string; hash: string },
  chat: TelegramChat,
  setup: { from: string; memberPolls: boolean },
): Promise<void> {
  const group = telegramGroupOf(env, linked.key);
  const actor = { userId: linked.userId, source: "system" as const };
  // Only a group this same person has linked is copied from; any other id copies nothing.
  const from = await env.DB.prepare(
    `select chat_id from telegram_links where id = ? and user_id = ? and deleted_at is null`,
  )
    .bind(setup.from, linked.userId)
    .first<{ chat_id: string }>();
  const copy =
    from && from.chat_id !== linked.key
      ? await telegramGroupOf(env, from.chat_id)
          .setup(linked.userId)
          // Only the group's own "no" (they took it off since) means nothing to copy; anything
          // else fails here, so Telegram's next delivery finishes it while the code is still good.
          .catch((err: unknown) => {
            if (toAppError(err)?.code === "not_found") return null;
            throw err;
          })
      : null;
  if (copy) await group.applySetup(actor, copy, `setup:${linked.hash}`);
  if (!setup.memberPolls)
    // Needs the admin right the link asks for; when Telegram says no, the group simply keeps
    // its polls. Telegram not reached or busy is not a no: the next delivery tries again.
    await setMemberPolls(env, chat.id, false).catch((err: unknown) => {
      if (!(err instanceof TelegramError) || (err.kind !== "refused" && err.kind !== "gone")) throw err;
    });
  await group.syncCommands().catch(() => false);
  try {
    await group.send(actor, { text: await group.welcomeText(linked.userId) }, `welcome:${linked.hash}`);
  } catch (err) {
    // The group's own "no" (not posted, or maybe posted): it works without it, and "/help"
    // says the same. Anything else is tried again with the next delivery.
    if (!toAppError(err)) throw err;
  }
  await spendCode(env, linked.hash);
}

/**
 * Writes what the group's object says (this person has it linked, or not) to the list of
 * groups. The object numbers every change, and a row takes only a newer number than it has,
 * so writes that arrive late, twice or out of order end on the object's latest word.
 */
async function listLink(
  d1: D1Database,
  key: string,
  userId: string,
  now: { linked: true; seq: number; title: string } | { linked: false; seq: number },
): Promise<void> {
  if (now.linked) {
    await d1
      .prepare(
        `insert into telegram_links (id, chat_id, user_id, title, seq) values (?, ?, ?, ?, ?)
         on conflict (chat_id, user_id) do update set title = excluded.title, seq = max(telegram_links.seq, excluded.seq),
           linked_at = case when telegram_links.deleted_at is null then telegram_links.linked_at else excluded.linked_at end,
           deleted_at = null
         where excluded.seq > telegram_links.seq or telegram_links.deleted_at is null`,
      )
      .bind(ulid(), key, userId, now.title, now.seq)
      .run();
    return;
  }
  await d1
    .prepare(
      `update telegram_links set deleted_at = ?, seq = ?
       where chat_id = ? and user_id = ? and deleted_at is null and seq < ?`,
    )
    .bind(new Date().toISOString(), now.seq, key, userId, now.seq)
    .run();
}

/**
 * The group got a new chat id from Telegram (it became a supergroup). It stays in the object
 * it was linked in, which now posts to the new id; the object under the new id passes on what
 * arrives there. Both steps can be repeated, so Telegram's re-delivery finishes a half-done move.
 */
export async function groupMoved(
  env: Pick<Env, "DB" | "TELEGRAM">,
  fromChatId: string,
  to: TelegramChat,
): Promise<void> {
  const home = telegramGroupOf(env, fromChatId);
  if (!(await home.movedTo(to))) return;
  const there = telegramGroupOf(env, to.id);
  // Rarely, someone linked the group under its new id before this arrived: they come over,
  // so the group is one object (their entry in the list becomes the group's own).
  const others = await there.aliasTo(fromChatId);
  if (others.length) await home.adoptReceipts(await there.receipts());
  for (const { userId, untold } of others) {
    // Applied once, by its own name: a repeat of the move after they took the group off
    // does not put them back.
    const linked = await home.link(userId, to, `move:${to.id}:${userId}`, untold);
    if (!linked.linked) continue;
    // Their entry keeps its id and now names the group's own object (unless they already
    // had one for it, which then stands and this one goes).
    await env.DB.prepare(
      `update or ignore telegram_links set chat_id = ? where chat_id = ? and user_id = ? and deleted_at is null`,
    )
      .bind(fromChatId, to.id, userId)
      .run();
    await listLink(env.DB, fromChatId, userId, { linked: true, seq: linked.seq, title: to.title });
    await env.DB.prepare(
      `update telegram_links set deleted_at = ? where chat_id = ? and user_id = ? and deleted_at is null`,
    )
      .bind(new Date().toISOString(), to.id, userId)
      .run();
  }
  if (others.length) await there.handedOver();
}

type LinkRow = { id: string; chat_id: string; title: string; linked_at: string };

async function myLink(ctx: UserCtx, groupId: string): Promise<LinkRow> {
  const row = await ctx.d1
    .prepare(
      `select id, chat_id, title, linked_at from telegram_links
       where id = ? and user_id = ? and deleted_at is null`,
    )
    .bind(groupId, ctx.user.id)
    .first<LinkRow>();
  if (!row) throw new AppError("not_found", "No such Telegram group");
  return row;
}

/** The groups I linked, each with how much is kept and whether the bot is still in it. */
export async function myTelegramGroups(ctx: UserCtx) {
  const { results } = await ctx.d1
    .prepare(
      `select id, chat_id, title, linked_at from telegram_links
       where user_id = ? and deleted_at is null order by linked_at`,
    )
    .bind(ctx.user.id)
    .all<LinkRow>();
  const groups = await Promise.all(
    results.map(async (r) => {
      // One group that can't be read (its object says no) never hides the others.
      const s = await telegramGroupOf(ctx.objects, r.chat_id)
        .summary(ctx.user.id)
        .catch(() => null);
      if (!s) return null;
      return {
        id: r.id,
        title: s.title || r.title,
        linked_at: r.linked_at,
        bot_in_group: !s.left,
        topics: s.topics,
        messages_kept: s.messages,
        last_message_at: s.last_message_at,
        replies: s.replies,
        persona: s.persona,
        handovers_open: s.handovers_open,
      };
    }),
  );
  return { groups: groups.filter((g) => g !== null) };
}

export async function readTelegramGroup(
  ctx: UserCtx,
  i: {
    group_id: string;
    limit: number;
    before?: string | null;
    after?: string | null;
    topic_id?: string | null;
  },
) {
  const link = await myLink(ctx, i.group_id);
  const page = await telegramGroupOf(ctx.objects, link.chat_id).read(ctx.user.id, {
    limit: i.limit,
    ...(i.before ? { before: i.before } : {}),
    ...(i.after ? { after: i.after } : {}),
    ...(i.topic_id ? { topic: i.topic_id } : {}),
  });
  return { group: { id: link.id, title: link.title }, ...page };
}

export async function sendToTelegramGroup(
  ctx: OpUserCtx,
  i: {
    group_id: string;
    text: string;
    reply_to?: string | null;
    topic_id?: string | null;
    buttons?: { text: string; url?: string | null }[] | null;
  },
) {
  const link = await myLink(ctx, i.group_id);
  const message = await telegramGroupOf(ctx.objects, link.chat_id).send(
    { userId: ctx.user.id, source: ctx.source },
    {
      text: i.text,
      ...(i.reply_to ? { replyTo: i.reply_to } : {}),
      ...(i.topic_id ? { topic: i.topic_id } : {}),
      ...(i.buttons?.length
        ? {
            buttons: i.buttons.map((b): ButtonInput =>
              b.url ? { text: b.text, url: b.url } : { text: b.text },
            ),
          }
        : {}),
    },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, message };
}

/** Posts one of Telegram's polls; votes come back in `telegram_read`. */
export async function pollTelegramGroup(
  ctx: OpUserCtx,
  i: { group_id: string; question: string; options: string[]; multiple: boolean; topic_id?: string | null },
) {
  const link = await myLink(ctx, i.group_id);
  const { message } = await telegramGroupOf(ctx.objects, link.chat_id).poll(
    { userId: ctx.user.id, source: ctx.source },
    {
      question: i.question,
      options: i.options,
      multiple: i.multiple,
      ...(i.topic_id ? { topic: i.topic_id } : {}),
    },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, message };
}

const pollPointer = (objects: Pick<Env, "TELEGRAM">, pollId: string) =>
  objects.TELEGRAM.getByName(`poll:${pollId}`);

/**
 * A vote arrived (from the webhook); `seq` is the number of the delivery. Telegram's word of
 * a vote names only the poll, so a small object named for the poll says which group it is in
 * (the group's object tells it, and keeps trying until it has). A vote that comes before
 * that is kept by the small object and handed over then.
 */
export async function pollVoted(
  env: Pick<Env, "TELEGRAM">,
  pollId: string,
  from: { id: string; name: string },
  options: number[],
  seq: number,
): Promise<void> {
  const key = await pollPointer(env, pollId).pollHomeOrHold(from, options, seq);
  if (key) await telegramGroupOf(env, key).vote(pollId, from, options, seq);
}

export async function telegramPages(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const list = await telegramGroupOf(ctx.objects, link.chat_id).pages(ctx.user.id, link.chat_id);
  return { group: { id: link.id, title: link.title }, ...list };
}

/** A page's words as kept: checked here, so a list of blocks that can't be drawn is never kept. */
function pageBody(i: {
  sections: PageBody["sections"];
  blocks?: PageBody["blocks"];
  notify?: boolean;
  remind?: boolean;
  reminders?: string[];
  remind_skip?: string[];
  day_sheet?: boolean;
  wrap?: boolean;
}): PageBody {
  const blocks = i.blocks ?? [];
  if (!i.sections.length && !blocks.length)
    throw new AppError("validation_failed", "A page needs something on it: `blocks` (or `sections`)");
  const problem = blocksProblem(blocks);
  if (problem) throw new AppError("validation_failed", problem);
  return {
    sections: i.sections,
    ...(blocks.length ? { blocks } : {}),
    ...(i.notify ? { notify: true } : {}),
    ...(i.reminders ? { reminders: i.reminders } : i.remind === false ? { remind: false } : {}),
    ...(i.remind_skip?.length ? { remind_skip: i.remind_skip } : {}),
    ...(i.day_sheet === false ? { day_sheet: false } : {}),
    ...(i.wrap === false ? { wrap: false } : {}),
  };
}

export async function telegramGuests(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).guests(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function setTelegramGuests(ctx: OpUserCtx, i: { group_id: string; people: string[] }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).setGuests(
    { userId: ctx.user.id, source: ctx.source },
    { people: i.people },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function readTelegramPage(ctx: UserCtx, i: { group_id: string; page_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).readPage(ctx.user.id, i.page_id);
  return { group: { id: link.id, title: link.title }, ...out };
}

/** What the group's pages offer, how each is done, and a link that opens a page that has it. */
export async function telegramFeatures(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).features(ctx.user.id, link.chat_id);
  return { group: { id: link.id, title: link.title }, ...out };
}

/** Posts the picture and the steps of one thing the group's pages can do. */
export async function showTelegramFeature(
  ctx: OpUserCtx,
  i: { group_id: string; feature: string; topic_id?: string | null; reply_to?: string | null },
) {
  const link = await myLink(ctx, i.group_id);
  const message = await telegramGroupOf(ctx.objects, link.chat_id).showFeature(
    { userId: ctx.user.id, source: ctx.source },
    {
      feature: i.feature,
      ...(i.topic_id ? { topic: i.topic_id } : {}),
      ...(i.reply_to ? { replyTo: i.reply_to } : {}),
    },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, message };
}

/** A page's money part: its entries with their ids, and the whole in plain words. */
export async function telegramPageMoney(
  ctx: UserCtx,
  i: { group_id: string; page_id: string; block: string },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).moneyRead(ctx.user.id, i.page_id, i.block);
  return { group: { id: link.id, title: link.title }, ...out };
}

/** One change to a page's money part from outside Telegram: an entry added, put in place of another, or taken back. */
export async function setTelegramPageMoney(
  ctx: OpUserCtx,
  i: {
    group_id: string;
    page_id: string;
    block: string;
    add?: {
      kind: "in" | "out";
      what: string;
      amount_paise: number;
      max_paise?: number;
      not_confirmed?: boolean;
      each?: boolean;
      who?: string;
    };
    replaces?: string;
    remove?: string;
  },
) {
  const link = await myLink(ctx, i.group_id);
  // The entry's own name comes from the request's key, so the same request sent again is the same entry.
  let id = ulid();
  if (ctx.idempotencyKey) {
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${i.page_id}:${ctx.idempotencyKey}`),
    );
    id = [...new Uint8Array(hash)]
      .slice(0, 16)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  const out = await telegramGroupOf(ctx.objects, link.chat_id).moneyFrom(
    { userId: ctx.user.id, source: ctx.source },
    i.page_id,
    {
      block: i.block,
      id,
      ...(i.add
        ? {
            add: {
              kind: i.add.kind,
              what: i.add.what,
              paise: i.add.amount_paise,
              who: i.add.who ?? "",
              ...(i.add.max_paise !== undefined ? { max_paise: i.add.max_paise } : {}),
              ...(i.add.not_confirmed ? { rough: true } : {}),
              ...(i.add.each ? { each: true } : {}),
            },
          }
        : {}),
      ...(i.replaces ? { was: i.replaces } : {}),
      ...(i.remove ? { undo: i.remove } : {}),
    },
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function telegramActivity(
  ctx: UserCtx,
  i: { group_id: string; page_id?: string; before?: number; limit?: number },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).activity(ctx.user.id, {
    pageId: i.page_id,
    before: i.before,
    limit: i.limit,
  });
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function postTelegramPage(
  ctx: OpUserCtx,
  i: {
    group_id: string;
    title: string;
    sections: PageBody["sections"];
    blocks?: PageBody["blocks"];
    text?: string | null;
    topic_id?: string | null;
    pin: boolean;
    template?: string;
    at?: string;
    place?: string;
    notify?: boolean;
    remind?: boolean;
    reminders?: string[];
    remind_skip?: string[];
  },
) {
  const link = await myLink(ctx, i.group_id);
  const group = telegramGroupOf(ctx.objects, link.chat_id);
  if (i.template) {
    if (i.blocks?.length || i.sections.length)
      throw new AppError(
        "validation_failed",
        "A page made from a pattern takes its parts from it: leave `blocks` out, and change the page afterwards",
      );
  } else if (i.at || i.place)
    throw new AppError(
      "validation_failed",
      "`at` and `place` go with `template`; without one, write them in the header block",
    );
  const out = await group.postPage(
    { userId: ctx.user.id, source: ctx.source },
    {
      title: i.title,
      // (From a pattern the object looks it up itself, and only for a new request.)
      body: i.template ? { sections: [] } : pageBody(i),
      ...(i.template
        ? {
            from: {
              name: i.template,
              ...(i.at ? { at: i.at } : {}),
              ...(i.place ? { place: i.place } : {}),
              ...(i.notify === undefined ? {} : { notify: i.notify }),
              ...(i.remind === undefined ? {} : { remind: i.remind }),
              ...(i.reminders ? { reminders: i.reminders } : {}),
              ...(i.remind_skip ? { remind_skip: i.remind_skip } : {}),
            },
          }
        : {}),
      pin: i.pin,
      ...(i.text ? { text: i.text } : {}),
      ...(i.topic_id ? { topic: i.topic_id } : {}),
    },
    ctx.idempotencyKey,
    link.chat_id,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function updateTelegramPage(
  ctx: OpUserCtx,
  i: {
    group_id: string;
    page_id: string;
    title: string;
    sections: PageBody["sections"];
    blocks?: PageBody["blocks"];
  },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).updatePage(
    { userId: ctx.user.id, source: ctx.source },
    { pageId: i.page_id, title: i.title, body: pageBody(i) },
    ctx.idempotencyKey,
    link.chat_id,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function removeTelegramPage(ctx: OpUserCtx, i: { group_id: string; page_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).removePage(
    { userId: ctx.user.id, source: ctx.source },
    i.page_id,
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

/**
 * The picture behind the top of a page, from outside Telegram: set from its bytes, taken away,
 * or (with neither) an address that takes the bytes for a short while, for a picture too large
 * to pass as words.
 */
export async function setTelegramPageBackdrop(
  ctx: OpUserCtx,
  i: { group_id: string; page_id: string; image_base64?: string | null; clear?: boolean },
) {
  const link = await myLink(ctx, i.group_id);
  const group = { id: link.id, title: link.title };
  const object = telegramGroupOf(ctx.objects, link.chat_id);
  if (!i.clear && !i.image_base64) {
    const ticket = await object.backdropTicket(ctx.user.id, i.page_id, link.chat_id);
    return {
      group,
      ...ticket,
      how: `Nothing changed yet. Send the picture's bytes, as they are, to upload_url within ${ticket.minutes} minutes with PUT (for example: curl -T picture.jpg "<upload_url>"). A JPEG, PNG or WebP of at most 600 KB: make it smaller first (1280 pixels on its longer side as a JPEG is plenty, it is shown blurred). The answer says whether it was kept. The address takes one picture: sent again it only repeats its answer, so ask for a new address for another picture.`,
    };
  }
  let bytes: ArrayBuffer | null = null;
  if (!i.clear) {
    try {
      bytes = Uint8Array.from(atob(i.image_base64!.replace(/\s+/g, "")), (ch) => ch.charCodeAt(0))
        .buffer as ArrayBuffer;
    } catch {
      throw new AppError("validation_failed", "image_base64 is not base64.");
    }
  }
  const out = await object.setBackdrop(
    { userId: ctx.user.id, source: ctx.source },
    i.page_id,
    bytes,
    ctx.idempotencyKey,
  );
  return { group, ...out };
}

/** The topics of a group that has them turned on. */
export async function telegramTopics(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const list = await telegramGroupOf(ctx.objects, link.chat_id).topics(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...list };
}

export async function createTelegramTopic(ctx: OpUserCtx, i: { group_id: string; name: string }) {
  const link = await myLink(ctx, i.group_id);
  const topic = await telegramGroupOf(ctx.objects, link.chat_id).createTopic(
    { userId: ctx.user.id, source: ctx.source },
    { name: i.name },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, topic };
}

/** Asks to delete: the person's own tap in Telegram is what deletes (see `askDelete`). */
export async function askTelegramDelete(
  ctx: OpUserCtx,
  i: { group_id: string; topic_id?: string; message_ids?: string[] },
  what: "topic" | "kept" | "messages",
) {
  const link = await myLink(ctx, i.group_id);
  const request = await telegramGroupOf(ctx.objects, link.chat_id).askDelete(
    { userId: ctx.user.id, source: ctx.source },
    what === "topic"
      ? { what, topicId: i.topic_id ?? "" }
      : what === "messages"
        ? { what, ...(i.message_ids?.length ? { messageIds: i.message_ids } : {}) }
        : { what },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, request };
}

export async function telegramDeleteRequest(
  ctx: OpUserCtx,
  i: { group_id: string; delete_request_id: string },
) {
  const link = await myLink(ctx, i.group_id);
  const request = await telegramGroupOf(ctx.objects, link.chat_id).deleteRequest(
    ctx.user.id,
    i.delete_request_id,
  );
  return { group: { id: link.id, title: link.title }, request };
}

export async function pinTelegramMessage(
  ctx: OpUserCtx,
  i: { group_id: string; message_id: string },
  pinned: boolean,
) {
  const link = await myLink(ctx, i.group_id);
  const done = await telegramGroupOf(ctx.objects, link.chat_id).setPin(
    { userId: ctx.user.id, source: ctx.source },
    { messageId: i.message_id, pinned },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...done };
}

export async function unlinkTelegramGroup(ctx: OpUserCtx, i: { group_id: string }) {
  const row = await ctx.d1
    .prepare(`select id, chat_id, title, deleted_at from telegram_links where id = ? and user_id = ?`)
    .bind(i.group_id, ctx.user.id)
    .first<{ id: string; chat_id: string; title: string; deleted_at: string | null }>();
  if (!row) throw new AppError("not_found", "No such Telegram group");
  // The object first (it remembers the key, so a repeat is answered the same), then the index.
  const { linked_now, seq, ...done } = await telegramGroupOf(ctx.objects, row.chat_id).unlink(
    { userId: ctx.user.id, source: ctx.source },
    ctx.idempotencyKey,
  );
  // The list takes the object's word as it is now, by its number: a repeat of an old unlink
  // after the group was linked again, or a link that lands in between, leaves the newer state.
  if (!linked_now) await listLink(ctx.d1, row.chat_id, ctx.user.id, { linked: false, seq });
  return { group: { id: row.id, title: row.title }, ...done };
}

/** The guided forms set up for a group (forms.ts): each a command people in the group run. */
export async function telegramForms(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const list = await telegramGroupOf(ctx.objects, link.chat_id).forms(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...list };
}

export async function setTelegramForm(
  ctx: OpUserCtx,
  i: { group_id: string; command: string; spec: FormSpec },
) {
  const link = await myLink(ctx, i.group_id);
  const form = await telegramGroupOf(ctx.objects, link.chat_id).setForm(
    { userId: ctx.user.id, source: ctx.source },
    { command: i.command, spec: i.spec },
    ctx.idempotencyKey,
  );
  // Asked again on a retry too, so a list Telegram missed the first time is put right.
  const commands_shown = await telegramGroupOf(ctx.objects, link.chat_id).suggestCommands(ctx.user.id);
  return { group: { id: link.id, title: link.title }, form, commands_shown };
}

export async function removeTelegramForm(ctx: OpUserCtx, i: { group_id: string; form_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).removeForm(
    { userId: ctx.user.id, source: ctx.source },
    i.form_id,
    ctx.idempotencyKey,
  );
  const commands_shown = await telegramGroupOf(ctx.objects, link.chat_id).suggestCommands(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...out, commands_shown };
}

export async function telegramFormEntries(
  ctx: UserCtx,
  i: { group_id: string; form_id?: string | null; limit: number },
) {
  const link = await myLink(ctx, i.group_id);
  const list = await telegramGroupOf(ctx.objects, link.chat_id).formEntries(ctx.user.id, {
    ...(i.form_id ? { formId: i.form_id } : {}),
    limit: i.limit,
  });
  return { group: { id: link.id, title: link.title }, ...list };
}

/** Whether the bot answers when it is addressed in this group, in which voice, and the voices set up. */
export async function telegramReplies(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).repliesState(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function setTelegramReplies(
  ctx: OpUserCtx,
  i: { group_id: string; on?: boolean | null; persona?: string | null },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).setReplies(
    { userId: ctx.user.id, source: ctx.source },
    {
      ...(typeof i.on === "boolean" ? { on: i.on } : {}),
      // "plain" (or nothing in it) goes back to no voice.
      ...(i.persona === undefined ? {} : { persona: i.persona && i.persona !== "plain" ? i.persona : null }),
    },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function telegramNotes(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).notes(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function telegramTemplates(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).templates(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function saveTelegramTemplate(
  ctx: OpUserCtx,
  i: { group_id: string; page_id: string; name: string },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).saveTemplate(
    { userId: ctx.user.id, source: ctx.source },
    { pageId: i.page_id, name: i.name },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function removeTelegramTemplate(ctx: OpUserCtx, i: { group_id: string; template_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).removeTemplate(
    { userId: ctx.user.id, source: ctx.source },
    { templateId: i.template_id },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function telegramPlaces(ctx: UserCtx, i: { group_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).places(ctx.user.id);
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function setTelegramPlace(
  ctx: OpUserCtx,
  i: { group_id: string; names: string[]; name?: string; address?: string; url?: string },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).setPlace(
    { userId: ctx.user.id, source: ctx.source },
    {
      names: i.names,
      ...(i.name ? { name: i.name } : {}),
      ...(i.address ? { address: i.address } : {}),
      ...(i.url ? { url: i.url } : {}),
    },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function removeTelegramPlace(ctx: OpUserCtx, i: { group_id: string; place_id: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).removePlace(
    { userId: ctx.user.id, source: ctx.source },
    { placeId: i.place_id },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function telegramHandovers(ctx: UserCtx, i: { group_id: string; show?: "open" | "all" }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).handovers(ctx.user.id, i.show === "all");
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function telegramHandoverDone(
  ctx: OpUserCtx,
  i: { group_id: string; handover_id: string; state?: "done" | "dropped"; say?: string },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).handoverDone(
    { userId: ctx.user.id, source: ctx.source },
    { id: i.handover_id, state: i.state ?? "done", ...(i.say ? { say: i.say } : {}) },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function addTelegramNote(ctx: OpUserCtx, i: { group_id: string; text: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).addNote(
    { userId: ctx.user.id, source: ctx.source },
    { text: i.text },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function removeTelegramNotes(ctx: OpUserCtx, i: { group_id: string; note_id?: string }) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).removeNotes(
    { userId: ctx.user.id, source: ctx.source },
    { noteId: i.note_id ?? null },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}

export async function setTelegramPersona(
  ctx: OpUserCtx,
  i: { group_id: string; name: string; style: string | null; emoji?: string | null; also?: string[] | null },
) {
  const link = await myLink(ctx, i.group_id);
  const out = await telegramGroupOf(ctx.objects, link.chat_id).setPersona(
    { userId: ctx.user.id, source: ctx.source },
    { name: i.name, style: i.style, emoji: i.emoji ?? null, also: i.also ?? null },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, ...out };
}
