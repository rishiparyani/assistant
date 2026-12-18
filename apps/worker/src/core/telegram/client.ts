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
/** Which bot the token is for: the number before its colon (not a secret; the rest is). */
export const botIdOf = (env: TelegramClientEnv) =>
  /^(\d+):/.exec(env.TELEGRAM_BOT_TOKEN || tokenOf(env) || "")?.[1] ?? "";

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
    /** Telegram's "no" to an edit only because the message already reads so. */
    readonly same = false,
    /** Telegram's "no" to a delete only because it found no such message. */
    readonly missing = false,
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
    // Telegram's own reason for a 400, read only to tell "already reads so" from a real no.
    const why =
      res.status === 400
        ? await res
            .json()
            .then((b) => String((b as { description?: unknown }).description ?? ""))
            .catch(() => "")
        : "";
    throw new TelegramError(
      res.status,
      kind,
      why.includes("message is not modified"),
      why.includes("message to delete not found"),
    );
  }
  return ((await res.json()) as { result: T }).result;
}

/**
 * TESTS ONLY: how the stand-in's next send goes wrong. `lost`: Telegram posts the message but
 * its answer never arrives. `refused`: Telegram says no and nothing is posted. `hold`: the send waits on this before it
 * finishes.
 */
export const fakeNext: {
  lost: boolean;
  refused: boolean;
  hold: Promise<void> | null;
  /** This many of the next redraws of a message's buttons don't reach Telegram at all. */
  editDown: number;
  /** The next redraw of a message's buttons waits on this before Telegram takes it. */
  editHold: Promise<void> | null;
  /** Telegram says no to the next rewrite of a message (it was deleted, say). */
  editRefused: boolean;
} = {
  editRefused: false,
  editDown: 0,
  editHold: null,
  lost: false,
  refused: false,
  hold: null,
};

let fakeMessageId = 900_000;
/** TESTS ONLY: Telegram's number for the last message the stand-in "sent". */
export const fakeLastMessageId = () => fakeMessageId;
let fakeTopicId = 700;
/** What the fake "sent", newest last, so tests can look (words made up by the tests). */
export const fakeSent: {
  chatId: string;
  text: string;
  replyTo: number | null;
  topic: number | null;
  keyboard?: Keyboard;
  mentions?: Mention[];
  poll?: { options: string[]; multiple: boolean };
  /** The address of the picture the words went under, when it was sent as one. */
  photo?: string;
}[] = [];
/** The messages the fake was asked to rewrite (words and buttons), newest last. */
export const fakeRewrites: { chatId: string; messageId: number; text: string; keyboard: Keyboard }[] = [];
/** What the fake was asked to change or answer after a tap on a button, newest last. */
export const fakeEdits: { chatId: string; messageId: number; keyboard: Keyboard }[] = [];
export const fakeToasts: { id: string; text: string }[] = [];
/** The topics the fake "made", newest last. */
export const fakeTopics: { chatId: string; name: string; topic: number }[] = [];

/** TESTS ONLY: the stand-in's turn, with whatever the test asked to go wrong. */
async function fakeCall<T>(record: () => void, answer: () => T): Promise<T> {
  if (fakeNext.refused) {
    fakeNext.refused = false;
    throw new TelegramError(400, "refused");
  }
  record();
  if (fakeNext.hold) {
    const hold = fakeNext.hold;
    fakeNext.hold = null;
    await hold;
  }
  if (fakeNext.lost) {
    fakeNext.lost = false;
    throw new TelegramError(0, "unreachable");
  }
  return answer();
}

/** The buttons under a message, row by row: a link, or a choice (its `data` comes back on a tap). */
export type Keyboard = ({ text: string; url: string } | { text: string; callback_data: string })[][];

/** A stretch of a message's words that names a person, so Telegram tells them. */
export type Mention = { offset: number; length: number; userId: string };

