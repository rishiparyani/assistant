// The bot reminds a group of a page's moments in its topic, when the page's reminders say
// (decision "Reminders the group sets"). Fake data only: made-up people and words.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeLastMessageId, fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import {
  momentWords,
  readReminder,
  readTodoReminder,
  remindAt,
  remindDue,
  reminderWords,
  remindersOf,
  type PageBody,
} from "../src/core/telegram/pages.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said, tap } from "./telegram-kit.ts";

const APP = "/api/telegram/app";
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
/** A day some days from now, as a page writes it. */
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const iso = (at: string) => new Date(at).toISOString();
const waitingFor = (chat: Chat) =>
  runInDurableObject(stubOf(chat), (_o, state) =>
    state.storage.sql
      .exec<{ text: string }>(`select text from page_tells where kind = 'remind' order by text`)
      .toArray()
      .map((r) => r.text),
  );
/** Its time comes: what is waiting is now due. */
const comes = async (chat: Chat) => {
  await runInDurableObject(stubOf(chat), async (_o, state) => {
    state.storage.sql.exec(`update page_tells set due_at = '2000-01-01T00:00:00.000Z' where kind = 'remind'`);
    await state.storage.setAlarm(Date.now() + 1000);
  });
  await runDurableObjectAlarm(stubOf(chat));
};
async function initData(userId: number, startParam: string, name: string) {
  const fields: [string, string][] = [
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["user", JSON.stringify({ id: userId, first_name: name })],
    ["start_param", startParam],
  ];
  const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
  return new URLSearchParams([...fields, ["hash", hash]]).toString();
}

