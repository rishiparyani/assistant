// What the bot can't do goes to the main assistant (decision of that name): the bot hands it
// over, the person who linked the group is told and finds it with their own assistant, closes
// it, and the bot answers in the chat once.
// Telegram and the model are stand-ins (TELEGRAM_FAKE, AI_FAKE); every name and line is made up.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeSent, webhookSecret } from "../src/core/telegram/client.ts";

const HOOK = "/api/telegram/webhook";
let chatSeq = 0;
let updateSeq = 950_000;
const newChat = (title: string) => ({ id: -1003950000000 - ++chatSeq, type: "supergroup", title });
type Chat = ReturnType<typeof newChat>;
type Who = { id: number; first_name: string };
const ANU: Who = { id: 811, first_name: "Test Anu" };
const BIJU: Who = { id: 812, first_name: "Test Biju" };

const hook = async (update: Record<string, unknown>) =>
  call(HOOK, {
    body: { update_id: ++updateSeq, ...update },
    headers: { "x-telegram-bot-api-secret-token": (await webhookSecret({ TELEGRAM_FAKE: "1" })) as string },
  });
const say = (chat: Chat, id: number, text: string, extra: Record<string, unknown> = {}, from: Who = BIJU) =>
  hook({ message: { message_id: id, date: 1_800_000_000 + id, chat, from, text, ...extra } });
const ask = (chat: Chat, id: number, text: string, from: Who = BIJU) =>
  say(chat, id, `@fake_test_bot ${text}`, { entities: [{ type: "mention", offset: 0, length: 14 }] }, from);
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

describe("What the bot can't do goes to the main assistant", () => {
  it("hands a request over, tells the person who linked the group, lists it, and answers once when it is closed", async () => {
    const { me, chat, group } = await ready("Test Handover Flat");
    const before = sentTo(chat).length;
    await ask(chat, 40, 'Test look up hand_over {"what":"Book the community hall for Sunday 10am"}');
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat)).toHaveLength(before + 1);
    expect(sentTo(chat).at(-1)!.text).toContain("Handed over");
    // Asked again while it waits: not handed over twice.
    await ask(chat, 41, 'Test look up hand_over {"what":"Book the community hall for Sunday 10am"}');
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat).at(-1)!.text).toContain("Already handed over");
    // The person who linked the group is told.
    const inbox = await json<{ items: { kind: string; title: string; body: string | null }[] }>(
      await call("/api/me/notifications", { cookie: me.cookie }),
    );
    expect(inbox.items.find((n) => n.kind === "telegram_handover")).toMatchObject({
      title: "Test Handover Flat: a request for you",
      body: "Test Biju: Book the community hall for Sunday 10am",
    });
    const openCount = async () =>
      (
        await json<{ groups: { id: string; handovers_open: number }[] }>(
          await call("/api/telegram/groups", { cookie: me.cookie }),
        )
      ).groups.find((g) => g.id === group.id)!.handovers_open;
    expect(await openCount()).toBe(1);
    // Their assistant finds it; nobody else can.
    const list = async (cookie = me.cookie, show = "") =>
      call(`/api/telegram/groups/${group.id}/handovers${show}`, { cookie });
    const { handovers } = await json<{
      handovers: { id: string; what: string; from: string; state: string }[];
    }>(await list());
    expect(handovers).toEqual([
      expect.objectContaining({
        what: "Book the community hall for Sunday 10am",
        from: "Test Biju",
        state: "open",
      }),
    ]);
    const other = await signUp("Test Handover Other");
    expect((await list(other.cookie)).status).toBe(404);
    // Closed with an answer: posted under what was asked, once, however often it is sent.
    const done = (key: string) =>
      call(`/api/telegram/groups/${group.id}/handovers/${handovers[0]!.id}`, {
        cookie: me.cookie,
        idempotencyKey: key,
        body: { state: "done", say: "Booked: the hall is ours on Sunday from 10." },
      });
    const now = sentTo(chat).length;
    expect(await json(await done("handover-1"))).toMatchObject({ said: true, handover: { state: "done" } });
    expect(sentTo(chat)).toHaveLength(now + 1);
    expect(sentTo(chat).at(-1)).toMatchObject({
      text: "Booked: the hall is ours on Sunday from 10.",
      replyTo: 40,
    });
    expect(await json(await done("handover-1"))).toMatchObject({ said: true });
    expect(await json(await done("handover-2"))).toMatchObject({ said: true });
    expect(sentTo(chat)).toHaveLength(now + 1);
    // No longer open; still there with everything.
    expect(await openCount()).toBe(0);
    expect((await json<{ handovers: unknown[] }>(await list())).handovers).toEqual([]);
    expect((await json<{ handovers: unknown[] }>(await list(me.cookie, "?show=all"))).handovers).toHaveLength(
      1,
    );
  });

  it("hands over nothing for a batch of two people, forgets all with the group, and says no answer went when the bot is out", async () => {
    const { me, chat, group } = await ready("Test Handover Edges");
    const CHITRA = { id: 963, first_name: "Test Chitra" };
    // Two people at once: whose request it is can't be known, so none is handed over.
    await ask(chat, 60, "hello");
    await say(
      chat,
      61,
      '@fake_test_bot Test look up hand_over {"what":"Book a van"}',
      {
        entities: [{ type: "mention", offset: 0, length: 14 }],
      },
      CHITRA,
    );
    await runDurableObjectAlarm(stubOf(chat));
    expect(sentTo(chat).at(-1)!.text).toContain("more than one person wrote to you at once");
    // One handed over; the bot is then taken out of the group: closing it posts nothing, and says so.
    await ask(chat, 62, 'Test look up hand_over {"what":"Book a van"}');
    await runDurableObjectAlarm(stubOf(chat));
    const list = async () =>
      (
        await json<{ handovers: { id: string }[] }>(
          await call(`/api/telegram/groups/${group.id}/handovers?show=all`, { cookie: me.cookie }),
        )
      ).handovers;
    const [one] = await list();
    await hook({ my_chat_member: { chat, new_chat_member: { status: "kicked" } } });
    const closed = await call(`/api/telegram/groups/${group.id}/handovers/${one!.id}`, {
      cookie: me.cookie,
      body: { say: "Booked." },
      idempotencyKey: "handover-out-1",
    });
    expect(await json(closed)).toMatchObject({ said: false, handover: { id: one!.id, state: "done" } });
    // Taken off the account and linked again: nothing of before is there.
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const { code } = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    await say(chat, 70, `/link ${code}`, {}, ANU);
    const { groups } = await json<{ groups: { id: string; title: string }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    const again = groups.find((g) => g.title === chat.title)!;
    expect(
      (
        await json<{ handovers: unknown[] }>(
          await call(`/api/telegram/groups/${again.id}/handovers?show=all`, { cookie: me.cookie }),
        )
      ).handovers,
    ).toEqual([]);
  });
});