/** Posts a message in a chat (in one of its topics, when given); returns Telegram's id and time. */
export async function sendMessage(
  env: TelegramClientEnv,
  chatId: string,
  text: string,
  replyTo: number | null = null,
  topic: number | null = null,
  keyboard: Keyboard | null = null,
  mentions: Mention[] | null = null,
): Promise<{ messageId: number; at: string }> {
  if (isFake(env))
    return fakeCall(
      () =>
        fakeSent.push({
          chatId,
          text,
          replyTo,
          topic,
          ...(keyboard ? { keyboard } : {}),
          ...(mentions?.length ? { mentions } : {}),
        }),
      () => ({ messageId: ++fakeMessageId, at: new Date().toISOString() }),
    );
  const sent = await post<{ message_id: number; date: number }>(env, "sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    ...(topic ? { message_thread_id: topic } : {}),
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    ...(mentions?.length
      ? {
          entities: mentions.map((m) => ({
            type: "text_mention",
            offset: m.offset,
            length: m.length,
            user: { id: Number(m.userId) },
          })),
        }
      : {}),
  });
  return { messageId: sent.message_id, at: new Date(sent.date * 1000).toISOString() };
}

/** TESTS ONLY: the stand-in can't fetch the next picture (and says no to nothing else). */
export const fakePhotoDown = { on: false };

/**
 * Posts a picture with words under it (Telegram fetches the picture from its address itself,
 * so nothing is uploaded from here). The words are at most 1,024 characters.
 */
export async function sendPhoto(
  env: TelegramClientEnv,
  chatId: string,
  photo: string,
  caption: string,
  replyTo: number | null = null,
  topic: number | null = null,
  keyboard: Keyboard | null = null,
): Promise<{ messageId: number; at: string }> {
  if (isFake(env)) {
    if (fakePhotoDown.on) {
      fakePhotoDown.on = false;
      throw new TelegramError(400, "refused");
    }
    return fakeCall(
      () =>
        fakeSent.push({ chatId, text: caption, replyTo, topic, photo, ...(keyboard ? { keyboard } : {}) }),
      () => ({ messageId: ++fakeMessageId, at: new Date().toISOString() }),
    );
  }
  const sent = await post<{ message_id: number; date: number }>(env, "sendPhoto", {
    chat_id: chatId,
    photo,
    caption,
    ...(topic ? { message_thread_id: topic } : {}),
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });
  return { messageId: sent.message_id, at: new Date(sent.date * 1000).toISOString() };
}

/**
 * Posts a poll (Telegram's own: people vote in the group). Never anonymous, so the votes can
 * be read back. Returns Telegram's ids for the message and for the poll.
 */
/** TESTS ONLY: the stand-in says no to the next poll (and to nothing else). */
export const fakePollDown = { on: false };

export async function sendPoll(
  env: TelegramClientEnv,
  chatId: string,
  poll: { question: string; options: string[]; multiple: boolean },
  topic: number | null = null,
): Promise<{ messageId: number; at: string; pollId: string }> {
  if (isFake(env)) {
    if (fakePollDown.on) {
      fakePollDown.on = false;
      throw new TelegramError(400, "refused");
    }
    const messageId = ++fakeMessageId;
    return fakeCall(
      () =>
        fakeSent.push({
          chatId,
          text: poll.question,
          replyTo: null,
          topic,
          poll: { options: poll.options, multiple: poll.multiple },
        }),
      () => ({ messageId, at: new Date().toISOString(), pollId: `fake-poll-${messageId}` }),
    );
  }
  const sent = await post<{ message_id: number; date: number; poll: { id: string } }>(env, "sendPoll", {
    chat_id: chatId,
    question: poll.question,
    options: poll.options.map((text) => ({ text })),
    is_anonymous: false,
    allows_multiple_answers: poll.multiple,
    ...(topic ? { message_thread_id: topic } : {}),
  });
  return { messageId: sent.message_id, at: new Date(sent.date * 1000).toISOString(), pollId: sent.poll.id };
}

