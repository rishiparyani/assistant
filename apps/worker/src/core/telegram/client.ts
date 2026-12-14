// Talking to Telegram's Bot API (decision 2026-12-14 "Telegram groups for outside assistants").
// The bot token is a secret (TELEGRAM_BOT_TOKEN, the alerts bot); it never leaves the Worker
// and is never logged. Nothing here logs a message's words (decision 2026-10-14 "We don't read
// people's data"): only Telegram's status codes.

export type TelegramClientEnv = { TELEGRAM_BOT_TOKEN?: string; TELEGRAM_FAKE?: string };

/** TESTS ONLY (TELEGRAM_FAKE=1 in the test config): nothing reaches Telegram. */
const FAKE_TOKEN = "0:fake-telegram-token";
export const isFake = (env: TelegramClientEnv) => env.TELEGRAM_FAKE === "1";
const tokenOf = (env: TelegramClientEnv) => (isFake(env) ? FAKE_TOKEN : env.TELEGRAM_BOT_TOKEN || null);

export const telegramConfigured = (env: TelegramClientEnv) => !!tokenOf(env);

const api = (token: string, method: string) => `https://api.telegram.org/bot${token}/${method}`;

/**
 * What Telegram must send with every webhook call (its `secret_token`): made from the bot
 * token, so there is no second secret to keep. Null when the bot isn't set up.
 */
export async function webhookSecret(env: TelegramClientEnv): Promise<string | null> {
  const token = tokenOf(env);
  if (!token) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`telegram-webhook:${token}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Why a send failed, in fixed words (never Telegram's own description, which can echo text). */
export class TelegramError extends Error {
  constructor(
    readonly status: number,
    readonly kind: "not_set_up" | "gone" | "busy" | "refused" | "unreachable",
  ) {
    super(`Telegram ${kind} (${status})`);
    this.name = "TelegramError";
  }
}

async function post<T>(env: TelegramClientEnv, method: string, body: unknown): Promise<T> {
  const token = tokenOf(env);
  if (!token) throw new TelegramError(0, "not_set_up");
  let res: Response;
  try {
    res = await fetch(api(token, method), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new TelegramError(0, "unreachable");
  }
  if (!res.ok) {
    // 403: the bot was removed or blocked; 400 "chat not found" reads the same to a person.
    const kind = res.status === 429 ? "busy" : res.status === 403 ? "gone" : "refused";
    console.warn(`telegram: ${method} answered ${res.status}`);
    throw new TelegramError(res.status, kind);
  }
  return ((await res.json()) as { result: T }).result;
}

/**
 * TESTS ONLY: how the stand-in's next send goes wrong. `lost`: Telegram posts the message but
 * its answer never arrives. `refused`: Telegram says no and nothing is posted. `hold`: the send waits on this before it
 * finishes.
 */
export const fakeNext: { lost: boolean; refused: boolean; hold: Promise<void> | null } = {
  lost: false,
  refused: false,
  hold: null,
};

let fakeMessageId = 900_000;
/** What the fake "sent", newest last, so tests can look (words made up by the tests). */
export const fakeSent: { chatId: string; text: string; replyTo: number | null }[] = [];

/** Posts a message in a chat; returns Telegram's id for it and when it was sent. */
export async function sendMessage(
  env: TelegramClientEnv,
  chatId: string,
  text: string,
  replyTo: number | null = null,
): Promise<{ messageId: number; at: string }> {
  if (isFake(env)) {
    if (fakeNext.refused) {
      fakeNext.refused = false;
      throw new TelegramError(400, "refused");
    }
    fakeSent.push({ chatId, text, replyTo });
    if (fakeNext.hold) {
      const hold = fakeNext.hold;
      fakeNext.hold = null;
      await hold;
    }
    if (fakeNext.lost) {
      fakeNext.lost = false;
      throw new TelegramError(0, "unreachable");
    }
    return { messageId: ++fakeMessageId, at: new Date().toISOString() };
  }
  const sent = await post<{ message_id: number; date: number }>(env, "sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
  return { messageId: sent.message_id, at: new Date(sent.date * 1000).toISOString() };
}

/** The bot's @name (for the "add the bot" instructions). */
export async function botUsername(env: TelegramClientEnv): Promise<string> {
  if (isFake(env)) return "fake_test_bot";
  return (await post<{ username: string }>(env, "getMe", {})).username;
}

/** Points the bot's updates at this Worker. Only what the connector uses is asked for. */
export async function setWebhook(env: TelegramClientEnv, url: string): Promise<void> {
  if (isFake(env)) return;
  await post(env, "setWebhook", {
    url,
    secret_token: await webhookSecret(env),
    allowed_updates: ["message", "edited_message", "my_chat_member"],
    max_connections: 4,
  });
}
