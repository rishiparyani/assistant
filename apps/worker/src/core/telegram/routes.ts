// The address Telegram calls for every update the bot sees (decision 2026-12-14 "Telegram
// groups for outside assistants"). No session: Telegram proves itself with the secret the
// webhook was registered with. Always answers 200 once the secret is right, so Telegram never
// re-sends an update this app chose to ignore; a real failure answers 500 and is re-sent
// (re-deliveries are harmless: a message is one row by Telegram's id).
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { getSetting, setSetting } from "../settings.ts";
import { resetting } from "../reset/service.ts";
import {
  answerTap,
  botIdOf,
  botUsername,
  fileToken,
  readFileToken,
  readInitData,
  sendMessage,
  setWebhook,
  telegramConfigured,
  webhookSecret,
} from "./client.ts";
import { finishSetup, groupMoved, pollVoted, readSetupParam, redeemCode } from "./service.ts";
import { MEMBER_CODE_MINUTES, newMemberCode, noteMemberGroup, revokeMember } from "./member-keys.ts";
import type { MemberApp } from "../module.ts";
import { hashToken } from "../tokens.ts";
import { PAGE_FONTS } from "./page-fonts.ts";
import { pageHtml } from "./page-html.ts";
import { payHtml } from "./pay-html.ts";
import { linesPdf, listPdf } from "./page-pdf.ts";
import { LINES_SHEET, ListEditSchema, blockViews, type BlockView, type OwnTo } from "./pages.ts";
import { MEDIA_ROOT, mediaKind, mediaName, openMedia } from "./media.ts";
import { isAdmin } from "../admin/service.ts";
import { toAppError } from "../objects/errors.ts";
import {
  BACKDROP_MAX,
  BACKDROP_PUT,
  TELEGRAM_APP_PATH,
  readPageParam,
  telegramGroupOf,
  type Incoming,
  type IncomingMessage,
  type TelegramChat,
  MEDIA_BEST_MOST,
} from "./telegram-object.ts";

export const TELEGRAM_WEBHOOK_PATH = "/api/telegram/webhook";

type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string };
type TgChat = { id: number; type: string; title?: string; is_forum?: boolean };
type TgMessage = {
  message_id: number;
  date: number;
  edit_date?: number;
  chat: TgChat;
  from?: TgUser;
  sender_chat?: { title?: string };
  text?: string;
  caption?: string;
  reply_to_message?: {
    message_id: number;
    from?: TgUser;
    forum_topic_created?: { name?: string };
  };
  /** Telegram's own marks in the words: a mention, a command, a link. */
  entities?: { type: string; offset: number; length: number; user?: TgUser }[];
  caption_entities?: { type: string; offset: number; length: number; user?: TgUser }[];
  poll?: { question?: string };
  /** The topic a message is in (only meaningful with `is_topic_message`). */
  message_thread_id?: number;
  is_topic_message?: boolean;
  forum_topic_created?: { name?: string };
  forum_topic_edited?: { name?: string };
  forum_topic_closed?: unknown;
  forum_topic_reopened?: unknown;
  new_chat_title?: string;
  migrate_to_chat_id?: number;
  [key: string]: unknown;
};
export type TgUpdate = {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  my_chat_member?: { chat: TgChat; new_chat_member?: { status?: string } };
  /** Someone tapped a choice under one of the bot's messages. */
  callback_query?: {
    id: string;
    from: TgUser;
    message?: { message_id: number; chat: TgChat };
    data?: string;
  };
  /** Someone voted in one of the bot's polls (no options: they took the vote back). */
  poll_answer?: { poll_id: string; user?: TgUser; option_ids: number[] };
};

/** What a message without words was, so "a photo" doesn't read as an empty line. */
const KINDS = [
  "photo",
  "video",
  "voice",
  "audio",
  "document",
  "sticker",
  "poll",
  "location",
  "contact",
  "animation",
  "video_note",
];

const personName = (u: TgUser | undefined) =>
  [u?.first_name, u?.last_name].filter(Boolean).join(" ").trim() || u?.username || "";
const nameOf = (m: TgMessage) => personName(m.from) || m.sender_chat?.title || "Someone";

/**
 * Telegram's id for the picture a message carries, if it has one small enough to go behind the
 * top of a page: the largest size of a photo that fits, or a picture sent as a file. Only the
 * id is kept, never the picture.
 */
function pictureOf(m: TgMessage): string | null {
  type Size = { file_id?: unknown; width?: number; height?: number; file_size?: number };
  const ok = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 300;
  const sizes = (Array.isArray(m.photo) ? (m.photo as Size[]) : [])
    .filter((s) => ok(s?.file_id) && (s.file_size ?? 0) <= BACKDROP_MAX)
    .sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0));
  if (sizes[0]) return sizes[0].file_id as string;
  const d = m.document as { file_id?: unknown; mime_type?: string; file_size?: number } | undefined;
  return d &&
    ok(d.file_id) &&
    /^image\/(jpeg|png|webp)$/.test(d.mime_type ?? "") &&
    (d.file_size ?? Infinity) <= BACKDROP_MAX
    ? d.file_id
    : null;
}

/**
 * The photo or video a message carries, as the little that is kept of it: Telegram's id for
 * the file (never the file), what it is, and what Telegram says of its name and size. A photo
 * is its largest size. `group` is Telegram's mark for several sent together.
 */
export function mediaOf(m: TgMessage): string | null {
  type File = { file_id?: unknown; mime_type?: unknown; file_name?: unknown; file_size?: unknown };
  type Size = File & { width?: number; height?: number };
  const ok = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 300;
  const size = (f: File) => (typeof f.file_size === "number" && f.file_size > 0 ? f.file_size : 0);
  const group = typeof m.media_group_id === "string" ? { group: m.media_group_id.slice(0, 40) } : {};
  const photo = (Array.isArray(m.photo) ? (m.photo as Size[]) : [])
    .filter((s) => ok(s?.file_id))
    .sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
  if (photo)
    return JSON.stringify({
      file: photo.file_id,
      kind: "photo",
      mime: "image/jpeg",
      name: `photo-${m.message_id}.jpg`,
      size: size(photo),
      ...group,
    });
  for (const k of ["video", "animation", "video_note", "document"] as const) {
    const f = m[k] as File | undefined;
    if (!f || !ok(f.file_id)) continue;
    const said = typeof f.mime_type === "string" ? f.mime_type.slice(0, 100) : "";
    const mime = said || (k === "document" ? "" : "video/mp4");
    const kind = mediaKind(mime);
    if (!kind) continue;
    return JSON.stringify({
      file: f.file_id,
      kind,
      mime,
      name: mediaName(
        typeof f.file_name === "string" ? f.file_name : "",
        `${kind}-${m.message_id}.${kind === "photo" ? "jpg" : "mp4"}`,
      ),
      size: size(f),
      ...group,
    });
  }
  return null;
}