/** Answers a tap on a button (the small notice the person who tapped sees). Never throws. */
export async function answerTap(env: TelegramClientEnv, id: string, text: string): Promise<void> {
  if (isFake(env)) return void fakeToasts.push({ id, text });
  await post(env, "answerCallbackQuery", { callback_query_id: id, text }).catch(() => undefined);
}

/** TESTS ONLY: each "typing…" the stand-in was asked to show. */
export const fakeTyping: { chatId: string; topic: number | null }[] = [];

/**
 * Shows "typing…" in the chat (or the topic) for about five seconds, or until the bot's next
 * message. Only a sign that an answer is coming: never throws.
 */
export async function sendTyping(
  env: TelegramClientEnv,
  chatId: string,
  topic: number | null,
): Promise<void> {
  if (isFake(env)) return void fakeTyping.push({ chatId, topic });
  await post(env, "sendChatAction", {
    chat_id: chatId,
    action: "typing",
    ...(topic !== null ? { message_thread_id: topic } : {}),
  }).catch(() => undefined);
}

/**
 * Redraws the buttons under a message (their counts). Telegram saying no is the end of it
 * (the buttons already read so, or the message is gone); not reaching Telegram, or Telegram
 * being busy or broken, throws, so the caller tries again later.
 */
export async function editKeyboard(
  env: TelegramClientEnv,
  chatId: string,
  messageId: number,
  keyboard: Keyboard,
): Promise<void> {
  if (isFake(env)) {
    if (fakeNext.editDown > 0) {
      fakeNext.editDown--;
      throw new TelegramError(0, "unreachable");
    }
    if (fakeNext.editHold) {
      const hold = fakeNext.editHold;
      fakeNext.editHold = null;
      await hold;
    }
    return void fakeEdits.push({ chatId, messageId, keyboard });
  }
  try {
    await post(env, "editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: keyboard },
    });
  } catch (err) {
    const again =
      err instanceof TelegramError && (err.status === 0 || err.status === 429 || err.status >= 500);
    if (again && err.kind !== "not_set_up") throw err;
  }
}

/**
 * Rewrites one of the bot's own messages: its words and the buttons under them. Not reaching
 * Telegram throws, so the caller tries again later. False when Telegram says no (the message
 * was deleted, or the bot may no longer write there): nobody is looking at what was sent.
 * A "no" only because the message already reads so counts as shown.
 */
export async function editMessage(
  env: TelegramClientEnv,
  chatId: string,
  messageId: number,
  text: string,
  keyboard: Keyboard,
): Promise<boolean> {
  if (isFake(env)) {
    if (fakeNext.editDown > 0) {
      fakeNext.editDown--;
      throw new TelegramError(0, "unreachable");
    }
    if (fakeNext.editHold) {
      const hold = fakeNext.editHold;
      fakeNext.editHold = null;
      await hold;
    }
    if (fakeNext.editRefused) return (fakeNext.editRefused = false);
    fakeRewrites.push({ chatId, messageId, text, keyboard });
    return true;
  }
  try {
    await post(env, "editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: keyboard },
    });
    return true;
  } catch (err) {
    if (!(err instanceof TelegramError)) return true;
    const again = err.status === 0 || err.status === 429 || err.status >= 500;
    if (again && err.kind !== "not_set_up") throw err;
    return err.kind === "not_set_up" || err.same;
  }
}

/**
 * Makes a topic in a group that has topics turned on (the bot must be an admin there who may
 * manage topics); returns Telegram's number for it.
 */
export async function createTopic(
  env: TelegramClientEnv,
  chatId: string,
  name: string,
): Promise<{ topic: number }> {
  if (isFake(env)) {
    const topic = ++fakeTopicId;
    return fakeCall(
      () => fakeTopics.push({ chatId, name, topic }),
      () => ({ topic }),
    );
  }
  const made = await post<{ message_thread_id: number }>(env, "createForumTopic", { chat_id: chatId, name });
  return { topic: made.message_thread_id };
}

