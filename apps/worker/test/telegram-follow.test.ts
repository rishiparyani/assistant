// The bot hears what follows its answer (decision "The bot hears what follows its answer"): the
// next few messages in that part of the chat may be for it without naming it; the model says
// which, and when it can't tell, the bot asks with Yes and No that only the sender can tap.
// Telegram and the model are stand-ins (TELEGRAM_FAKE, AI_FAKE); every name and line is made up.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeLastMessageId,
  fakeMessagesDeleted,
  fakeSent,
  fakeToasts,
  fakeTyping,
  webhookSecret,
} from "../src/core/telegram/client.ts";
import { followVerdict, replyMessages } from "../src/core/telegram/replies.ts";

const HOOK = "/api/telegram/webhook";
let chatSeq = 0;
let updateSeq = 900_000;
let tapSeq = 0;
const newChat = (title: string) => ({ id: -1003900000000 - ++chatSeq, type: "supergroup", title });
type Chat = ReturnType<typeof newChat>;
type Who = { id: number; first_name: string };
const ANU: Who = { id: 811, first_name: "Test Anu" };
const BIJU: Who = { id: 812, first_name: "Test Biju" };
const CHITRA: Who = { id: 813, first_name: "Test Chitra" };

const hook = async (update: Record<string, unknown>) =>
  call(HOOK, {
    body: { update_id: ++updateSeq, ...update },
    headers: { "x-telegram-bot-api-secret-token": (await webhookSecret({ TELEGRAM_FAKE: "1" })) as string },
  });
const say = (chat: Chat, id: number, text: string, extra: Record<string, unknown> = {}, from: Who = BIJU) =>
  hook({ message: { message_id: id, date: 1_800_000_000 + id, chat, from, text, ...extra } });
const ask = (chat: Chat, id: number, text: string, from: Who = BIJU) =>
  say(chat, id, `@fake_test_bot ${text}`, { entities: [{ type: "mention", offset: 0, length: 14 }] }, from);
const tap = (chat: Chat, messageId: number, who: Who, data: string) =>
  hook({
    callback_query: {
      id: `follow-tap-${++tapSeq}`,
      from: who,
      message: { message_id: messageId, chat },
      data,
    },
  });
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

async function ready(title: string) {
  const me = await signUp(title);
  const chat = newChat(title);
  const { code } = await json<{ code: string }>(
    await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
  );
  await say(chat, 1, `/link ${code}`, {}, ANU);
  const { groups } = await json<{ groups: { id: string; title: string }[] }>(
    await call("/api/telegram/groups", { cookie: me.cookie }),
  );
  const group = groups.find((g) => g.title === chat.title)!;
  expect(
    (
      await call(`/api/telegram/groups/${group.id}/replies`, {
        method: "PUT",
        cookie: me.cookie,
        body: { on: true },
      })
    ).status,
  ).toBe(200);
  return { me, chat, group };
}
const sentTo = (chat: Chat) => fakeSent.filter((m) => m.chatId === String(chat.id));
const last = async (cookie: string, groupId: string) =>
  (
    await json<{ last: { outcome: string } }>(
      await call(`/api/telegram/groups/${groupId}/replies`, { cookie }),
    )
  ).last;