/** A delivered message reduced to what is kept; null for one with nothing to keep. */
export function toIncoming(m: TgMessage): IncomingMessage | null {
  const kind = typeof m.text === "string" ? "text" : (KINDS.find((k) => m[k] !== undefined) ?? null);
  if (!kind) return null;
  const topic = m.is_topic_message && typeof m.message_thread_id === "number" ? m.message_thread_id : null;
  // In a topic, a message that replies to nothing still "replies" to the notice that made the
  // topic: that is where it is, not what it answers.
  const reply = m.reply_to_message?.message_id ?? null;
  return {
    tgId: m.message_id,
    at: new Date(m.date * 1000).toISOString(),
    fromId: m.from ? String(m.from.id) : null,
    fromName: nameOf(m),
    kind,
    text: m.text ?? m.caption ?? (kind === "poll" ? (m.poll?.question ?? "") : ""),
    replyTo: reply !== null && reply === topic ? null : reply,
    editedAt: m.edit_date ? new Date(m.edit_date * 1000).toISOString() : null,
    topic,
    topicName: topic === null ? null : (m.reply_to_message?.forum_topic_created?.name ?? null),
    picture: pictureOf(m),
    media: mediaOf(m),
  };
}

/**
 * A message that is only a command ("/name", or "/name@bot" as Telegram writes it in groups):
 * the name and the bot it was meant for. Telegram's own form for commands, not a reading of
 * what someone meant.
 */
export function commandOf(text: string | undefined): { name: string; bot: string | null } | null {
  const m = /^\/([a-z][a-z0-9_]{0,31})(?:@(\w+))?\s*$/i.exec(text?.trim() ?? "");
  return m ? { name: m[1]!.toLowerCase(), bot: m[2] ?? null } : null;
}

/** Telegram's notice that a topic was made, renamed, closed or opened again; null for anything else. */
export function toTopicEvent(m: TgMessage): Extract<Incoming, { type: "topic" }> | null {
  const topic = m.message_thread_id;
  if (typeof topic !== "number") return null;
  // Telegram numbers a chat's messages in order, notices included.
  const seq = m.message_id;
  if (m.forum_topic_created) return { type: "topic", topic, seq, name: m.forum_topic_created.name ?? "" };
  if (m.forum_topic_edited)
    return typeof m.forum_topic_edited.name === "string"
      ? { type: "topic", topic, seq, name: m.forum_topic_edited.name }
      : null;
  if (m.forum_topic_closed !== undefined) return { type: "topic", topic, seq, closed: true };
  if (m.forum_topic_reopened !== undefined) return { type: "topic", topic, seq, closed: false };
  return null;
}

const chatOf = (c: TgChat): TelegramChat => ({
  id: String(c.id),
  title: c.title ?? "",
  type: c.type,
  ...(c.type === "supergroup" ? { forum: c.is_forum === true } : {}),
});
const isGroup = (c: TgChat) => c.type === "group" || c.type === "supergroup";

/** "/link CODE" or "/link@botname CODE": the code, or null when it isn't that command. */
export function linkCommand(text: string | undefined): string | null {
  const m = /^\/link(?:@\w+)?(?:\s+(\S+))?\s*$/i.exec(text?.trim() ?? "");
  return m ? (m[1] ?? "") : null;
}

/** "/start PARAM" or "/start@botname PARAM": what a link that adds the bot to a group carried. */
export function startCommand(text: string | undefined): { param: string; bot: string | null } | null {
  const m = /^\/start(?:@(\w+))?\s+(\S{1,64})\s*$/i.exec(text?.trim() ?? "");
  return m ? { param: m[2]!, bot: m[1] ?? null } : null;
}

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Says something in the group; a failure to say it never fails the update. */
async function say(env: Env, chatId: string, text: string) {
  try {
    await sendMessage(env, chatId, text);
  } catch {
    // Already counted by the client (status only).
  }
}

/**
 * Tells the group, in the group, that it was linked and its messages are kept from here on
 * (the decision's promise to everyone there). The object remembers who it still has to be said
 * for, so a message that could not be sent is tried again with the next thing said in the
 * group, and nothing said is kept until it went through.
 */
async function tellGroup(env: Env, chat: TelegramChat): Promise<"told" | "nothing" | "failed"> {
  const group = telegramGroupOf(env, chat.id);
  const waiting = await group.unannounced();
  if (!waiting.length) return "nothing";
  for (const userId of waiting) {
    const person = await env.DB.prepare(`select name from "user" where id = ?`)
      .bind(userId)
      .first<{ name: string }>();
    const name = person?.name ?? "someone";
    try {
      await sendMessage(
        env,
        chat.id,
        `Linked to ${name}'s Gigspree. From now on, messages here are kept so ${name}'s assistant can read them and post here. Remove this bot from the group to stop.`,
      );
    } catch {
      return "failed";
    }
    await group.announced(userId);
  }
  return "told";
}

/**
 * A tap on a choice: counted in the group's object, the person told, and the buttons drawn
 * again with the new counts (the object does the drawing, and keeps at it if Telegram can't
 * be reached). `seq` is the number of Telegram's delivery: taps count in that order.
 */
/**
 * Whether a message addresses the bot, by Telegram's own marks: a mention of its @name, or a
 * reply to something it said. Never a reading of the words.
 */
export function addressesBot(m: TgMessage, bot: string): boolean {
  if (!bot) return false;
  if (m.reply_to_message?.from?.username?.toLowerCase() === bot) return true;
  const words = m.text ?? m.caption ?? "";
  return [...(m.entities ?? []), ...(m.caption_entities ?? [])].some(
    (e) =>
      (e.type === "mention" && words.slice(e.offset, e.offset + e.length).toLowerCase() === `@${bot}`) ||
      (e.type === "text_mention" && e.user?.username?.toLowerCase() === bot),
  );
}

/** "/persona name" (or "/persona" alone): the name after it. Telegram's form for a command, like "/link". */
export function personaCommand(text: string | undefined): { name: string; bot: string | null } | null {
  const m = /^\/persona(?:@(\w+))?(?:\s+(.{1,40}))?\s*$/i.exec(text?.trim() ?? "");
  return m ? { name: (m[2] ?? "").trim(), bot: m[1] ?? null } : null;
}

const ourName = (env: Env) =>
  botUsername(env)
    .then((n) => n.toLowerCase())
    .catch(() => "");

const APPROVAL = /^a:(-?\d{1,20}):([0-9A-HJKMNP-TV-Z]{26}):([yn])$/;

