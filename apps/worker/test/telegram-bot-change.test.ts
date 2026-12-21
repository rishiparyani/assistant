// The bot changes what a page says for the person who asked: dated things, things to do, rows
// of a list, the place at the top; a thing is taken off only after its asker taps to say so
// (decision "The bot changes what a page says"). Fake data only: made-up people and words.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeLastMessageId, fakeMembers, fakeRewrites, fakeSent } from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said, tap } from "./telegram-kit.ts";

const CARA = { id: 735, first_name: "Test Cara" };
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

// (The bot answers a group only so often in an hour: each test has a group of its own.)
async function setUp(name: string, more: Record<string, unknown>[] = []) {
  const me = await signUp(`Test Tele Bot Change ${name}`);
  const { chat, group } = await link(me, newChat(`Test Bot Change ${name} Lane`));
  expect(
    (
      await call(`/api/telegram/groups/${group.id}/replies`, {
        method: "PUT",
        cookie: me.cookie,
        body: { on: true },
        idempotencyKey: `tele-botchange-on-${name}`,
      })
    ).status,
  ).toBe(200);
  await hook(said(chat, 900, "I'm here", { from: ANU }));
  await hook(said(chat, 901, "Me too", { from: BIJU }));
  await hook(said(chat, 902, "And me", { from: CARA }));
  for (const p of [ANU, BIJU, CARA]) fakeMembers.add(`${chat.id}:${p.id}`);
  const soon = (days: number, time = "18:00") =>
    `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}:00+05:30`;
  const made = await call(`/api/telegram/groups/${group.id}/pages`, {
    cookie: me.cookie,
    body: {
      title: "Street party",
      notify: true,
      blocks: [
        { type: "header", at: soon(9, "19:00"), place: "Test Lane" },
        { type: "lines", heading: "Plan", items: ["Doors at six", "Bring a chair"] },
        {
          type: "events",
          heading: "Coming up",
          add: true,
          items: [
            { title: "Tidy-up", at: soon(3, "11:00"), minutes: 60, place: "Test Yard" },
            { title: "Tidy-up", at: soon(5, "11:00") },
            { title: "Street party", at: soon(9, "19:00") },
          ],
        },
        { type: "checklist", id: "todo", heading: "To do", add: true, items: ["Cups", "Bunting"] },
        {
          type: "list",
          heading: "Order",
          rows: [
            { id: "r1", title: "Welcome" },
            { id: "r2", title: "Quiz", tag: "20 min" },
            { id: "r3", divider: "Tea" },
          ],
        },
        ...more,
      ],
    },
    idempotencyKey: `tele-botchange-1-${name}`,
  });
  expect(made.status).toBe(201);
  const { page } = await json<{ page: { id: string } }>(made);
  await call(`/api/telegram/groups/${group.id}/guests`, {
    method: "PUT",
    cookie: me.cookie,
    body: { people: ["Test Biju"] },
    idempotencyKey: `tele-botchange-guests-${name}`,
  });
  let n = 1000;
  const mention = [{ type: "mention", offset: 0, length: 14 }];
  const ask = async (who: { id: number; first_name: string }, args: Record<string, unknown>) =>
    look(who, `change_page ${JSON.stringify({ page: page.id, ...args })}`);
  const look = async (who: { id: number; first_name: string }, tool: string) => {
    const before = fakeSent.length;
    const words = `Test look up ${tool}`;
    await hook(said(chat, ++n, `@fake_test_bot ${words}`, { from: who, entities: mention }));
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
    await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
    return fakeSent
      .slice(before)
      .map((m) => m.text)
      .join(" ");
  };
  type Item = {
    title?: string;
    text?: string;
    at?: string;
    minutes?: number;
    place?: string;
    done?: boolean;
    for?: string;
    due?: string;
  };
  type Row = { id: string; title?: string; divider?: string; tag?: string; sub?: string };
  type Block = { type: string; heading?: string; place?: string; items?: (Item | string)[]; rows?: Row[] };
  const blocks = async () =>
    (
      await json<{ page: { blocks: Block[] } }>(
        await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
      )
    ).page.blocks;
  const things = async () =>
    ((await blocks())[2]!.items as Item[]).map((i) => [i.title, i.at, i.minutes, i.place]);
  const todo = async () => ((await blocks())[3]!.items as Item[]).map((i) => [i.text, i.done, i.for, i.due]);
  const rows = async () => (await blocks())[4]!.rows!.map((r) => r.title ?? `(${r.divider})`);

  return { chat, soon, ask, blocks, things, todo, rows, look, pageId: page.id };
}