describe("The bot hears what follows its answer", () => {
  it("answers a follow-up that does not name it, says nothing to one not for it, and only before an answer opens the way", async () => {
    const { me, chat, group } = await ready("Test Follow Flat");
    // Nothing was answered here yet: a line that names nobody is not looked at.
    await say(chat, 10, "Test maybe when is the tank cleaning?");
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(false);
    await ask(chat, 11, "when is the tank cleaning?");
    await runDurableObjectAlarm(stubOf(chat));
    const answered = sentTo(chat).length;
    // A follow-up without the bot's name: no "typing…" until the model says it is for it.
    const typing = fakeTyping.filter((t) => t.chatId === String(chat.id)).length;
    await say(chat, 12, "and who is doing it?");
    expect(fakeTyping.filter((t) => t.chatId === String(chat.id))).toHaveLength(typing);
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
    expect(sentTo(chat)).toHaveLength(answered + 1);
    expect(sentTo(chat).at(-1)).toMatchObject({
      replyTo: 12,
      text: "Test answer to: Test Biju: and who is doing it?",
    });
    // Shown just before the answer.
    expect(fakeTyping.filter((t) => t.chatId === String(chat.id)).length).toBe(typing + 1);
    expect(await last(me.cookie, group.id)).toMatchObject({ outcome: "answered" });
    // Not for it: nothing is said.
    await say(chat, 13, "Test not for you, see you all at six", {}, CHITRA);
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat)).toHaveLength(answered + 1);
    expect(await last(me.cookie, group.id)).toMatchObject({ outcome: "not_for_me" });
    // A reply to someone else's message is theirs: not looked at.
    await say(chat, 14, "Test maybe yes!", { reply_to_message: { message_id: 13, from: CHITRA } });
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(false);
  });

  it("asks whether it was for them when it can't tell; only they answer, Yes answers it, No says nothing", async () => {
    const { chat } = await ready("Test Follow Ask");
    await ask(chat, 20, "is the lift working?");
    await runDurableObjectAlarm(stubOf(chat));
    const before = sentTo(chat).length;
    await say(chat, 21, "Test maybe the second one too?");
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat)).toHaveLength(before + 1);
    expect(sentTo(chat).at(-1)).toMatchObject({ text: "Was that for me, Test?", replyTo: 21 });
    const question = fakeLastMessageId();
    // Someone else can't answer it.
    await tap(chat, question, CHITRA, "c:0");
    expect(fakeToasts.at(-1)!.text).toBe("Only Test Biju can answer this.");
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(false);
    // Yes: the question goes and what they said is answered.
    await tap(chat, question, BIJU, "c:0");
    expect(fakeToasts.at(-1)!.text).toBe("Answering.");
    expect(
      fakeMessagesDeleted.some((d) => d.chatId === String(chat.id) && d.messageIds.includes(question)),
    ).toBe(true);
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat)).toHaveLength(before + 2);
    expect(sentTo(chat).at(-1)).toMatchObject({ replyTo: 21 });
    expect(sentTo(chat).at(-1)!.text).toContain("Test maybe the second one too?");
    // Tapped again: already answered, and nothing more is said.
    await tap(chat, question, BIJU, "c:0");
    expect(fakeToasts.at(-1)!.text).toBe("This was already answered.");
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(false);
    // No: nothing is answered.
    await say(chat, 22, "Test maybe and the stairs?");
    await runDurableObjectAlarm(stubOf(chat));
    const second = fakeLastMessageId();
    expect(sentTo(chat).at(-1)).toMatchObject({ text: "Was that for me, Test?" });
    const now = sentTo(chat).length;
    await tap(chat, second, BIJU, "c:1");
    expect(fakeToasts.at(-1)!.text).toBe("Okay.");
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(false);
    expect(sentTo(chat)).toHaveLength(now);
  });

  it("answers all that the person said when they tap Yes, not only their first line", async () => {
    const { chat } = await ready("Test Follow Ask Two");
    await ask(chat, 50, "is the lift working?");
    await runDurableObjectAlarm(stubOf(chat));
    // Two lines within the few seconds the bot waits for more.
    await say(chat, 51, "Test maybe the second one too?");
    await say(chat, 52, "and the third floor?");
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat).at(-1)).toMatchObject({ text: "Was that for me, Test?" });
    await tap(chat, fakeLastMessageId(), BIJU, "c:0");
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat).at(-1)!.text).toBe(
      "Test answer to: Test Biju: Test maybe the second one too? / Test Biju: and the third floor?",
    );
  });

  it("looks at only the next five messages after an answer", async () => {
    const { me, chat, group } = await ready("Test Follow Five");
    await ask(chat, 30, "is the water back?");
    await runDurableObjectAlarm(stubOf(chat));
    for (let i = 31; i <= 35; i++) {
      await say(chat, i, `Test not for you line ${i}`, {}, CHITRA);
      await runDurableObjectAlarm(stubOf(chat));
    }
    expect(await last(me.cookie, group.id)).toMatchObject({ outcome: "not_for_me" });
    const before = sentTo(chat).length;
    // The sixth is not looked at.
    await say(chat, 36, "Test maybe one more?");
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(false);
    expect(sentTo(chat)).toHaveLength(before);
  });

  it("tells the model when what was said did not name it, and reads only its one-word verdicts", () => {
    const base = {
      group: "Test Flat",
      today: "Monday",
      persona: null,
      pages: [],
      answered: [],
      entries: [],
      kept: [],
      recent: [],
      asked: [{ from: "Test Biju", text: "and tomorrow?" }],
    };
    expect(String(replyMessages(base)[0]!.content)).not.toContain("did not name you");
    expect(String(replyMessages({ ...base, unsure: true })[0]!.content)).toContain("did not name you");
    expect(followVerdict("SKIP")).toBe("skip");
    expect(followVerdict(" ask. ")).toBe("ask");
    expect(followVerdict("Ask the others")).toBeNull();
  });
});