async function tapped(env: Env, tap: NonNullable<TgUpdate["callback_query"]>, seq: number): Promise<void> {
  const m = tap.message;
  // Approve or Decline under the bot's private message about a request to delete: the group
  // it is about is named in the button, and that group decides whether this tap counts.
  const ask = m?.chat.type === "private" && typeof tap.data === "string" ? APPROVAL.exec(tap.data) : null;
  if (ask) {
    const done = await telegramGroupOf(env, ask[1]!).deleteTap(String(tap.from.id), ask[2]!, ask[3] === "y");
    return answerTap(env, tap.id, done.toast);
  }
  if (!m || !isGroup(m.chat) || typeof tap.data !== "string") return answerTap(env, tap.id, "");
  const group = telegramGroupOf(env, String(m.chat.id));
  // A button of a guided form: the person is told, then the form carries on.
  if (tap.data.startsWith("f:")) {
    const step = await group.formTap(
      chatOf(m.chat),
      m.message_id,
      { id: String(tap.from.id), name: personName(tap.from) || "Someone" },
      tap.data,
    );
    await answerTap(env, tap.id, step.toast);
    if (step.run) await group.formContinue(step.run);
    return;
  }
  // A voice picked from the list "/persona" posted.
  if (tap.data.startsWith("v:")) {
    const picked = await group.voiceTap(
      chatOf(m.chat),
      m.message_id,
      String(tap.from.id),
      tap.data,
      tap.id,
      seq,
    );
    await answerTap(env, tap.id, picked.toast);
    if (picked.redraw) await group.redrawVoices(m.message_id);
    return;
  }
  const done = await group.tap(
    chatOf(m.chat),
    m.message_id,
    { id: String(tap.from.id), name: personName(tap.from) || "Someone" },
    tap.data,
    tap.id,
    seq,
  );
  await answerTap(env, tap.id, done.toast);
  if (done.changed) await group.redraw(m.message_id);
}

/**
 * "/name" or "/name word" (with "@bot" as Telegram writes it in groups) when the name is a
 * phone app's command (`memberApp` of a module): which app, and the word after it.
 */
function memberCommand(
  text: string | undefined,
  apps: readonly MemberApp[],
): { app: MemberApp; bot: string | null; word: string | null } | null {
  const m = /^\/([a-z][a-z0-9_]{0,31})(?:@(\w+))?(?:\s+([a-z]{1,16}))?\s*$/i.exec(text?.trim() ?? "");
  const app = m ? apps.find((a) => a.command === m[1]!.toLowerCase()) : undefined;
  return m && app ? { app, bot: m[2] ?? null, word: m[3]?.toLowerCase() ?? null } : null;
}

/**
 * Someone asked the bot to sign them in to a phone app (decision "A member's own key"). The
 * answer goes to them alone, never into the group: it carries a code. False when the bot
 * can't write to them (Telegram lets a bot write only to people who started a chat with it).
 */
async function sendMemberCode(env: Env, app: MemberApp, from: TgUser): Promise<boolean> {
  const who = { id: String(from.id), name: personName(from) || "Someone" };
  const code = await newMemberCode(env.DB, app.id, who);
  if (!code) return false;
  try {
    await sendMessage(
      env,
      who.id,
      `Sign in to ${app.name} on this phone. The button works once, for ${MEMBER_CODE_MINUTES} minutes. Don't pass it on: it signs in as you. To sign out everywhere, send me /${app.command} revoke`,
      null,
      null,
      [[{ text: `Open ${app.name}`, url: `${env.BASE_URL}${app.page}?c=${code}` }]],
    );
    return true;
  } catch {
    // The code can't reach them: it is of no use to anyone.
    await env.DB.prepare(`delete from telegram_member_codes where code_hash = ?`)
      .bind(await hashToken(code))
      .run();
    return false;
  }
}

async function handle(env: Env, update: TgUpdate, apps: readonly MemberApp[] = []): Promise<void> {
  if (update.callback_query) return tapped(env, update.callback_query, update.update_id);
  if (update.poll_answer) {
    const a = update.poll_answer;
    // A vote cast as a channel has no person to name.
    if (a.user)
      await pollVoted(
        env,
        a.poll_id,
        { id: String(a.user.id), name: personName(a.user) || "Someone" },
        Array.isArray(a.option_ids) ? a.option_ids : [],
        update.update_id,
      );
    return;
  }
  const membership = update.my_chat_member;
  if (membership) {
    if (!isGroup(membership.chat)) return;
    const status = membership.new_chat_member?.status;
    const ev: Incoming | null =
      status === "left" || status === "kicked"
        ? { type: "left" }
        : status === "member" || status === "administrator"
          ? { type: "joined" }
          : null;
    if (ev) await telegramGroupOf(env, String(membership.chat.id)).receive(chatOf(membership.chat), ev);
    return;
  }
  const edited = !!update.edited_message;
  const m = update.message ?? update.edited_message;
  if (!m) return;
  if (m.chat.type === "private") {
    // The owner's chat for alerts (decision 2026-09-28) was found by asking Telegram for the
    // bot's recent messages, which Telegram refuses once a webhook is set: found here instead,
    // the same way (the first private message, only while none is saved).
    if (!(await getSetting(env.DB, "telegram_chat_id")))
      await setSetting(env.DB, "telegram_chat_id", String(m.chat.id));
    const asked = edited ? null : memberCommand(m.text, apps);
    if (asked && m.from && !m.from.is_bot) {
      if (asked.word === "revoke") {
        const n = await revokeMember(env.DB, String(m.from.id));
        await say(
          env,
          String(m.chat.id),
          n
            ? `Done: signed out of ${asked.app.name} on ${n === 1 ? "1 phone" : `${n} phones`}.`
            : `You weren't signed in to ${asked.app.name} anywhere.`,
        );
      } else if (asked.word === null) await sendMemberCode(env, asked.app, m.from);
    }
    return;
  }
  if (!isGroup(m.chat)) return;
  const chat = chatOf(m.chat);
  // The bot was added with a setup link: Telegram sends "/start" with what the link carried.
  const start = edited ? null : startCommand(m.text);
  const setup =
    start && (!start.bot || start.bot.toLowerCase() === (await ourName(env)))
      ? readSetupParam(start.param)
      : null;
  if (setup) {
    // Never kept: it carries a code.
    const linked = await redeemCode(env, setup.code, chat, m.from ? String(m.from.id) : null, true);
    if (!linked) {
      await say(env, chat.id, "That link has run out or was already used. Ask for a new one.");
      return;
    }
    await tellGroup(env, chat);
    await finishSetup(env, linked, chat, setup);
    return;
  }
  const code = edited ? null : linkCommand(m.text);
  if (code !== null) {
    // Never kept: it carries a code. The bot says what happened, so everyone in the group
    // knows its messages are kept from here on.
    const linked = code ? await redeemCode(env, code, chat, m.from ? String(m.from.id) : null) : null;
    if (!linked) {
      await say(
        env,
        chat.id,
        "That code isn't right or has run out. Ask for a new one and send /link with it within ten minutes.",
      );
      return;
    }
    if ((await tellGroup(env, chat)) === "nothing")
      await say(env, chat.id, `This group is already linked to ${linked.name}'s Gigspree.`);
    return;
  }
  if (typeof m.migrate_to_chat_id === "number") {
    await groupMoved(env, chat.id, { ...chat, id: String(m.migrate_to_chat_id), type: "supergroup" });
    return;
  }
  const group = telegramGroupOf(env, chat.id);
  const asked = edited ? null : memberCommand(m.text, apps);
  if (
    asked &&
    asked.word === null &&
    m.from &&
    !m.from.is_bot &&
    (!asked.bot || asked.bot.toLowerCase() === (await ourName(env)))
  ) {
    // Only for someone Telegram says is in a group that is linked; anyone else hears nothing.
    const role = await group.roleOf(String(m.from.id)).catch(() => null);
    if (role === null) return;
    // The group is on their list from now on (Telegram gives a bot no list of a person's groups).
    await noteMemberGroup(env.DB, String(m.from.id), chat.id);
    const topic = m.is_topic_message && typeof m.message_thread_id === "number" ? m.message_thread_id : null;
    const sent = await sendMemberCode(env, asked.app, m.from);
    const bot = await ourName(env);
    await sendMessage(
      env,
      chat.id,
      sent
        ? `${personName(m.from) || "Done"}: I sent you a private message to sign in to ${asked.app.name}.`
        : `${personName(m.from) || "Sorry"}: I can't write to you yet. Open a chat with me${bot ? ` (@${bot})` : ""}, press Start, then send /${asked.app.command} again.`,
      m.message_id,
      topic,
    ).catch(() => undefined);
    return;
  }
  if (typeof m.new_chat_title === "string") {
    await group.receive(chat, { type: "title", title: m.new_chat_title });
    return;
  }
  const topic = edited ? null : toTopicEvent(m);
  if (topic) {
    await group.receive(chat, topic);
    return;
  }
  const incoming = toIncoming(m);
  if (!incoming) return;
  const command = edited ? null : commandOf(m.text);
  // A command written for another bot is not ours.
  const voice = edited ? null : personaCommand(m.text);
  if (voice && (!voice.bot || voice.bot.toLowerCase() === (await ourName(env))))
    incoming.persona = voice.name;
  else if (command && (!command.bot || command.bot.toLowerCase() === (await ourName(env))))
    incoming.command = command.name;
  // Only a message that mentions someone or replies to someone can be addressing the bot.
  const marked =
    !edited &&
    (m.reply_to_message?.from?.username ||
      [...(m.entities ?? []), ...(m.caption_entities ?? [])].some((e) => e.type.endsWith("mention")));
  if (marked && addressesBot(m, await ourName(env))) incoming.addressed = true;
  const ev: Incoming = { type: "message", message: incoming };
  if ((await group.receive(chat, ev)) !== "untold") return;
  if ((await tellGroup(env, chat)) === "told") await group.receive(chat, ev);
}

