// Guided forms in a Telegram group (decision 2026-12-14 "Guided forms and mentions in
// Telegram"): a form set up as data, run by anyone in the group through the bot's buttons.
// Telegram is a stand-in (TELEGRAM_FAKE); every name and line here is made up.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeCommands,
  fakeBot,
  fakeCommandsDown,
  fakeLastMessageId,
  fakePins,
  fakePollDown,
  fakeNext,
  fakeRewrites,
  fakeSent,
  fakeToasts,
  fakeTopics,
  webhookSecret,
  type Keyboard,
} from "../src/core/telegram/client.ts";
import { commandOf } from "../src/core/telegram/routes.ts";
import { formPage, momentOf, whenOf } from "../src/core/telegram/form-page.ts";
import {
  calendarDay,
  calendarMonth,
  clockAnswer,
  dateOptions,
  drawRun,
  fill,
  pastTime,
  timeFloor,
  todayIn,
  type FormSpec,
} from "../src/core/telegram/forms.ts";

const HOOK = "/api/telegram/webhook";
let chatSeq = 0;
let updateSeq = 500_000;
let tapSeq = 0;
const newChat = (title: string) => ({ id: -1002000000000 - ++chatSeq, type: "supergroup", title });
type Chat = ReturnType<typeof newChat>;
type Who = { id: number; first_name: string };
const ANU: Who = { id: 701, first_name: "Test Anu" };
const BIJU: Who = { id: 702, first_name: "Test Biju" };

const hook = async (update: Record<string, unknown>) =>
  call(HOOK, {
    body: { update_id: ++updateSeq, ...update },
    headers: { "x-telegram-bot-api-secret-token": (await webhookSecret({ TELEGRAM_FAKE: "1" })) as string },
  });
const say = (chat: Chat, id: number, who: Who, text: string, extra: Record<string, unknown> = {}) =>
  hook({ message: { message_id: id, date: 1_800_000_000 + id, chat, from: who, text, ...extra } });
const tap = (chat: Chat, messageId: number, who: Who, data: string, id?: string) =>
  hook({
    callback_query: {
      id: id ?? `ftap-${++tapSeq}`,
      from: who,
      message: { message_id: messageId, chat },
      data,
    },
  });

async function link(me: Awaited<ReturnType<typeof signUp>>, chat: Chat) {
  const { code } = await json<{ code: string }>(
    await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
  );
  await say(chat, 1, ANU, `/link ${code}`);
  const { groups } = await json<{ groups: { id: string; title: string }[] }>(
    await call("/api/telegram/groups", { cookie: me.cookie }),
  );
  return groups.find((g) => g.title === chat.title)!;
}

const DINNER = {
  title: "Dinner plan",
  steps: [
    { label: "Meal", kind: "choice", choices: ["Dinner", "Lunch"] },
    { label: "Day", kind: "date", weekdays: [5, 6, 0], other: true },
    { label: "Place", kind: "choice", choices: ["Test Cafe", "Test Garden"], other: true },
    { label: "Note", kind: "text", optional: true },
  ],
  topic: "{Meal}: {Day} at {Place}",
  buttons: ["I'm in", "Can't make it"],
  mention: true,
};

const setForm = (
  cookie: string,
  groupId: string,
  body: Record<string, unknown> = DINNER,
  command = "dinner",
) => call(`/api/telegram/groups/${groupId}/forms/${command}`, { method: "PUT", cookie, body });

/** The data of the button with these words under the run's message as last drawn. */
function button(keyboard: Keyboard, text: string): string {
  const b = keyboard.flat().find((k) => k.text === text);
  if (!b || !("callback_data" in b)) throw new Error(`no button "${text}" in ${JSON.stringify(keyboard)}`);
  return b.callback_data;
}
const shown = (messageId: number) => {
  const drawn = fakeRewrites.filter((r) => r.messageId === messageId).at(-1);
  if (drawn) return drawn;
  const sent = fakeSent.at(-1)!;
  return { text: sent.text, keyboard: sent.keyboard ?? [] };
};
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

type Entry = {
  by: string;
  status: string;
  answers: { label: string; value: string | null }[];
  topic_id: string | null;
  message_id: string | null;
};
const entriesOf = async (cookie: string, groupId: string) =>
  (await json<{ entries: Entry[] }>(await call(`/api/telegram/groups/${groupId}/form-entries`, { cookie })))
    .entries;

/** Sets the form up, has Anu start it and answer up to the summary; returns the run's message. */
async function toSummary(name: string, form: Record<string, unknown> = DINNER) {
  const me = await signUp(name);
  const chat = newChat(name);
  const group = await link(me, chat);
  expect((await setForm(me.cookie, group.id, form)).status).toBe(200);
  await say(chat, 10, BIJU, "Shall we eat out this week?");
  await say(chat, 11, ANU, "/dinner");
  const msg = fakeLastMessageId();
  await tap(chat, msg, ANU, button(shown(msg).keyboard, "Dinner"));
  await tap(chat, msg, ANU, button(shown(msg).keyboard, shown(msg).keyboard[0]![0]!.text));
  await tap(chat, msg, ANU, button(shown(msg).keyboard, "Test Cafe"));
  await tap(chat, msg, ANU, button(shown(msg).keyboard, "Skip"));
  expect(shown(msg).text).toContain("Is this right?");
  return { me, chat, group, msg };
}