/** TESTS ONLY: the topics the stand-in "deleted", newest last. */
export const fakeTopicsDeleted: { chatId: string; topic: number }[] = [];

/** Deletes a topic in Telegram, with everything said in it; throws what Telegram said when it refuses. */
export async function deleteTopic(env: TelegramClientEnv, chatId: string, topic: number): Promise<void> {
  if (isFake(env))
    return fakeCall(
      () => void fakeTopicsDeleted.push({ chatId, topic }),
      () => undefined,
    );
  await post(env, "deleteForumTopic", { chat_id: chatId, message_thread_id: topic });
}

/** TESTS ONLY: the commands the stand-in was last told to suggest in each chat, and whether it says no. */
export const fakeCommands = new Map<string, { command: string; description: string }[]>();
export const fakeCommandsDown = { on: false };

/**
 * Tells Telegram which commands to suggest when someone in this chat types "/" (the whole
 * list each time, so a repeat or a late call ends on what it was given; an empty list takes
 * the chat's own suggestions away).
 */
export async function setCommands(
  env: TelegramClientEnv,
  chatId: string,
  commands: { command: string; description: string }[],
): Promise<void> {
  if (isFake(env)) {
    if (fakeCommandsDown.on) throw new TelegramError(0, "unreachable");
    return void fakeCommands.set(chatId, commands);
  }
  const scope = { type: "chat", chat_id: chatId };
  if (commands.length) await post(env, "setMyCommands", { commands, scope });
  else await post(env, "deleteMyCommands", { scope });
}

/** TESTS ONLY: the messages the stand-in was asked to delete, newest call last. */
export const fakeMessagesDeleted: { chatId: string; messageIds: number[] }[] = [];

/** TESTS ONLY: messages the stand-in won't delete (as for one older than 48 hours), and the ones it deleted. */
export const fakeUndeletable = new Set<number>();
/** TESTS ONLY: messages for which the stand-in answers as if the bot had been removed from the chat. */
export const fakeDeleteGone = new Set<number>();
/** TESTS ONLY: the stand-in waits on `hold` before answering for message `id`. */
export const fakeDeleteHold: { id: number | null; hold: Promise<void> | null } = { id: null, hold: null };
const fakeDeleted = new Set<string>();
/** TESTS ONLY: whether the fake was asked to delete that message. */
export const fakeWasDeleted = (chatId: string | number, messageId: number) =>
  fakeDeleted.has(`${chatId}:${messageId}`);

/**
 * Deletes one message for everyone and says how it went: deleted; missing (Telegram found no
 * such message: already deleted, or never there); refused (older than 48 hours, or the bot
 * may not delete it). One at a time because Telegram's call for many says nothing about which
 * it deleted. Not reaching Telegram, Telegram being busy, or the bot no longer in the chat
 * throws.
 */
export async function deleteOne(
  env: TelegramClientEnv,
  chatId: string,
  messageId: number,
): Promise<"deleted" | "missing" | "refused"> {
  try {
    if (isFake(env))
      return await fakeCall(
        () => void fakeMessagesDeleted.push({ chatId, messageIds: [messageId] }),
        async () => {
          if (fakeDeleteHold.id === messageId && fakeDeleteHold.hold) {
            const hold = fakeDeleteHold.hold;
            fakeDeleteHold.hold = null;
            await hold;
          }
          if (fakeDeleteGone.has(messageId)) throw new TelegramError(403, "gone");
          if (fakeUndeletable.has(messageId)) return "refused" as const;
          const key = `${chatId}:${messageId}`;
          if (fakeDeleted.has(key)) return "missing" as const;
          fakeDeleted.add(key);
          return "deleted" as const;
        },
      );
    await post(env, "deleteMessage", { chat_id: chatId, message_id: messageId });
    return "deleted";
  } catch (err) {
    if (err instanceof TelegramError && err.status === 400) return err.missing ? "missing" : "refused";
    throw err;
  }
}