export const telegramRoutes = new Hono<AppEnv>()
  .post(TELEGRAM_WEBHOOK_PATH, async (c) => {
    const secret = await webhookSecret(c.env);
    const given = c.req.header("x-telegram-bot-api-secret-token") ?? "";
    // Not Telegram (or the bot isn't set up): nothing here, like any unknown address.
    if (!secret || !sameSecret(secret, given))
      return c.json(
        { error: { code: "not_found", message: "No route for POST " + TELEGRAM_WEBHOOK_PATH } },
        404,
      );
    let update: TgUpdate;
    try {
      update = (await c.req.json()) as TgUpdate;
    } catch {
      return c.json({ ok: true });
    }
    if (!update || typeof update !== "object") return c.json({ ok: true });
    await handle(c.env, update, c.get("memberApps"));
    return c.json({ ok: true });
  })
  // The page Telegram opens inside itself (the bot's "Mini App"): one small document for
  // every page link. It holds nothing; it asks below for the page its link names.
  .get(TELEGRAM_APP_PATH, (c) => {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    return c.html(pageHtml(nonce), 200, {
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}' https://telegram.org`,
        `style-src 'nonce-${nonce}'`,
        // Its own address, and Google's upload address a photo or video is sent to (media.ts).
        "connect-src 'self' https://www.googleapis.com",
        "media-src 'self'",
        "font-src 'self'",
        // A page's picture (its header block): any https address, never a script.
        // And the picture behind the top kept here, which the page asks for and holds as a blob.
        "img-src 'self' https: blob:",
        "base-uri 'none'",
        "form-action 'none'",
        // Telegram's own web clients show it in a frame.
        "frame-ancestors https://web.telegram.org https://*.telegram.org",
      ].join("; "),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
  })
  // What a page says, for the person who opened it inside Telegram. No session: Telegram's
  // signature over the init data says who they are and which link they opened; the group's
  // object decides whether they may read it. Every "no" is the same 404.
  // The page a "Pay" button opens in the phone's browser (pay-html.ts): the same for everyone,
  // it reads who and how much from its own address and asks nothing of the app.
  .get(`${TELEGRAM_APP_PATH}/pay`, (c) => {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    return c.html(payHtml(nonce), 200, {
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        `style-src 'nonce-${nonce}'`,
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
  })
  // The page's letters, from here and nowhere else. They never change under a name.
  .get(`${TELEGRAM_APP_PATH}/font/:name`, (c) => {
    const font = PAGE_FONTS[c.req.param("name").replace(/\.woff2$/, "")];
    if (!font) return c.notFound();
    const bytes = Uint8Array.from(atob(font), (ch) => ch.charCodeAt(0));
    return c.body(bytes, 200, {
      "content-type": "font/woff2",
      "cache-control": "public, max-age=31536000, immutable",
    });
  })
  .post(`${TELEGRAM_APP_PATH}/page`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let raw: unknown;
    let other: unknown;
    try {
      const body = (await c.req.json()) as { init_data?: unknown; page?: unknown } | null;
      raw = body?.init_data;
      other = body?.page;
    } catch {
      return none();
    }
    const who = typeof raw === "string" ? await readInitData(c.env, raw) : null;
    const where = pageAsked(who?.startParam ?? null, other);
    if (!who || !where) return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).viewPage(where.pageId, who.userId);
    } catch {
      // Telegram couldn't be asked who is in the group: not a "no", so the page says try again.
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone answers, from the page, a post with choices under it: the same answer a tap on
  // those buttons in the chat gives. The same proof and check as reading the page.
  .post(`${TELEGRAM_APP_PATH}/pick`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: {
      init_data?: unknown;
      page?: unknown;
      message?: unknown;
      choice?: unknown;
      seq?: unknown;
    } | null;
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { message, choice, seq } = body ?? {};
    if (
      !who ||
      !where ||
      typeof message !== "string" ||
      !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(message) ||
      !(
        choice === null ||
        (typeof choice === "number" && Number.isInteger(choice) && choice >= 0 && choice < 100)
      ) ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < 0
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).pagePick(
        where.pageId,
        { tgId: who.userId, name: who.name },
        { message, choice, seq },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone writes their own lines in a block where each person has theirs. The same proof and
  // the same check as reading the page; the answer is the page as it now stands.
  .post(`${TELEGRAM_APP_PATH}/own`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: {
      init_data?: unknown;
      page?: unknown;
      block?: unknown;
      role?: unknown;
      items?: unknown;
      seq?: unknown;
      to?: unknown;
    } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { block, role, items, seq } = body ?? {};
    if (
      !who ||
      !where ||
      typeof block !== "string" ||
      typeof role !== "string" ||
      !Array.isArray(items) ||
      items.length > 200 ||
      !items.every((i): i is string => typeof i === "string" && i.length <= 1000) ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      block.length > 200 ||
      role.length > 200
    )
      return none();
    const to = ownTo(body?.to);
    if (to === null) return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).ownPage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        { block, role, items, seq, ...(to ? { to } : {}) },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone adds to a page's money, takes an entry back, says who shares it, or has it posted in
  // the chat (`moneyPage`). The same proof and check as reading the page; the answer is the
  // page as it now stands.
  .post(`${TELEGRAM_APP_PATH}/money`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: Record<string, unknown> | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
    const { block, id, was, undo, say } = body ?? {};
    const d = body?.details as Record<string, unknown> | null | undefined;
    const a = body?.add as Record<string, unknown> | null | undefined;
    const people = body?.people as unknown;
    if (
      !who ||
      !where ||
      !short(block, 200) ||
      !short(id, 40) ||
      (was !== undefined && !short(was, 40)) ||
      (undo !== undefined && !short(undo, 40)) ||
      (say !== undefined && say !== true) ||
      (d != null && (typeof d !== "object" || !short(d.upi, 400) || !short(d.bank, 2000))) ||
      (a != null &&
        (typeof a !== "object" ||
          (a.kind !== "in" && a.kind !== "out" && a.kind !== "pay") ||
          !short(a.what, 300) ||
          typeof a.paise !== "number" ||
          !short(a.who, 300) ||
          (a.to !== undefined && !short(a.to, 300)) ||
          (a.rough !== undefined && typeof a.rough !== "boolean") ||
          (a.each !== undefined && typeof a.each !== "boolean") ||
          (a.max_paise !== undefined && typeof a.max_paise !== "number"))) ||
      (people !== undefined &&
        (!Array.isArray(people) ||
          people.length > 100 ||
          !people.every(
            (p: unknown) =>
              typeof p === "object" &&
              p !== null &&
              short((p as Record<string, unknown>).name, 300) &&
              ["parts", "fixed_paise"].every((k) => {
                const v = (p as Record<string, unknown>)[k];
                return v === undefined || typeof v === "number";
              }),
          )))
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).moneyPage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        {
          block,
          id,
          ...(a != null
            ? {
                add: {
                  kind: a.kind as "in" | "out" | "pay",
                  what: a.what as string,
                  paise: a.paise as number,
                  who: a.who as string,
                  ...(a.to !== undefined ? { to: a.to as string } : {}),
                  ...(a.rough === true ? { rough: true } : {}),
                  ...(a.each === true ? { each: true } : {}),
                  ...(typeof a.max_paise === "number" ? { max_paise: a.max_paise } : {}),
                },
              }
            : {}),
          ...(was !== undefined ? { was } : {}),
          ...(undo !== undefined ? { undo } : {}),
          ...(people !== undefined
            ? {
                people: (people as { name: string; parts?: number; fixed_paise?: number }[]).map((p) => ({
                  name: p.name,
                  ...(p.fixed_paise !== undefined ? { fixed_paise: p.fixed_paise } : {}),
                  ...(p.parts !== undefined ? { parts: p.parts } : {}),
                })),
              }
            : {}),
          ...(say ? { say: true } : {}),
          ...(d != null ? { details: { upi: d.upi as string, bank: d.bank as string } } : {}),
        },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // How the person someone owes likes to be paid (`payTo`): only for the one the page tells to
  // send them something. Every "no" is the same 404.
  .post(`${TELEGRAM_APP_PATH}/money/pay`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: Record<string, unknown> | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { block, to } = body ?? {};
    if (!who || !where || typeof block !== "string" || block.length > 200) return none();
    if (typeof to !== "string" || to.length > 300) return none();
    const pay = await telegramGroupOf(c.env, where.key).payTo(
      where.pageId,
      { tgId: who.userId, name: who.name },
      { block, to },
    );
    return pay ? c.json({ pay }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone adds a thing to a list of things to do on the page, or takes off one that was added
  // there. The same proof and check as reading the page; the answer is the page as it now stands.
  .post(`${TELEGRAM_APP_PATH}/todo`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: {
      init_data?: unknown;
      page?: unknown;
      block?: unknown;
      text?: unknown;
      on?: unknown;
      seq?: unknown;
    } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { block, text, on, seq } = body ?? {};
    if (
      !who ||
      !where ||
      typeof block !== "string" ||
      typeof text !== "string" ||
      typeof on !== "boolean" ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      block.length > 200 ||
      text.length > 1000
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).todoPage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        { block, text, on, seq },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone changes a thing on a list of things to do kept for the page: its words, who it is
  // for, the day it is due, or its place. The same proof and check as reading the page.
  .post(`${TELEGRAM_APP_PATH}/todo/set`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: Record<string, unknown> | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { block, text, seq, to, due, move } = body ?? {};
    const whom = body?.for;
    const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
    if (
      !who ||
      !where ||
      !short(block, 200) ||
      !short(text, 1000) ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      (to !== undefined && !short(to, 1000)) ||
      (whom !== undefined && whom !== null && !short(whom, 40)) ||
      (due !== undefined && due !== null && !short(due, 10)) ||
      (move !== undefined && move !== 1 && move !== -1)
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).todoSet(
        where.pageId,
        { tgId: who.userId, name: who.name },
        {
          block,
          text,
          seq,
          ...(to !== undefined ? { to } : {}),
          ...(whom !== undefined ? { for: whom } : {}),
          ...(due !== undefined ? { due } : {}),
          ...(move !== undefined ? { move } : {}),
        },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone changes a plain line of the page (`was` and `now`), adds one (`now`) or takes one
  // off (`was`). The same proof and check as reading the page.
  .post(`${TELEGRAM_APP_PATH}/line`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: Record<string, unknown> | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
    const { block, was, now, n, key } = body ?? {};
    if (
      !who ||
      !where ||
      !short(block, 200) ||
      (n !== undefined && !(typeof n === "number" && Number.isInteger(n) && n >= 0 && n < 100)) ||
      (key !== undefined && !short(key, 40)) ||
      (was !== undefined && !short(was, 2000)) ||
      (now !== undefined && !short(now, 2000)) ||
      (was === undefined && now === undefined)
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).linePage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        {
          block,
          ...(n !== undefined ? { n: n as number } : {}),
          ...(key !== undefined ? { key } : {}),
          ...(was !== undefined ? { was } : {}),
          ...(now !== undefined ? { now } : {}),
        },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone adds a dated thing to a block of them on the page (`add`), or takes off one that
  // was added there. The same proof and check as reading the page; `id` is the thing's own,
  // given by the phone, so one sent again is the same thing.
  .post(`${TELEGRAM_APP_PATH}/event`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: Record<string, unknown> | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
    const { block, id, key } = body ?? {};
    // A thing added (`add`) or changed (`set`), in the same shape; `was`: how one the page was written with stood.
    const a = (body?.add ?? body?.set) as Record<string, unknown> | null | undefined;
    const w = body?.was as Record<string, unknown> | null | undefined;
    if (
      !who ||
      !where ||
      !short(block, 200) ||
      !short(id, 40) ||
      (key !== undefined && !short(key, 40)) ||
      (a != null &&
        (typeof a !== "object" ||
          !short(a.title, 300) ||
          !short(a.at, 40) ||
          (a.minutes !== undefined && typeof a.minutes !== "number") ||
          (a.place !== undefined && !short(a.place, 300)) ||
          (a.ask !== undefined && typeof a.ask !== "boolean"))) ||
      (w != null && (typeof w !== "object" || !short(w.title, 300) || !short(w.at, 40)))
    )
      return none();
    const thing = {
      title: a?.title as string,
      at: a?.at as string,
      ...(a?.minutes !== undefined ? { minutes: a.minutes as number } : {}),
      ...(a?.place !== undefined ? { place: a.place as string } : {}),
    };
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).eventPage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        {
          block,
          id,
          ...(key !== undefined ? { key } : {}),
          ...(w != null ? { was: { title: w.title as string, at: w.at as string } } : {}),
          ...(a == null
            ? {}
            : body?.add != null
              ? { add: { ...thing, ...(a.ask !== undefined ? { ask: a.ask as boolean } : {}) } }
              : { set: thing }),
        },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone adds a place the group knows by a name of its own, or takes one off. The same proof
  // and check as reading the page; the answer is the page as it now stands.
  .post(`${TELEGRAM_APP_PATH}/place`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: Record<string, unknown> | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
    const id = body?.id;
    const p = body?.set as Record<string, unknown> | null | undefined;
    if (
      !who ||
      !where ||
      !short(id, 40) ||
      (p != null &&
        (typeof p !== "object" ||
          !Array.isArray(p.names) ||
          p.names.length > 20 ||
          !p.names.every((n) => short(n, 300)) ||
          (p.name !== undefined && !short(p.name, 600)) ||
          (p.address !== undefined && !short(p.address, 1000)) ||
          (p.url !== undefined && !short(p.url, 2000))))
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).placePage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        {
          id,
          ...(p != null
            ? {
                set: {
                  names: p.names as string[],
                  ...(p.name !== undefined ? { name: p.name as string } : {}),
                  ...(p.address !== undefined ? { address: p.address as string } : {}),
                  ...(p.url !== undefined ? { url: p.url as string } : {}),
                },
              }
            : {}),
        },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // The group's linker chooses a picture from their phone to go behind the top of the page, or
  // (with no `data`) takes it away. The same proof and check as reading the page; the group's
  // object decides whether they are the linker. The answer is the page as it now stands.
  .post(`${TELEGRAM_APP_PATH}/backdrop`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown; data?: unknown; seq?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { data, seq } = body ?? {};
    if (
      !who ||
      !where ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      (data !== null && (typeof data !== "string" || !data || data.length > BACKDROP_MAX * 1.4))
    )
      return none();
    let bytes: ArrayBuffer | null = null;
    if (data !== null) {
      try {
        bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)).buffer as ArrayBuffer;
      } catch {
        return none();
      }
    }
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).backdropPage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        { bytes, seq },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // That picture's bytes, for someone who may read the page: asked for with the same proof, so
  // it has no address of its own to pass on.
  .post(`${TELEGRAM_APP_PATH}/backdrop/file`, async (c) => {
    let body: { init_data?: unknown; page?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return c.notFound();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    if (!who || !where) return c.notFound();
    let file;
    try {
      file = await telegramGroupOf(c.env, where.key).backdropOf(where.pageId, who.userId);
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    if (!file) return c.notFound();
    return c.body(file.bytes, 200, {
      "content-type": file.mime,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
  })
  // The picture's bytes sent from outside Telegram, to an address the group's object signed for
  // one person and one page for a few minutes (telegram_page_backdrop). The signature is read
  // before any object is asked; the object checks again that the group is still theirs.
  .on(["PUT", "POST"], `${TELEGRAM_APP_PATH}/backdrop/put/:token`, async (c) => {
    const no = (status: 400 | 404 | 413, message: string) =>
      c.json({ error: { code: status === 404 ? "not_found" : "validation_failed", message } }, status);
    const what = await readFileToken(c.env, c.req.param("token"));
    if (!what || !what.block.startsWith(`${BACKDROP_PUT}:`))
      return no(404, "This address no longer works. Ask for a new one.");
    const heavy = `That picture is too heavy. At most ${BACKDROP_MAX / 1000} KB: make it smaller first.`;
    if (Number(c.req.header("content-length") ?? "0") > BACKDROP_MAX) return no(413, heavy);
    const bytes = await c.req.arrayBuffer();
    if (!bytes.byteLength) return no(400, "Send the picture's bytes as the body.");
    if (bytes.byteLength > BACKDROP_MAX) return no(413, heavy);
    try {
      const out = await telegramGroupOf(c.env, what.key).setBackdrop(
        { userId: what.who, source: "mcp" },
        what.page,
        bytes,
        // The address is its own key: the same bytes sent again get the first answer and change
        // nothing (not even over something newer); other bytes are refused.
        `backdrop-put:${c.req.param("token").split(".")[1]}`,
      );
      return c.json({ kept: true, ...out }, 200, { "cache-control": "no-store" });
    } catch (err) {
      const known = toAppError(err);
      if (!known) throw err;
      if ((known.details as { reason?: string } | undefined)?.reason === "idempotency_key_reused")
        return c.json(
          {
            error: {
              code: "conflict",
              message: "This address has already taken a picture. Ask for a new one.",
            },
          },
          409,
        );
      return c.json(known.toJSON(), known.status);
    }
  })
  // Someone marks something on the page they have open (a pick, a tick). The same proof and
  // the same check as reading it; the answer is the page as it now stands.
  .post(`${TELEGRAM_APP_PATH}/mark`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: {
      init_data?: unknown;
      page?: unknown;
      block?: unknown;
      item?: unknown;
      on?: unknown;
      seq?: unknown;
    } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { block, item, on, seq } = body ?? {};
    if (
      !who ||
      !where ||
      typeof block !== "string" ||
      typeof item !== "string" ||
      typeof on !== "boolean" ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      block.length > 200 ||
      item.length > 300
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).markPage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        { block, item, on, seq },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Someone changes a list on the page they have open. The same proof and check as reading
  // it, and the object checks their right to change it; the answer is the page as it now stands.
  .post(`${TELEGRAM_APP_PATH}/edit`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown; block?: unknown; key?: unknown; edit?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const edit = ListEditSchema.safeParse(body?.edit);
    const { block, key } = body ?? {};
    if (!who || !where || typeof block !== "string" || block.length > 200) return none();
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) return none();
    if (!edit.success)
      return c.json(
        { error: { code: "validation_failed", message: "That can't be saved as written." } },
        400,
      );
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).editPage(
        where.pageId,
        { tgId: who.userId, name: who.name },
        { block, key, edit: edit.data },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    if (page === "full")
      return c.json({ error: { code: "rate_limited", message: "That's enough changes for one day." } }, 429);
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Photos and videos on a page (media.ts). Adding one is three steps: the page asks here
  // where to send it (the same proof and check as any change), sends the file itself straight
  // to Drive, then says it is there, and Drive is asked whether that is so.
  .post(`${TELEGRAM_APP_PATH}/media/start`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown; block?: unknown; name?: unknown; mime?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { block, name, mime } = body ?? {};
    if (!who || !where || typeof block !== "string" || block.length > 200) return none();
    if (typeof name !== "string" || typeof mime !== "string" || mime.length > 100 || !mediaKind(mime))
      return c.json(
        { error: { code: "validation_failed", message: "Only photos and videos can be added here." } },
        400,
      );
    const off = () =>
      c.json(
        { error: { code: "conflict", message: "Photos and videos aren't set up for this group yet." } },
        409,
      );
    const group = telegramGroupOf(c.env, where.key);
    try {
      const drive = await openMedia(c.env);
      if (!drive) return off();
      const kind = mediaKind(mime)!;
      const started = await group.mediaStart(
        where.pageId,
        { tgId: who.userId, name: who.name },
        { block, name: mediaName(name, kind === "photo" ? "Photo" : "Video"), mime },
      );
      if (!started) return none();
      // The Drive is the app team's own: only a group linked to one of their accounts may fill it.
      let theirs = false;
      for (const u of started.users) {
        const row = await c.env.DB.prepare(`select email from user where id = ?`).bind(u).first<{
          email: string;
        }>();
        if (row && (await isAdmin(c.env, row.email))) theirs = true;
      }
      if (!theirs) return off();
      let folder = started.folder;
      if (!folder) {
        const root = await drive.folder(MEDIA_ROOT, null);
        const of = await drive.folder(mediaName(started.group, "Group"), root);
        folder = await drive.folder(`${mediaName(started.page, "Page")} (${where.pageId.slice(-6)})`, of);
        // The page's one folder, whoever made it first: a file anywhere else would not be kept.
        folder = await group.mediaFolder(where.pageId, folder);
        if (!folder) return none();
      }
      const url = await drive.startUpload({
        folderId: folder,
        name: mediaName(name, kind === "photo" ? "Photo" : "Video"),
        mime,
        origin: new URL(c.env.BASE_URL).origin,
      });
      return c.json({ id: started.id, url }, 200, { "cache-control": "no-store" });
    } catch {
      return c.json(
        { error: { code: "unavailable", message: "That couldn't be started just now. Try again." } },
        503,
      );
    }
  })
  .post(`${TELEGRAM_APP_PATH}/media/done`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown; id?: unknown; file?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const { id, file } = body ?? {};
    if (!who || !where || typeof id !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return none();
    if (typeof file !== "string" || !/^[A-Za-z0-9_-]{5,200}$/.test(file)) return none();
    let page;
    try {
      const drive = await openMedia(c.env);
      // What the phone says is only which file to look at: Drive says what it is and where.
      const found = drive ? await drive.stat(file) : null;
      if (!found) return none();
      page = await telegramGroupOf(c.env, where.key).mediaDone(
        where.pageId,
        { tgId: who.userId, name: who.name },
        id,
        { id: found.id, mime: found.mime, size: found.size, parents: found.parents, trashed: found.trashed },
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "That couldn't be checked. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  // Some of a page's photos and videos marked as its best, or the mark taken off.
  .post(`${TELEGRAM_APP_PATH}/media/best`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown; ids?: unknown; on?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const ids = body?.ids;
    if (
      !who ||
      !where ||
      typeof body?.on !== "boolean" ||
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > MEDIA_BEST_MOST ||
      !ids.every((id) => typeof id === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(id))
    )
      return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).mediaBest(
        where.pageId,
        { tgId: who.userId, name: who.name },
        ids as string[],
        body.on,
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    return page ? c.json({ page }, 200, { "cache-control": "no-store" }) : none();
  })
  .post(`${TELEGRAM_APP_PATH}/media/remove`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown; id?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const id = body?.id;
    if (!who || !where || typeof id !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return none();
    let went;
    try {
      went = await telegramGroupOf(c.env, where.key).mediaRemove(
        where.pageId,
        { tgId: who.userId, name: who.name },
        id,
      );
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    if (!went) return none();
    // Off the page already; into Drive's bin when Drive answers (it stays in Drive otherwise).
    if (went.drive) {
      const drive = went.drive;
      c.executionCtx.waitUntil(
        openMedia(c.env)
          .then((d) => d?.trash(drive))
          .catch(() => undefined),
      );
    }
    return c.json({ page: went.page }, 200, { "cache-control": "no-store" });
  })
  // A picture or a film can't carry proof of who asks, so the page first asks here, with the
  // same proof and check as reading, for a key that shows this page's files for an hour.
  .post(`${TELEGRAM_APP_PATH}/media/key`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    if (!who || !where) return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).viewPage(where.pageId, who.userId);
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    if (!page?.blocks.some((b) => b.type === "media")) return none();
    const key = await fileToken(
      c.env,
      { key: where.key, page: where.pageId, block: MEDIA_KEY, who: who.userId },
      Date.now(),
      MEDIA_KEY_S,
    );
    if (!key) return none();
    return c.json({ key, for_s: MEDIA_KEY_S }, 200, { "cache-control": "no-store" });
  })
  .get(`${TELEGRAM_APP_PATH}/media/file/:key/:id`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This isn't available." } }, 404);
    const what = await readFileToken(c.env, c.req.param("key"));
    const id = c.req.param("id");
    if (!what || what.block !== MEDIA_KEY || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return none();
    try {
      const file = await telegramGroupOf(c.env, what.key).mediaFile(what.page, id);
      const drive = file ? await openMedia(c.env) : null;
      if (!file || !drive) return none();
      const small = c.req.query("small") === "1";
      const got =
        (small ? await drive.thumb(file.drive) : null) ??
        // No small picture of a film: the page draws its own tile, never the whole film.
        (small && file.mime.startsWith("video/")
          ? null
          : await drive.read(file.drive, c.req.header("range") ?? null));
      if (!got || (got.status !== 200 && got.status !== 206)) return none();
      const headers = new Headers({
        "content-type": small ? (got.headers.get("content-type") ?? "image/jpeg") : file.mime,
        // The person's own phone may keep it a while; nothing between it and here may.
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "content-disposition": "inline",
        "accept-ranges": "bytes",
      });
      for (const h of ["content-length", "content-range"]) {
        const v = got.headers.get(h);
        if (v) headers.set(h, v);
      }
      // Passed on as it comes: never held whole, never kept, never logged.
      return new Response(got.body, { status: got.status, headers });
    } catch {
      return c.json({ error: { code: "unavailable", message: "That can't be shown just now." } }, 503);
    }
  })
  // A list on the page as a sheet to print. Telegram fetches a file itself, with no proof of
  // who asks, so the page first asks here (with the same proof as reading) for a link that
  // works for five minutes and names the person; the link is checked like a reading.
  .post(`${TELEGRAM_APP_PATH}/pdf`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This page isn't available." } }, 404);
    let body: { init_data?: unknown; page?: unknown; block?: unknown } | null;
    try {
      body = await c.req.json();
    } catch {
      return none();
    }
    const who = typeof body?.init_data === "string" ? await readInitData(c.env, body.init_data) : null;
    const where = pageAsked(who?.startParam ?? null, body?.page);
    const block = body?.block;
    if (!who || !where || typeof block !== "string" || block.length > 200) return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, where.key).viewPage(where.pageId, who.userId);
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    if (
      !page ||
      !(linesOf(page.blocks, block) ?? page.blocks.some((b) => b.type === "list" && b.key === block))
    )
      return none();
    const token = await fileToken(c.env, { key: where.key, page: where.pageId, block, who: who.userId });
    if (!token) return none();
    const name = `${
      page.title
        .replace(/[^\p{L}\p{N} ._-]/gu, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60) || "List"
    }.pdf`;
    return c.json({ url: `${c.env.BASE_URL}${TELEGRAM_APP_PATH}/file/${token}`, name }, 200, {
      "cache-control": "no-store",
    });
  })
  .get(`${TELEGRAM_APP_PATH}/file/:token`, async (c) => {
    const none = () => c.json({ error: { code: "not_found", message: "This link no longer works." } }, 404);
    const what = await readFileToken(c.env, c.req.param("token"));
    if (!what) return none();
    let page;
    try {
      page = await telegramGroupOf(c.env, what.key).viewPage(what.page, what.who);
    } catch {
      return c.json({ error: { code: "unavailable", message: "Telegram isn't answering. Try again." } }, 503);
    }
    const lines = page ? linesOf(page.blocks, what.block) : null;
    const list = page?.blocks.find((b) => b.type === "list" && b.key === what.block);
    if (!page || !(lines ?? (list && list.type === "list"))) return none();
    const head = page.blocks.find((b) => b.type === "header");
    const under = [page.group, head?.type === "header" ? head.place : null]
      .filter(Boolean)
      .join("  \u00b7  ");
    const pdf = lines
      ? linesPdf(page.title, under, lines)
      : listPdf(page.title, under, list as Extract<typeof list, { type: "list" }>);
    return c.body(pdf.buffer as ArrayBuffer, 200, {
      "content-type": "application/pdf",
      "content-disposition": 'attachment; filename="list.pdf"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
  });

/** Whose part a change is to, as a phone sent it: none is the person's own, null is not one. */
function ownTo(to: unknown): OwnTo | undefined | null {
  if (to === undefined || to === null) return undefined;
  if (typeof to !== "object") return null;
  const { key, name } = to as { key?: unknown; name?: unknown };
  if (typeof name !== "string" || name.length > 200) return null;
  if (key !== undefined && (typeof key !== "string" || key.length > 200)) return null;
  return { name, ...(typeof key === "string" ? { key } : {}) };
}

/**
 * The plain lines of one of a page's views, when asked for as a sheet (`LINES_SHEET` and the
 * view's name) and one of them says it may be saved: every block of lines there, in order.
 */
function linesOf(blocks: BlockView[], asked: string): { heading?: string; items: string[] }[] | null {
  if (!asked.startsWith(LINES_SHEET)) return null;
  const view = asked.slice(LINES_SHEET.length);
  // The view as the page shows it. (A page app loaded before views went by headings asks for
  // "" on a page with tabs: the blocks with no tab, as it showed them.)
  const views = blockViews(blocks);
  const there = blocks.flatMap((b, i) =>
    (b.type === "lines" || b.type === "own") && (view ? views[i] === view : !b.tab) ? [b] : [],
  );
  if (!there.some((b) => b.pdf)) return null;
  // What each person wrote for themselves: a part a person, under the block's heading.
  return there.flatMap((b) =>
    b.type === "lines"
      ? [{ heading: b.heading, items: b.items }]
      : b.people.map((p) => ({
          heading: `${b.heading}: ${p.name}${p.role ? ` (${p.role})` : ""}`,
          items: p.items,
        })),
  );
}

/** The name a key to a page's photos and videos is made under, and how long it works. */
const MEDIA_KEY = "#media";
const MEDIA_KEY_S = 3600;

/**
 * The page a request is about: the group is always the one in the link Telegram signed; the
 * page is the link's own, or another of that group's the person moved to (the group's object
 * checks it is one of its pages, and that they are in the group, like any reading).
 */
function pageAsked(startParam: string | null, other: unknown): { key: string; pageId: string } | null {
  const where = readPageParam(startParam);
  if (!where || other === undefined || other === null) return where;
  return typeof other === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(other)
    ? { key: where.key, pageId: other }
    : null;
}

/** Bump when what the webhook is registered with changes (its address, the updates asked for). */
const WEBHOOK_VERSION = "2";

/**
 * Points the bot at this Worker if it isn't yet (the Worker's timer runs this; it does
 * nothing once done, until the bot's token is one for another bot). Only the real app does: dev shares the bot's token in some setups, and
 * a bot has one webhook.
 */
export async function ensureTelegramWebhook(env: Env): Promise<"set" | "already" | "skipped"> {
  if (resetting(env) || env.ENVIRONMENT !== "production" || !telegramConfigured(env)) return "skipped";
  // Which bot it was set for is part of it: with another bot's token, the new bot is pointed here too.
  const want = `${env.BASE_URL}${TELEGRAM_WEBHOOK_PATH}#${WEBHOOK_VERSION}#${botIdOf(env)}`;
  if ((await getSetting(env.DB, "telegram_webhook")) === want) return "already";
  await setSetting(env.DB, "telegram_bot_username", await botUsername(env));
  await setWebhook(env, `${env.BASE_URL}${TELEGRAM_WEBHOOK_PATH}`);
  await setSetting(env.DB, "telegram_webhook", want);
  return "set";
}