describe("Telegram groups: the bot changes what a page says", () => {
  it("adds, changes, ticks and moves for someone who may, and never guesses the thing", async () => {
    const { soon, ask, things, todo } = await setUp("One");
    // A guest, a thing to do unknown to the tool, a part not there: no, and nothing changes.
    expect(await ask(BIJU, { do: "add", part: "To do", now: "Plates" })).toContain("only reads");
    expect(await ask(ANU, { do: "rename", part: "To do", was: "Cups", now: "Plates" })).toContain(
      "`do` is one of",
    );
    expect(await ask(ANU, { do: "add", part: "Nowhere", now: "Plates" })).toContain("say which part");

    // Dated things. One added, from when to when (past midnight is the next day's end).
    expect(
      await ask(ANU, {
        do: "add",
        part: "coming up",
        now: "Set-up",
        at: soon(8, "22:00"),
        ends: "01:30",
        place: "Test Hall",
      }),
    ).toContain("Done: Set-up is on Coming up");
    expect((await things())[2]).toEqual(["Set-up", soon(8, "22:00"), 210, "Test Hall"]);
    expect(await ask(ANU, { do: "add", part: "Coming up", now: "Set-up", at: "Friday" })).toContain(
      "`at` is a date and time",
    );
    // Two of one name: asked which, by its moment; then only what was given changes.
    expect(await ask(ANU, { do: "change", was: "tidy-up", ends: "13:00" })).toContain("say which");
    expect(
      await ask(ANU, {
        do: "change",
        was: "Tidy-up",
        was_at: soon(5, "11:00"),
        ends: "13:00",
        place: "Test Hall",
      }),
    ).toContain("Done");
    expect((await things()).slice(0, 2)).toEqual([
      ["Tidy-up", soon(3, "11:00"), 60, "Test Yard"],
      ["Tidy-up", soon(5, "11:00"), 120, "Test Hall"],
    ]);
    expect(
      await ask(ANU, {
        do: "change",
        part: "Coming up",
        was: "Street party",
        at: soon(9, "20:00"),
        ends: "none",
      }),
    ).toContain("Done");
    expect((await things()).at(-1)).toEqual(["Street party", soon(9, "20:00"), undefined, undefined]);
    expect(await ask(ANU, { do: "change", part: "Coming up", was: "Picnic", now: "Lunch" })).toContain(
      "is exactly",
    );

    // Things to do: added, its words changed, given to someone, a day, ticked, moved.
    expect(await ask(ANU, { do: "add", part: "To do", now: "Plates" })).toContain(
      'Done: "Plates" is on To do',
    );
    expect(await ask(ANU, { do: "add", part: "To do", now: "plates" })).toContain("Nothing changed");
    expect(
      await ask(ANU, {
        do: "change",
        was: "plates",
        now: "Paper plates",
        for: "test cara",
        due: "2030-01-31",
      }),
    ).toContain("Done");
    expect(await ask(ANU, { do: "change", was: "Paper plates", for: "Nobody Known" })).toContain(
      "not one person",
    );
    expect(await ask(ANU, { do: "change", was: "Paper plates", due: "soon" })).toContain("`due` is a day");
    expect(await ask(ANU, { do: "done", was: "cups" })).toContain("ticked");
    expect(await ask(ANU, { do: "move", was: "Paper plates", after: "up" })).toContain("Done");
    expect(await todo()).toEqual([
      ["Cups", true, undefined, undefined],
      ["Paper plates", false, "Test Cara", "2030-01-31"],
      ["Bunting", false, undefined, undefined],
    ]);
    expect(await ask(ANU, { do: "undone", was: "Cups" })).toContain("not ticked");
    expect((await todo())[0]).toEqual(["Cups", false, undefined, undefined]);
  });

  it("changes rows and the place at the top, and takes a thing off only when its asker taps to say so, once, and not one changed meanwhile", async () => {
    const { chat, soon, ask, blocks, things, todo, rows } = await setUp("Two");
    // Rows of a list: added after a row, changed, moved.
    expect(
      await ask(ANU, { do: "add", part: "Order", now: "Raffle", tag: "10 min", after: "welcome" }),
    ).toContain("Done");
    expect(await ask(ANU, { do: "change", part: "Order", was: "Quiz", now: "Big quiz" })).toContain("Done");
    expect(await ask(ANU, { do: "move", part: "Order", was: "Tea", after: "first" })).toContain("Done");
    expect(await ask(ANU, { do: "move", part: "Order", was: "Tea", after: "Nothing" })).toContain(
      "`after` is the title",
    );
    expect(await rows()).toEqual(["(Tea)", "Welcome", "Raffle", "Big quiz"]);
    expect((await blocks())[4]!.rows!.find((r) => r.title === "Big quiz")!.tag).toBe("20 min");

    // The place at the top.
    expect(await ask(ANU, { do: "change", part: "top", place: "Test Square" })).toContain(
      "is now Test Square",
    );
    expect((await blocks())[0]!.place).toBe("Test Square");
    expect(await ask(ANU, { do: "change", part: "top", place: "Test Square" })).toContain(
      "Nothing to change",
    );

    // Taken off: never by the tool. A question with two buttons is posted; nothing goes yet.
    const asked = await ask(ANU, { do: "remove", part: "Plan", was: "bring a chair" });
    expect(asked).toContain("Asked, not done yet");
    const q = fakeSent.filter((m) => m.text.startsWith('Take "Bring a chair" off Plan')).at(-1)!;
    expect(q.keyboard?.flat().map((k) => k.text)).toEqual(["Take it off", "Keep it"]);
    const qId = fakeLastMessageId() - 1;
    expect((await blocks())[1]!.items).toEqual(["Doors at six", "Bring a chair"]);
    // Someone else taps, even one who may change pages: not theirs to answer.
    await tap(chat, qId, CARA, "c:0");
    await tap(chat, qId, BIJU, "c:0");
    expect((await blocks())[1]!.items).toEqual(["Doors at six", "Bring a chair"]);
    // The asker taps: it goes, once; the question says what came of it and loses its buttons.
    await tap(chat, qId, ANU, "c:0", "botchange-yes");
    await tap(chat, qId, ANU, "c:0", "botchange-yes");
    await tap(chat, qId, ANU, "c:0", "botchange-yes-2");
    expect((await blocks())[1]!.items).toEqual(["Doors at six"]);
    expect(fakeRewrites.filter((r) => r.messageId === qId).map((r) => [r.text, r.keyboard])).toEqual([
      ['Taken off Plan: "Bring a chair" (Test Anu).', []],
    ]);

    // "Keep it": it stays, and a later "Take it off" on the same question does nothing.
    await ask(ANU, { do: "remove", part: "Order", was: "Raffle" });
    const keep = fakeLastMessageId() - 1;
    await tap(chat, keep, ANU, "c:1");
    await tap(chat, keep, ANU, "c:0");
    expect(await rows()).toContain("Raffle");
    expect(fakeRewrites.filter((r) => r.messageId === keep).at(-1)!.text).toBe(
      'Kept: "Raffle" stays on Order.',
    );

    // Answered too late: it stays.
    await ask(ANU, { do: "remove", part: "Order", was: "Welcome" });
    const late = fakeLastMessageId() - 1;
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(
        `update bot_asks set at = ? where tg_id = ?`,
        new Date(Date.now() - 11 * 60_000).toISOString(),
        late,
      );
    });
    await tap(chat, late, ANU, "c:0");
    expect(await rows()).toContain("Welcome");
    expect(fakeRewrites.filter((r) => r.messageId === late).at(-1)!.text).toContain(
      "Nobody answered in time",
    );

    // A dated thing and a thing to do go the same way; one changed meanwhile is not taken off.
    await ask(ANU, { do: "remove", part: "Coming up", was: "Street party" });
    await tap(chat, fakeLastMessageId() - 1, ANU, "c:0");
    expect((await things()).map((t) => t[0])).toEqual(["Tidy-up", "Tidy-up"]);
    await ask(ANU, { do: "add", part: "To do", now: "Paper plates" });
    await ask(ANU, { do: "remove", part: "To do", was: "Paper plates" });
    const stale = fakeLastMessageId() - 1;
    await ask(ANU, { do: "change", part: "To do", was: "Paper plates", now: "China plates" });
    await tap(chat, stale, ANU, "c:0");
    expect((await todo()).map((t) => t[0])).toContain("China plates");
    expect(fakeRewrites.filter((r) => r.messageId === stale).at(-1)!.text).toContain("Not taken off");
    // The same for a row and a dated thing, which are known by an id a change to them keeps.
    await ask(ANU, { do: "remove", part: "Order", was: "Raffle" });
    const row = fakeLastMessageId() - 1;
    await ask(ANU, { do: "change", part: "Order", was: "Raffle", now: "Tombola" });
    await tap(chat, row, ANU, "c:0");
    expect(await rows()).toContain("Tombola");
    expect(fakeRewrites.filter((r) => r.messageId === row).at(-1)!.text).toContain("Not taken off");
    await ask(ANU, { do: "add", part: "Coming up", now: "Set-up", at: soon(8, "10:00") });
    await ask(ANU, { do: "remove", part: "Coming up", was: "Set-up" });
    const dated = fakeLastMessageId() - 1;
    await ask(ANU, { do: "change", part: "Coming up", was: "Set-up", at: soon(8, "12:00") });
    await tap(chat, dated, ANU, "c:0");
    expect((await things()).map((t) => t[0])).toContain("Set-up");
    expect(fakeRewrites.filter((r) => r.messageId === dated).at(-1)!.text).toContain("Not taken off");
    await ask(ANU, { do: "remove", part: "To do", was: "China plates" });
    await tap(chat, fakeLastMessageId() - 1, ANU, "c:0");
    expect((await todo()).map((t) => t[0])).toEqual(["Cups", "Bunting"]);
  });

  it("sets a row's steps from words, reads them back, and refuses what can't be kept", async () => {
    const { ask, blocks, look, pageId } = await setUp("Steps");
    const steps = async (title: string) =>
      ((await blocks())[4]!.rows as { title?: string; steps?: { name: string; note?: string }[] }[]).find(
        (r) => r.title === title,
      )!.steps;
    // On a row there already: every step in its order, a note from the brackets, "x2" twice.
    expect(
      await ask(ANU, {
        do: "change",
        part: "Order",
        was: "quiz",
        steps: "Start x2, Middle / Close (everyone)",
      }),
    ).toContain("Done");
    expect(await steps("Quiz")).toEqual([
      { name: "Start" },
      { name: "Start" },
      { name: "Middle" },
      { name: "Close", note: "everyone" },
    ]);
    // Its other words stay as they were.
    expect(
      ((await blocks())[4]!.rows as { title?: string; tag?: string }[]).find((r) => r.title === "Quiz")!.tag,
    ).toBe("20 min");
    // On a row as it is added.
    expect(await ask(ANU, { do: "add", part: "Order", now: "Raffle", steps: "Draw, Prizes" })).toContain(
      "Done",
    );
    expect(await steps("Raffle")).toEqual([{ name: "Draw" }, { name: "Prizes" }]);
    // What can't be kept changes nothing, and says why.
    expect(await ask(ANU, { do: "change", part: "Order", was: "Quiz", steps: "x".repeat(30) })).toContain(
      "`steps` is at most",
    );
    expect(
      await ask(ANU, { do: "change", part: "Order", was: "Quiz", steps: Array(30).fill("Start").join(", ") }),
    ).toContain("`steps` is at most");
    expect(await steps("Quiz")).toHaveLength(4);
    // The bot reads them with the page in full.
    expect(await look(ANU, `read_page {"id":"${pageId}"}`)).toContain(
      "steps: Start ×2, Middle, Close (everyone)",
    );
    // Taken off again.
    expect(await ask(ANU, { do: "change", part: "Order", was: "Quiz", steps: "none" })).toContain("Done");
    expect(await steps("Quiz")).toBeUndefined();
  });

  it("keeps which entry of the shared list a row is while its title stays, and drops it with the title", async () => {
    const { ask, blocks } = await setUp("Entry", [
      {
        type: "list",
        id: "plan",
        heading: "Route",
        rows: [{ id: "p1", title: "Test walk", song_id: "testentry01" }],
      },
    ]);
    const row = async () =>
      (
        (await blocks()).find((b) => b.heading === "Route")!.rows as { title?: string; song_id?: string }[]
      )[0]!;
    expect(await ask(ANU, { do: "change", part: "Route", was: "Test walk", sub: "by the river" })).toContain(
      "Done",
    );
    expect((await row()).song_id).toBe("testentry01");
    expect(
      await ask(ANU, { do: "change", part: "Route", was: "Test walk", now: "Test walk", sub: "by the sea" }),
    ).toContain("Done");
    expect((await row()).song_id).toBe("testentry01");
    expect(await ask(ANU, { do: "change", part: "Route", was: "Test walk", now: "Test swim" })).toContain(
      "Done",
    );
    expect(await row()).toMatchObject({ title: "Test swim" });
    expect((await row()).song_id).toBeUndefined();
  });

  it("never picks the first of two parts of one name that both hold the thing", async () => {
    const { ask, blocks } = await setUp("Three", [
      { type: "list", id: "second", heading: "Order", rows: [{ id: "s1", title: "Welcome" }] },
      { type: "checklist", id: "a", heading: "Jobs", add: true, items: ["Sweep"] },
      { type: "checklist", id: "b", heading: "Jobs", add: true, items: ["Sweep", "Mop"] },
    ]);
    const titles = async () => (await blocks()).slice(4, 6).map((b) => b.rows!.map((r) => r.title));
    expect(await ask(ANU, { do: "change", part: "Order", was: "Welcome", now: "Hello" })).toContain(
      "2 parts called Order",
    );
    expect(await ask(ANU, { do: "done", part: "Jobs", was: "Sweep" })).toContain("2 parts called Jobs");
    expect(await ask(ANU, { do: "remove", part: "Order", was: "Welcome" })).toContain("Nothing changed");
    expect(await titles()).toEqual([["Welcome", "Quiz", undefined], ["Welcome"]]);
    expect(
      (await blocks()).slice(6).map((b) => (b.items as { done?: boolean }[]).map((i) => !!i.done)),
    ).toEqual([[false], [false, false]]);
    // Only one of the two holds it: that one is meant.
    expect(await ask(ANU, { do: "done", part: "Jobs", was: "Mop" })).toContain("ticked");
    expect(await ask(ANU, { do: "change", part: "Order", was: "Quiz", now: "Big quiz" })).toContain("Done");
    expect((await titles())[0]).toEqual(["Welcome", "Big quiz", undefined]);
  });

  it("changes a row's note and links, a button, and the top's smaller line; the day and title only for whoever linked the group", async () => {
    const LINKER = { id: 501, first_name: "Test" };
    const { chat, soon, ask, blocks } = await setUp("Top", [
      { type: "button", text: "Book a seat", url: "https://example.com/old" },
    ]);
    fakeMembers.add(`${chat.id}:${LINKER.id}`);
    type B = {
      type: string;
      subtitle?: string;
      at?: string;
      text?: string;
      url?: string;
      rows?: { title?: string; note?: string; links?: { text: string; url: string }[] }[];
    };
    const all = async () => (await blocks()) as unknown as B[];
    // A row's note and links.
    expect(
      await ask(ANU, {
        do: "change",
        part: "Order",
        was: "Quiz",
        note: "Two rounds, then a break",
        links: [{ text: "Questions", url: "https://example.com/quiz" }],
      }),
    ).toContain("Done:");
    const quiz = (await all()).find((b) => b.type === "list")!.rows!.find((r) => r.title === "Quiz")!;
    expect(quiz).toMatchObject({
      note: "Two rounds, then a break",
      links: [{ text: "Questions", url: "https://example.com/quiz" }],
    });
    expect(
      await ask(ANU, { do: "change", part: "Order", was: "Quiz", links: [{ text: "Bad", url: "http://x" }] }),
    ).toContain("`links` are up to three");
    expect(await ask(ANU, { do: "change", part: "Order", was: "Quiz", note: "none", links: [] })).toContain(
      "Done:",
    );
    const bare = (await all()).find((b) => b.type === "list")!.rows!.find((r) => r.title === "Quiz")!;
    expect(bare.note).toBeUndefined();
    expect(bare.links).toBeUndefined();
    // A button's words and link; a guest can't.
    expect(await ask(BIJU, { do: "change", part: "button", was: "Book a seat", now: "Seats" })).toContain(
      "only reads",
    );
    expect(
      await ask(ANU, {
        do: "change",
        part: "button",
        was: "Book a seat",
        now: "Get a seat",
        url: "https://example.com/new",
      }),
    ).toContain('Done: the button now reads "Get a seat"');
    expect((await all()).find((b) => b.type === "button")).toMatchObject({
      text: "Get a seat",
      url: "https://example.com/new",
    });
    expect(await ask(ANU, { do: "change", part: "button", was: "Nope", now: "X" })).toContain('"Get a seat"');
    // The smaller line at the top: anyone who may change the page.
    expect(await ask(ANU, { do: "change", part: "top", subtitle: "Bring your own mug" })).toContain(
      "Done: the line under the title",
    );
    expect((await all())[0]!.subtitle).toBe("Bring your own mug");
    // The day and the title: only whoever linked the group.
    const day = soon(10, "20:00");
    expect(await ask(ANU, { do: "change", part: "top", at: day })).toContain(
      "only the person who linked this group",
    );
    expect((await all())[0]!.at).not.toBe(day);
    expect(await ask(LINKER, { do: "change", part: "top", at: day, title: "Street party, moved" })).toContain(
      'its title is now "Street party, moved"',
    );
    expect((await all())[0]!.at).toBe(day);
    expect(await ask(LINKER, { do: "change", part: "top", at: "next Friday" })).toContain("`at` is a date");
    // The place given with the day is changed with it; a named short thing with them is not half done.
    const day2 = soon(11, "20:00");
    expect(await ask(LINKER, { do: "change", part: "top", at: day2, place: "Test Park" })).toContain(
      "it is now at Test Park",
    );
    expect((await all())[0]).toMatchObject({ at: day2, place: "Test Park" });
    expect(await ask(LINKER, { do: "change", part: "top", subtitle: "x", was: "Wear", now: "y" })).toContain(
      "in a call of their own",
    );
    // A row added with its note and links keeps them.
    expect(
      await ask(ANU, {
        do: "add",
        part: "Order",
        now: "Raffle",
        note: "Tickets at the door",
        links: [{ text: "Prizes", url: "https://example.com/prizes" }],
      }),
    ).toContain("Done:");
    expect(
      (await all()).find((b) => b.type === "list")!.rows!.find((r) => r.title === "Raffle"),
    ).toMatchObject({
      note: "Tickets at the door",
      links: [{ text: "Prizes", url: "https://example.com/prizes" }],
    });
  });
});