/** TESTS ONLY: whether members may send polls in each chat as the stand-in was last told, and whether it says no. */
export const fakeMemberPolls = new Map<string, boolean>();
export const fakePermissionsDown = { on: false, unreachable: false };

/**
 * Lets the group's members send polls of their own, or not (admins always may). Every other
 * permission the group has stays as it is: Telegram takes the whole set, so it is read first.
 */
export async function setMemberPolls(env: TelegramClientEnv, chatId: string, on: boolean): Promise<void> {
  if (isFake(env)) {
    if (fakePermissionsDown.unreachable) throw new TelegramError(0, "unreachable");
    if (fakePermissionsDown.on) throw new TelegramError(400, "refused");
    return void fakeMemberPolls.set(chatId, on);
  }
  const chat = await post<{ permissions?: Record<string, boolean> }>(env, "getChat", { chat_id: chatId });
  await post(env, "setChatPermissions", {
    chat_id: chatId,
    permissions: { ...(chat.permissions ?? {}), can_send_polls: on },
    use_independent_chat_permissions: true,
  });
}

/** TESTS ONLY: what the stand-in bot is like, and who it finds in which chat ("<chat>:<user>"). */
export const fakeBot = { miniApp: true, admin: true };
export const fakeMembers = new Set<string>();
export const fakePins: { chatId: string; messageId: number }[] = [];

/** The bot's @name, and whether its page inside Telegram (its "Mini App") is turned on in BotFather. */
export async function botInfo(env: TelegramClientEnv): Promise<{ username: string; miniApp: boolean }> {
  if (isFake(env)) return { username: "fake_test_bot", miniApp: fakeBot.miniApp };
  const me = await post<{ username: string; has_main_web_app?: boolean }>(env, "getMe", {});
  return { username: me.username, miniApp: me.has_main_web_app === true };
}

/**
 * Whether the bot is an admin in the chat. Telegram only promises to say who is in a group
 * to a bot that is an admin there, so pages (shown to the group's people only) need it.
 */
export async function botIsAdmin(env: TelegramClientEnv, chatId: string): Promise<boolean> {
  if (isFake(env)) return fakeBot.admin;
  const me = await post<{ id: number }>(env, "getMe", {});
  try {
    const m = await post<{ status: string }>(env, "getChatMember", { chat_id: chatId, user_id: me.id });
    return m.status === "administrator" || m.status === "creator";
  } catch (err) {
    if (err instanceof TelegramError && (err.kind === "refused" || err.kind === "gone")) return false;
    throw err;
  }
}

/** The bot's @name (for the "add the bot" instructions). */
export async function botUsername(env: TelegramClientEnv): Promise<string> {
  return (await botInfo(env)).username;
}

/** Pins a message in its chat, quietly (the bot must be an admin who may pin). False when it couldn't. */
export async function pinMessage(
  env: TelegramClientEnv,
  chatId: string,
  messageId: number,
): Promise<boolean> {
  if (isFake(env)) {
    if (fakeNext.refused) return (fakeNext.refused = false);
    fakePins.push({ chatId, messageId });
    return true;
  }
  return post(env, "pinChatMessage", { chat_id: chatId, message_id: messageId, disable_notification: true })
    .then(() => true)
    .catch(() => false);
}

/** TESTS ONLY: the messages the stand-in "unpinned", newest last. */
export const fakeUnpins: { chatId: string; messageId: number }[] = [];

/** Pins or unpins one message; throws what Telegram said when it refuses. */
export async function setPinned(
  env: TelegramClientEnv,
  chatId: string,
  messageId: number,
  pinned: boolean,
): Promise<void> {
  if (isFake(env))
    return fakeCall(
      () => void (pinned ? fakePins : fakeUnpins).push({ chatId, messageId }),
      () => undefined,
    );
  await post(env, pinned ? "pinChatMessage" : "unpinChatMessage", {
    chat_id: chatId,
    message_id: messageId,
    ...(pinned ? { disable_notification: true } : {}),
  });
}

