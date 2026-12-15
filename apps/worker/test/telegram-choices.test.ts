// Telegram groups: buttons people tap and polls. Telegram is a stand-in (TELEGRAM_FAKE);
// every name and message here is made up.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeEdits, fakeLastMessageId, fakeNext, fakeSent, fakeToasts } from "../src/core/telegram/client.ts";
import {
  ANU,
  BIJU,
  type Msg,
  type WithButtons,
  forum,
  hook,
  lastFrom,
  link,
  newChat,
  read,
  tap,
  topicNotice,
  topicsOf,
} from "./telegram-kit.ts";

describe("Telegram groups: choices and polls", () => {
  it("posts buttons: links open, choices are counted one per person and read back", async () => {
    const me = await signUp("Test Tele Buttons");
    const { chat, group } = await link(me);
    const posted = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Water is off on Saturday morning. Are you home?",
        buttons: [{ text: "Home" }, { text: "Away" }, { text: "Notice", url: "https://example.com/notice" }],
      },
      idempotencyKey: "tele-buttons-1",
    });
    expect(posted.status).toBe(201);
    const sent = fakeSent.at(-1)!;
    // The choices side by side, the link on its own row.
    expect(sent.keyboard).toEqual([
      [
        { text: "Home", callback_data: "c:0" },
        { text: "Away", callback_data: "c:1" },
      ],
      [{ text: "Notice", url: "https://example.com/notice" }],
    ]);
    const view = (await json<{ message: WithButtons }>(posted)).message;
    expect(view.links).toEqual([{ text: "Notice", url: "https://example.com/notice" }]);
    expect(view.choices).toEqual([
      { text: "Home", people: [] },
      { text: "Away", people: [] },
    ]);
    const tg = fakeLastMessageId();
    const stored = await lastFrom(me.cookie, group.id, "Water is off on Saturday morning. Are you home?");
    expect(stored.choices?.map((c) => c.people)).toEqual([[], []]);

    await tap(chat, tg, ANU, "c:0");
    await tap(chat, tg, BIJU, "c:1");
    expect(fakeToasts.at(-1)?.text).toBe("Noted: Away");
    // Changing one's mind moves the choice; it is never counted twice.
    await tap(chat, tg, ANU, "c:1");
    let now = await lastFrom(me.cookie, group.id, stored.text);
    expect(now.choices).toEqual([
      { text: "Home", people: [] },
      { text: "Away", people: ["Test Biju", "Test Anu"] },
    ]);
    expect(fakeEdits.at(-1)?.keyboard[0]).toEqual([
      { text: "Home", callback_data: "c:0" },
      { text: "Away · 2", callback_data: "c:1" },
    ]);
    // The same one again takes it back.
    await tap(chat, tg, ANU, "c:1");
    expect(fakeToasts.at(-1)?.text).toBe("Taken back: Away");
    now = await lastFrom(me.cookie, group.id, stored.text);
    expect(now.choices?.[1]?.people).toEqual(["Test Biju"]);
  });

  it("counts a tap delivered twice once, and ignores taps that name nothing here", async () => {
    const me = await signUp("Test Tele Taps");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Lift repair on Monday. OK?",
        buttons: [{ text: "OK" }, { text: "Rules", url: "https://example.com/r" }],
      },
      idempotencyKey: "tele-taps-1",
    });
    const stored = await lastFrom(me.cookie, group.id, "Lift repair on Monday. OK?");
    const tg = fakeLastMessageId();
    // Telegram delivers the same tap again (its first call wasn't answered in time): still one.
    await tap(chat, tg, ANU, "c:0", "tap-same-1");
    await tap(chat, tg, ANU, "c:0", "tap-same-1");
    expect((await lastFrom(me.cookie, group.id, stored.text)).choices).toEqual([
      { text: "OK", people: ["Test Anu"] },
    ]);
    const edits = fakeEdits.length;
    // A link is not a choice; nor is a number past the end, other words, or another message.
    for (const data of ["c:1", "c:7", "x", "c:-1"]) await tap(chat, tg, BIJU, data);
    await tap(chat, tg + 5000, BIJU, "c:0");
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
    expect(fakeEdits).toHaveLength(edits);
    expect((await lastFrom(me.cookie, group.id, stored.text)).choices?.[0]?.people).toEqual(["Test Anu"]);
    // A group nobody linked: nothing is kept of a tap there.
    expect((await tap(newChat("Test Not Linked"), tg, ANU, "c:0")).status).toBe(200);
    // A link that isn't https is refused before anything is posted.
    const before = fakeSent.length;
    const bad = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "See this", buttons: [{ text: "Open", url: "javascript:alert(1)" }] },
      idempotencyKey: "tele-taps-2",
    });
    expect(bad.status).toBe(400);
    expect(fakeSent).toHaveLength(before);
  });

  it("forgets the choices when the group is taken off, and a late tap changes nothing", async () => {
    const me = await signUp("Test Tele Taps Gone");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Gate code changes tonight. Seen?", buttons: [{ text: "Seen" }] },
      idempotencyKey: "tele-taps-gone-1",
    });
    const tg = fakeLastMessageId();
    await tap(chat, tg, ANU, "c:0");
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const edits = fakeEdits.length;
    await tap(chat, tg, BIJU, "c:0");
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
    expect(fakeEdits).toHaveLength(edits);
    const again = await link(me, chat);
    expect((await json<{ messages: Msg[] }>(await read(me.cookie, again.group.id))).messages).toEqual([]);
    await tap(chat, tg, BIJU, "c:0");
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
  });

  it("posts a poll once per key and reads the votes back as they stand", async () => {
    const me = await signUp("Test Tele Poll");
    const { chat, group } = await link(me, forum("Test Poll Building"));
    await hook(topicNotice(chat, 60, 60, { forum_topic_created: { name: "Meeting" } }));
    const [topic] = await topicsOf(me.cookie, group.id);
    const post = (key: string, body: Record<string, unknown> = {}) =>
      call(`/api/telegram/groups/${group.id}/polls`, {
        cookie: me.cookie,
        body: {
          question: "Which evening suits?",
          options: ["Tuesday", "Thursday", "Sunday"],
          topic_id: topic!.id,
          ...body,
        },
        idempotencyKey: key,
      });
    const before = fakeSent.length;
    const made = await post("tele-poll-1");
    expect(made.status).toBe(201);
    expect((await post("tele-poll-1")).status).toBe(201);
    expect(fakeSent.slice(before)).toHaveLength(1);
    expect(fakeSent.at(-1)).toMatchObject({
      topic: 60,
      poll: { options: ["Tuesday", "Thursday", "Sunday"], multiple: false },
    });
    const { message } = await json<{ message: WithButtons & { poll_id?: string } }>(made);
    // Telegram's own id for the poll stays inside.
    expect(message.poll_id).toBeUndefined();
    expect(JSON.stringify(message)).not.toContain("fake-poll");
    expect(message.topic_id).toBe(topic!.id);
    const pollId = `fake-poll-${fakeLastMessageId()}`;
    const vote = (who: { id: number; first_name: string }, option_ids: number[]) =>
      hook({ poll_answer: { poll_id: pollId, user: who, option_ids } });
    await vote(ANU, [0]);
    await vote(BIJU, [1]);
    // Telegram sends a person's whole vote each time: the latest stands; none takes it back.
    await vote(ANU, [1]);
    await vote(ANU, [1]);
    let now = await lastFrom(me.cookie, group.id, "Which evening suits?");
    expect(now.poll?.options).toEqual([
      { text: "Tuesday", people: [] },
      { text: "Thursday", people: ["Test Anu", "Test Biju"] },
      { text: "Sunday", people: [] },
    ]);
    await vote(BIJU, []);
    // An option that isn't in the poll, and a poll nobody here posted, change nothing.
    await vote(BIJU, [9]);
    expect(
      (await hook({ poll_answer: { poll_id: "fake-poll-unknown", user: ANU, option_ids: [0] } })).status,
    ).toBe(200);
    now = await lastFrom(me.cookie, group.id, "Which evening suits?");
    expect(now.poll?.options.map((o) => o.people)).toEqual([[], ["Test Anu"], []]);
    // Options must differ, and there must be at least two.
    expect((await post("tele-poll-2", { options: ["Yes", "yes"] })).status).toBe(400);
    expect((await post("tele-poll-3", { options: ["Only"] })).status).toBe(400);
    // Someone else's account: no such group.
    const them = await signUp("Test Tele Poll Other");
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/polls`, {
          cookie: them.cookie,
          body: { question: "Mine?", options: ["a", "b"] },
          idempotencyKey: "tele-poll-4",
        })
      ).status,
    ).toBe(404);
    // A poll a person posts in the group is kept as its question only.
    await hook({
      message: { message_id: 61, date: 1_800_000_061, chat, from: ANU, poll: { question: "Tea or coffee?" } },
    });
    const theirs = await lastFrom(me.cookie, group.id, "Tea or coffee?");
    expect(theirs.poll).toBeUndefined();
  });

  it("keeps the later choice when an earlier tap is delivered again after it", async () => {
    const me = await signUp("Test Tele Tap Order");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Picnic on Sunday?", buttons: [{ text: "Coming" }, { text: "Not coming" }] },
      idempotencyKey: "tele-tap-order-1",
    });
    const tg = fakeLastMessageId();
    await tap(chat, tg, ANU, "c:0", "tap-order-a");
    await tap(chat, tg, ANU, "c:1", "tap-order-b");
    // Telegram sends the first tap once more (it wasn't answered in time): nothing moves back.
    await tap(chat, tg, ANU, "c:0", "tap-order-a");
    let now = await lastFrom(me.cookie, group.id, "Picnic on Sunday?");
    expect(now.choices).toEqual([
      { text: "Coming", people: [] },
      { text: "Not coming", people: ["Test Anu"] },
    ]);
    // Taken back, then the tap that picked it delivered again: it stays taken back.
    await tap(chat, tg, ANU, "c:1", "tap-order-c");
    await tap(chat, tg, ANU, "c:1", "tap-order-b");
    now = await lastFrom(me.cookie, group.id, "Picnic on Sunday?");
    expect(now.choices?.map((c) => c.people)).toEqual([[], []]);
  });

  it("counts two taps in Telegram's order when they arrive the other way round", async () => {
    const me = await signUp("Test Tele Tap Swap");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Lunch at home?", buttons: [{ text: "Home" }, { text: "Away" }] },
      idempotencyKey: "tele-tap-swap-1",
    });
    const tg = fakeLastMessageId();
    // Anu tapped Home, then Away; Away reaches the app first.
    await tap(chat, tg, ANU, "c:1", "tap-swap-away", 800_002);
    await tap(chat, tg, ANU, "c:0", "tap-swap-home", 800_001);
    let now = await lastFrom(me.cookie, group.id, "Lunch at home?");
    expect(now.choices?.map((c) => c.people)).toEqual([[], ["Test Anu"]]);
    // Biju tapped Home twice (picked, then taken back); the second reaches the app first.
    await tap(chat, tg, BIJU, "c:0", "tap-swap-b2", 800_011);
    await tap(chat, tg, BIJU, "c:0", "tap-swap-b1", 800_010);
    now = await lastFrom(me.cookie, group.id, "Lunch at home?");
    expect(now.choices?.map((c) => c.people)).toEqual([[], ["Test Anu"]]);
    expect(fakeEdits.at(-1)?.keyboard[0]).toEqual([
      { text: "Home", callback_data: "c:0" },
      { text: "Away · 1", callback_data: "c:1" },
    ]);
  });

  it("draws the counts again later when the drawing didn't reach Telegram", async () => {
    const me = await signUp("Test Tele Redraw");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Water tank cleaning on Friday. OK?", buttons: [{ text: "OK" }] },
      idempotencyKey: "tele-redraw-1",
    });
    const tg = fakeLastMessageId();
    const edits = fakeEdits.length;
    fakeNext.editDown = 1;
    expect((await tap(chat, tg, ANU, "c:0", "tap-redraw-1")).status).toBe(200);
    expect(fakeNext.editDown).toBe(0);
    expect(fakeEdits).toHaveLength(edits);
    // The same tap delivered again doesn't draw; the object's own later look does.
    await tap(chat, tg, ANU, "c:0", "tap-redraw-1");
    expect(fakeEdits).toHaveLength(edits);
    const stub = (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fakeEdits).toHaveLength(edits + 1);
    expect(fakeEdits.at(-1)).toMatchObject({ messageId: tg, keyboard: [[{ text: "OK · 1" }]] });
    // Nothing is left waiting: a later look draws nothing more.
    await runDurableObjectAlarm(stub);
    expect(fakeEdits).toHaveLength(edits + 1);
  });

  it("leaves the newest counts showing when two drawings overlap, and works through a long wait list", async () => {
    const me = await signUp("Test Tele Redraw Order");
    const { chat, group } = await link(me);
    const post = (text: string, key: string) =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text, buttons: [{ text: "OK" }] },
        idempotencyKey: key,
      });
    await post("Gate code changes tonight. OK?", "tele-redraw-order-1");
    const tg = fakeLastMessageId();
    // Anu's drawing is slow to reach Telegram; Biju taps meanwhile.
    let release = () => {};
    fakeNext.editHold = new Promise<void>((r) => (release = r));
    const first = tap(chat, tg, ANU, "c:0");
    for (let i = 0; i < 50 && fakeNext.editHold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.editHold).toBeNull();
    const second = tap(chat, tg, BIJU, "c:0");
    await new Promise((r) => setTimeout(r, 100));
    release();
    await Promise.all([first, second]);
    expect(fakeEdits.at(-1)).toMatchObject({ messageId: tg, keyboard: [[{ text: "OK · 2" }]] });

    // Telegram can't be reached for a while: 21 messages wait for their counts.
    const tgs: number[] = [];
    for (let i = 0; i < 21; i++) {
      await post(`Notice ${i + 1}. OK?`, `tele-redraw-many-${i}`);
      tgs.push(fakeLastMessageId());
    }
    fakeNext.editDown = 21;
    for (const id of tgs) await tap(chat, id, ANU, "c:0");
    expect(fakeNext.editDown).toBe(0);
    const edits = fakeEdits.length;
    const stub = (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fakeEdits).toHaveLength(edits + 20);
    // The rest are not forgotten: the object looks again by itself.
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fakeEdits).toHaveLength(edits + 21);
    expect(new Set(fakeEdits.slice(edits).map((e) => e.messageId))).toEqual(new Set(tgs));
  });

  it("keeps the order of taps that arrived the other way round once the older-kept one is let go", async () => {
    const me = await signUp("Test Tele Tap Old");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Dinner at home?", buttons: [{ text: "Home" }, { text: "Away" }] },
      idempotencyKey: "tele-tap-old-1",
    });
    const tg = fakeLastMessageId();
    // Home then Away, arriving as Away then Home: Away stands.
    await tap(chat, tg, ANU, "c:1", "tap-old-away", 810_002);
    await tap(chat, tg, ANU, "c:0", "tap-old-home", 810_001);
    // More than a day passes for the one that arrived first only.
    const stub = (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
    await runInDurableObject(stub, (_i, state) => {
      state.storage.sql.exec(
        `update taps set at = ? where tap_id = 'tap-old-away'`,
        new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      );
    });
    // Anu now taps Home: it moves there (it isn't read as Home tapped twice).
    await tap(chat, tg, ANU, "c:0", "tap-old-home-2", 810_050);
    const now = await lastFrom(me.cookie, group.id, "Dinner at home?");
    expect(now.choices?.map((c) => c.people)).toEqual([["Test Anu"], []]);
  });

  it("goes by the latest vote when votes arrive out of order, and keeps one that comes early", async () => {
    const me = await signUp("Test Tele Vote Order");
    const { group } = await link(me);
    // A vote can reach the app before the app has finished noting the poll: it is kept.
    const pollId = `fake-poll-${fakeLastMessageId() + 1}`;
    const vote = (who: { id: number; first_name: string }, option_ids: number[], update_id: number) =>
      hook({ update_id, poll_answer: { poll_id: pollId, user: who, option_ids } });
    await vote(BIJU, [0], 900_010);
    await vote(BIJU, [1], 900_011);
    await call(`/api/telegram/groups/${group.id}/polls`, {
      cookie: me.cookie,
      body: { question: "Soup or salad?", options: ["Soup", "Salad"] },
      idempotencyKey: "tele-vote-order-1",
    });
    expect(`fake-poll-${fakeLastMessageId()}`).toBe(pollId);
    let now = await lastFrom(me.cookie, group.id, "Soup or salad?");
    expect(now.poll?.options.map((o) => o.people)).toEqual([[], ["Test Biju"]]);
    // Anu votes, changes it, and the first vote arrives late: the change stands.
    await vote(ANU, [1], 900_021);
    await vote(ANU, [0], 900_020);
    // Biju takes the vote back, and an older delivery arrives after: it stays taken back.
    await vote(BIJU, [], 900_030);
    await vote(BIJU, [1], 900_011);
    now = await lastFrom(me.cookie, group.id, "Soup or salad?");
    expect(now.poll?.options.map((o) => o.people)).toEqual([[], ["Test Anu"]]);
  });

  it("forgets a poll's votes with the group, and ignores a vote that comes after", async () => {
    const me = await signUp("Test Tele Poll Gone");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/polls`, {
      cookie: me.cookie,
      body: { question: "Paint the hall?", options: ["Yes", "No"] },
      idempotencyKey: "tele-poll-gone-1",
    });
    const pollId = `fake-poll-${fakeLastMessageId()}`;
    await hook({ poll_answer: { poll_id: pollId, user: ANU, option_ids: [0] } });
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const again = await link(me, chat);
    expect((await hook({ poll_answer: { poll_id: pollId, user: BIJU, option_ids: [1] } })).status).toBe(200);
    expect((await json<{ messages: Msg[] }>(await read(me.cookie, again.group.id))).messages).toEqual([]);
  });
});
