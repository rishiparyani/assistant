// A member's own key (decision of that name): someone in a linked Telegram group signs in to
// a phone app of this one. They have no account here; Telegram says who they are. They ask
// the bot, which sends them (privately) a code good once for ten minutes; the phone trades
// it for a key. Only hashes are kept (D1: `telegram_member_codes`, `telegram_member_tokens`).
// A key says who someone is, never what they may reach: the group's own object is asked that
// every time (`roleOf`).
import { hashToken, newToken } from "../tokens.ts";

type Db = D1Database;

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const MEMBER_CODE_LENGTH = 10;
export const MEMBER_CODE_MINUTES = 10;
/** Codes one person can hold at once (the oldest go first). */
const MAX_CODES = 3;
/** Phones one person can be signed in on (the longest unused goes first). */
export const MAX_MEMBER_TOKENS = 10;
/** Groups listed for one person. */
const MAX_GROUPS = 50;
const TOKEN_PREFIX = "gsm";

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(MEMBER_CODE_LENGTH * 2));
  let out = "";
  // Rejection sampling, so every letter is equally likely.
  for (const b of bytes) {
    if (out.length === MEMBER_CODE_LENGTH) break;
    if (b < ALPHABET.length * 8) out += ALPHABET[b % ALPHABET.length];
  }
  return out.length === MEMBER_CODE_LENGTH ? out : newCode();
}

const normalize = (raw: string) =>
  raw
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");

const digits = (tgId: string) => /^\d{1,20}$/.test(tgId);
const nameOf = (name: string) => name.trim().slice(0, 60) || "Someone";

export interface Member {
  id: string;
  name: string;
}

/** A new code for this Telegram person and this phone app. */
export async function newMemberCode(db: Db, app: string, who: Member): Promise<string | null> {
  if (!digits(who.id)) return null;
  const now = new Date();
  const code = newCode();
  await db.batch([
    db.prepare(`delete from telegram_member_codes where expires_at <= ?`).bind(now.toISOString()),
    db
      .prepare(
        `insert into telegram_member_codes (code_hash, tg_id, name, app, expires_at) values (?, ?, ?, ?, ?)`,
      )
      .bind(
        await hashToken(code),
        who.id,
        nameOf(who.name),
        app,
        new Date(now.getTime() + MEMBER_CODE_MINUTES * 60_000).toISOString(),
      ),
    db
      .prepare(
        `delete from telegram_member_codes where tg_id = ?1 and code_hash not in
           (select code_hash from telegram_member_codes where tg_id = ?1 order by expires_at desc limit ?2)`,
      )
      .bind(who.id, MAX_CODES),
  ]);
  return code;
}

/**
 * Trades a code for a key, once: one statement takes the code, so two phones sending the same
 * one at the same moment can't both get in. Null for a code that is wrong, used or too old.
 */