/**
 * Whether this Telegram person is in the chat right now, by Telegram's word. A refusal (they
 * were never there, or the bot can't see) is a no; no answer at all is an error, so a page is
 * never shown or hidden on a guess.
 */
export async function isMember(env: TelegramClientEnv, chatId: string, userId: string): Promise<boolean> {
  const key = `${chatId}:${userId}`;
  const now = Date.now();
  if ((memberSeen.get(key) ?? 0) > now) return true;
  const yes = await askMember(env, chatId, userId);
  if (yes) {
    // Kept small: the oldest go first (a Map keeps the order things were put in).
    if (memberSeen.size >= 5000) for (const k of [...memberSeen.keys()].slice(0, 1000)) memberSeen.delete(k);
    memberSeen.delete(key);
    memberSeen.set(key, now + MEMBER_MEMORY_MS);
  }
  return yes;
}

/**
 * How long Telegram's "yes, they are in the group" is taken as still true (decision "A page
 * that is an app": the owner's OK for a minute). Several ticks in a row then don't each wait
 * on Telegram, and one of its hiccups doesn't lose a tick. Only a yes is remembered, here in
 * memory: someone removed from the group may read and mark its pages for up to this long.
 */
export const MEMBER_MEMORY_MS = 60_000;
const memberSeen = new Map<string, number>();
/** TESTS ONLY: forgets who was lately seen in a group, as if the minute had passed. */
export const forgetMembers = () => memberSeen.clear();
/** TESTS ONLY: Telegram can't be asked who is in a group. */
export const fakeMembersDown = { on: false };

async function askMember(env: TelegramClientEnv, chatId: string, userId: string): Promise<boolean> {
  if (isFake(env)) {
    if (fakeMembersDown.on) throw new TelegramError(0, "unreachable");
    return fakeMembers.has(`${chatId}:${userId}`);
  }
  try {
    const m = await post<{ status: string; is_member?: boolean }>(env, "getChatMember", {
      chat_id: chatId,
      user_id: Number(userId),
    });
    return (
      m.status === "creator" ||
      m.status === "administrator" ||
      m.status === "member" ||
      (m.status === "restricted" && m.is_member === true)
    );
  } catch (err) {
    if (err instanceof TelegramError && (err.kind === "refused" || err.kind === "gone")) return false;
    throw err;
  }
}

/** TESTS ONLY: files people "sent", by Telegram's id for each. */
export const fakeFiles = new Map<string, Uint8Array>();
/** TESTS ONLY: the next file waits on this before it is handed over (`taken` says one is waiting). */
export const fakeFilesHold: { wait: Promise<void> | null; taken: boolean } = { wait: null, taken: false };

/**
 * A file someone sent in a chat, by Telegram's id for it: its bytes, "heavy" when it weighs
 * more than `max`, null when it can't be had (too old for Telegram to give, or no answer).
 */
export async function fetchFile(
  env: TelegramClientEnv,
  fileId: string,
  max: number,
): Promise<Uint8Array | "heavy" | null> {
  if (isFake(env)) {
    const had = fakeFiles.get(fileId);
    if (fakeFilesHold.wait) {
      const wait = fakeFilesHold.wait;
      fakeFilesHold.wait = null;
      fakeFilesHold.taken = true;
      await wait;
    }
    return !had ? null : had.length > max ? "heavy" : had;
  }
  const token = tokenOf(env);
  if (!token) return null;
  try {
    const f = await post<{ file_path?: string; file_size?: number }>(env, "getFile", { file_id: fileId });
    if (!f.file_path) return null;
    if ((f.file_size ?? 0) > max) return "heavy";
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${f.file_path}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    if (Number(res.headers.get("content-length") ?? "0") > max) return "heavy";
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.length > max ? "heavy" : bytes;
  } catch {
    return null;
  }
}

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function hmac(key: ArrayBuffer | Uint8Array, text: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text));
}