describe("Telegram groups: reminders", () => {
  it("knows when each reminder of a moment is due, on the moment's own clock", () => {
    expect(readReminder("m60")).toEqual({ minutes: 60 });
    expect(readReminder("d1@23:00")).toEqual({ days: 1, time: "23:00" });
    for (const bad of ["", "m0", "m", "d1", "d1@24:00", "d1@9:00", "h2", "m60 ", "d100@10:00"])
      expect(readReminder(bad), bad).toBeNull();
    expect(remindAt("2031-03-08T19:30:00+05:30", "d1@23:00")).toBe(iso("2031-03-07T23:00:00+05:30"));
    expect(remindAt("2031-03-01T00:15:00+05:30", "d1@23:00")).toBe(iso("2031-02-28T23:00:00+05:30"));
    expect(remindAt("2032-01-01T09:00:00Z", "d2@08:30")).toBe("2031-12-30T08:30:00.000Z");
    expect(remindAt("2031-03-08T19:30:00+05:30", "m60")).toBe(iso("2031-03-08T18:30:00+05:30"));
    expect(remindAt("2031-03-08T19:30:00+05:30", "m1500")).toBe(iso("2031-03-07T18:30:00+05:30"));
    // A moment that is only a day has no hour to count back from; one in another shape has nothing.
    expect(remindAt("2031-03-08T00:00:00+05:30", "m60")).toBeNull();
    expect(remindAt("2031-03-08T00:00:00+05:30", "d1@23:00")).toBe(iso("2031-03-07T23:00:00+05:30"));
    expect(remindAt("tomorrow", "m60")).toBeNull();
    expect(reminderWords("m60")).toBe("1 hour before");
    expect(reminderWords("m45")).toBe("45 min before");
    expect(reminderWords("m90")).toBe("1 h 30 min before");
    expect(reminderWords("m2880")).toBe("2 days before");
    expect(reminderWords("d1@23:00")).toBe("The day before at 11:00 PM");
    expect(reminderWords("d0@09:05")).toBe("On the day at 9:05 AM");

    const body: PageBody = {
      sections: [],
      blocks: [
        { type: "header", at: "2031-03-08T19:30:00+05:30" },
        {
          type: "events",
          heading: "The day",
          items: [
            { title: "Setting up", at: "2031-03-08T16:00:00+05:30" },
            { title: "Trying it out", at: "2031-03-05T18:00:00+05:30" },
          ],
        },
      ],
    };
    // The usual two; a dated thing on the page's own day is not told of apart the night before.
    expect(remindersOf(body)).toEqual(["d1@23:00", "m60"]);
    expect(remindDue(body).map((d) => [d.target.title, d.reminder])).toEqual([
      ["Trying it out", "d1@23:00"],
      ["Trying it out", "m60"],
      [null, "d1@23:00"],
      ["Setting up", "m60"],
      [null, "m60"],
    ]);
    expect(remindersOf({ ...body, remind: false })).toEqual([]);
    expect(remindersOf({ ...body, remind: false, reminders: ["m30"] })).toEqual(["m30"]);
    // One that would come at its moment or after it says nothing.
    expect(remindDue({ ...body, reminders: ["d0@23:00"] }).map((d) => d.target.title)).toEqual([]);
  });

  it("says each in its turn, once, naming who has not answered, and keeps quiet when it should", async () => {
    const me = await signUp("Test Tele Remind");
    const { chat, group } = await link(me, newChat("Test Remind Lane"));
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const asked = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Coming on Saturday?\nSay by Friday",
        buttons: [{ text: "Coming" }, { text: "Not coming" }],
      },
      idempotencyKey: "tele-remind-ask",
    });
    expect(asked.status).toBe(201);
    await tap(chat, fakeLastMessageId(), ANU, "c:0");

    const day = dayIn(5);
    const blocks = (at: string, label = "Not confirmed") => [
      {
        type: "header",
        at,
        place: "Test Hall",
        label,
        labels: ["Not confirmed", "Confirmed", "Called off"],
        tbc: true,
      },
      {
        type: "events",
        heading: "The day",
        items: [
          { title: "Doors", at: `${day}T18:30:00+05:30` },
          { title: "Setting up", at: `${day}T16:00:00+05:30`, place: "Back gate" },
        ],
      },
    ];
    const put = async (key: string, body: Record<string, unknown>, id?: string) => {
      const res = await call(`/api/telegram/groups/${group.id}/pages${id ? `/${id}` : ""}`, {
        method: id ? "PUT" : "POST",
        cookie: me.cookie,
        body: { title: "Street party", ...body },
        idempotencyKey: key,
      });
      expect(res.status).toBeLessThan(300);
      return (await json<{ page: { id: string } }>(res)).page.id;
    };
    const at = `${day}T19:30:00+05:30`;
    const night = iso(`${dayIn(4)}T23:00:00+05:30`);

    // With nothing said about reminders: the usual two, and the first of them waits. None asked for: none.
    await put("tele-remind-none", { blocks: blocks(at), remind: false });
    expect(await waitingFor(chat)).toEqual([]);
    const page = await put("tele-remind-page", { blocks: blocks(at), remind_skip: ["Called off"] });
    expect(await waitingFor(chat)).toEqual([night]);
    // Saved again, it is still one thing.
    await put("tele-remind-again", { blocks: blocks(at), remind_skip: ["Called off"] }, page);
    expect(await waitingFor(chat)).toEqual([night]);
    // A moment so near that all its reminders are past: nothing is said late.
    await put("tele-remind-late", {
      blocks: [{ type: "header", at: `${new Date(Date.now() + 600_000).toISOString().slice(0, 19)}+00:00` }],
    });
    expect(await waitingFor(chat)).toEqual([night]);

    let before = fakeSent.length;
    await comes(chat);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    let told = fakeSent.at(-1)!;
    expect(told.text).toBe(
      'Tomorrow: Street party\n7:30 PM (to be confirmed) · Test Hall\n4:00 PM  Setting up\n6:30 PM  Doors\n\nStill to answer "Coming on Saturday?": Test Biju',
    );
    // Named so Telegram tells them: the one who has not answered, never the one who has.
    expect(told.mentions).toEqual([
      { offset: told.text.length - "Test Biju".length, length: "Test Biju".length, userId: String(BIJU.id) },
    ]);
    // Said: the next one waits in its place, and the alarm again says nothing more.
    const setUp = iso(`${day}T15:00:00+05:30`);
    expect(await waitingFor(chat)).toEqual([setUp]);
    await put("tele-remind-third", { blocks: blocks(at), remind_skip: ["Called off"] }, page);
    expect(await waitingFor(chat)).toEqual([setUp]);
    await runDurableObjectAlarm(stubOf(chat));
    expect(fakeSent.length).toBe(before + 1);

    // An hour before a dated thing: its own line, with its own place, and nobody named (nothing asks about it).
    await comes(chat);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 2));
    told = fakeSent.at(-1)!;
    expect(told.text).toBe("In 1 hour: Setting up\n4:00 PM · Back gate");
    expect(told.mentions ?? []).toEqual([]);
    expect(await waitingFor(chat)).toEqual([iso(`${day}T17:30:00+05:30`)]);

    // Called off by the time it comes: nothing is said, and the one after waits.
    await put("tele-remind-off", { blocks: blocks(at, "Called off"), remind_skip: ["called off"] }, page);
    before = fakeSent.length;
    await comes(chat);
    await vi.waitFor(async () => expect(await waitingFor(chat)).toEqual([iso(`${day}T18:30:00+05:30`)]));
    expect(fakeSent.length).toBe(before);
    // Its day moved: what waits is for the new day.
    const moved = `${dayIn(9)}T19:30:00+05:30`;
    await put("tele-remind-moved", { blocks: [{ type: "header", at: moved }] }, page);
    expect(await waitingFor(chat)).toEqual([iso(`${dayIn(8)}T23:00:00+05:30`)]);
  });

  it("is added to and taken off from the page by the people of the group, and a page saved afresh keeps what they set", async () => {
    const me = await signUp("Test Tele Remind Set");
    const { chat, group } = await link(me, newChat("Test Remind Set Lane"));
    await hook(said(chat, 950, "I'm here", { from: ANU }));
    const at = `${dayIn(6)}T19:30:00+05:30`;
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: [{ type: "header", at }] },
      idempotencyKey: "tele-set-1",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    type Seen = { page: { reminders?: { items: string[]; can_set: boolean } } };
    const mark = async (who: typeof ANU, item: string, on: boolean, seq: number) =>
      call(`${APP}/mark`, {
        body: { init_data: await initData(who.id, param, who.first_name), block: "#remind", item, on, seq },
      });
    const seen = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.reminders;
    expect(await seen(ANU)).toEqual({ items: ["d1@23:00", "m60"], can_set: true });

    // One more, as early as they like; the soonest of them all is what waits.
    const before = fakeSent.length;
    expect((await mark(ANU, "d3@09:00", true, 10)).status).toBe(200);
    expect((await seen(BIJU))!.items).toEqual(["d1@23:00", "m60", "d3@09:00"]);
    expect(await waitingFor(chat)).toEqual([iso(`${dayIn(3)}T09:00:00+05:30`)]);
    // The same change sent again, and an older one of theirs arriving late, change nothing.
    await mark(ANU, "d3@09:00", true, 10);
    await mark(ANU, "d3@09:00", false, 9);
    expect((await seen(ANU))!.items).toEqual(["d1@23:00", "m60", "d3@09:00"]);
    // The group is told, once, in words.
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text).toBe(
      'Test Anu added a reminder to "Street party": 3 days before at 9:00 AM',
    );
    // Many more: there is no end to how many.
    for (let i = 0; i < 30; i++) expect((await mark(BIJU, `m${100 + i}`, true, 100 + i)).status).toBe(200);
    expect((await seen(ANU))!.items.length).toBe(33);
    for (let i = 0; i < 30; i++) await mark(BIJU, `m${100 + i}`, false, 200 + i);
    // Taken off, down to none: nothing waits.
    for (const [k, r] of ["d3@09:00", "d1@23:00", "m60"].entries()) await mark(BIJU, r, false, 300 + k);
    expect((await seen(ANU))!.items).toEqual([]);
    expect(await waitingFor(chat)).toEqual([]);
    await mark(BIJU, "m120", true, 400);
    expect(await waitingFor(chat)).toEqual([new Date(Date.parse(at) - 120 * 60_000).toISOString()]);

    // Not a shape of reminder, a guest, someone outside the group: all the same "no".
    expect((await mark(ANU, "in a while", true, 500)).status).toBe(404);
    const guests = await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Anu"] },
      idempotencyKey: "tele-set-guests",
    });
    expect(guests.status).toBe(200);
    expect((await mark(ANU, "m30", true, 501)).status).toBe(404);
    expect((await seen(ANU))!.can_set).toBe(false);
    expect((await mark({ id: 699, first_name: "Test Stranger" }, "m30", true, 502)).status).toBe(404);
    expect((await seen(BIJU))!.items).toEqual(["m120"]);

    // The page written afresh without a word about reminders keeps the group's; told "none", it has none.
    const save = async (key: string, extra: Record<string, unknown>) =>
      call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
        method: "PUT",
        cookie: me.cookie,
        body: { title: "Street party", blocks: [{ type: "header", at }], ...extra },
        idempotencyKey: key,
      });
    expect((await save("tele-set-2", {})).status).toBe(200);
    expect((await seen(BIJU))!.items).toEqual(["m120"]);
    expect((await save("tele-set-3", { reminders: ["d1@20:00", "m15"] })).status).toBe(200);
    expect((await seen(BIJU))!.items).toEqual(["d1@20:00", "m15"]);
    expect((await save("tele-set-4", { reminders: ["soon"] })).status).toBe(400);
    expect((await save("tele-set-5", { remind: false })).status).toBe(200);
    expect((await seen(BIJU))!.items).toEqual([]);
    // A page with no moment has no reminders to set.
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
          method: "PUT",
          cookie: me.cookie,
          body: { title: "Street party", blocks: [{ type: "lines", items: ["Soon"] }] },
          idempotencyKey: "tele-set-6",
        })
      ).status,
    ).toBe(200);
    expect(await seen(BIJU)).toBeUndefined();
    expect((await mark(BIJU, "m30", true, 600)).status).toBe(404);
  });

  it("is still owed when the page is saved after its time came and before it could be said", async () => {
    const me = await signUp("Test Tele Remind Owed");
    const { chat, group } = await link(me, newChat("Test Remind Owed Lane"));
    // A moment an hour off: its night before has already come, whatever the time of day
    // (three hours off, it had not yet come between 21:00 and 23:00 UTC, and this failed then).
    const at = `${new Date(Date.now() + 3_600_000).toISOString().slice(0, 16)}:00+00:00`;
    const owed = remindAt(at, "d1@23:00")!;
    expect(owed < new Date().toISOString()).toBe(true);
    const body = { title: "Street party", blocks: [{ type: "header", at }], reminders: ["d1@23:00"] };
    const posted = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body,
      idempotencyKey: "tele-owed-1",
    });
    const id = (await json<{ page: { id: string } }>(posted)).page.id;
    // Put up after its time: nothing waits. As if it had been waiting since before, and a try failed:
    expect(await waitingFor(chat)).toEqual([]);
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(
        `insert into page_tells (id, page_id, kind, who, name, text, due_at, at) values ('owed', ?, 'remind', '', '', ?, ?, ?)`,
        id,
        owed,
        new Date(Date.now() + 600_000).toISOString(),
        owed,
      );
    });
    const saved = await call(`/api/telegram/groups/${group.id}/pages/${id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { ...body, title: "Street party, the big one" },
      idempotencyKey: "tele-owed-2",
    });
    expect(saved.status).toBe(200);
    expect(await waitingFor(chat)).toEqual([owed]);
    const before = fakeSent.length;
    await comes(chat);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text.split("\n")[0]).toMatch(/^(Today|Tomorrow): Street party, the big one$/);
    // Said: saving again leaves nothing waiting.
    await call(`/api/telegram/groups/${group.id}/pages/${id}`, {
      method: "PUT",
      cookie: me.cookie,
      body,
      idempotencyKey: "tele-owed-3",
    });
    expect(await waitingFor(chat)).toEqual([]);
  });

  it("leaves none unsaid when very many come due at one instant", async () => {
    const me = await signUp("Test Tele Remind Many");
    const { chat, group } = await link(me, newChat("Test Remind Many Lane"));
    const day = dayIn(4);
    const long = "A long name for a thing that happens on the day ".repeat(2).trim();
    const items = Array.from({ length: 60 }, (_, i) => ({
      title: `Thing ${String(i + 1).padStart(2, "0")}: ${long}`,
      at: `${day}T18:00:00+05:30`,
      place: "The far end of the long field behind the old hall, by the second gate",
    }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        reminders: ["m60"],
        blocks: [0, 20, 40].map((n) => ({
          type: "events",
          heading: `Part ${n}`,
          items: items.slice(n, n + 20),
        })),
      },
      idempotencyKey: "tele-many-1",
    });
    expect(made.status).toBe(201);
    const before = fakeSent.length;
    await comes(chat);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    const text = fakeSent.at(-1)!.text;
    // One message Telegram will take, with every one of them named or counted.
    expect(text.length).toBeLessThanOrEqual(4096);
    const named = items.filter((i) => text.includes(`${i.title.slice(0, 80)}`)).length;
    const counted = Number(/And (\d+) more: open the page for the rest\.$/.exec(text)?.[1] ?? 0);
    expect(named).toBeGreaterThan(10);
    expect(counted).toBeGreaterThan(0);
    expect(named + counted).toBe(60);
  });

  it("reminds the chat of a thing to do at the moment someone set from the page, unless it is done or gone by then", async () => {
    expect(readTodoReminder("2031-03-07T18:00+05:30|Book the hall")).toEqual({
      at: "2031-03-07T18:00+05:30",
      item: "Book the hall",
      due: "2031-03-07T12:30:00.000Z",
    });
    // The thing itself may hold a bar; only the first one parts them.
    expect(readTodoReminder("2031-03-07T18:00Z|Chairs | tables")?.item).toBe("Chairs | tables");
    for (const bad of [
      "",
      "Book the hall",
      "2031-03-07|x",
      "2031-03-07T18:00|x",
      "2031-13-40T18:00Z|x",
      "soon|x",
    ])
      expect(readTodoReminder(bad), bad).toBeNull();
    expect(momentWords("2031-03-07T18:00+05:30")).toBe("Fri 7 Mar, 6:00 PM");

    const me = await signUp("Test Tele Todo");
    const { chat, group } = await link(me, newChat("Test Todo Lane"));
    await hook(said(chat, 980, "I'm here", { from: ANU }));
    const todo = (items: string[]) => ({
      title: "Street party",
      blocks: [{ type: "checklist", id: "todo", heading: "To do", items }],
    });
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { ...todo(["Book the hall", "Order chairs", "Print signs"]), notify: true },
      idempotencyKey: "tele-todo-1",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    type Item = { text: string; done: boolean; reminders: string[] };
    type Seen = {
      page: { reminders?: unknown; blocks: { type: string; can_remind?: boolean; items: Item[] }[] };
    };
    const mark = async (who: typeof ANU, block: string, item: string, on: boolean, seq: number) =>
      call(`${APP}/mark`, {
        body: { init_data: await initData(who.id, param, who.first_name), block, item, on, seq },
      });
    const seen = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks[0]!;
    const set = async (who: typeof ANU) => (await seen(who)).items.map((i) => i.reminders);
    const waiting = () =>
      runInDurableObject(stubOf(chat), (_o, state) =>
        state.storage.sql
          .exec<{ text: string }>(`select text from page_tells where kind = 'todo' order by due_at`)
          .toArray()
          .map((r) => r.text),
      );
    const comes = async () => {
      await runInDurableObject(stubOf(chat), async (_o, state) => {
        state.storage.sql.exec(
          `update page_tells set due_at = '2000-01-01T00:00:00.000Z' where kind = 'todo'`,
        );
        await state.storage.setAlarm(Date.now() + 1000);
      });
      await runDurableObjectAlarm(stubOf(chat));
    };
    expect((await seen(ANU)).can_remind).toBe(true);
    expect(await set(ANU)).toEqual([[], [], []]);

    // Set for a moment of their choosing; several for one thing; everyone sees them, soonest first.
    const d3 = `${dayIn(3)}T18:00+05:30`;
    const d2 = `${dayIn(2)}T09:30+05:30`;
    let before = fakeSent.length;
    expect((await mark(ANU, "#todo:todo", `${d3}|Book the hall`, true, 10)).status).toBe(200);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text).toBe(
      `Test Anu set a reminder for "Book the hall" (To do): ${momentWords(d3)}`,
    );
    expect((await mark(BIJU, "#todo:todo", `${d2}|Book the hall`, true, 11)).status).toBe(200);
    expect((await mark(BIJU, "#todo:todo", `${d2}|Order chairs`, true, 12)).status).toBe(200);
    expect((await mark(BIJU, "#todo:todo", `${d3}|Print signs`, true, 13)).status).toBe(200);
    expect(await set(ANU)).toEqual([[d2, d3], [d2], [d3]]);
    // Sent again, an older change arriving late, and the same instant on another clock: nothing more.
    await mark(ANU, "#todo:todo", `${d3}|Book the hall`, true, 10);
    await mark(ANU, "#todo:todo", `${d3}|Book the hall`, false, 9);
    await mark(BIJU, "#todo:todo", `${new Date(d3).toISOString().slice(0, 16)}Z|Book the hall`, true, 14);
    expect(await set(BIJU)).toEqual([[d2, d3], [d2], [d3]]);
    // Many for one thing: there is no end to how many. Then taken off again.
    for (let i = 0; i < 25; i++)
      expect(
        (await mark(BIJU, "#todo:todo", `${dayIn(10 + i)}T10:00+05:30|Print signs`, true, 100 + i)).status,
      ).toBe(200);
    expect((await set(ANU))[2]!.length).toBe(26);
    for (let i = 0; i < 25; i++)
      await mark(ANU, "#todo:todo", `${dayIn(10 + i)}T10:00+05:30|Print signs`, false, 200 + i);
    expect(await set(ANU)).toEqual([[d2, d3], [d2], [d3]]);

    // A moment gone, a thing not on the list, another block, no shape, a stranger: all the same "no".
    const past = `${dayIn(-1)}T10:00+05:30`;
    expect((await mark(ANU, "#todo:todo", `${past}|Book the hall`, true, 300)).status).toBe(404);
    expect((await mark(ANU, "#todo:todo", `${d3}|Something else`, true, 301)).status).toBe(404);
    expect((await mark(ANU, "#todo:other", `${d3}|Book the hall`, true, 302)).status).toBe(404);
    expect((await mark(ANU, "#todo:todo", "Book the hall", true, 303)).status).toBe(404);
    expect(
      (await mark({ id: 698, first_name: "Test Stranger" }, "#todo:todo", `${d3}|Order chairs`, true, 304))
        .status,
    ).toBe(404);
    expect(await set(BIJU)).toEqual([[d2, d3], [d2], [d3]]);

    // Ticked by the time it comes: nothing is said of it. Taken off the page: nothing either.
    await mark(ANU, "todo", "Order chairs", true, 400);
    const saved = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: todo(["Book the hall", "Order chairs"]),
      idempotencyKey: "tele-todo-2",
    });
    expect(saved.status).toBe(200);
    // A page written afresh keeps the reminders of what is still on it, and lets go of the rest.
    expect(await waiting()).toEqual(["Book the hall", "Order chairs", "Book the hall"]);
    expect(await set(ANU)).toEqual([[d2, d3], [d2]]);
    // An older change of theirs from before the page was written afresh is still known as old.
    await mark(ANU, "#todo:todo", `${d3}|Book the hall`, false, 9);
    expect((await set(ANU))[0]).toEqual([d2, d3]);

    // Their time comes: each said once in the page's topic, though the page does not ask to be told of changes.
    before = fakeSent.length;
    await comes();
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 2));
    expect(fakeSent.slice(-2).map((m) => m.text)).toEqual([
      "Reminder: Book the hall\nTo do · Street party",
      "Reminder: Book the hall\nTo do · Street party",
    ]);
    expect(await waiting()).toEqual([]);
    expect(await set(ANU)).toEqual([[], []]);
    await runInDurableObject(stubOf(chat), async (_o, state) => state.storage.setAlarm(Date.now() + 1000));
    await runDurableObjectAlarm(stubOf(chat));
    expect(fakeSent.length).toBe(before + 2);

    // A guest reads them and sets none.
    expect((await mark(BIJU, "#todo:todo", `${d3}|Book the hall`, true, 500)).status).toBe(200);
    const guests = await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Anu"] },
      idempotencyKey: "tele-todo-guests",
    });
    expect(guests.status).toBe(200);
    expect((await seen(ANU)).can_remind).toBe(false);
    expect((await mark(ANU, "#todo:todo", `${d2}|Book the hall`, true, 501)).status).toBe(404);
    expect((await mark(ANU, "#todo:todo", `${d3}|Book the hall`, false, 502)).status).toBe(404);
    expect((await set(ANU))[0]).toEqual([d3]);
  });
});