export async function redeemMemberCode(
  db: Db,
  app: string,
  rawCode: string,
  device: string,
): Promise<{ token: string; member: Member } | null> {
  const code = normalize(rawCode);
  if (code.length !== MEMBER_CODE_LENGTH) return null;
  const now = new Date().toISOString();
  const row = await db
    .prepare(
      `delete from telegram_member_codes where code_hash = ? and app = ? and expires_at > ? returning tg_id, name`,
    )
    .bind(await hashToken(code), app, now)
    .first<{ tg_id: string; name: string }>();
  if (!row) return null;
  const token = newToken(TOKEN_PREFIX);
  await db.batch([
    db
      .prepare(
        `insert into telegram_member_tokens (token_hash, tg_id, name, app, device, created_at, last_used_day)
         values (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        await hashToken(token),
        row.tg_id,
        row.name,
        app,
        device.trim().slice(0, 60),
        now,
        now.slice(0, 10),
      ),
    db
      .prepare(
        `delete from telegram_member_tokens where tg_id = ?1 and app = ?2 and token_hash not in
           (select token_hash from telegram_member_tokens where tg_id = ?1 and app = ?2
            order by coalesce(last_used_day, '') desc, created_at desc limit ?3)`,
      )
      .bind(row.tg_id, app, MAX_MEMBER_TOKENS),
  ]);
  return { token, member: { id: row.tg_id, name: row.name } };
}

/** `Authorization: Bearer <key>` → the key, or null. */
export function bearerOf(header: string | undefined | null): string | null {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header?.trim() ?? "");
  return m && m[1]!.startsWith(`${TOKEN_PREFIX}_`) ? m[1]! : null;
}

/** Who a key belongs to; null for one that was never given or was taken back. Never cached. */
export async function memberOfToken(db: Db, app: string, token: string | null): Promise<Member | null> {
  if (!token) return null;
  const hash = await hashToken(token);
  const row = await db
    .prepare(`select tg_id, name, last_used_day from telegram_member_tokens where token_hash = ? and app = ?`)
    .bind(hash, app)
    .first<{ tg_id: string; name: string; last_used_day: string | null }>();
  if (!row) return null;
  const today = new Date().toISOString().slice(0, 10);
  // To the day: one write a day for each phone, not one for each call.
  if (row.last_used_day !== today)
    await db
      .prepare(`update telegram_member_tokens set last_used_day = ? where token_hash = ?`)
      .bind(today, hash)
      .run();
  return { id: row.tg_id, name: row.name };
}

/** Takes back the key it is given (signing out on that phone). */
export async function revokeMemberToken(db: Db, token: string): Promise<void> {
  await db
    .prepare(`delete from telegram_member_tokens where token_hash = ?`)
    .bind(await hashToken(token))
    .run();
}

/** Takes back every key and code of this person; says how many phones were signed out. */
export async function revokeMember(db: Db, tgId: string): Promise<number> {
  if (!digits(tgId)) return 0;
  const [gone] = await db.batch([
    db.prepare(`delete from telegram_member_tokens where tg_id = ?`).bind(tgId),
    db.prepare(`delete from telegram_member_codes where tg_id = ?`).bind(tgId),
  ]);
  return gone?.meta.changes ?? 0;
}

/** This person asked from this group: it is on their list from now on. Once per person and group. */
export async function noteMemberGroup(db: Db, tgId: string, chatId: string): Promise<void> {
  if (!digits(tgId)) return;
  await db
    .prepare(
      `insert into telegram_member_groups (tg_id, chat_id, added_at) values (?, ?, ?) on conflict do nothing`,
    )
    .bind(tgId, chatId, new Date().toISOString())
    .run();
}

/** The linked groups this person asked from, newest first. Who they are there is asked of each group. */
export async function memberGroups(db: Db, tgId: string): Promise<string[]> {
  if (!digits(tgId)) return [];
  const { results } = await db
    .prepare(
      `select g.chat_id from telegram_member_groups g
       where g.tg_id = ? and exists
         (select 1 from telegram_links l where l.chat_id = g.chat_id and l.deleted_at is null)
       order by g.added_at desc limit ?`,
    )
    .bind(tgId, MAX_GROUPS)
    .all<{ chat_id: string }>();
  return results.map((r) => r.chat_id);
}

// A phone trying codes: a few tries a minute from one address, counted here in memory (each
// running copy of the app counts its own, so this slows guessing; the code's length is what
// makes guessing hopeless).
const TRIES_PER_MINUTE = 10;
const tries = new Map<string, { n: number; until: number }>();
export function mayTry(address: string, now = Date.now()): boolean {
  const seen = tries.get(address);
  if (!seen || seen.until <= now) {
    if (tries.size >= 5000) for (const k of [...tries.keys()].slice(0, 1000)) tries.delete(k);
    tries.set(address, { n: 1, until: now + 60_000 });
    return true;
  }
  seen.n++;
  return seen.n <= TRIES_PER_MINUTE;
}
/** TESTS ONLY: forgets the tries counted. */
export const forgetTries = () => tries.clear();