/** How Telegram signs what it hands a page it opens (its "init data"): the hash over the other fields. */
export async function initDataHash(
  env: TelegramClientEnv,
  fields: [string, string][],
): Promise<string | null> {
  const token = tokenOf(env);
  if (!token) return null;
  const check = fields
    .filter(([k]) => k !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  return hex(await hmac(await hmac(new TextEncoder().encode("WebAppData"), token), check));
}

/** A day: how long after Telegram signed it a page's init data is still taken. */
const INIT_DATA_MAX_AGE_S = 24 * 3600;

/**
 * Who opened a page inside Telegram, and with what link, from the init data Telegram signed
 * for them. Null for anything not signed by Telegram for this bot, or too old.
 */
export async function readInitData(
  env: TelegramClientEnv,
  raw: string,
  now = Date.now(),
): Promise<{ userId: string; name: string; startParam: string | null } | null> {
  if (!raw || raw.length > 4096) return null;
  const fields = [...new URLSearchParams(raw).entries()];
  const get = (k: string) => fields.find(([key]) => key === k)?.[1] ?? null;
  const given = get("hash");
  const expected = await initDataHash(env, fields);
  if (!given || !expected || given.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  const at = Number(get("auth_date"));
  const age = now / 1000 - at;
  if (!Number.isFinite(at) || age > INIT_DATA_MAX_AGE_S || age < -300) return null;
  try {
    const user = JSON.parse(get("user") ?? "null") as {
      id?: number;
      first_name?: unknown;
      last_name?: unknown;
    } | null;
    if (!user || typeof user.id !== "number") return null;
    const name = [user.first_name, user.last_name]
      .filter((x): x is string => typeof x === "string" && x.trim() !== "")
      .join(" ");
    return { userId: String(user.id), name: name || "Someone", startParam: get("start_param") };
  } catch {
    return null;
  }
}

/** Points the bot's updates at this Worker. Only what the connector uses is asked for. */
export async function setWebhook(env: TelegramClientEnv, url: string): Promise<void> {
  if (isFake(env)) return;
  await post(env, "setWebhook", {
    url,
    secret_token: await webhookSecret(env),
    allowed_updates: ["message", "edited_message", "my_chat_member", "callback_query", "poll_answer"],
    max_connections: 4,
  });
}

/** How long a link to a file made for a page (a list as a PDF) works. */
const FILE_LINK_S = 300;

/**
 * A short-lived name for a file made for someone looking at a page: who they are, which
 * group, page and list, and until when, signed with a key of the bot's own. Telegram fetches
 * the file itself, with no proof of who asks, so the link carries it; the group's object
 * still asks Telegram whether that person is in the group when the link is used.
 */
export async function fileToken(
  env: TelegramClientEnv,
  what: { key: string; page: string; block: string; who: string },
  now = Date.now(),
  forS = FILE_LINK_S,
): Promise<string | null> {
  const token = tokenOf(env);
  if (!token) return null;
  const body = btoa(
    String.fromCharCode(
      ...new TextEncoder().encode(JSON.stringify({ ...what, until: Math.floor(now / 1000) + forS })),
    ),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return `${body}.${hex(await hmac(new TextEncoder().encode(`page-file:${token}`), body))}`;
}

export async function readFileToken(
  env: TelegramClientEnv,
  given: string,
  now = Date.now(),
): Promise<{ key: string; page: string; block: string; who: string } | null> {
  const token = tokenOf(env);
  const [body, sig, ...rest] = given.split(".");
  if (!token || !body || !sig || rest.length || given.length > 2000) return null;
  const expected = hex(await hmac(new TextEncoder().encode(`page-file:${token}`), body));
  if (sig.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const bytes = Uint8Array.from(atob(body.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
      c.charCodeAt(0),
    );
    const v = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (typeof v.until !== "number" || v.until < now / 1000) return null;
    if ([v.key, v.page, v.block, v.who].some((x) => typeof x !== "string")) return null;
    return { key: v.key as string, page: v.page as string, block: v.block as string, who: v.who as string };
  } catch {
    return null;
  }
}
