// What the Telegram group tests share: the webhook as Telegram calls it, a group linked the
// way a person would, and messages, taps and topics as Telegram sends them. Every name and
// message is made up.
import { expect } from "vitest";
import { env } from "cloudflare:workers";
import { call, json, signUp } from "./http.ts";
import { webhookSecret } from "../src/core/telegram/client.ts";

export const HOOK = "/api/telegram/webhook";
export const secret = () => webhookSecret({ TELEGRAM_FAKE: "1" }) as Promise<string>;
export const db = () => (env as unknown as { DB: D1Database }).DB;

let chatSeq = 0;
/** Telegram's id for a chat nobody has used yet (each test file starts somewhere else). */
export const CHATS = -1001000000000 - Math.floor(Math.random() * 9000) * 100_000;
export const nextChatId = () => CHATS - ++chatSeq;
let updateSeq = 1000;
export const newChat = (title = "Test Flat 4B") => ({ id: nextChatId(), type: "supergroup", title });
export type Chat = ReturnType<typeof newChat>;

export async function hook(update: Record<string, unknown>, headers?: Record<string, string>) {
  return call(HOOK, {
    body: { update_id: ++updateSeq, ...update },
    headers: headers ?? { "x-telegram-bot-api-secret-token": await secret() },
  });
}

export const said = (chat: Chat, id: number, text: string, extra: Record<string, unknown> = {}) => ({
  message: {
    message_id: id,
    date: 1_800_000_000 + id,
    chat,
    from: { id: 501, first_name: "Test", last_name: "Neighbour" },
    text,
    ...extra,
  },
});

/** Links a fresh group to this person the way they would: ask for a code, send it there. */
export async function link(me: Awaited<ReturnType<typeof signUp>>, chat = newChat()) {
  const made = await call("/api/telegram/link-code", { cookie: me.cookie, body: {} });
  expect(made.status).toBe(201);
  const { code } = await json<{ code: string }>(made);
  expect((await hook(said(chat, 1, `/link ${code}`))).status).toBe(200);
  const { groups } = await json<{ groups: { id: string; title: string; messages_kept: number }[] }>(
    await call("/api/telegram/groups", { cookie: me.cookie }),
  );
  const group = groups.find((g) => g.title === chat.title)!;
  expect(group).toBeTruthy();
  return { chat, group, code };
}

export const read = async (cookie: string, groupId: string, query = "") =>
  call(`/api/telegram/groups/${groupId}/messages${query}`, { cookie });

// Topics: a group with topics turned on. `inTopic` is a message as Telegram sends it there.
export const forum = (title: string) => ({ ...newChat(title), is_forum: true });
export const inTopic = (
  chat: Chat,
  id: number,
  topic: number,
  text: string,
  extra: Record<string, unknown> = {},
) => said(chat, id, text, { message_thread_id: topic, is_topic_message: true, ...extra });
export const topicNotice = (chat: Chat, id: number, topic: number, what: Record<string, unknown>) => ({
  message: { message_id: id, date: 1_800_000_000 + id, chat, message_thread_id: topic, ...what },
});
export type Topic = { id: string; name: string; closed: boolean; messages: number };
export const topicsOf = async (cookie: string, groupId: string) =>
  (await json<{ topics: Topic[] }>(await call(`/api/telegram/groups/${groupId}/topics`, { cookie }))).topics;
export type Msg = { id: string; text: string; topic_id: string | null; reply_to: string | null };
export const messagesOf = async (cookie: string, groupId: string, query = "") =>
  (await json<{ messages: Msg[] }>(await read(cookie, groupId, query))).messages;

let tapSeq = 0;
/** A new id for a tap, as Telegram numbers them. */
export const nextTap = () => ++tapSeq;
export const tap = (
  chat: Chat,
  messageId: number,
  who: { id: number; first_name: string },
  data: string,
  id?: string,
  update_id?: number,
) =>
  hook({
    ...(update_id ? { update_id } : {}),
    callback_query: {
      id: id ?? `tap-${++tapSeq}`,
      from: who,
      message: { message_id: messageId, chat },
      data,
    },
  });
export const ANU = { id: 601, first_name: "Test Anu" };
export const BIJU = { id: 602, first_name: "Test Biju" };
export type WithButtons = Msg & {
  links?: { text: string; url: string }[];
  choices?: { text: string; people: string[] }[];
  poll?: { question: string; multiple: boolean; options: { text: string; people: string[] }[] };
};
export const lastFrom = async (cookie: string, groupId: string, text: string) =>
  (await json<{ messages: WithButtons[] }>(await read(cookie, groupId))).messages.find(
    (m) => m.text === text,
  )!;