describe("Guided forms in a Telegram group", () => {
  it("walks someone in the group through the steps and makes a topic with a post everyone can answer", async () => {
    const me = await signUp("Test Form Owner");
    const chat = newChat("Test Form Flat");
    const group = await link(me, chat);
    const set = await setForm(me.cookie, group.id);
    expect(set.status).toBe(200);
    const { form } = await json<{ form: { id: string; command: string; timezone: string } }>(set);
    expect(form).toMatchObject({ command: "dinner", timezone: "Asia/Kolkata" });
    await say(chat, 10, BIJU, "Shall we eat out this week?");
    // Anyone in the group starts it: Biju never signed up for anything.
    const sentBefore = fakeSent.length;
    await say(chat, 11, BIJU, "/dinner@fake_test_bot");
    expect(fakeSent).toHaveLength(sentBefore + 1);
    const msg = fakeLastMessageId();
    expect(fakeSent.at(-1)).toMatchObject({ replyTo: 11, text: "Dinner plan · Test Biju\n\n▸ Meal?" });
    expect(
      fakeSent
        .at(-1)!
        .keyboard!.flat()
        .map((b) => b.text),
    ).toEqual(["Dinner", "Lunch", "Stop"]);
    await tap(chat, msg, BIJU, button(shown(msg).keyboard, "Lunch"));
    expect(shown(msg).text).toContain("✓ Meal: Lunch");
    expect(shown(msg).text).toContain("▸ Day?");
    // The coming Fridays, Saturdays and Sundays, or their own words.
    const days = shown(msg)
      .keyboard.flat()
      .map((b) => b.text);
    expect(days).toHaveLength(9);
    expect(days.slice(6)).toEqual(["📅 Another day", "Something else", "Stop"]);
    expect(days.slice(0, 6).every((d) => /^(Fri|Sat|Sun) \d{1,2} \w{3}$/.test(d))).toBe(true);
    await tap(chat, msg, BIJU, button(shown(msg).keyboard, "Something else"));
    expect(shown(msg).text).toContain("Send your answer as a message here.");
    // Someone else talking meanwhile answers nothing.
    await say(chat, msg + 101, ANU, "I can't on Monday");
    expect(shown(msg).text).toContain("▸ Day?");
    await say(chat, msg + 102, BIJU, "Next Wednesday evening");
    expect(shown(msg).text).toContain("✓ Day: Next Wednesday evening");
    await tap(chat, msg, BIJU, button(shown(msg).keyboard, "Test Garden"));
    expect(shown(msg).text).toContain("▸ Note? Send your answer as a message here.");
    await say(chat, msg + 103, BIJU, "Table for six");
    expect(shown(msg).text).toContain("Is this right?");
    // Change one answer from the summary, and come straight back to it.
    await tap(chat, msg, BIJU, button(shown(msg).keyboard, "Change"));
    await tap(chat, msg, BIJU, button(shown(msg).keyboard, "Meal"));
    await tap(chat, msg, BIJU, button(shown(msg).keyboard, "Dinner"));
    expect(shown(msg).text).toContain("✓ Meal: Dinner");
    expect(shown(msg).text).toContain("Is this right?");
    const topics = fakeTopics.length;
    const posts = fakeSent.length;
    await tap(chat, msg, BIJU, button(shown(msg).keyboard, "Create"));
    expect(fakeTopics).toHaveLength(topics + 1);
    expect(fakeTopics.at(-1)).toMatchObject({ name: "Dinner: Next Wednesday evening at Test Garden" });
    expect(fakeSent).toHaveLength(posts + 1);
    const post = fakeSent.at(-1)!;
    expect(post.topic).toBe(fakeTopics.at(-1)!.topic);
    expect(post.text).toContain("Place: Test Garden");
    expect(post.text).toContain("Note: Table for six");
    expect(post.text).toContain("From Test Biju");
    expect(post.keyboard).toEqual([
      [
        { text: "I'm in", callback_data: "c:0" },
        { text: "Can't make it", callback_data: "c:1" },
      ],
    ]);
    // The people who wrote in the group are named, each where their name stands; never the
    // one who made it (already named in "From").
    expect(post.mentions!.map((m) => [m.userId, post.text.slice(m.offset, m.offset + m.length)])).toEqual([
      ["701", "Test Anu"],
    ]);
    expect(shown(msg)).toMatchObject({ keyboard: [] });
    expect(shown(msg).text).toContain("Done ✓");
    // Others answer the post with its buttons; all of it reads back through the connector.
    await tap(chat, fakeLastMessageId(), ANU, "c:0");
    const [entry] = await entriesOf(me.cookie, group.id);
    expect(entry).toMatchObject({
      by: "Test Biju",
      status: "created",
      answers: [
        { label: "Meal", value: "Dinner" },
        { label: "Day", value: "Next Wednesday evening" },
        { label: "Place", value: "Test Garden" },
        { label: "Note", value: "Table for six" },
      ],
    });
    expect(entry!.topic_id).toBeTruthy();
    const page = await json<{ messages: { id: string; choices?: { text: string; people: string[] }[] }[] }>(
      await call(`/api/telegram/groups/${group.id}/messages?topic_id=${entry!.topic_id}`, {
        cookie: me.cookie,
      }),
    );
    expect(page.messages.find((m) => m.id === entry!.message_id)?.choices).toEqual([
      { text: "I'm in", people: ["Test Anu"] },
      { text: "Can't make it", people: [] },
    ]);
  });

  it("takes how long and what time from buttons: hours first, then the rest", async () => {
    const me = await signUp("Test Form Clock");
    const chat = newChat("Test Form Clock");
    const group = await link(me, chat);
    const WALK = {
      title: "Walk",
      steps: [
        { label: "How long", kind: "duration", hours: 6, other: true },
        { label: "Start", kind: "time", optional: true },
      ],
      text: "Walk for {How long} from {Start}",
    };
    // More hours than a row of buttons can sensibly hold is refused.
    const tooLong = { ...WALK, steps: [{ label: "How long", kind: "duration", hours: 40 }] };
    expect((await setForm(me.cookie, group.id, tooLong, "walk")).status).toBe(400);
    expect((await setForm(me.cookie, group.id, WALK, "walk")).status).toBe(200);
    await say(chat, 11, ANU, "/walk");
    const msg = fakeLastMessageId();
    const press = (text: string) => tap(chat, msg, ANU, button(shown(msg).keyboard, text));
    const labels = () => shown(msg).keyboard.map((row) => row.map((b) => b.text));
    expect(shown(msg).text).toContain("▸ How long? How many hours?");
    expect(labels()).toEqual([
      ["0", "1", "2", "3", "4"],
      ["5", "6"],
      ["Something else", "Stop"],
    ]);
    const hours = shown(msg).keyboard;
    await press("5");
    expect(shown(msg).text).toContain("▸ How long? 5 hrs and how many minutes?");
    expect(labels()).toEqual([
      ["0", "15", "30", "45"],
      ["Back", "Something else", "Stop"],
    ]);
    // Back to the hours, and no time at all is not an answer: 0 hours has no 0 minutes.
    await press("Back");
    await press("0");
    expect(labels()[0]).toEqual(["15", "30", "45"]);
    const zero = shown(msg).keyboard;
    // A tap on the hours shown before (a slow phone), minutes that are not this hour's, and
    // made-up numbers answer nothing.
    await tap(chat, msg, ANU, button(hours, "6"));
    await tap(chat, msg, ANU, button(zero, "15").replace(/u15$/, "u330"));
    await tap(chat, msg, ANU, button(zero, "15").replace(/u15$/, "u7"));
    await tap(chat, msg, ANU, button(zero, "15").replace(/u15$/, "u0"));
    expect(shown(msg).text).toContain("▸ How long? 0 hrs and how many minutes?");
    await press("Back");
    await press("5");
    // Tapped twice: answered once.
    const half = button(shown(msg).keyboard, "30");
    await Promise.all([tap(chat, msg, ANU, half), tap(chat, msg, ANU, half)]);
    expect(shown(msg).text).toContain("✓ How long: 5 hrs 30 min");
    expect(shown(msg).text).toContain("▸ Start? Pick the hour.");
    // The hours with AM or PM, four to a row, so no label is cut short on a phone.
    expect(labels().slice(0, 6)).toEqual([
      ["12 AM", "1 AM", "2 AM", "3 AM"],
      ["4 AM", "5 AM", "6 AM", "7 AM"],
      ["8 AM", "9 AM", "10 AM", "11 AM"],
      ["12 PM", "1 PM", "2 PM", "3 PM"],
      ["4 PM", "5 PM", "6 PM", "7 PM"],
      ["8 PM", "9 PM", "10 PM", "11 PM"],
    ]);
    await press("12 PM");
    expect(shown(msg).text).toContain("▸ Start? 12 PM, and the minutes?");
    expect(labels()).toEqual([
      ["12:00", "12:15", "12:30", "12:45"],
      ["Back", "Skip", "Stop"],
    ]);
    await press("Back");
    await press("7 PM");
    const evening = button(shown(msg).keyboard, "7:30");
    // A time of another hour than the one picked answers nothing.
    await tap(chat, msg, ANU, evening.replace(/t1930$/, "t2030"));
    expect(shown(msg).text).toContain("▸ Start? 7 PM, and the minutes?");
    await tap(chat, msg, ANU, evening);
    expect(shown(msg).text).toContain("✓ Start: 7:30 PM");
    expect(shown(msg).text).toContain("Is this right?");
    // Changed afterwards by typing instead: whole hours read "1 hr", and the hour picked before is forgotten.
    await press("Change");
    await press("How long");
    expect(shown(msg).text).toContain("How many hours?");
    await press("1");
    await press("0");
    expect(shown(msg).text).toContain("✓ How long: 1 hr");
    await press("Create");
    expect(fakeSent.at(-1)!.text).toContain("Walk for 1 hr from 7:30 PM");
    const [entry] = await entriesOf(me.cookie, group.id);
    expect(entry!.answers).toEqual([
      { label: "How long", value: "1 hr" },
      { label: "Start", value: "7:30 PM" },
    ]);
  });

  // Owner, 2026-12-15: "Fix 1 and 2" (a time already gone was taken; the maker was named twice).
  it("asks again for a time for today that has gone by, and names nobody when only its maker wrote", async () => {
    const me = await signUp("Test Form Past");
    const chat = newChat("Test Form Past");
    const group = await link(me, chat);
    const meet = {
      title: "Meet",
      steps: [
        { label: "Day", kind: "date" },
        { label: "Start", kind: "time" },
      ],
      buttons: ["I'm in"],
      mention: true,
    };
    expect((await setForm(me.cookie, group.id, meet, "meet")).status).toBe(200);
    await say(chat, 10, ANU, "/meet");
    const msg = fakeLastMessageId();
    const press = (text: string) => tap(chat, msg, ANU, button(shown(msg).keyboard, text));
    const days = shown(msg)
      .keyboard.flat()
      .map((b) => b.text);
    await press(days[1]!);
    await press("12 AM");
    await press("12:00");
    expect(shown(msg).text).toContain("Is this right?");
    // The day becomes today while the summary is showing (as when it was picked just before
    // midnight): 12:00 AM today has gone by, so Create asks for the time again.
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(`update form_runs set answers = ?`, JSON.stringify([days[0], "12:00 AM"]));
    });
    const posts = fakeSent.length;
    await press("Create");
    expect(fakeSent).toHaveLength(posts);
    expect(shown(msg).text).toContain("That time has passed. Pick another.");
    expect(shown(msg).text).toContain("▸ Start?");
    // The day can be picked again from here, without starting over (what "Another day" sends
    // when no time is left today).
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Stop").replace(/:x$/, ":dd"));
    expect(shown(msg).text).toContain("▸ Day?");
    // Another day, then Create: posted, and with only its maker having written, no names under it.
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(
        `update form_runs set answers = ?, step = 2, back = 0, rev = rev + 1, draw = 1`,
        JSON.stringify([days[1], "12:00 AM"]),
      );
    });
    await runDurableObjectAlarm(stubOf(chat));
    await press("Create");
    expect(fakeSent).toHaveLength(posts + 1);
    expect(fakeSent.at(-1)!.text).toContain("From Test Anu");
    expect(fakeSent.at(-1)!.mentions ?? []).toEqual([]);
    expect(fakeSent.at(-1)!.text.trim().endsWith("Test Anu")).toBe(true);
    expect(fakeSent.at(-1)!.text).not.toMatch(/Test Anu\s*\n\s*\nTest Anu/);
  });

  it("keeps the time of a form whose words are out, even once that time has gone by", async () => {
    const me = await signUp("Test Form Past Posted");
    const chat = newChat("Test Form Past Posted");
    const group = await link(me, chat);
    const meet = {
      title: "Meet",
      steps: [
        { label: "Day", kind: "date" },
        { label: "Start", kind: "time" },
      ],
      buttons: ["I'm in", "Can't make it"],
      poll: true,
    };
    expect((await setForm(me.cookie, group.id, meet, "meet")).status).toBe(200);
    await say(chat, 10, ANU, "/meet");
    const msg = fakeLastMessageId();
    const press = (text: string) => tap(chat, msg, ANU, button(shown(msg).keyboard, text));
    const days = shown(msg)
      .keyboard.flat()
      .map((b) => b.text);
    await press(days[1]!);
    await press("12 AM");
    await press("12:00");
    // The words go out, the poll is refused; then the day is today and its time has gone by.
    fakePollDown.on = true;
    await press("Create");
    expect(shown(msg).text).toContain("didn't take the poll");
    const posted = fakeSent.at(-1)!.text;
    const answers = JSON.stringify([days[0], "12:00 AM"]);
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(`update form_runs set answers = ?`, answers);
    });
    // Create again posts the poll for the answers the words were made from: never asked again.
    const posts = fakeSent.length;
    await press("Create");
    expect(shown(msg).text).not.toContain("That time has passed");
    expect(fakeSent).toHaveLength(posts + 1);
    expect(fakeSent.at(-1)!.poll).toBeDefined();
    expect(fakeSent.slice(0, posts).at(-1)!.text).toBe(posted);
    await runInDurableObject(stubOf(chat), (_o, state) => {
      expect(state.storage.sql.exec<{ answers: string }>(`select answers from form_runs`).one().answers).toBe(
        answers,
      );
    });
  });

  it("makes one thing however often Create is tapped or delivered", async () => {
    const { chat, msg } = await toSummary("Test Form Twice");
    const create = button(shown(msg).keyboard, "Create");
    const topics = fakeTopics.length;
    const posts = fakeSent.length;
    await Promise.all([tap(chat, msg, ANU, create, "ftap-same"), tap(chat, msg, ANU, create, "ftap-same")]);
    await tap(chat, msg, ANU, create);
    await runDurableObjectAlarm(stubOf(chat));
    expect(fakeTopics).toHaveLength(topics + 1);
    expect(fakeSent).toHaveLength(posts + 1);
    expect(fakeToasts.at(-1)?.text).toBe("Already done.");
  });

  it("lets only the person who started a run answer it, and ignores taps on steps already answered", async () => {
    const me = await signUp("Test Form Mine");
    const chat = newChat("Test Form Mine");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id);
    await say(chat, 11, ANU, "/dinner");
    const msg = fakeLastMessageId();
    const first = shown(msg).keyboard;
    await tap(chat, msg, BIJU, button(first, "Lunch"));
    expect(fakeToasts.at(-1)?.text).toBe("This one is Test Anu's. Send /dinner to start your own.");
    expect(shown(msg).text).toContain("▸ Meal?");
    await tap(chat, msg, ANU, button(first, "Dinner"));
    const drawn = fakeRewrites.length;
    // A second tap on the first question (a double tap, or a late delivery) changes nothing.
    await tap(chat, msg, ANU, button(first, "Lunch"));
    expect(fakeToasts.at(-1)?.text).toBe("That one is already answered.");
    expect(fakeRewrites).toHaveLength(drawn);
    expect(shown(msg).text).toContain("✓ Meal: Dinner");
    // A button made up by someone, or one from another message, does nothing.
    await tap(chat, msg, ANU, "f:01ARZ3NDEKTSV4RRFFQ69G5FAV:1:c0");
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Stop").replace(/:\d+:x$/, ":99:x"));
    await tap(chat, msg + 5, ANU, button(shown(msg).keyboard, "Stop"));
    expect(shown(msg).text).toContain("▸ Day?");
    expect((await entriesOf(me.cookie, group.id))[0]).toMatchObject({ status: "in_progress" });
  });

  it("starts once for a command delivered twice, and takes a typed line once", async () => {
    const me = await signUp("Test Form Repeat");
    const chat = newChat("Test Form Repeat");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id, {
      title: "Shopping",
      steps: [
        { label: "What", kind: "text" },
        { label: "Where", kind: "text" },
      ],
    });
    const sent = fakeSent.length;
    await say(chat, 11, ANU, "/dinner");
    await say(chat, 11, ANU, "/dinner");
    expect(fakeSent).toHaveLength(sent + 1);
    const msg = fakeLastMessageId();
    // In a group Telegram numbers messages in order: the bot's question came after 11.
    await say(chat, msg + 1, ANU, "Rice and lentils");
    await say(chat, msg + 1, ANU, "Rice and lentils");
    expect(shown(msg).text).toContain("✓ What: Rice and lentils");
    expect(shown(msg).text).toContain("▸ Where?");
    // An edit of that line, or a command, is not the next answer either.
    await hook({
      edited_message: {
        message_id: msg + 1,
        date: 1_800_000_900,
        edit_date: 1_800_000_950,
        chat,
        from: ANU,
        text: "Rice only",
      },
    });
    await say(chat, msg + 2, ANU, "/help");
    expect(shown(msg).text).toContain("▸ Where?");
    await say(chat, msg + 3, ANU, "Test Market");
    expect(shown(msg).text).toContain("Is this right?");
    // With nothing set for it, Create posts the answers where the form was run: no topic.
    const topics = fakeTopics.length;
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    expect(fakeTopics).toHaveLength(topics);
    expect(fakeSent.at(-1)).toMatchObject({
      text: "Shopping\nWhat: Rice and lentils\nWhere: Test Market\n\nFrom Test Anu",
      topic: null,
    });
    expect(fakeSent.at(-1)!.keyboard).toBeUndefined();
    expect(fakeSent.at(-1)!.mentions).toBeUndefined();
  });

  it("tells a late tap on a question's first showing from one on its second", async () => {
    const me = await signUp("Test Form Revisit");
    const chat = newChat("Test Form Revisit");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id);
    await say(chat, 11, ANU, "/dinner");
    const msg = fakeLastMessageId();
    const first = shown(msg).keyboard;
    await tap(chat, msg, ANU, button(first, "Dinner"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, shown(msg).keyboard[0]![0]!.text));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Test Cafe"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Skip"));
    const summary = shown(msg).keyboard;
    await tap(chat, msg, ANU, button(summary, "Change"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Meal"));
    expect(shown(msg).text).toContain("▸ Meal?");
    // A tap from the first time the question was shown, delivered only now, picks nothing.
    await tap(chat, msg, ANU, button(first, "Lunch"));
    expect(fakeToasts.at(-1)?.text).toBe("That one is already answered.");
    expect(shown(msg).text).toContain("▸ Meal?");
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Dinner"));
    expect(shown(msg).text).toContain("Is this right?");
    // Nor does a late tap on the summary as it first stood open the list again.
    await tap(chat, msg, ANU, button(summary, "Change"));
    expect(shown(msg).text).toContain("Is this right?");
  });

  it("keeps the newer run when an older command of the same person arrives late", async () => {
    const me = await signUp("Test Form Late");
    const chat = newChat("Test Form Late");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id);
    await say(chat, 12, ANU, "/dinner");
    const msg = fakeLastMessageId();
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Dinner"));
    const sent = fakeSent.length;
    await say(chat, 11, ANU, "/dinner");
    expect(fakeSent).toHaveLength(sent);
    expect(shown(msg).text).toContain("▸ Day?");
    expect((await entriesOf(me.cookie, group.id)).map((e) => e.status)).toEqual(["in_progress"]);
  });

  it("takes no line written before the question as its answer, however late or often it arrives", async () => {
    const me = await signUp("Test Form Early");
    const chat = newChat("Test Form Early");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id, {
      title: "Shopping",
      steps: [
        { label: "Shop", kind: "choice", choices: ["Test Market"] },
        { label: "What", kind: "text" },
      ],
    });
    await say(chat, 11, ANU, "/dinner");
    const msg = fakeLastMessageId();
    // Said while the first question (buttons) was up: not an answer to anything.
    await say(chat, msg + 201, ANU, "back in a minute");
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Test Market"));
    expect(shown(msg).text).toContain("▸ What?");
    // That line delivered again, and one written even earlier arriving only now.
    await say(chat, msg + 201, ANU, "back in a minute");
    await say(chat, msg + 200, ANU, "one second");
    expect(shown(msg).text).toContain("▸ What?");
    await say(chat, msg + 202, ANU, "Rice");
    expect(shown(msg).text).toContain("✓ What: Rice");
  });

  it("keeps the answers that named a topic once the topic is made", async () => {
    const { chat, msg } = await toSummary("Test Form Half");
    const topics = fakeTopics.length;
    const posts = fakeSent.length;
    const summary = shown(msg).keyboard;
    // The topic is made, then Telegram refuses the post.
    let release = () => {};
    fakeNext.hold = new Promise<void>((r) => (release = r));
    const tapped = tap(chat, msg, ANU, button(summary, "Create"));
    await vi.waitFor(() => expect(fakeTopics).toHaveLength(topics + 1));
    fakeNext.refused = true;
    release();
    await tapped;
    expect(fakeSent).toHaveLength(posts);
    expect(shown(msg).text).toContain("The topic is made, but Telegram didn't take the post.");
    // No Change now (nor by a made-up tap): the topic's name stays true to the answers.
    expect(
      shown(msg)
        .keyboard.flat()
        .map((b) => b.text),
    ).toEqual(["Create", "Stop"]);
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create").replace(/:ok$/, ":ed"));
    expect(shown(msg).text).toContain("Is this right?");
    expect(
      shown(msg)
        .keyboard.flat()
        .map((b) => b.text),
    ).toEqual(["Create", "Stop"]);
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    expect(fakeTopics).toHaveLength(topics + 1);
    expect(fakeSent).toHaveLength(posts + 1);
    expect(fakeSent.at(-1)).toMatchObject({ topic: fakeTopics.at(-1)!.topic });
  });

  it("offers a calendar for a date: months to move through, a day to pick, nothing in the past", async () => {
    const me = await signUp("Test Form Calendar");
    const chat = newChat("Test Form Calendar");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id, {
      title: "Outing",
      timezone: "Asia/Kolkata",
      steps: [{ label: "Day", kind: "date" }],
    });
    await say(chat, 11, ANU, "/dinner");
    const msg = fakeLastMessageId();
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "📅 Another day"));
    const today = todayIn("Asia/Kolkata", new Date());
    const thisMonth = shown(msg).keyboard;
    expect(shown(msg).text).toContain("▸ Day? Pick a day.");
    expect(thisMonth[1]!.map((b) => b.text)).toEqual(["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]);
    // No way back before this month, and no day before today.
    expect(thisMonth[0]![0]!.text).toBe(" ");
    const dayTexts = thisMonth
      .slice(2, -1)
      .flat()
      .map((b) => b.text);
    expect(dayTexts).toContain(String(today.d));
    if (today.d > 1) expect(dayTexts).not.toContain(String(today.d - 1));
    // A tap on an empty place or a heading does nothing.
    const drawn = fakeRewrites.length;
    await tap(chat, msg, ANU, button(thisMonth, "Mo"));
    expect(fakeRewrites).toHaveLength(drawn);
    await tap(chat, msg, ANU, button(thisMonth, "›"));
    const next = shown(msg).keyboard;
    expect(next[0]![0]!.text).toBe("‹");
    expect(
      next
        .slice(2, -1)
        .flat()
        .filter((b) => b.text !== " ")[0]!.text,
    ).toBe("1");
    // A day from the month shown before (a late tap) picks nothing.
    await tap(chat, msg, ANU, button(thisMonth, String(today.d)));
    expect(fakeToasts.at(-1)?.text).toBe("That one is already answered.");
    // Nor does a day that isn't one, a day gone by, or a month too far off.
    const made = (action: string) => button(next, "15").replace(/:[a-z]\d+$/, `:${action}`);
    await tap(chat, msg, ANU, made("d20270230"));
    await tap(chat, msg, ANU, made("d20200101"));
    await tap(chat, msg, ANU, made("m209912"));
    expect(shown(msg).text).toContain("▸ Day? Pick a day.");
    await tap(chat, msg, ANU, button(next, "15"));
    const month = today.m === 12 ? { y: today.y + 1, m: 1 } : { y: today.y, m: today.m + 1 };
    const expected = calendarDay(`${month.y}${String(month.m).padStart(2, "0")}15`, today)!;
    expect(expected).toMatch(/^\w{3} 15 \w{3}( \d{4})?$/);
    expect(shown(msg).text).toContain(`✓ Day: ${expected}`);
    expect(shown(msg).text).toContain("Is this right?");
    // Back from the calendar gives the first buttons again.
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Change"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Day"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "📅 Another day"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Back"));
    expect(
      shown(msg)
        .keyboard.flat()
        .map((b) => b.text),
    ).toContain("📅 Another day");
  });

  it("stops the earlier run when the same person starts again", async () => {
    const me = await signUp("Test Form Again");
    const chat = newChat("Test Form Again");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id);
    await say(chat, 11, ANU, "/dinner");
    const first = fakeLastMessageId();
    const old = shown(first).keyboard;
    await say(chat, 12, ANU, "/dinner");
    const second = fakeLastMessageId();
    expect(second).not.toBe(first);
    expect(shown(first)).toMatchObject({ keyboard: [] });
    expect(shown(first).text).toContain("Stopped. Send /dinner to start again.");
    await tap(chat, first, ANU, button(old, "Dinner"));
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
    expect((await entriesOf(me.cookie, group.id)).map((e) => e.status)).toEqual(["in_progress", "stopped"]);
  });

  it("goes back to the summary when Telegram refuses, and never makes a second one when Telegram doesn't answer", async () => {
    const { chat, msg, me, group } = await toSummary("Test Form Down");
    const topics = fakeTopics.length;
    const posts = fakeSent.length;
    // Telegram says no to the topic (topics off, or the bot may not manage them).
    fakeNext.refused = true;
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    expect(fakeTopics).toHaveLength(topics);
    expect(shown(msg).text).toContain("Couldn't make the topic.");
    // Once that is put right the same button works, and makes exactly one of each.
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    expect(fakeTopics).toHaveLength(topics + 1);
    expect(fakeSent).toHaveLength(posts + 1);
    expect((await entriesOf(me.cookie, group.id))[0]).toMatchObject({ status: "created" });

    // No answer at all: it may have been made, so nothing asks Telegram for it again.
    const other = await toSummary("Test Form Lost");
    const before = fakeTopics.length;
    fakeNext.lost = true;
    await tap(other.chat, other.msg, ANU, button(shown(other.msg).keyboard, "Create"));
    expect(fakeTopics).toHaveLength(before + 1);
    expect(shown(other.msg).text).toContain("may or may not have been made");
    expect(shown(other.msg).keyboard).toEqual([]);
    await runDurableObjectAlarm(stubOf(other.chat));
    expect(fakeTopics).toHaveLength(before + 1);
    expect((await entriesOf(other.me.cookie, other.group.id))[0]).toMatchObject({ status: "failed" });
  });

  it("carries a run on by itself: one left mid-way is not made twice, and a missed drawing is drawn", async () => {
    const { chat, msg, me, group } = await toSummary("Test Form Alarm");
    const stub = stubOf(chat);
    // The object stopped while Telegram was being asked for the topic.
    await runInDurableObject(stub, (_o, state) => {
      state.storage.sql.exec(`update form_runs set state = 'creating', stage = 'topic'`);
    });
    const topics = fakeTopics.length;
    await runDurableObjectAlarm(stub);
    expect(fakeTopics).toHaveLength(topics);
    expect(shown(msg).text).toContain("may or may not have been made");
    expect((await entriesOf(me.cookie, group.id))[0]).toMatchObject({ status: "failed" });

    // A step's drawing that never reached Telegram is drawn on the object's next look.
    const b = newChat("Test Form Draw");
    const groupB = await link(me, b);
    await setForm(me.cookie, groupB.id);
    await say(b, 11, ANU, "/dinner");
    const m = fakeLastMessageId();
    const drawn = fakeRewrites.length;
    fakeNext.editDown = 1;
    await tap(b, m, ANU, button(shown(m).keyboard, "Dinner"));
    expect(fakeRewrites).toHaveLength(drawn);
    expect(await runDurableObjectAlarm(stubOf(b))).toBe(true);
    expect(fakeRewrites).toHaveLength(drawn + 1);
    expect(shown(m).text).toContain("▸ Day?");
  });

  it("is set to look again before a typed answer's drawing goes out, in case that is cut short", async () => {
    const me = await signUp("Test Form Typed Alarm");
    const chat = newChat("Test Form Typed Alarm");
    const group = await link(me, chat);
    await setForm(me.cookie, group.id, {
      ...DINNER,
      steps: [{ label: "Place", kind: "text" }, DINNER.steps[0]],
      topic: "{Meal} at {Place}",
    });
    await say(chat, 11, ANU, "/dinner");
    const m = fakeLastMessageId();
    const stub = stubOf(chat);
    await runInDurableObject(stub, (_o, state) => state.storage.deleteAlarm());
    // Telegram is slow to take the next question; the object could stop right here.
    let release = () => {};
    fakeNext.editHold = new Promise<void>((r) => (release = r));
    const typed = say(chat, m + 101, ANU, "Test Cafe");
    for (let i = 0; i < 50 && fakeNext.editHold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.editHold).toBeNull();
    const alarm = await runInDurableObject(stub, (_o, state) => state.storage.getAlarm());
    release();
    await typed;
    expect(alarm).not.toBeNull();
    expect(shown(m).text).toContain("▸ Meal?");
  });

  it("takes no typed line for a question that hasn't been shown yet", async () => {
    const me = await signUp("Test Form Unseen");
    const chat = newChat("Test Form Unseen");
    const group = await link(me, chat);
    const two = {
      title: "Shopping",
      steps: [
        { label: "What", kind: "text" },
        { label: "Where", kind: "text" },
      ],
    };
    expect((await setForm(me.cookie, group.id, two)).status).toBe(200);
    await say(chat, 11, ANU, "/dinner");
    const m = fakeLastMessageId();
    // Telegram is slow to show "Where?"; the person adds a line to what they just wrote.
    let release = () => {};
    fakeNext.editHold = new Promise<void>((r) => (release = r));
    const first = say(chat, m + 101, ANU, "Rice");
    for (let i = 0; i < 50 && fakeNext.editHold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.editHold).toBeNull();
    await say(chat, m + 102, ANU, "and lentils");
    release();
    await first;
    expect(shown(m).text).toContain("▸ Where?");
    expect(shown(m).text).not.toContain("and lentils");
    // Once it is shown, the next line answers it.
    await say(chat, m + 103, ANU, "Test Market");
    expect(shown(m).text).toContain("Is this right?");
    expect(shown(m).text).toContain("Test Market");
  });

  it("stops a run whose next question could never be shown, rather than take answers to it", async () => {
    const me = await signUp("Test Form Unreached");
    const chat = newChat("Test Form Unreached");
    const group = await link(me, chat);
    const two = {
      title: "Shopping",
      steps: [
        { label: "What", kind: "text" },
        { label: "Where", kind: "text" },
      ],
    };
    expect((await setForm(me.cookie, group.id, two)).status).toBe(200);
    await say(chat, 11, ANU, "/dinner");
    const m = fakeLastMessageId();
    const stub = stubOf(chat);
    // Telegram takes no drawing, for as long as the object keeps trying to show "Where?".
    fakeNext.editDown = 8;
    await say(chat, m + 101, ANU, "Rice");
    for (let i = 0; i < 7; i++) await runDurableObjectAlarm(stub);
    expect(fakeNext.editDown).toBe(0);
    expect(shown(m).text).toContain("▸ What?");
    // "What?" is still what they see: a line typed now is not the answer to "Where?".
    await say(chat, m + 102, ANU, "and lentils");
    const [entry] = await entriesOf(me.cookie, group.id);
    expect(entry).toMatchObject({ status: "failed" });
    expect(JSON.stringify(entry)).not.toContain("and lentils");
    // Telegram is back: the message says it stopped, and no longer asks anything.
    await runDurableObjectAlarm(stub);
    expect(shown(m).text).toContain("Send /dinner again");
    expect(shown(m).text).not.toContain("and lentils");
    expect(shown(m).keyboard).toEqual([]);
    expect(await runDurableObjectAlarm(stub)).toBe(false);
  });

  it("stops a run whose message Telegram will no longer change, rather than take answers nobody was asked for", async () => {
    const me = await signUp("Test Form Refused Edit");
    const chat = newChat("Test Form Refused Edit");
    const group = await link(me, chat);
    const two = {
      title: "Shopping",
      steps: [
        { label: "What", kind: "text" },
        { label: "Where", kind: "text" },
      ],
    };
    expect((await setForm(me.cookie, group.id, two)).status).toBe(200);
    await say(chat, 11, ANU, "/dinner");
    const m = fakeLastMessageId();
    // The message was deleted in the group: Telegram says no to showing "Where?".
    fakeNext.editRefused = true;
    await say(chat, m + 101, ANU, "Rice");
    expect(fakeNext.editRefused).toBe(false);
    expect(shown(m).text).toContain("▸ What?");
    await say(chat, m + 102, ANU, "and lentils");
    const [entry] = await entriesOf(me.cookie, group.id);
    expect(entry).toMatchObject({ status: "failed" });
    expect(JSON.stringify(entry)).not.toContain("and lentils");
    // Nothing is left to try again, and the command starts a fresh one.
    const drawn = fakeRewrites.length;
    await runDurableObjectAlarm(stubOf(chat));
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(false);
    expect(fakeRewrites).toHaveLength(drawn);
    await say(chat, m + 103, ANU, "/dinner");
    expect(shown(fakeLastMessageId()).text).toContain("▸ What?");
    expect(fakeLastMessageId()).not.toBe(m);
  });

  it("makes at most thirty a day in a group, however many runs have come and gone since", async () => {
    const me = await signUp("Test Form Many");
    const chat = newChat("Test Form Many");
    const group = await link(me, chat);
    const quick = {
      title: "Quick",
      steps: [{ label: "Meal", kind: "choice", choices: ["Dinner", "Lunch"] }],
    };
    expect((await setForm(me.cookie, group.id, quick)).status).toBe(200);
    const fill = async () => {
      await say(chat, fakeLastMessageId() + 1, ANU, "/dinner");
      const m = fakeLastMessageId();
      await tap(chat, m, ANU, button(shown(m).keyboard, "Dinner"));
      await tap(chat, m, ANU, button(shown(m).keyboard, "Create"));
      return m;
    };
    for (let i = 0; i < 29; i++) await fill();
    // Telegram says no to the thirtieth, twice; trying it again is still the thirtieth.
    await say(chat, fakeLastMessageId() + 1, ANU, "/dinner");
    const retried = fakeLastMessageId();
    await tap(chat, retried, ANU, button(shown(retried).keyboard, "Dinner"));
    for (let i = 0; i < 2; i++) {
      fakeNext.refused = true;
      await tap(chat, retried, ANU, button(shown(retried).keyboard, "Create"));
      expect(shown(retried).text).toContain("Is this right?");
    }
    await tap(chat, retried, ANU, button(shown(retried).keyboard, "Create"));
    expect((await entriesOf(me.cookie, group.id)).filter((e) => e.status === "created")).toHaveLength(30);
    // Many more runs were started since, and the made ones are no longer kept.
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(`delete from form_runs`);
    });
    const posts = fakeSent.length;
    const last = await fill();
    expect(fakeToasts.at(-1)?.text).toBe("That's enough for one day. Try again tomorrow.");
    expect(fakeSent).toHaveLength(posts + 1);
    expect(shown(last).text).toContain("Is this right?");
  });

  it("keeps forms to the people who linked the group, and lets go of everything with the group", async () => {
    const { chat, msg, me, group } = await toSummary("Test Form Gone");
    const other = await signUp("Test Form Stranger");
    expect((await setForm(other.cookie, group.id)).status).toBe(404);
    expect((await call(`/api/telegram/groups/${group.id}/forms`, { cookie: other.cookie })).status).toBe(404);
    expect(
      (await call(`/api/telegram/groups/${group.id}/form-entries`, { cookie: other.cookie })).status,
    ).toBe(404);
    const { forms } = await json<{ forms: { id: string; command: string; steps: unknown[] }[] }>(
      await call(`/api/telegram/groups/${group.id}/forms`, { cookie: me.cookie }),
    );
    expect(forms).toHaveLength(1);
    expect(forms[0]!.steps).toHaveLength(4);
    // Taken off: the command starts nothing, a run under way can still be finished.
    const gone = await call(`/api/telegram/groups/${group.id}/forms/${forms[0]!.id}`, {
      method: "DELETE",
      cookie: me.cookie,
    });
    expect(gone.status).toBe(200);
    const sent = fakeSent.length;
    await say(chat, 40, BIJU, "/dinner");
    expect(fakeSent).toHaveLength(sent);
    // The group is taken off the account while the summary is showing: nothing is made.
    const create = button(shown(msg).keyboard, "Create");
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const topics = fakeTopics.length;
    await tap(chat, msg, ANU, create);
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
    expect(fakeTopics).toHaveLength(topics);
    const rows = await runInDurableObject(stubOf(chat), (_o, state) =>
      state.storage.sql
        .exec(`select (select count(*) from forms) + (select count(*) from form_runs) as n`)
        .one(),
    );
    expect(rows.n).toBe(0);
  });

  // Decision 2026-12-15 "A form's choices as a poll".
  it("posts the form's choices as a poll under its words, once, and reads the votes back", async () => {
    const POLL = { ...DINNER, topic: null, poll: true, poll_question: "{Meal} on {Day}: are you in?" };
    // A poll needs two different choices.
    const lone = await signUp("Test Form Poll Lone");
    const loneGroup = await link(lone, newChat("Test Form Poll Lone"));
    expect((await setForm(lone.cookie, loneGroup.id, { ...POLL, buttons: ["I'm in"] })).status).toBe(400);
    const { me, chat, group, msg } = await toSummary("Test Form Poll", POLL);
    const day = shown(msg).text.match(/Day: ([^\n]+)/)?.[1] ?? "";
    // Telegram takes the words but not the poll: the person is told, and can't change answers
    // whose words are already posted.
    const before = fakeSent.length;
    const change = button(shown(msg).keyboard, "Change");
    fakePollDown.on = true;
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    expect(fakeSent).toHaveLength(before + 1);
    expect(fakeSent.at(-1)!.text).toContain("From Test Anu");
    expect(fakeSent.at(-1)!.keyboard ?? []).toEqual([]);
    expect(shown(msg).text).toContain("didn't take the poll");
    expect(
      shown(msg)
        .keyboard.flat()
        .map((k) => k.text),
    ).not.toContain("Change");
    expect((await entriesOf(me.cookie, group.id))[0]).toMatchObject({
      status: "in_progress",
      message_id: null,
    });
    // A tap on the Change that was showing before, arriving late, changes nothing either.
    await tap(chat, msg, ANU, change);
    expect(
      shown(msg)
        .keyboard.flat()
        .map((k) => k.text),
    ).toContain("Create");
    expect(shown(msg).text).toContain("didn't take the poll");
    // Create again posts only the poll: never the words twice. Tapped twice at once, one poll.
    const create = button(shown(msg).keyboard, "Create");
    await Promise.all([tap(chat, msg, ANU, create), tap(chat, msg, ANU, create)]);
    expect(fakeSent).toHaveLength(before + 2);
    expect(fakeSent.at(-1)).toMatchObject({
      text: `Dinner on ${day}: are you in?`,
      poll: { options: ["I'm in", "Can't make it"], multiple: false },
    });
    const [entry] = await entriesOf(me.cookie, group.id);
    expect(entry).toMatchObject({ status: "created" });
    // The entry points at the poll, and the votes are read there; a changed vote stands.
    const pollId = `fake-poll-${fakeLastMessageId()}`;
    const vote = (who: Who, option_ids: number[]) =>
      hook({ poll_answer: { poll_id: pollId, user: who, option_ids } });
    await vote(ANU, [0]);
    await vote(BIJU, [0]);
    await vote(BIJU, [1]);
    const { messages } = await json<{
      messages: { id: string; kind: string; poll?: { options: { text: string; people: string[] }[] } }[];
    }>(await call(`/api/telegram/groups/${group.id}/messages`, { cookie: me.cookie }));
    const poll = messages.find((m) => m.id === entry!.message_id)!;
    expect(poll.kind).toBe("poll");
    expect(poll.poll?.options).toEqual([
      { text: "I'm in", people: ["Test Anu"] },
      { text: "Can't make it", people: ["Test Biju"] },
    ]);
  });

  it("posts the words again, with the poll, when the topic they were in was deleted before the poll was made", async () => {
    const POLL = { ...DINNER, poll: true };
    const { me, chat, group, msg } = await toSummary("Test Form Poll Topic Gone", POLL);
    fakePollDown.on = true;
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    expect(shown(msg).text).toContain("didn't take the poll");
    const made = fakeTopics.at(-1)!;
    // The new topic is deleted (asked, and approved in the bot's private chat).
    const { topics: known } = await json<{ topics: { id: string; name: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/topics`, { cookie: me.cookie }),
    );
    const asked = await call(
      `/api/telegram/groups/${group.id}/topics/${known.find((t) => t.name === made.name)!.id}/delete-request`,
      { cookie: me.cookie, body: {} },
    );
    expect(asked.status).toBe(201);
    await tap(
      { id: ANU.id, type: "private" } as unknown as Chat,
      1,
      ANU,
      button(fakeSent.at(-1)!.keyboard!, "Approve"),
    );
    // Create again: a topic, the words in it, then the poll. Never a poll on its own.
    const posts = fakeSent.length;
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    const again = fakeTopics.at(-1)!;
    expect(again.topic).not.toBe(made.topic);
    const since = fakeSent.slice(posts).filter((p) => p.topic === again.topic);
    expect(since).toHaveLength(2);
    expect(since[0]!.text).toContain("From Test Anu");
    expect(since[1]!.poll).toEqual({ options: ["I'm in", "Can't make it"], multiple: false });
    expect((await entriesOf(me.cookie, group.id))[0]).toMatchObject({ status: "created" });
  });

  // Decision 2026-12-15 "The group's commands are suggested".
  it("puts up a pinned page with what the form made, filled in from the answers, once", async () => {
    const PAGE = {
      ...DINNER,
      page: {
        title: "{Meal} at {Place}",
        blocks: [
          { type: "header", subtitle: "{Note}", at: "{when}", place: "{Place}" },
          { type: "polls", tab: "Who is coming" },
          { type: "lines", heading: "Plan", items: ["{Meal} on {Day}", "{Note}"] },
          { type: "list", heading: "Dishes", tab: "Dishes", rows: [] },
        ],
      },
    };
    const { me, chat, group, msg } = await toSummary("Test Form Page", PAGE);
    const before = fakeSent.length;
    const create = button(shown(msg).keyboard, "Create");
    await tap(chat, msg, ANU, create);
    // The form's post, then the page's post with its Open button, in the topic the form made, pinned.
    const made = fakeSent.slice(before);
    const topic = fakeTopics.at(-1)!.topic;
    const post = made.find((m) => m.keyboard?.flat().some((b) => b.text === "I'm in"))!;
    const open = made.find((m) => m.keyboard?.flat().some((b) => b.text === "Open"))!;
    expect(post.topic).toBe(topic);
    expect(open).toMatchObject({ topic, text: "Dinner at Test Cafe" });
    expect(fakePins.at(-1)).toMatchObject({ chatId: String(chat.id) });
    const { pages } = await json<{ pages: { id: string; title: string; topic_id: string | null }[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ title: "Dinner at Test Cafe" });
    expect(pages[0]!.topic_id).not.toBeNull();
    const read = await json<{ page: { blocks: Record<string, unknown>[] } }>(
      await call(`/api/telegram/groups/${group.id}/pages/${pages[0]!.id}`, { cookie: me.cookie }),
    );
    const blocks = read.page.blocks;
    // The note was skipped: its lines are left out. The day was tapped: the page counts down to it.
    expect(blocks.map((b) => b.type)).toEqual(["header", "polls", "lines", "list"]);
    expect(blocks[0]).toMatchObject({ place: "Test Cafe" });
    expect(blocks[0]!.subtitle).toBeUndefined();
    expect(String(blocks[0]!.at)).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\+05:30$/);
    expect((blocks[2] as { items: string[] }).items).toHaveLength(1);
    // Create delivered again, and the object waking again: still one page.
    await tap(chat, msg, ANU, create);
    await runDurableObjectAlarm(stubOf(chat));
    const after = await json<{ pages: unknown[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    expect(after.pages).toHaveLength(1);

    // "/app" in that topic gives its page; elsewhere, the group's pages; asked again at once, nothing.
    const link = open.keyboard!.flat().find((b) => b.text === "Open") as { url: string };
    await say(chat, 500, BIJU, "/app", { message_thread_id: topic, is_topic_message: true });
    expect(fakeSent.at(-1)).toMatchObject({ topic, text: "Open:" });
    expect(fakeSent.at(-1)!.keyboard).toEqual([[{ text: "Dinner at Test Cafe", url: link.url }]]);
    const quiet = fakeSent.length;
    await say(chat, 501, BIJU, "/app");
    expect(fakeSent).toHaveLength(quiet);
    await say(chat, 560, BIJU, "/app");
    await say(chat, 560, BIJU, "/app");
    expect(fakeSent).toHaveLength(quiet + 1);
    expect(fakeSent.at(-1)).toMatchObject({ topic: null, text: "The pages of this group:" });
    expect(fakeSent.at(-1)!.keyboard).toEqual([[{ text: "Dinner at Test Cafe", url: link.url }]]);
    // A form can't take the name.
    expect((await setForm(me.cookie, group.id, DINNER, "app")).status).toBe(400);
  });

  it("puts the amounts its answers give on its page's money part, not confirmed unless it says so, once", async () => {
    const FORM = {
      ...DINNER,
      steps: [...DINNER.steps, { label: "Budget", kind: "choice", choices: ["₹2,000", "1500 to 2500"] }],
      page: {
        title: "{Meal} at {Place}",
        blocks: [
          { type: "header", at: "{when}", place: "{Place}" },
          { type: "money", heading: "Money", people: [{ name: "Test Anu" }, { name: "Test Biju" }] },
        ],
        money: [
          { kind: "in", what: "Kitty for {Meal}", amount: "{Budget}" },
          { kind: "out", what: "Booking", amount: "500", confirmed: true },
          { kind: "out", what: `Deposit ${"x".repeat(100)}`, amount: "100", confirmed: true },
          { kind: "in", what: "Nothing", amount: "{Note}" },
        ],
      },
    };
    const me = await signUp("Test Form Money");
    const chat = newChat("Test Form Money");
    const group = await link(me, chat);
    expect((await setForm(me.cookie, group.id, FORM)).status).toBe(200);
    await say(chat, 11, ANU, "/dinner");
    const msg = fakeLastMessageId();
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Dinner"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, shown(msg).keyboard[0]![0]!.text));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Test Cafe"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Skip"));
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "1500 to 2500"));
    const create = button(shown(msg).keyboard, "Create");
    await tap(chat, msg, ANU, create);
    await tap(chat, msg, ANU, create);
    await runDurableObjectAlarm(stubOf(chat));
    const { pages } = await json<{ pages: { id: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    const money = await json<{
      entries: {
        kind: string;
        what: string;
        amount_paise: number;
        max_paise?: number;
        not_confirmed?: boolean;
        who: string;
      }[];
    }>(
      await call(`/api/telegram/groups/${group.id}/pages/${pages[0]!.id}/money/Money`, { cookie: me.cookie }),
    );
    expect(
      money.entries.map((e) => [e.kind, e.what, e.amount_paise, e.max_paise, !!e.not_confirmed, e.who]),
    ).toEqual([
      ["in", "Kitty for Dinner", 150_000, 250_000, true, ""],
      ["out", "Booking", 50_000, undefined, false, "Test Anu"],
      // Filled in past what an entry's words hold: cut to fit, not left out.
      ["out", `Deposit ${"x".repeat(72)}`, 10_000, undefined, false, "Test Anu"],
    ]);
  });

  it("makes its page from a pattern of the group as the pattern stands when the form is finished", async () => {
    const page = {
      title: "{Meal} at {Place}",
      template: "Outing",
      // The pattern tells the group of changes; this form says its pages do not.
      notify: false,
      place: "{Place}",
      facts: [
        { label: "bring", text: "{Note}" },
        { label: "Wear", text: "{Meal} clothes" },
      ],
    };
    const { me, chat, group, msg } = await toSummary("Test Form Pattern", { ...DINNER, page });
    // A pattern or blocks, never both; a place only with a pattern.
    const both = { ...DINNER, page: { ...page, blocks: [{ type: "lines", items: ["x"] }] } };
    expect((await setForm(me.cookie, group.id, both, "both")).status).toBe(400);
    const stray = { ...DINNER, page: { blocks: [{ type: "lines", items: ["x"] }], place: "Test Hall" } };
    expect((await setForm(me.cookie, group.id, stray, "stray")).status).toBe(400);
    // The pattern is saved after the form was set up: the form only holds its name.
    const source = await json<{ page: { id: string } }>(
      await call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: {
          title: "Test first outing",
          notify: true,
          blocks: [
            {
              type: "header",
              at: "2030-01-31T19:00:00+05:30",
              place: "Test Old Place",
              facts: [
                { label: "Bring", text: "A cake", usual: "Nothing" },
                { label: "Wear", text: "Boots", usual: "Anything" },
              ],
            },
            { type: "lines", heading: "House rules", items: ["Be kind"] },
          ],
        },
        idempotencyKey: "form-pattern-source",
      }),
    );
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/templates`, {
          method: "PUT",
          cookie: me.cookie,
          body: { page_id: source.page.id, name: "Outing" },
          idempotencyKey: "form-pattern-save",
        })
      ).status,
    ).toBe(200);
    const create = button(shown(msg).keyboard, "Create");
    await tap(chat, msg, ANU, create);
    await tap(chat, msg, ANU, create);
    const { pages } = await json<{ pages: { id: string; title: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    const made = pages.filter((p) => p.title === "Dinner at Test Cafe");
    expect(made).toHaveLength(1);
    const read = await json<{ page: { notify?: boolean; blocks: Record<string, unknown>[] } }>(
      await call(`/api/telegram/groups/${group.id}/pages/${made[0]!.id}`, { cookie: me.cookie }),
    );
    // The pattern tells the group; the page made by the form, which says no, does not.
    const kept = async (id: string) =>
      JSON.parse(
        await runInDurableObject(
          stubOf(chat),
          (_o, state) =>
            state.storage.sql.exec<{ body: string }>(`select body from pages where id = ?`, id).one().body,
        ),
      ) as { notify?: boolean };
    expect((await kept(source.page.id)).notify).toBe(true);
    expect((await kept(made[0]!.id)).notify).toBeUndefined();
    // The pattern's parts; the form's moment and place; the note was skipped, so that short thing
    // reads as the pattern usually has it, and the other what the form gave it.
    expect(read.page.blocks.map((b) => b.type)).toEqual(["header", "lines"]);
    expect(read.page.blocks[0]).toMatchObject({
      place: "Test Cafe",
      facts: [
        { label: "Bring", text: "Nothing", usual: "Nothing" },
        { label: "Wear", text: "Dinner clothes", usual: "Anything" },
      ],
    });
    expect(String(read.page.blocks[0]!.at)).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\+05:30$/);
    expect(read.page.blocks[1]).toMatchObject({ heading: "House rules", items: ["Be kind"] });
  });

  it("puts up no page when the pattern its form names is not there, and still makes the rest", async () => {
    const page = { title: "{Meal}", template: "Nowhere" };
    const { me, chat, group, msg } = await toSummary("Test Form No Pattern", { ...DINNER, page });
    const before = fakeSent.length;
    await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
    expect(fakeSent.slice(before).some((m) => m.keyboard?.flat().some((b) => b.text === "I'm in"))).toBe(
      true,
    );
    const { pages } = await json<{ pages: unknown[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    expect(pages).toHaveLength(0);
  });

  it("makes what the form asks for even when its page can't be put up, and says so when there are no pages", async () => {
    const PAGE = { ...DINNER, topic: null, page: { blocks: [{ type: "polls" }] } };
    fakeBot.miniApp = false;
    try {
      const { me, chat, group, msg } = await toSummary("Test Form Page Off", PAGE);
      await tap(chat, msg, ANU, button(shown(msg).keyboard, "Create"));
      expect((await entriesOf(me.cookie, group.id))[0]).toMatchObject({ status: "created" });
      const { pages } = await json<{ pages: unknown[] }>(
        await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
      );
      expect(pages).toHaveLength(0);
      await say(chat, 500, BIJU, "/app");
      expect(fakeSent.at(-1)!.text).toBe("No pages have been put up here yet.");
    } finally {
      fakeBot.miniApp = true;
    }
  });

  it("reads the moment a form's day and time name only from words the app wrote itself", () => {
    const spec = {
      title: "t",
      timezone: "Asia/Kolkata",
      steps: [
        { label: "Day", kind: "date" },
        { label: "At", kind: "time" },
        { label: "Place", kind: "text" },
      ],
      create: { topic: null, text: null, buttons: [], mention: false },
    } as unknown as FormSpec;
    const now = new Date("2026-12-15T10:00:00Z");
    expect(whenOf(spec, ["Sun 20 Dec", "7:30 PM", null], now)).toBe("2026-12-20T19:30:00+05:30");
    expect(whenOf(spec, ["Sun 20 Dec", "12:15 AM", null], now)).toBe("2026-12-20T00:15:00+05:30");
    // A day offered without its year is the next one to come; today is still today.
    expect(whenOf(spec, ["Fri 2 Jan", null, null], now)).toBe("2027-01-02T00:00:00+05:30");
    expect(whenOf(spec, ["Tue 15 Dec", "12:00 PM", null], now)).toBe("2026-12-15T12:00:00+05:30");
    expect(whenOf(spec, ["Sat 2 Jan 2028", "9:00 AM", null], now)).toBe("2028-01-02T09:00:00+05:30");
    // Typed in other words, or no real day: no moment, and nothing guessed.
    expect(whenOf(spec, ["next Sunday evening", "7:30 PM", null], now)).toBeNull();
    expect(whenOf(spec, ["Mon 31 Feb", null, null], now)).toBeNull();
    expect(whenOf(spec, ["Sun 20 Dec", "after lunch", null], now)).toBeNull();
    // Today tapped just before midnight, Create just after: still this year's day.
    expect(whenOf(spec, ["Tue 15 Dec", null, null], new Date("2026-12-15T19:30:00Z"))).toBe(
      "2026-12-15T00:00:00+05:30",
    );
    expect(whenOf(spec, [null, "7:30 PM", null], now)).toBeNull();
    // Another zone keeps its own offset, summer time and all.
    expect(whenOf({ ...spec, timezone: "Europe/London" }, ["Wed 1 Jul 2027", "6:00 PM", null], now)).toBe(
      "2027-07-01T18:00:00+01:00",
    );
    // With no moment the countdown is left out, and a page that came to nothing is no page.
    const run = (page: unknown, answers: (string | null)[]) =>
      formPage(
        { spec: { ...spec, create: { ...spec.create, page } }, answers } as unknown as Parameters<
          typeof formPage
        >[0],
        now,
      );
    const typed = run(
      { title: null, pin: true, blocks: [{ type: "header", at: "{when}", place: "{Place}" }] },
      ["some day", null, "Test Hall"],
    );
    expect(typed).toEqual({
      title: "t",
      pin: true,
      notify: false,
      remind_skip: [],
      blocks: [{ type: "header", place: "Test Hall" }],
    });
    expect(
      run({ title: null, pin: true, blocks: [{ type: "lines", items: ["{Place}"] }] }, [null, null, null]),
    ).toBeNull();
    // A short thing at the top that came to nothing reads as it usually does, or is left out.
    const facts = (answers: (string | null)[]) =>
      (
        run(
          {
            title: null,
            pin: true,
            blocks: [
              {
                type: "header",
                place: "Test Hall",
                facts: [
                  { label: "Where to park", text: "{Place}", usual: "On the street" },
                  { label: "Bring", text: "{Place}" },
                ],
              },
            ],
          },
          answers,
        )!.blocks[0] as { facts?: unknown }
      ).facts;
    expect(facts([null, null, "Behind the hall"])).toEqual([
      { label: "Where to park", text: "Behind the hall", usual: "On the street" },
      { label: "Bring", text: "Behind the hall" },
    ]);
    expect(facts([null, null, null])).toEqual([
      { label: "Where to park", text: "On the street", usual: "On the street" },
    ]);
    // One whose name came to nothing is left out, and the page is still a page.
    const named = (answers: (string | null)[]) =>
      run(
        {
          title: null,
          pin: true,
          blocks: [
            {
              type: "header",
              place: "Test Hall",
              facts: [
                { label: "{Place}", text: "Somewhere" },
                { label: "Bring", text: "A chair" },
              ],
            },
          ],
        },
        answers,
      )!.blocks[0] as { facts?: unknown };
    expect(named([null, null, null]).facts).toEqual([{ label: "Bring", text: "A chair" }]);
  });

  it("takes the time a choice stands for when no time was picked, and the page says it is a guess", async () => {
    const spec = {
      title: "t",
      timezone: "Asia/Kolkata",
      steps: [
        { label: "Day", kind: "date" },
        {
          label: "Part of day",
          kind: "choice",
          choices: ["Morning", "Evening", "Exact time", "Not sure"],
          times: { Morning: "10:00", evening: "18:00" },
        },
        { label: "At", kind: "time", when: { step: "Part of day", is: ["Exact time"] } },
      ],
      create: { topic: null, text: null, buttons: [], mention: false },
    } as unknown as FormSpec;
    const now = new Date("2026-12-15T10:00:00Z");
    expect(momentOf(spec, ["Sun 20 Dec", "Evening", null], now)).toEqual({
      at: "2026-12-20T18:00:00+05:30",
      rough: true,
    });
    expect(momentOf(spec, ["Sun 20 Dec", "Morning", null], now)?.at).toBe("2026-12-20T10:00:00+05:30");
    // A time picked is the time, and no guess; a choice that stands for none is the start of the day.
    expect(momentOf(spec, ["Sun 20 Dec", "Exact time", "7:30 PM"], now)).toEqual({
      at: "2026-12-20T19:30:00+05:30",
      rough: false,
    });
    expect(momentOf(spec, ["Sun 20 Dec", "Not sure", null], now)).toEqual({
      at: "2026-12-20T00:00:00+05:30",
      rough: false,
    });
    expect(momentOf(spec, ["some day", "Evening", null], now)).toBeNull();
    const page = { title: null, pin: true, blocks: [{ type: "header", at: "{when}", time_open: true }] };
    const run = (answers: (string | null)[]) =>
      formPage(
        { spec: { ...spec, create: { ...spec.create, page } }, answers } as unknown as Parameters<
          typeof formPage
        >[0],
        now,
      )?.blocks;
    expect(run(["Sun 20 Dec", "Evening", null])).toEqual([
      { type: "header", at: "2026-12-20T18:00:00+05:30", time_open: true, tbc: true },
    ]);
    expect(run(["Sun 20 Dec", "Exact time", "7:30 PM"])).toEqual([
      { type: "header", at: "2026-12-20T19:30:00+05:30", time_open: true },
    ]);
    // With no moment there is nothing to confirm.
    expect(run(["some day", "Evening", null])).toEqual([{ type: "header", time_open: true }]);

    // A form keeps its choices' times, and refuses one for a choice it doesn't have, or no time of day.
    const me = await signUp("Test Form Times");
    const group = await link(me, newChat("Test Form Times"));
    const steps = (times: Record<string, string>) => [
      { label: "Day", kind: "date" },
      { label: "Part of day", kind: "choice", choices: ["Morning", "Evening"], times },
    ];
    expect((await setForm(me.cookie, group.id, { ...DINNER, steps: steps({ Night: "21:00" }) })).status).toBe(
      400,
    );
    expect(
      (await setForm(me.cookie, group.id, { ...DINNER, steps: steps({ Evening: "6 pm" }) })).status,
    ).toBe(400);
    const kept = await setForm(me.cookie, group.id, { ...DINNER, steps: steps({ Evening: "18:00" }) });
    expect(kept.status).toBe(200);
    expect(JSON.stringify(await kept.json())).toContain('"times":{"Evening":"18:00"}');
  });

  it("has Telegram suggest the group's form commands, and keeps the list right when it can't be told", async () => {
    const me = await signUp("Test Form Hints");
    const chat = newChat("Test Form Hints");
    const group = await link(me, chat);
    const shownOf = async (r: Response) => (await json<{ commands_shown: boolean }>(r)).commands_shown;
    const APP = { command: "app", description: "Open this group's pages" };
    const HELP = { command: "help", description: "What you can send here" };
    // "/persona" is for anyone in the group (the owner, 2026-12-15: "Let everyone switch").
    const PERSONA = { command: "persona", description: "Pick the voice the bot answers in" };
    // From the link on, "/help" is suggested, and answers anyone in the group.
    expect(fakeCommands.get(String(chat.id))).toEqual([APP, PERSONA, HELP]);
    await say(chat, 5, BIJU, "/help");
    expect(fakeSent.at(-1)!.text).toBe(
      "Here is what you can send here:\n\n/app: open this group's pages (the lists, plans and notes put up for it).\n/persona: pick the voice I answer in.\n/help: this list.",
    );
    expect(await shownOf(await setForm(me.cookie, group.id))).toBe(true);
    expect(fakeCommands.get(String(chat.id))).toEqual([
      { command: "dinner", description: "Dinner plan" },
      APP,
      PERSONA,
      HELP,
    ]);
    // Asked again at once, it stays quiet; later it lists the form by its title; the same
    // message delivered again is answered once.
    const quiet = fakeSent.length;
    await say(chat, 6, BIJU, "/help");
    expect(fakeSent).toHaveLength(quiet);
    await say(chat, 60, ANU, "/help");
    await say(chat, 60, ANU, "/help");
    expect(fakeSent).toHaveLength(quiet + 1);
    expect(fakeSent.at(-1)!.text).toBe(
      "Here is what you can send here:\n\n/dinner: Dinner plan. I ask a few questions with buttons, then post it.\n/app: open this group's pages (the lists, plans and notes put up for it).\n/persona: pick the voice I answer in.\n/help: this list.",
    );
    // A form can't take the name.
    expect((await setForm(me.cookie, group.id, DINNER, "help")).status).toBe(400);
    // Telegram can't be reached: the form is set all the same, and says the list wasn't.
    fakeCommandsDown.on = true;
    const walk = { ...DINNER, title: "Evening walk" };
    const missed = await call(`/api/telegram/groups/${group.id}/forms/walk`, {
      method: "PUT",
      cookie: me.cookie,
      body: walk,
      idempotencyKey: "form-hints-walk-1",
    });
    expect(missed.status).toBe(200);
    expect(await shownOf(missed)).toBe(false);
    expect(fakeCommands.get(String(chat.id))).toHaveLength(4);
    fakeCommandsDown.on = false;
    // The same request again makes no second form, and puts the list right.
    const again = await call(`/api/telegram/groups/${group.id}/forms/walk`, {
      method: "PUT",
      cookie: me.cookie,
      body: walk,
      idempotencyKey: "form-hints-walk-1",
    });
    expect(await shownOf(again)).toBe(true);
    expect(fakeCommands.get(String(chat.id))).toEqual([
      { command: "dinner", description: "Dinner plan" },
      { command: "walk", description: "Evening walk" },
      APP,
      PERSONA,
      HELP,
    ]);
    // Two changes at once end on the list as it is, whichever reached Telegram last.
    const { forms } = await json<{ forms: { id: string; command: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/forms`, { cookie: me.cookie }),
    );
    await Promise.all([
      call(`/api/telegram/groups/${group.id}/forms/${forms.find((f) => f.command === "walk")!.id}`, {
        method: "DELETE",
        cookie: me.cookie,
      }),
      setForm(me.cookie, group.id, { ...DINNER, title: "Lunch plan" }, "lunch"),
    ]);
    expect(fakeCommands.get(String(chat.id))).toEqual([
      { command: "dinner", description: "Dinner plan" },
      { command: "lunch", description: "Lunch plan" },
      APP,
      PERSONA,
      HELP,
    ]);
    // Someone who didn't link the group changes nothing.
    const other = await signUp("Test Form Hints Stranger");
    expect((await setForm(other.cookie, group.id, DINNER, "sneak")).status).toBe(404);
    expect(fakeCommands.get(String(chat.id))).toHaveLength(5);
    // The group taken off the account: its forms go, and so do the suggestions.
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    expect(fakeCommands.get(String(chat.id))).toEqual([]);
    const after = fakeSent.length;
    await say(chat, 200, BIJU, "/help");
    expect(fakeSent).toHaveLength(after);
  });

  // One form for several kinds of thing (decision 2026-12-15 "Form steps that depend on an answer").
  const PLAN = {
    title: "Plan",
    steps: [
      { label: "Kind", kind: "choice", choices: ["Trip", "Packing day", "Other"] },
      {
        label: "Type",
        kind: "choice",
        choices: ["Day trip", "Overnight"],
        when: { step: "Kind", is: ["Trip"] },
      },
      { label: "Day", kind: "date" },
      {
        label: "For which trip",
        kind: "topic",
        when: { step: "Kind", is: ["Packing day"] },
        of: { step: "Kind", is: ["Trip"] },
      },
    ],
    topic: "{Kind} {Type}: {Day}",
  };
  const texts = (msg: number) =>
    shown(msg)
      .keyboard.flat()
      .map((b) => b.text);
  const pick = (chat: Chat, msg: number, text: string) =>
    tap(chat, msg, ANU, button(shown(msg).keyboard, text));
  async function planGroup(name: string) {
    const me = await signUp(name);
    const chat = newChat(name);
    const group = await link(me, chat);
    expect((await setForm(me.cookie, group.id, PLAN, "plan")).status).toBe(200);
    return { me, chat, group };
  }
  /** Anu runs /plan as a trip up to Create; returns the topic it made. */
  async function makeTrip(chat: Chat, at: number, type = "Overnight") {
    await say(chat, at, ANU, "/plan");
    const msg = fakeLastMessageId();
    await pick(chat, msg, "Trip");
    await pick(chat, msg, type);
    await pick(chat, msg, texts(msg)[0]!);
    await pick(chat, msg, "Create");
    expect(shown(msg).text).toContain("Done ✓");
    return fakeTopics.at(-1)!;
  }

  it("asks a step only for the answers it is for, and leaves it out of the summary otherwise", async () => {
    const { chat } = await planGroup("Test Form Branch");
    await say(chat, 11, ANU, "/plan");
    const msg = fakeLastMessageId();
    await pick(chat, msg, "Other");
    // Neither the type (for a trip) nor the topic (for a packing day) is asked.
    expect(shown(msg).text).toContain("▸ Day?");
    await pick(chat, msg, texts(msg)[0]!);
    expect(shown(msg).text).toContain("Is this right?");
    expect(shown(msg).text).not.toContain("Type");
    expect(shown(msg).text).not.toContain("For which trip");
    await pick(chat, msg, "Change");
    expect(texts(msg)).toEqual(["Kind", "Day", "Back"]);
    // A made-up tap for a step that is not asked opens nothing.
    const hidden = button(shown(msg).keyboard, "Kind").replace(/:e0$/, ":e1");
    await tap(chat, msg, ANU, hidden);
    expect(fakeToasts.at(-1)?.text).toBe("That one is already answered.");
    expect(shown(msg).text).toContain("Which one do you want to change?");
    // Changing the kind brings the question that kind has, before the summary comes back.
    await pick(chat, msg, "Kind");
    await pick(chat, msg, "Trip");
    expect(shown(msg).text).toContain("▸ Type?");
    expect(shown(msg).text).toMatch(/✓ Day: /);
    await pick(chat, msg, "Overnight");
    expect(shown(msg).text).toContain("Is this right?");
    expect(shown(msg).text).toContain("✓ Type: Overnight");
    // Changing it away again drops that answer: it names nothing that is made.
    await pick(chat, msg, "Change");
    await pick(chat, msg, "Kind");
    await pick(chat, msg, "Other");
    expect(shown(msg).text).toContain("Is this right?");
    expect(shown(msg).text).not.toContain("Overnight");
    await pick(chat, msg, "Create");
    expect(fakeTopics.at(-1)!.name).toMatch(/^Other: \w{3} \d{1,2} \w{3}$/);
    expect(fakeSent.at(-1)!.text).not.toContain("Type");
  });

  it("posts in a topic picked from the ones the group's forms made, instead of making a new one", async () => {
    const { me, chat, group } = await planGroup("Test Form Into");
    const day = await makeTrip(chat, 11, "Day trip");
    const night = await makeTrip(chat, 12);
    // A packing day made a topic too, but only trips are offered.
    await say(chat, 13, ANU, "/plan");
    let msg = fakeLastMessageId();
    await pick(chat, msg, "Packing day");
    await pick(chat, msg, texts(msg)[0]!);
    expect(shown(msg).text).toContain("▸ For which trip?");
    expect(texts(msg)).toEqual([night.name, day.name, "None", "Stop"]);
    await pick(chat, msg, "None");
    expect(shown(msg).text).toContain("– For which trip: (nothing)");
    await pick(chat, msg, "Create");
    const own = fakeTopics.at(-1)!;
    expect(own.name).toMatch(/^Packing day: /);
    expect(fakeSent.at(-1)!.topic).toBe(own.topic);

    await say(chat, 14, ANU, "/plan");
    msg = fakeLastMessageId();
    await pick(chat, msg, "Packing day");
    await pick(chat, msg, texts(msg)[0]!);
    expect(texts(msg)).toEqual([night.name, day.name, "None", "Stop"]);
    await pick(chat, msg, day.name);
    expect(shown(msg).text).toContain(`✓ For which trip: ${day.name}`);
    const topics = fakeTopics.length;
    const posts = fakeSent.length;
    const create = button(shown(msg).keyboard, "Create");
    await tap(chat, msg, ANU, create);
    await tap(chat, msg, ANU, create);
    expect(fakeTopics).toHaveLength(topics);
    expect(fakeSent).toHaveLength(posts + 1);
    expect(fakeSent.at(-1)).toMatchObject({ topic: day.topic });
    expect(fakeSent.at(-1)!.text).toContain("Kind: Packing day");
    const entries = await entriesOf(me.cookie, group.id);
    expect(entries[0]).toMatchObject({ status: "created" });
    // It reads back in the trip's topic: the same one as the trip's own entry.
    expect(entries[0]!.topic_id).toBeTruthy();
    expect(entries[0]!.topic_id).toBe(entries[3]!.topic_id);

    // However many other things were made since, the trips are still found.
    await runInDurableObject(stubOf(chat), (_obj, state) => {
      const spec = JSON.stringify({ ...PLAN, timezone: "Asia/Kolkata", create: {} });
      for (let i = 0; i < 120; i++) {
        const n = String(i).padStart(3, "0");
        state.storage.sql.exec(
          `insert into topics (tg_id, id, name, closed, created_at) values (?, ?, ?, 0, ?)`,
          900_000 + i,
          `7TESTTOPIC${n}`,
          `Test other ${n}`,
          "2030-01-01T00:00:00.000Z",
        );
        state.storage.sql.exec(
          `insert into form_runs (id, form_id, command, spec, from_id, from_name, step, options, answers,
             state, made_topic, created_at, updated_at)
           values (?, 'made-up', 'plan', ?, '701', 'Test Anu', 4, '[]', ?, 'done', ?, ?, ?)`,
          `7TESTRUN${n}`,
          spec,
          JSON.stringify(["Other", null, "Sat 5 Jan", null]),
          900_000 + i,
          "2030-01-01T00:00:00.000Z",
          "2030-01-01T00:00:00.000Z",
        );
      }
    });
    // A form may open with the topic step: its buttons stand for the topics from the first showing.
    const first = {
      title: "Add to a trip",
      steps: [
        { label: "Where", kind: "topic", of: { step: "Kind", is: ["Trip"] } },
        { label: "What", kind: "text" },
      ],
    };
    expect((await setForm(me.cookie, group.id, first, "add")).status).toBe(200);
    await say(chat, 15, ANU, "/add");
    msg = fakeLastMessageId();
    expect(texts(msg)).toEqual([night.name, day.name, "None", "Stop"]);
    await pick(chat, msg, night.name);
    await say(chat, msg + 101, ANU, "Bring the test kettle");
    await pick(chat, msg, "Create");
    expect(fakeTopics).toHaveLength(topics);
    expect(fakeSent.at(-1)).toMatchObject({ topic: night.topic });
    expect(fakeSent.at(-1)!.text).toContain("What: Bring the test kettle");
  });

  // Owner, 2026-12-15: "since I had created a rehearsal from the gig chat, then ideally the
  // rehearsal should be associated to that gig".
  it("takes the topic a form was started in as its topic step's answer, when the step offers it", async () => {
    const { chat } = await planGroup("Test Form From Topic");
    const trip = await makeTrip(chat, 11);
    const inside = { message_thread_id: trip.topic, is_topic_message: true };
    await say(chat, 12, ANU, "/plan", inside);
    let msg = fakeLastMessageId();
    await pick(chat, msg, "Packing day");
    await pick(chat, msg, texts(msg)[0]!);
    // Not asked: the trip whose topic it was started in is the answer.
    expect(shown(msg).text).toContain(`✓ For which trip: ${trip.name}`);
    expect(shown(msg).text).toContain("Is this right?");
    // Still changeable from the summary: asked then, with the choices.
    await pick(chat, msg, "Change");
    await pick(chat, msg, "For which trip");
    expect(shown(msg).text).toContain("▸ For which trip?");
    await pick(chat, msg, trip.name);
    const topics = fakeTopics.length;
    await pick(chat, msg, "Create");
    expect(fakeTopics).toHaveLength(topics);
    expect(fakeSent.at(-1)).toMatchObject({ topic: trip.topic });
    // Started in a topic the step doesn't offer (here, the packing day's own): asked as usual.
    await say(chat, 13, ANU, "/plan", { message_thread_id: 4242, is_topic_message: true });
    msg = fakeLastMessageId();
    await pick(chat, msg, "Packing day");
    await pick(chat, msg, texts(msg)[0]!);
    expect(shown(msg).text).toContain("▸ For which trip?");
  });

  it("makes nothing when the topic picked was deleted before Create", async () => {
    const { me, chat, group } = await planGroup("Test Form Into Deleted");
    const trip = await makeTrip(chat, 11);
    await say(chat, 12, ANU, "/plan");
    const msg = fakeLastMessageId();
    await pick(chat, msg, "Packing day");
    await pick(chat, msg, texts(msg)[0]!);
    await pick(chat, msg, trip.name);
    // The person asks for the topic to be deleted, and approves it in the bot's private chat.
    const { topics: known } = await json<{ topics: { id: string; name: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/topics`, { cookie: me.cookie }),
    );
    const id = known.find((t) => t.name === trip.name)!.id;
    const asked = await call(`/api/telegram/groups/${group.id}/topics/${id}/delete-request`, {
      cookie: me.cookie,
      body: {},
      idempotencyKey: "form-into-deleted-1",
    });
    expect(asked.status).toBe(201);
    await tap(
      { id: ANU.id, type: "private" } as unknown as Chat,
      1,
      ANU,
      button(fakeSent.at(-1)!.keyboard!, "Approve"),
    );
    const posts = fakeSent.length;
    const topics = fakeTopics.length;
    await pick(chat, msg, "Create");
    expect(fakeSent).toHaveLength(posts);
    expect(fakeTopics).toHaveLength(topics);
    expect(shown(msg).text).toContain("The topic picked is closed or gone. Tap Change to pick again.");
  });

  it("makes nothing in a topic that was closed after it was picked, and lets go of the pick when the kind changes", async () => {
    const { chat } = await planGroup("Test Form Into Closed");
    const trip = await makeTrip(chat, 11);
    await say(chat, 12, ANU, "/plan");
    const msg = fakeLastMessageId();
    await pick(chat, msg, "Packing day");
    await pick(chat, msg, texts(msg)[0]!);
    await pick(chat, msg, trip.name);
    await hook({
      message: {
        message_id: 900,
        date: 1_800_000_900,
        chat,
        message_thread_id: trip.topic,
        forum_topic_closed: {},
      },
    });
    const posts = fakeSent.length;
    const topics = fakeTopics.length;
    await pick(chat, msg, "Create");
    expect(fakeSent).toHaveLength(posts);
    expect(fakeTopics).toHaveLength(topics);
    expect(shown(msg).text).toContain("The topic picked is closed or gone. Tap Change to pick again.");
    // Asked again, the closed topic is no longer offered.
    await pick(chat, msg, "Change");
    await pick(chat, msg, "For which trip");
    expect(shown(msg).text).toContain("There is none to pick yet.");
    expect(texts(msg)).toEqual(["None", "Stop"]);
    await pick(chat, msg, "Stop");

    // A pick is dropped with its step: made a trip after all, it gets a topic of its own.
    const other = await makeTrip(chat, 13, "Day trip");
    await say(chat, 14, ANU, "/plan");
    const run = fakeLastMessageId();
    await pick(chat, run, "Packing day");
    await pick(chat, run, texts(run)[0]!);
    await pick(chat, run, other.name);
    await pick(chat, run, "Change");
    await pick(chat, run, "Kind");
    await pick(chat, run, "Trip");
    await pick(chat, run, "Overnight");
    expect(shown(run).text).toContain("Is this right?");
    expect(shown(run).text).not.toContain("For which trip");
    await pick(chat, run, "Create");
    expect(fakeTopics.at(-1)!.topic).not.toBe(other.topic);
    expect(fakeTopics.at(-1)!.name).toMatch(/^Trip Overnight: /);
    expect(fakeSent.at(-1)!.topic).toBe(fakeTopics.at(-1)!.topic);
  });

  it("shows the calendar's month in short, and Today brings back this month", async () => {
    const { chat } = await planGroup("Test Form Today");
    await say(chat, 11, ANU, "/plan");
    const msg = fakeLastMessageId();
    await pick(chat, msg, "Other");
    await pick(chat, msg, "📅 Another day");
    const first = shown(msg).keyboard;
    const label = first[0]![1]!.text;
    // "Dec 2026", not the long name that was cut off in a narrow button.
    expect(label).toMatch(/^[A-Z][a-z]{2} \d{4}$/);
    expect(first.at(-1)!.map((b) => b.text)).toEqual(["Back", "Today", "Stop"]);
    const drawn = fakeRewrites.length;
    await pick(chat, msg, "Today");
    expect(fakeRewrites).toHaveLength(drawn);
    await pick(chat, msg, "›");
    await pick(chat, msg, "›");
    expect(shown(msg).keyboard[0]![1]!.text).not.toBe(label);
    await pick(chat, msg, "Today");
    expect(shown(msg).keyboard[0]![1]!.text).toBe(label);
    expect(shown(msg).keyboard[0]![0]!.text).toBe(" ");
    // A Today from a showing gone by moves nothing.
    await pick(chat, msg, "›");
    const late = button(first, "Today");
    await tap(chat, msg, ANU, late);
    expect(shown(msg).keyboard[0]![1]!.text).not.toBe(label);
  });

  it("refuses a form that could not be run", async () => {
    const me = await signUp("Test Form Bad");
    const group = await link(me, newChat("Test Form Bad"));
    const bad = async (body: Record<string, unknown>, command = "plan") =>
      (await setForm(me.cookie, group.id, { title: "Plan", steps: DINNER.steps, ...body }, command)).status;
    expect(await bad({}, "link")).toBe(400);
    expect(await bad({}, "Bad-Name")).toBe(400);
    expect(await bad({ steps: [] })).toBe(400);
    expect(await bad({ steps: [{ label: "Meal", kind: "choice" }] })).toBe(400);
    expect(
      await bad({
        steps: [
          { label: "Meal", kind: "text" },
          { label: "meal", kind: "text" },
        ],
      }),
    ).toBe(400);
    expect(await bad({ timezone: "Nowhere/Land" })).toBe(400);
    // A step can hang only on an earlier step, and on an answer that step can have.
    const kind = { label: "Kind", kind: "choice", choices: ["Trip", "Other"] };
    const text = { label: "Note", kind: "text" };
    expect(await bad({ steps: [{ ...text, when: { step: "Kind", is: ["Trip"] } }, kind] })).toBe(400);
    expect(await bad({ steps: [kind, { ...text, when: { step: "Sort", is: ["Trip"] } }] })).toBe(400);
    expect(await bad({ steps: [kind, { ...text, when: { step: "Kind", is: ["Trips"] } }] })).toBe(400);
    expect(await bad({ steps: [kind, { ...text, when: { step: "kind", is: ["trip"] } }] })).toBe(200);
    // One topic step, and `of` only on it.
    const topic = { label: "Where", kind: "topic" };
    expect(await bad({ steps: [kind, topic, { ...topic, label: "Where else" }] })).toBe(400);
    expect(await bad({ steps: [kind, { ...text, of: { step: "Kind", is: ["Trip"] } }] })).toBe(400);
    // What `of` names is a step of the runs that made the topics, which may be another form's
    // with the same label and other choices: it is not held against this form's.
    expect(await bad({ steps: [kind, { ...topic, of: { step: "Kind", is: ["Picnic"] } }] })).toBe(200);
    expect(await bad({ steps: [kind, { ...topic, of: { step: "Kind", is: ["Trip"] } }] })).toBe(200);
    expect(await bad({})).toBe(200);
  });

  // Owner, 2026-12-15: a time for today that had already gone was taken, and "10:00 AM"
  // buttons were cut short on a phone.
  it("offers only times still to come on today, and finds a time for today that has gone by", () => {
    const spec: FormSpec = {
      title: "Meet",
      timezone: "Asia/Kolkata",
      steps: [
        { label: "Day", kind: "date" },
        { label: "Start", kind: "time" },
      ],
      create: { topic: null, text: null, buttons: [], mention: false },
    };
    // 8:43 PM in India.
    const now = new Date("2026-12-15T15:13:00Z");
    const today = dateOptions(spec.steps[0]!, now, "Asia/Kolkata")[0]!;
    const tomorrow = dateOptions(spec.steps[0]!, now, "Asia/Kolkata")[1]!;
    expect(today).toBe("Tue 15 Dec");
    expect(timeFloor(spec, [today, null], 1, now)).toBe(20 * 60 + 43);
    expect(timeFloor(spec, [tomorrow, null], 1, now)).toBeNull();
    expect(pastTime(spec, [today, "3:30 PM"], now)).toBe(1);
    expect(pastTime(spec, [today, "9:00 PM"], now)).toBeNull();
    expect(pastTime(spec, [tomorrow, "3:30 PM"], now)).toBeNull();
    // A typed time is left as typed.
    expect(pastTime(spec, [today, "after lunch"], now)).toBeNull();
    const run = {
      id: "01JTESTRUN0000000000000000",
      command: "meet",
      spec,
      fromId: "701",
      fromName: "Test Anu",
      step: 1,
      visit: 1,
      locked: false,
      menu: false,
      cal: "",
      awaiting: false,
      options: [],
      answers: [today, null],
      state: "open" as const,
      note: "",
    };
    const labels = (k: { text: string }[][]) => k.map((row) => row.map((b) => b.text));
    expect(labels(drawRun(run, now).keyboard).slice(0, 1)).toEqual([["8 PM", "9 PM", "10 PM", "11 PM"]]);
    expect(labels(drawRun({ ...run, cal: "h20" }, now).keyboard)[0]).toEqual(["8:45"]);
    // Another day: every hour, and a whole hour's quarters.
    expect(
      drawRun({ ...run, answers: [tomorrow, null] }, now)
        .keyboard.slice(0, 6)
        .flat(),
    ).toHaveLength(24);
    expect(labels(drawRun({ ...run, answers: [tomorrow, null], cal: "h10" }, now).keyboard)[0]).toEqual([
      "10:00",
      "10:15",
      "10:30",
      "10:45",
    ]);
    // Late at night nothing is left today: the day can be picked again, not only Stop.
    const late = new Date("2026-12-15T18:20:00Z");
    const empty = drawRun(run, late);
    expect(empty.text).toContain("No time is left today. Pick another day.");
    expect(labels(empty.keyboard)).toEqual([["Another day", "Stop"]]);
    // A tap for a time that has gone by answers nothing.
    expect(clockAnswer(spec.steps[1]!, "h20", "2030", 20 * 60 + 43)).toBeNull();
    expect(clockAnswer(spec.steps[1]!, "h20", "2045", 20 * 60 + 43)).toBe("8:45 PM");
  });

  it("reads a command, a day and a filled-in line as what they are", () => {
    expect(commandOf("/dinner")).toEqual({ name: "dinner", bot: null });
    expect(commandOf(" /Dinner@Some_Bot ")).toEqual({ name: "dinner", bot: "Some_Bot" });
    // Words after it, or in front, make it an ordinary message.
    expect(commandOf("/dinner tomorrow")).toBeNull();
    expect(commandOf("about /dinner")).toBeNull();
    // Monday 14 December 2026, late evening in India (already the 15th there after 18:30 UTC).
    const late = new Date("2026-12-14T19:00:00Z");
    expect(dateOptions({ label: "Day", kind: "date", weekdays: [6, 0] }, late, "Asia/Kolkata")).toEqual([
      "Sat 19 Dec",
      "Sun 20 Dec",
      "Sat 26 Dec",
      "Sun 27 Dec",
      "Sat 2 Jan",
      "Sun 3 Jan",
    ]);
    expect(dateOptions({ label: "Day", kind: "date" }, late, "Asia/Kolkata")[0]).toBe("Tue 15 Dec");
    expect(dateOptions({ label: "Day", kind: "date" }, late, "America/New_York")[0]).toBe("Mon 14 Dec");
    // The calendar's own reading of a month and a day, on a fixed today.
    const day = { y: 2026, m: 12, d: 14 };
    expect(calendarMonth("202612", day)).toEqual({ y: 2026, m: 12 });
    expect(calendarMonth("202611", day)).toBeNull();
    expect(calendarMonth("202812", day)).toEqual({ y: 2028, m: 12 });
    expect(calendarMonth("202901", day)).toBeNull();
    expect(calendarMonth("202613", day)).toBeNull();
    expect(calendarDay("20261214", day)).toBe("Mon 14 Dec");
    expect(calendarDay("20261213", day)).toBeNull();
    expect(calendarDay("20270102", day)).toBe("Sat 2 Jan 2027");
    expect(calendarDay("20270229", day)).toBeNull();
    expect(calendarDay("20280229", day)).toBe("Tue 29 Feb 2028");
    const spec = {
      title: "Plan",
      timezone: "Asia/Kolkata",
      steps: [
        { label: "Meal", kind: "choice", choices: ["Dinner"] },
        { label: "Place", kind: "text" },
      ],
      create: { topic: null, text: null, buttons: [], mention: false },
    } satisfies FormSpec;
    expect(fill("{meal} at {Place} {Other}", spec, ["Dinner", null])).toBe("Dinner at {Other}");
  });
});
