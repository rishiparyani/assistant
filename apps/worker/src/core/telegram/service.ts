// Telegram groups for outside assistants (decision 2026-12-14): linking a group to an
// account, and reading and posting through the group's own object. D1 holds only the index
// of who linked which group; access is decided inside the group's object.
import { ulid } from "@assistant/shared";
import type { OpUserCtx } from "../operations.ts";
import type { UserCtx } from "../context.ts";
import { AppError } from "../errors.ts";
import { getSetting } from "../settings.ts";
import { hashToken } from "../tokens.ts";
import { telegramGroupOf, type TelegramChat } from "./telegram-object.ts";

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

/** A code to send in the group, and what to do with it. */
export async function linkCode(ctx: UserCtx) {
  const code = newCode();
  const expires = new Date(Date.now() + CODE_MINUTES * 60_000).toISOString();
  // A code is kept only as its hash, so a repeated request can't be answered with the same
  // code again. Instead every code given stays good for its ten minutes: a retry, or two
  // answers arriving out of order, never leaves the person holding a dead one. At most a few
  // at a time (the oldest go first).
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
): Promise<{ name: string; already: boolean } | null> {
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
  const listed = await env.DB.prepare(
    `select 1 as x from telegram_links where chat_id = ? and user_id = ? and deleted_at is null`,
  )
    .bind(chat.id, row.user_id)
    .first();
  const linked = await telegramGroupOf(env, chat.id).link(row.user_id, chat);
  await env.DB.prepare(
    `insert into telegram_links (id, chat_id, user_id, title) values (?, ?, ?, ?)
     on conflict (chat_id, user_id) do update set title = excluded.title,
       linked_at = case when telegram_links.deleted_at is null then telegram_links.linked_at else excluded.linked_at end,
       deleted_at = null`,
  )
    .bind(ulid(), chat.id, row.user_id, chat.title)
    .run();
  await env.DB.prepare(`delete from telegram_link_codes where code_hash = ?`).bind(hash).run();
  // "Already" only when it was whole before: a link finished by a re-delivery is new to them.
  return { name: person.name, already: linked.already && !!listed };
}

/** The group got a new chat id from Telegram (it became a supergroup): the links follow it. */
export async function groupMoved(
  env: Pick<Env, "DB" | "TELEGRAM">,
  fromChatId: string,
  to: TelegramChat,
): Promise<void> {
  const from = telegramGroupOf(env, fromChatId);
  // Each step can be repeated; the old group lets go of its people only after the new one
  // has them and the index points there, so a failure anywhere is finished by the re-delivery.
  const owners = await from.moving();
  const next = telegramGroupOf(env, to.id);
  for (const userId of owners) await next.link(userId, to);
  // Someone already linked to the new id keeps theirs (the old row then just stays behind).
  await env.DB.prepare(`update or ignore telegram_links set chat_id = ? where chat_id = ?`)
    .bind(to.id, fromChatId)
    .run();
  await from.moved();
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
        messages_kept: s.messages,
        last_message_at: s.last_message_at,
      };
    }),
  );
  return { groups: groups.filter((g) => g !== null) };
}

export async function readTelegramGroup(
  ctx: UserCtx,
  i: { group_id: string; limit: number; before?: string | null; after?: string | null },
) {
  const link = await myLink(ctx, i.group_id);
  const page = await telegramGroupOf(ctx.objects, link.chat_id).read(ctx.user.id, {
    limit: i.limit,
    ...(i.before ? { before: i.before } : {}),
    ...(i.after ? { after: i.after } : {}),
  });
  return { group: { id: link.id, title: link.title }, ...page };
}

export async function sendToTelegramGroup(
  ctx: OpUserCtx,
  i: { group_id: string; text: string; reply_to?: string | null },
) {
  const link = await myLink(ctx, i.group_id);
  const message = await telegramGroupOf(ctx.objects, link.chat_id).send(
    { userId: ctx.user.id, source: ctx.source },
    { text: i.text, ...(i.reply_to ? { replyTo: i.reply_to } : {}) },
    ctx.idempotencyKey,
  );
  return { group: { id: link.id, title: link.title }, message };
}

export async function unlinkTelegramGroup(ctx: OpUserCtx, i: { group_id: string }) {
  const row = await ctx.d1
    .prepare(
      `select id, chat_id, title, deleted_at, linked_at from telegram_links where id = ? and user_id = ?`,
    )
    .bind(i.group_id, ctx.user.id)
    .first<{ id: string; chat_id: string; title: string; deleted_at: string | null; linked_at: string }>();
  if (!row) throw new AppError("not_found", "No such Telegram group");
  // The object first (it remembers the key, so a repeat is answered the same), then the index.
  const { linked_now, ...done } = await telegramGroupOf(ctx.objects, row.chat_id).unlink(
    { userId: ctx.user.id, source: ctx.source },
    ctx.idempotencyKey,
  );
  // A repeat of an old unlink, after the group was linked again, is answered as before but
  // must not take the new link off the list: only the link that was read above goes, and
  // only when the object no longer has this person.
  if (!linked_now) {
    await ctx.d1
      .prepare(
        `update telegram_links set deleted_at = ? where id = ? and deleted_at is null and linked_at = ?`,
      )
      .bind(new Date().toISOString(), row.id, row.linked_at)
      .run();
  }
  return { group: { id: row.id, title: row.title }, ...done };
}
