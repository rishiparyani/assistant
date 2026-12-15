// Telegram groups: topics, and deleting only after the person's own Approve tap. Telegram is a
// stand-in (TELEGRAM_FAKE); every name and message here is made up.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeLastMessageId,
  fakeNext,
  fakeRewrites,
  fakeSent,
  fakeTopics,
  fakeMessagesDeleted,
  fakeTopicsDeleted,
  fakeUndeletable,
  fakeDeleteGone,
  deleteOne,
} from "../src/core/telegram/client.ts";
import { telegramOperations } from "../src/core/telegram/operations.ts";
import {
  type Msg,
  type Topic,
  forum,
  hook,
  inTopic,
  link,
  messagesOf,
  newChat,
  nextTap,
  read,
  said,
  topicNotice,
  topicsOf,
} from "./telegram-kit.ts";

describe("Telegram groups: topics and deleting", () => {
  it("keeps each message with its topic, and reads one topic or the rest", async () => {
    const me = await signUp("Test Tele Topics");
    const { chat, group } = await link(me, forum("Test Building Topics"));
    await hook(topicNotice(chat, 10, 10, { forum_topic_created: { name: "Water tank" } }));
    await hook(inTopic(chat, 11, 10, "Cleaning is on Sunday", { reply_to_message: { message_id: 10 } }));
    await hook(said(chat, 12, "Lift is working again"));
    // A topic made before the bot could see it is known from the first thing said in it,
    // by the name that message carries.
    await hook(
      inTopic(chat, 21, 20, "Guard changes at nine", {
        reply_to_message: { message_id: 20, forum_topic_created: { name: "Gate" } },
      }),
    );
    await hook(inTopic(chat, 22, 10, "Noted", { reply_to_message: { message_id: 11 } }));

    const topics = await topicsOf(me.cookie, group.id);
    expect(topics.map((t) => [t.name, t.messages, t.closed])).toEqual([
      ["Water tank", 2, false],
      ["Gate", 1, false],
    ]);
    const tank = topics[0]!;
    const all = await messagesOf(me.cookie, group.id);
    expect(all.map((m) => [m.text, m.topic_id])).toEqual([
      ["Cleaning is on Sunday", tank.id],
      ["Lift is working again", null],
      ["Guard changes at nine", topics[1]!.id],
      ["Noted", tank.id],
    ]);
    // "Replying" to the notice that made the topic is only where the message is.
    expect(all[0]!.reply_to).toBeNull();
    expect(all[3]!.reply_to).toBe(all[0]!.id);
    expect((await messagesOf(me.cookie, group.id, `?topic_id=${tank.id}`)).map((m) => m.text)).toEqual([
      "Cleaning is on Sunday",
      "Noted",
    ]);
    expect((await messagesOf(me.cookie, group.id, "?topic_id=general")).map((m) => m.text)).toEqual([
      "Lift is working again",
    ]);
    // Paging stays inside the topic.
    const newer = await messagesOf(me.cookie, group.id, `?topic_id=${tank.id}&after=${all[0]!.id}`);
    expect(newer.map((m) => m.text)).toEqual(["Noted"]);
    expect((await read(me.cookie, group.id, "?topic_id=01JNOSUCHTOPIC0000000000000")).status).toBe(404);
    const { groups } = await json<{ groups: { id: string; topics: boolean }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    expect(groups.find((g) => g.id === group.id)?.topics).toBe(true);
  });

  it("follows a topic renamed, closed and opened again, in any order and twice", async () => {
    const me = await signUp("Test Tele Topic News");
    const { chat, group } = await link(me, forum("Test Topic News"));
    // The rename arrives before the notice that the topic was made (and that one twice).
    await hook(topicNotice(chat, 31, 30, { forum_topic_edited: { name: "Parking, new" } }));
    await hook(topicNotice(chat, 30, 30, { forum_topic_created: { name: "Parking" } }));
    await hook(topicNotice(chat, 30, 30, { forum_topic_created: { name: "Parking" } }));
    let topics = await topicsOf(me.cookie, group.id);
    expect(topics).toHaveLength(1);
    // The made-with name is news too, so the later of the two deliveries stands; a message's
    // own copy of that name never replaces one already known.
    await hook(topicNotice(chat, 32, 30, { forum_topic_edited: { name: "Parking, new" } }));
    await hook(
      inTopic(chat, 33, 30, "Slot 12 is free", {
        reply_to_message: { message_id: 30, forum_topic_created: { name: "Parking" } },
      }),
    );
    topics = await topicsOf(me.cookie, group.id);
    expect(topics[0]!.name).toBe("Parking, new");
    await hook(topicNotice(chat, 34, 30, { forum_topic_closed: {} }));
    const post = (key: string) =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Slot 14 too", topic_id: topics[0]!.id },
        idempotencyKey: key,
      });
    const before = fakeSent.length;
    expect((await post("tele-topic-closed-1")).status).toBe(409);
    expect(fakeSent).toHaveLength(before);
    await hook(topicNotice(chat, 35, 30, { forum_topic_reopened: {} }));
    expect((await post("tele-topic-closed-2")).status).toBe(201);
    expect(fakeSent.at(-1)).toMatchObject({ topic: 30, text: "Slot 14 too" });
    // The older "closed" and the first name, delivered again after the newer news: nothing
    // goes back.
    await hook(topicNotice(chat, 34, 30, { forum_topic_closed: {} }));
    await hook(topicNotice(chat, 30, 30, { forum_topic_created: { name: "Parking" } }));
    topics = await topicsOf(me.cookie, group.id);
    expect(topics[0]).toMatchObject({ name: "Parking, new", closed: false });
    expect((await post("tele-topic-closed-3")).status).toBe(201);
  });

  // Decision 2026-12-15 "Deleting messages waits for the same Approve tap".
  it("deletes messages in Telegram only after the person's own Approve tap, and only the ones asked for", async () => {
    const me = await signUp("Test Tele Sweep");
    const { chat, group } = await link(me, forum("Test Sweep"));
    const other = await signUp("Test Tele Sweep Other");
    type Ask = {
      request: { id: string; state: string; reason: string | null; what: string; messages: number | null };
    };
    const made = await call(`/api/telegram/groups/${group.id}/topics`, {
      cookie: me.cookie,
      body: { name: "Garden shed" },
      idempotencyKey: "tele-sweep-topic",
    });
    expect(made.status).toBe(201);
    const tg = fakeTopics.at(-1)!.topic;
    await hook(said(chat, 51, "Test line one"));
    await hook(said(chat, 52, "Test line two"));
    await hook(said(chat, 53, "Test line three"));
    await hook(said(chat, 54, "Spades are in here", { message_thread_id: tg, is_topic_message: true }));
    const ask = (key: string, body: Record<string, unknown> = {}, cookie = me.cookie) =>
      call(`/api/telegram/groups/${group.id}/messages/delete-request`, { cookie, body, idempotencyKey: key });
    const state = async (id: string) =>
      (
        await json<Ask>(
          await call(`/api/telegram/groups/${group.id}/delete-requests/${id}`, { cookie: me.cookie }),
        )
      ).request;
    const press = (id: string, yes = true) =>
      hook({
        callback_query: {
          id: `sweep-${nextTap()}`,
          from: { id: 501, first_name: "Test" },
          message: { message_id: 1, chat: { id: 501, type: "private" } },
          data: `a:${chat.id}:${id}:${yes ? "y" : "n"}`,
        },
      });
    const texts = async () => (await messagesOf(me.cookie, group.id)).map((m) => m.text);
    const asked = fakeMessagesDeleted.length;

    // Someone else's group, and a message that isn't there: nothing is asked.
    expect((await ask("tele-sweep-1", {}, other.cookie)).status).toBe(404);
    expect((await ask("tele-sweep-2", { message_ids: ["01ARZ3NDEKTSV4RRFFQ69G5FAV"] })).status).toBe(404);
    // An empty list of messages is not "everything": nothing is asked.
    expect((await ask("tele-sweep-2b", { message_ids: [] })).status).toBe(400);

    // Everything outside topics: asking deletes nothing, and says how many it is for.
    const first = await ask("tele-sweep-3");
    expect(first.status).toBe(201);
    const a = (await json<Ask>(first)).request;
    expect(a).toMatchObject({ what: "messages", state: "waiting", messages: 3 });
    expect(fakeSent.at(-1)!.chatId).toBe("501");
    expect(fakeSent.at(-1)!.text).toContain("3 messages that are not in any topic");
    expect(fakeMessagesDeleted.length).toBe(asked);
    expect(await texts()).toHaveLength(4);
    // The same key again is the same request (one private message), also after more was said.
    await hook(said(chat, 55, "Said after asking"));
    const sent = fakeSent.length;
    expect((await json<Ask>(await ask("tele-sweep-3"))).request.id).toBe(a.id);
    expect(fakeSent.length).toBe(sent);

    // Approve: Telegram is asked for exactly those three, one at a time, and they are let go
    // of here. The topic's message and the one said after asking stay.
    await press(a.id);
    expect(fakeMessagesDeleted.slice(asked)).toEqual(
      [51, 52, 53].map((id) => ({ chatId: String(chat.id), messageIds: [id] })),
    );
    expect(await texts()).toEqual(expect.arrayContaining(["Spades are in here", "Said after asking"]));
    expect(await texts()).toHaveLength(2);
    expect(await state(a.id)).toMatchObject({ state: "done", deleted: 3, not_found: 0, refused: 0 });
    expect(fakeRewrites.at(-1)!.text).toContain("Approved: Telegram deleted 3 of 3.");
    // Approve tapped again deletes nothing more; Telegram telling one again doesn't bring it back.
    await press(a.id);
    expect(fakeMessagesDeleted.length).toBe(asked + 3);
    await hook(said(chat, 52, "Test line two"));
    expect(await texts()).toHaveLength(2);

    // Named messages. Declined: nothing happens.
    const late = (await messagesOf(me.cookie, group.id)).find((m) => m.text === "Said after asking")!;
    const b = (await json<Ask>(await ask("tele-sweep-4", { message_ids: [late.id] }))).request;
    expect(b).toMatchObject({ what: "messages", messages: 1 });
    expect(b.id).not.toBe(a.id);
    await press(b.id, false);
    expect(await state(b.id)).toMatchObject({ state: "declined" });
    expect(fakeMessagesDeleted.length).toBe(asked + 3);
    // Telegram refuses (the bot may not delete there): it deleted none, which is told as
    // failed, never "done", and the message is still kept.
    const c = (await json<Ask>(await ask("tele-sweep-5", { message_ids: [late.id] }))).request;
    fakeNext.refused = true;
    await press(c.id);
    expect(await state(c.id)).toMatchObject({
      state: "failed",
      reason: "nothing_deleted",
      deleted: 0,
      refused: 1,
    });
    expect(await texts()).toContain("Said after asking");
    // Asked and approved again, it goes; then nothing is left outside topics to ask for.
    const d = (await json<Ask>(await ask("tele-sweep-6", { message_ids: [late.id] }))).request;
    await press(d.id);
    expect(fakeMessagesDeleted.at(-1)).toEqual({ chatId: String(chat.id), messageIds: [55] });
    expect(await texts()).toEqual(["Spades are in here"]);
    // Keyed posts: deleting one message lets go of its remembered answer only. The other
    // post's repeat is still answered with what it made.
    const post = (key: string, text: string) =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text },
        idempotencyKey: key,
      });
    const stays = await json<{ message: { id: string } }>(
      await post("tele-sweep-post-1", "Test post that stays"),
    );
    const goes = await json<{ message: { id: string } }>(
      await post("tele-sweep-post-2", "Test post that goes"),
    );
    const e = (await json<Ask>(await ask("tele-sweep-8", { message_ids: [goes.message.id] }))).request;
    await press(e.id);
    expect(await state(e.id)).toMatchObject({ state: "done" });
    const posts = fakeSent.length;
    const again = await post("tele-sweep-post-1", "Test post that stays");
    expect(again.status).toBeLessThan(300);
    expect((await json<{ message: { id: string } }>(again)).message.id).toBe(stays.message.id);
    expect(await json(await post("tele-sweep-post-2", "Test post that goes"))).toMatchObject({
      error: { details: { reason: "erased" } },
    });
    expect(fakeSent.length).toBe(posts);
    const f = (await json<Ask>(await ask("tele-sweep-9", { message_ids: [stays.message.id] }))).request;
    await press(f.id);
    // A request that is over is still told to a repeat of its key, though its messages are gone.
    expect((await json<Ask>(await ask("tele-sweep-6", { message_ids: [late.id] }))).request).toMatchObject({
      id: d.id,
      state: "done",
    });
    expect((await json<Ask>(await ask("tele-sweep-3"))).request).toMatchObject({ id: a.id, state: "done" });
    // The same key for other messages is refused.
    expect((await ask("tele-sweep-3", { message_ids: [late.id] })).status).toBe(409);
    const none = await ask("tele-sweep-7");
    expect(none.status).toBe(409);
    expect(await json(none)).toMatchObject({ error: { details: { reason: "nothing_to_delete" } } });
    // Only counts in the log, never the words.
    const log = await runInDurableObject(env.TELEGRAM.getByName(`tg:${chat.id}`), (_o, s) =>
      s.storage.sql
        .exec<{ after_json: string }>(
          `select after_json from _audit where action = 'telegram.messages_delete'`,
        )
        .toArray(),
    );
    // One entry with each message let go of (a refused one changed nothing here).
    expect(log.map((l) => l.after_json)).toEqual(Array.from({ length: 6 }, () => '{"message":"deleted"}'));
  });

  // Owner, 2026-12-15: a delete said "done" and the messages were still there.
  it("looks up what a clear keeps by its time, never by reading every message", async () => {
    const plans = await runInDurableObject(env.TELEGRAM.getByName("tg:-1009990001"), (_o, s) =>
      [
        `select tg_id, topic, at from messages where at > ?
         union select tg_id, topic, at from erased_ids where at > ?`,
        `select tg_id from erased_ids where topic is null and at > ?`,
      ].map((q) =>
        s.storage.sql
          .exec<{ detail: string }>(
            `explain query plan ${q}`,
            ...q
              .split("?")
              .slice(1)
              .map(() => "x"),
          )
          .toArray()
          .map((r) => r.detail),
      ),
    );
    for (const plan of plans) {
      expect(plan.some((d) => /^SCAN (messages|erased_ids)\b(?! USING)/.test(d))).toBe(false);
      expect(plan.some((d) => /^SEARCH (messages|erased_ids)/.test(d))).toBe(true);
    }
  });

  it("tells how many Telegram deleted, carries a long list on, and still reaches messages after a clear", async () => {
    const me = await signUp("Test Tele Sweep Count");
    const { chat, group } = await link(me, forum("Test Sweep Count"));
    type Req = {
      id: string;
      state: string;
      reason: string | null;
      deleted: number | null;
      refused: number | null;
      not_found: number | null;
    };
    const ask = (key: string, path = "messages/delete-request") =>
      call(`/api/telegram/groups/${group.id}/${path}`, { cookie: me.cookie, body: {}, idempotencyKey: key });
    const state = async (id: string) =>
      (
        await json<{ request: Req }>(
          await call(`/api/telegram/groups/${group.id}/delete-requests/${id}`, { cookie: me.cookie }),
        )
      ).request;
    let taps = 0;
    const press = (id: string) =>
      hook({
        callback_query: {
          id: `sweep-count-${++taps}`,
          from: { id: 501, first_name: "Test" },
          message: { message_id: 1, chat: { id: 501, type: "private" } },
          data: `a:${chat.id}:${id}:y`,
        },
      });
    const stub = env.TELEGRAM.getByName(`tg:${chat.id}`);
    const texts = async () => (await messagesOf(me.cookie, group.id)).map((m) => m.text);

    // 45 messages: more than one go deletes. One Telegram won't delete, one is already gone there.
    for (let i = 0; i < 45; i++) await hook(said(chat, 100 + i, `Test line ${i}`));
    fakeUndeletable.add(110);
    const a = (await json<{ request: Req }>(await ask("tele-count-1"))).request;
    await press(a.id);
    // The first go: forty, and the private message says how far it got; nothing is "done" yet.
    expect(await state(a.id)).toMatchObject({ state: "approved", deleted: 39, refused: 1 });
    expect(fakeRewrites.at(-1)!.text).toContain("Approved: deleting. 40 of 45 done so far.");
    // Telegram can't be reached for the next one: that go stops, and the next one carries on.
    fakeNext.lost = true;
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await state(a.id)).toMatchObject({ state: "approved", deleted: 39 });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const done = await state(a.id);
    expect(done).toMatchObject({ state: "done", deleted: 44, refused: 1, not_found: 0 });
    expect(fakeRewrites.at(-1)!.text).toContain(
      "Approved: Telegram deleted 44 of 45. 1 Telegram wouldn't delete",
    );
    // The one Telegram wouldn't delete is still kept; the rest are let go of.
    expect(await texts()).toEqual(["Test line 10"]);

    // Telegram deletes none (deleted there by hand already, so it finds neither): told as
    // failed, never "done".
    await hook(said(chat, 200, "Test said again"));
    await hook(said(chat, 201, "Test also said"));
    const c = (await json<{ request: Req }>(await ask("tele-count-3"))).request;
    await deleteOne({ TELEGRAM_FAKE: "1" }, String(chat.id), 200);
    await deleteOne({ TELEGRAM_FAKE: "1" }, String(chat.id), 201);
    await press(c.id);
    expect(await state(c.id)).toMatchObject({
      state: "failed",
      reason: "nothing_deleted",
      deleted: 0,
      not_found: 2,
      refused: 1,
    });
    expect(fakeRewrites.at(-1)!.text).toContain("Telegram deleted none of the 3");
    fakeUndeletable.delete(110);

    // Erased here first: the numbers of what Telegram can still delete stay, so a delete
    // asked afterwards still reaches those messages. One older than 48 hours is not kept.
    await hook(said(chat, 300, "Test before the clear"));
    await hook({
      message: {
        message_id: 301,
        date: Math.floor(Date.now() / 1000) - 3 * 86400,
        chat,
        from: { id: 501, first_name: "Test" },
        text: "Test too old",
      },
    });
    const clear = (await json<{ request: Req }>(await ask("tele-count-4", "kept/delete-request"))).request;
    await press(clear.id);
    expect(await state(clear.id)).toMatchObject({ state: "done" });
    expect(await texts()).toEqual([]);
    const kept = await runInDurableObject(stub, (_o, st) =>
      st.storage.sql
        .exec<{ tg_id: number }>(`select tg_id from erased_ids order by tg_id`)
        .toArray()
        .map((r) => r.tg_id),
    );
    expect(kept).toEqual([110, 300]);
    const d = (await json<{ request: Req & { messages: number } }>(await ask("tele-count-5"))).request;
    expect(d.messages).toBe(2);
    const before = fakeMessagesDeleted.length;
    await press(d.id);
    expect(fakeMessagesDeleted.slice(before)).toEqual(
      [110, 300].map((id) => ({ chatId: String(chat.id), messageIds: [id] })),
    );
    expect(await state(d.id)).toMatchObject({ state: "done", deleted: 2 });
    const left = await runInDurableObject(
      stub,
      (_o, st) => st.storage.sql.exec(`select count(*) as n from erased_ids`).one().n,
    );
    expect(left).toBe(0);
  });

  it("logs each message deleted, even when Telegram stops the run part-way", async () => {
    const me = await signUp("Test Tele Sweep Gone");
    const { chat, group } = await link(me, forum("Test Sweep Gone"));
    for (const id of [71, 72, 73]) await hook(said(chat, id, `Test line ${id}`));
    const asked = await call(`/api/telegram/groups/${group.id}/messages/delete-request`, {
      cookie: me.cookie,
      body: {},
      idempotencyKey: "tele-gone-1",
    });
    const { request } = await json<{ request: { id: string } }>(asked);
    // The bot is taken out of the group after Telegram deleted the first message.
    fakeDeleteGone.add(72);
    await hook({
      callback_query: {
        id: "sweep-gone-1",
        from: { id: 501, first_name: "Test" },
        message: { message_id: 1, chat: { id: 501, type: "private" } },
        data: `a:${chat.id}:${request.id}:y`,
      },
    });
    fakeDeleteGone.delete(72);
    const state = await json<{ request: { state: string; deleted: number } }>(
      await call(`/api/telegram/groups/${group.id}/delete-requests/${request.id}`, { cookie: me.cookie }),
    );
    expect(state.request).toMatchObject({ state: "failed", deleted: 1 });
    const log = await runInDurableObject(env.TELEGRAM.getByName(`tg:${chat.id}`), (_o, s) =>
      s.storage.sql
        .exec<{ after_json: string }>(
          `select after_json from _audit where action = 'telegram.messages_delete'`,
        )
        .toArray(),
    );
    expect(log.map((l) => l.after_json)).toEqual(['{"message":"deleted"}']);
  });

  it("deletes nothing when the group got a new id from Telegram between the asking and the Approve", async () => {
    const me = await signUp("Test Tele Sweep Move");
    const chat = { ...newChat("Test Sweep Move"), type: "group" };
    const { group } = await link(me, chat);
    await hook(said(chat, 61, "Test line before the move"));
    const asked = await call(`/api/telegram/groups/${group.id}/messages/delete-request`, {
      cookie: me.cookie,
      body: {},
      idempotencyKey: "tele-sweep-move-1",
    });
    expect(asked.status).toBe(201);
    const { request } = await json<{ request: { id: string } }>(asked);
    // Telegram turns the group into a supergroup: a new id, and messages numbered from one again.
    const moved = { ...chat, id: chat.id - 5_000_000, type: "supergroup" };
    await hook({ message: { message_id: 62, date: 1_800_000_062, chat, migrate_to_chat_id: moved.id } });
    await hook(said(moved, 61, "Another message with the same number"));
    const before = fakeMessagesDeleted.length;
    for (const id of [chat.id, moved.id])
      await hook({
        callback_query: {
          id: `sweep-move-${id}`,
          from: { id: 501, first_name: "Test" },
          message: { message_id: 1, chat: { id: 501, type: "private" } },
          data: `a:${id}:${request.id}:y`,
        },
      });
    expect(fakeMessagesDeleted.length).toBe(before);
    const kept = (await messagesOf(me.cookie, group.id)).map((m) => m.text);
    expect(kept).toContain("Another message with the same number");
  });

  it("names no tool input the way the tools name a repeat or a confirmation", () => {
    for (const op of telegramOperations) {
      const shape = (op.input as unknown as { shape?: Record<string, unknown> }).shape ?? {};
      expect(Object.keys(shape), op.tool).not.toContain("request_id");
      expect(Object.keys(shape), op.tool).not.toContain("confirm_token");
    }
  });

  it("deletes a topic, or erases what is kept of a group, only after the person's own Approve tap in Telegram", async () => {
    const me = await signUp("Test Tele Clear");
    const { chat, group } = await link(me, forum("Test Clear"));
    const other = await signUp("Test Tele Clear Other");
    type Ask = { request: { id: string; state: string; reason: string | null; what: string } };
    const makeTopic = async (name: string) => {
      const made = await call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name },
        idempotencyKey: `tele-clear-${name}`,
      });
      return { topic: (await json<{ topic: Topic }>(made)).topic, tg: fakeTopics.at(-1)!.topic };
    };
    const { topic, tg } = await makeTopic("Spring clean");
    await hook(said(chat, 41, "Mops are in the shed", { message_thread_id: tg, is_topic_message: true }));
    await hook(said(chat, 42, "Outside any topic"));
    const ask = (key: string, cookie = me.cookie, id = topic.id) =>
      call(`/api/telegram/groups/${group.id}/topics/${id}/delete-request`, {
        cookie,
        body: {},
        idempotencyKey: key,
      });
    const state = async (id: string, cookie = me.cookie) => {
      const res = await call(`/api/telegram/groups/${group.id}/delete-requests/${id}`, { cookie });
      return res.status === 200 ? (await json<Ask>(res)).request.state : res.status;
    };
    // The private chat of the account that sent the link code (501), and the buttons there.
    const mine = { id: 501, type: "private" };
    const press = (id: string, yes: boolean, who = 501, where: Record<string, unknown> = mine) =>
      hook({
        callback_query: {
          id: `approve-${nextTap()}`,
          from: { id: who, first_name: "Test" },
          message: { message_id: 1, chat: where },
          data: `a:${chat.id}:${id}:${yes ? "y" : "n"}`,
        },
      });
    const gone = fakeTopicsDeleted.length;
    const topicIds = async () => (await topicsOf(me.cookie, group.id)).map((t) => t.id);

    // Someone else's group, and a topic that isn't there: nothing is asked.
    const asked = fakeSent.length;
    expect((await ask("tele-clear-1", other.cookie)).status).toBe(404);
    expect((await ask("tele-clear-2", me.cookie, "01ARZ3NDEKTSV4RRFFQ69G5FAV")).status).toBe(404);
    // The bot can't write to the person: nothing waits, and they are told what to do.
    fakeNext.refused = true;
    const unreachable = await ask("tele-clear-3");
    expect(unreachable.status).toBe(409);
    expect(await json(unreachable)).toMatchObject({ error: { details: { reason: "approver_unreachable" } } });
    expect(fakeSent.length).toBe(asked);

    // Asking deletes nothing: the person gets one private message with the two buttons.
    const first = await ask("tele-clear-4");
    expect(first.status).toBe(201);
    const a = (await json<Ask>(first)).request;
    expect(a).toMatchObject({ what: "topic", state: "waiting" });
    expect(fakeSent.length).toBe(asked + 1);
    const dm = fakeSent.at(-1)!;
    expect(dm.chatId).toBe("501");
    expect(dm.text).toContain(`"Spring clean"`);
    expect(dm.keyboard).toEqual([
      [
        { text: "Approve", callback_data: `a:${chat.id}:${a.id}:y` },
        { text: "Decline", callback_data: `a:${chat.id}:${a.id}:n` },
      ],
    ]);
    // The same key, and the same thing asked again while it waits: the same request, no new message.
    expect((await json<Ask>(await ask("tele-clear-4"))).request.id).toBe(a.id);
    expect((await json<Ask>(await ask("tele-clear-5"))).request.id).toBe(a.id);
    expect(fakeSent.length).toBe(asked + 1);
    expect(await topicIds()).toEqual([topic.id]);
    expect(fakeTopicsDeleted.length).toBe(gone);
    // Only who asked reads how it stands.
    expect(await state(a.id, other.cookie)).toBe(404);

    // A tap that isn't the person's own counts for nothing: another account, or the button's
    // data sent from the group.
    await press(a.id, true, 777, { id: 777, type: "private" });
    await press(a.id, true, 777, mine);
    await press(a.id, true, 501, chat);
    expect(await state(a.id)).toBe("waiting");
    expect(fakeTopicsDeleted.length).toBe(gone);

    // Declined: nothing goes, and an Approve after it changes nothing.
    await press(a.id, false);
    expect(await state(a.id)).toBe("declined");
    expect(fakeRewrites.at(-1)).toMatchObject({ chatId: "501", keyboard: [] });
    expect(fakeRewrites.at(-1)!.text).toContain("Declined: nothing was deleted.");
    await press(a.id, true);
    expect(await state(a.id)).toBe("declined");
    expect(await topicIds()).toEqual([topic.id]);

    // Not answered in time: it runs out, and a late Approve deletes nothing.
    const b = (await json<Ask>(await ask("tele-clear-6"))).request;
    expect(b.id).not.toBe(a.id);
    const stub = env.TELEGRAM.getByName(`tg:${chat.id}`);
    await runInDurableObject(stub, (_o, s) => {
      s.storage.sql.exec(
        `update delete_requests set expires_at = ? where id = ?`,
        new Date(Date.now() - 1000).toISOString(),
        b.id,
      );
    });
    expect(await state(b.id)).toBe("expired");
    await press(b.id, true);
    expect(await state(b.id)).toBe("expired");
    expect(fakeTopicsDeleted.length).toBe(gone);

    // Approved, but Telegram says no: it is told as failed, and nothing is let go of here.
    const c = (await json<Ask>(await ask("tele-clear-7"))).request;
    fakeNext.refused = true;
    await press(c.id, true);
    const failed = await json<Ask>(
      await call(`/api/telegram/groups/${group.id}/delete-requests/${c.id}`, { cookie: me.cookie }),
    );
    expect(failed.request).toMatchObject({ state: "failed", reason: "topic_delete_unavailable" });
    expect(await topicIds()).toEqual([topic.id]);

    // A post made with a key inside the topic: its remembered answer holds its words.
    const keyed = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Buckets by the door", topic_id: topic.id },
        idempotencyKey: "tele-clear-keyed",
      });
    expect((await keyed()).status).toBe(201);
    expect(JSON.stringify(await json(await keyed()))).toContain("Buckets by the door");
    const posted = fakeSent.length;
    // Approved, and tapped again while Telegram is still answering: deleted once, in Telegram
    // and here, and the second tap doesn't read the first one's unfinished work as a failure.
    const d = (await json<Ask>(await ask("tele-clear-8"))).request;
    let letGo!: () => void;
    fakeNext.hold = new Promise<void>((r) => (letGo = r));
    const firstTap = press(d.id, true);
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const secondTap = press(d.id, true);
    await new Promise((r) => setTimeout(r, 100));
    letGo();
    await Promise.all([firstTap, secondTap]);
    await press(d.id, true);
    // The keyed post's words are gone from what is remembered, and its repeat posts nothing.
    const repeat = await keyed();
    expect(repeat.status).toBe(409);
    expect(JSON.stringify(await json(repeat))).not.toContain("Buckets by the door");
    // (One more since then: the bot's private message asking for this approval.)
    expect(fakeSent.length).toBe(posted + 1);
    expect(await state(d.id)).toBe("done");
    expect(fakeTopicsDeleted.slice(gone)).toEqual([{ chatId: String(chat.id), topic: tg }]);
    expect(await topicIds()).toEqual([]);
    expect(fakeRewrites.at(-1)!.text).toContain("Approved: the topic is deleted.");
    const texts = async () => (await messagesOf(me.cookie, group.id)).map((m) => m.text);
    expect(await texts()).not.toContain("Mops are in the shed");
    expect(await texts()).toContain("Outside any topic");
    // Telegram telling an old message of the deleted topic again brings neither it nor the topic back.
    await hook(said(chat, 41, "Mops are in the shed", { message_thread_id: tg, is_topic_message: true }));
    expect(await texts()).not.toContain("Mops are in the shed");
    expect(await topicIds()).toEqual([]);

    // A key that found a request already waiting is answered with that request afterwards too.
    const shed = await makeTopic("Shed");
    const askShed = (key: string) => ask(key, me.cookie, shed.topic.id);
    // Something said in it, numbered above everything else the group will hold.
    const hoses = fakeLastMessageId() + 50_000;
    const inShed = said(chat, hoses, "Hoses coiled", { message_thread_id: shed.tg, is_topic_message: true });
    await hook(inShed);
    expect(await texts()).toContain("Hoses coiled");
    const h = (await json<Ask>(await askShed("tele-clear-shed-1"))).request;
    expect((await json<Ask>(await askShed("tele-clear-shed-2"))).request.id).toBe(h.id);
    // A post on its way into the topic while it is deleted keeps nothing when it lands.
    let land!: () => void;
    fakeNext.hold = new Promise<void>((r) => (land = r));
    const intoShed = call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Rakes on the left", topic_id: shed.topic.id },
      idempotencyKey: "tele-clear-shed-post",
    });
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    await press(h.id, true);
    expect(await state(h.id)).toBe("done");
    land();
    expect((await intoShed).status).toBe(409);
    expect(await texts()).not.toContain("Rakes on the left");
    const asks = fakeSent.length;
    const replay = await askShed("tele-clear-shed-2");
    expect(replay.status).toBe(201);
    expect((await json<Ask>(replay)).request).toMatchObject({ id: h.id, state: "done" });
    expect(fakeSent.length).toBe(asks);

    // Two topics approved one right after the other, the first still at Telegram: both go.
    const [loft, porch] = [await makeTopic("Loft"), await makeTopic("Porch")];
    const l = (await json<Ask>(await ask("tele-clear-loft", me.cookie, loft.topic.id))).request;
    const p = (await json<Ask>(await ask("tele-clear-porch", me.cookie, porch.topic.id))).request;
    let both!: () => void;
    fakeNext.hold = new Promise<void>((r) => (both = r));
    const tapLoft = press(l.id, true);
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const tapPorch = press(p.id, true);
    await new Promise((r) => setTimeout(r, 100));
    both();
    await Promise.all([tapLoft, tapPorch]);
    expect([await state(l.id), await state(p.id)]).toEqual(["done", "done"]);
    expect(await topicIds()).toEqual([]);

    // Starting afresh: a form was set up and run, then everything kept is asked to go.
    const form = { title: "Chores", steps: [{ label: "Chore", kind: "choice", choices: ["Sweep", "Dust"] }] };
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/forms/chore`, {
          method: "PUT",
          cookie: me.cookie,
          body: form,
        })
      ).status,
    ).toBe(200);
    await hook(said(chat, 43, "/chore"));
    const entries = async () =>
      (
        await json<{ entries: unknown[] }>(
          await call(`/api/telegram/groups/${group.id}/form-entries`, { cookie: me.cookie }),
        )
      ).entries;
    expect(await entries()).toHaveLength(1);
    const clear = (key: string, cookie = me.cookie) =>
      call(`/api/telegram/groups/${group.id}/kept/delete-request`, { cookie, body: {}, idempotencyKey: key });
    expect((await clear("tele-clear-9", other.cookie)).status).toBe(404);
    const e = (await json<Ask>(await clear("tele-clear-9"))).request;
    expect(e).toMatchObject({ what: "kept", state: "waiting" });
    expect(fakeSent.at(-1)!.text).toContain("1 form entries");
    // A topic asked to go while the clearing waits, approved after it: there is nothing left to delete.
    const late = await makeTopic("Attic");
    const f = (await json<Ask>(await ask("tele-clear-10", me.cookie, late.topic.id))).request;
    expect(await entries()).toHaveLength(1);
    expect(await texts()).toContain("Outside any topic");
    await press(e.id, true);
    expect(await state(e.id)).toBe("done");
    expect(await texts()).toEqual([]);
    expect(await entries()).toEqual([]);
    const before = fakeTopicsDeleted.length;
    await press(f.id, true);
    expect(await state(f.id)).toBe("failed");
    expect(fakeTopicsDeleted.length).toBe(before);
    // A post on its way to Telegram while everything is erased keeps nothing when it lands.
    let release!: () => void;
    fakeNext.hold = new Promise<void>((r) => (release = r));
    const sending = call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Sent just before the clearing" },
    });
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const outside = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Kept with a key" },
        idempotencyKey: "tele-clear-keyed-2",
      });
    expect((await outside()).status).toBe(201);
    const g = (await json<Ask>(await clear("tele-clear-12"))).request;
    await press(g.id, true);
    expect(await state(g.id)).toBe("done");
    release();
    expect((await sending).status).toBe(409);
    expect(await texts()).toEqual([]);
    const sentSoFar = fakeSent.length;
    const again = await outside();
    expect(await json(again)).toMatchObject({ error: { details: { reason: "erased" } } });
    expect(fakeSent.length).toBe(sentSoFar);
    const remembered = await runInDurableObject(stub, (_o, s) =>
      s.storage.sql.exec<{ response_json: string | null }>(`select response_json from sends`).toArray(),
    );
    expect(JSON.stringify(remembered)).not.toContain("Kept with a key");
    // A topic made in Telegram itself, known here only from its notice (numbered above every message).
    const cellar = {
      message: {
        message_id: fakeLastMessageId() + 90_000,
        date: 1_800_090_000,
        chat,
        from: { id: 501, first_name: "Test" },
        message_thread_id: 4242,
        forum_topic_created: { name: "Cellar" },
      },
    };
    await hook(cellar);
    expect((await topicsOf(me.cookie, group.id)).map((t) => t.name)).toEqual(["Cellar"]);
    // Cleared once more with nothing said in between: what went the first time still stays gone.
    const again2 = (await json<Ask>(await clear("tele-clear-once-more"))).request;
    await press(again2.id, true);
    expect(await state(again2.id)).toBe("done");
    await hook(said(chat, 42, "Outside any topic"));
    expect(await texts()).toEqual([]);
    // The link and the form are still there, and the group goes on as before.
    const forms = await json<{ forms: { command: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/forms`, { cookie: me.cookie }),
    );
    expect(forms.forms.map((x) => x.command)).toEqual(["chore"]);
    // What was said before the clearing, told again by Telegram, stays erased.
    await hook(said(chat, 42, "Outside any topic"));
    expect(await texts()).toEqual([]);
    // The notice of a topic that was cleared, told again, doesn't bring the topic back.
    await hook(cellar);
    expect(await topicIds()).toEqual([]);
    // A topic deleted before the clearings is still known as deleted after them.
    await hook(inShed);
    expect(await texts()).toEqual([]);
    expect(await topicIds()).toEqual([]);
    // (Numbers above the bot's own: Telegram counts everyone's messages in one row.)
    await hook(said(chat, fakeLastMessageId() + 100_000, "A fresh start"));
    expect(await texts()).toEqual(["A fresh start"]);
    await hook(said(chat, fakeLastMessageId() + 200_000, "/chore"));
    expect(await entries()).toHaveLength(1);

    // The account that linked isn't known: nothing can be asked, and the way out is told.
    await runInDurableObject(stub, (_o, s) => {
      s.storage.sql.exec(`delete from _meta where key = 'linker_tg'`);
    });
    const unknown = await clear("tele-clear-11");
    expect(unknown.status).toBe(409);
    expect(await json(unknown)).toMatchObject({ error: { details: { reason: "approver_unknown" } } });
    // Nothing of what was asked or answered is written into the log: only what kind, and ids.
    const logged = await runInDurableObject(stub, (_o, s) =>
      s.storage.sql
        .exec<{ after_json: string | null }>(`select * from _audit where action like 'telegram.delete_%'`)
        .toArray(),
    );
    expect(logged.length).toBeGreaterThan(5);
    expect(JSON.stringify(logged)).not.toContain("Spring clean");
  });

  it("makes a topic once per key, and posts and replies inside it", async () => {
    const me = await signUp("Test Tele Topic Make");
    const { chat, group } = await link(me, forum("Test Topic Make"));
    const make = (name: string, key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name },
        idempotencyKey: key,
      });
    const before = fakeTopics.length;
    const made = await make("Garden day", "tele-topic-make-1");
    expect(made.status).toBe(201);
    const { topic } = await json<{ topic: Topic }>(made);
    expect(topic).toMatchObject({ name: "Garden day", closed: false, messages: 0 });
    // The same request again is answered, not made again.
    expect((await json<{ topic: Topic }>(await make("Garden day", "tele-topic-make-1"))).topic.id).toBe(
      topic.id,
    );
    expect(fakeTopics.slice(before)).toHaveLength(1);
    const tg = fakeTopics.at(-1)!.topic;
    // Telegram's own notice of it, arriving after (and twice), is the same topic.
    await hook(topicNotice(chat, tg, tg, { forum_topic_created: { name: "Garden day" } }));
    await hook(topicNotice(chat, tg, tg, { forum_topic_created: { name: "Garden day" } }));
    expect((await topicsOf(me.cookie, group.id)).map((t) => t.id)).toEqual([topic.id]);
    // The same name again, as a new request: refused, with the topic that has it.
    const again = await make("garden day", "tele-topic-make-2");
    expect(again.status).toBe(409);
    expect(await json(again)).toMatchObject({
      error: { details: { reason: "name_taken", topic_id: topic.id } },
    });
    expect(fakeTopics.slice(before)).toHaveLength(1);

    const posted = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Bring gloves", topic_id: topic.id },
      idempotencyKey: "tele-topic-post-1",
    });
    expect(posted.status).toBe(201);
    const { message } = await json<{ message: Msg }>(posted);
    expect(message.topic_id).toBe(topic.id);
    expect(fakeSent.at(-1)).toMatchObject({ topic: tg, text: "Bring gloves" });
    // A reply goes where the message replied to is, with no topic named.
    await hook(inTopic(chat, 41, tg, "What time?", { reply_to_message: { message_id: tg } }));
    const asked = (await messagesOf(me.cookie, group.id, `?topic_id=${topic.id}`)).find(
      (m) => m.text === "What time?",
    )!;
    const reply = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Ten o'clock", reply_to: asked.id },
      idempotencyKey: "tele-topic-post-2",
    });
    expect((await json<{ message: Msg }>(reply)).message.topic_id).toBe(topic.id);
    expect(fakeSent.at(-1)).toMatchObject({ topic: tg, replyTo: 41 });
    // A reply named for another topic is refused, and nothing is posted.
    await hook(said(chat, 42, "Outside every topic"));
    const outside = (await messagesOf(me.cookie, group.id, "?topic_id=general")).find(
      (m) => m.text === "Outside every topic",
    )!;
    const sentBefore = fakeSent.length;
    const wrong = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Lost", reply_to: outside.id, topic_id: topic.id },
      idempotencyKey: "tele-topic-post-3",
    });
    expect(wrong.status).toBe(409);
    expect(fakeSent).toHaveLength(sentBefore);
  });

  it("makes one topic when two requests ask for the same name at the same moment", async () => {
    const me = await signUp("Test Tele Topic Race");
    const { group } = await link(me, forum("Test Topic Race"));
    const make = (key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name: "Bins" },
        idempotencyKey: key,
      });
    const before = fakeTopics.length;
    let release!: () => void;
    fakeNext.hold = new Promise<void>((r) => (release = r));
    const first = make("tele-topic-race-1");
    // The first is with Telegram; the second arrives meanwhile, under another key.
    await new Promise((r) => setTimeout(r, 150));
    const second = await make("tele-topic-race-2");
    expect(second.status).toBe(409);
    expect(await json(second)).toMatchObject({ error: { details: { reason: "name_taken" } } });
    release();
    expect((await first).status).toBe(201);
    expect(fakeTopics.slice(before)).toHaveLength(1);
    // Once it is made, the name is free to nobody, and the reservation is gone with a refusal.
    expect((await make("tele-topic-race-3")).status).toBe(409);
    fakeNext.refused = true;
    const other = (key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name: "Lights" },
        idempotencyKey: key,
      });
    expect((await other("tele-topic-race-4")).status).toBe(409);
    expect((await other("tele-topic-race-5")).status).toBe(201);
  });

  it("says why a topic could not be made, and never makes one twice for a lost answer", async () => {
    const me = await signUp("Test Tele Topic Fail");
    const { group } = await link(me, newChat("Test Topic Fail"));
    const make = (key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name: "Stairs" },
        idempotencyKey: key,
      });
    // Telegram says no (topics are off, or the bot may not manage them): said plainly, and
    // the same request can be tried again once that is put right.
    fakeNext.refused = true;
    const refused = await make("tele-topic-fail-1");
    expect(refused.status).toBe(409);
    expect(await json(refused)).toMatchObject({ error: { details: { reason: "topics_unavailable" } } });
    expect((await make("tele-topic-fail-1")).status).toBe(201);
    // Telegram's answer never arrives: it may have been made, so the key is never used again.
    const other = await signUp("Test Tele Topic Lost");
    const theirs = await link(other, newChat("Test Topic Lost"));
    const lost = () =>
      call(`/api/telegram/groups/${theirs.group.id}/topics`, {
        cookie: other.cookie,
        body: { name: "Roof" },
        idempotencyKey: "tele-topic-lost-1",
      });
    const before = fakeTopics.length;
    fakeNext.lost = true;
    expect(await json(await lost())).toMatchObject({
      error: { details: { reason: "send_outcome_unknown" } },
    });
    expect(await json(await lost())).toMatchObject({
      error: { details: { reason: "send_outcome_unknown" } },
    });
    expect(fakeTopics.slice(before)).toHaveLength(1);
  });

  it("keeps topics to the people who linked the group, and lets them go with it", async () => {
    const me = await signUp("Test Tele Topic Mine");
    const them = await signUp("Test Tele Topic Theirs");
    const { chat, group } = await link(me, forum("Test Topic Mine"));
    await hook(topicNotice(chat, 50, 50, { forum_topic_created: { name: "Post room" } }));
    expect((await call(`/api/telegram/groups/${group.id}/topics`, { cookie: them.cookie })).status).toBe(404);
    const before = fakeTopics.length;
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/topics`, {
          cookie: them.cookie,
          body: { name: "Mine now" },
          idempotencyKey: "tele-topic-mine-1",
        })
      ).status,
    ).toBe(404);
    expect(fakeTopics).toHaveLength(before);
    // Taken off and linked again: the topics kept for them went with the messages.
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const again = await link(me, chat);
    expect(await topicsOf(me.cookie, again.group.id)).toEqual([]);
  });

  // Buttons under the bot's messages, and polls.
});
