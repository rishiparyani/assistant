// A page's plain lines and dated things changed from the page itself (decision "A page's
// words, changed on the page"). Fake data only: made-up people and everyday plans.
import { describe, expect, it } from "vitest";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, hook, link, newChat, said } from "./telegram-kit.ts";

const CARA = { id: 734, first_name: "Test Cara" };
const APP = "/api/telegram/app";
async function initData(userId: number, startParam: string, name: string) {
  const fields: [string, string][] = [
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["user", JSON.stringify({ id: userId, first_name: name })],
    ["start_param", startParam],
  ];
  const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
  return new URLSearchParams([...fields, ["hash", hash]]).toString();
}
type Who = { id: number; first_name: string };
type Item = { title: string; at: string; id?: string; place?: string; place_url?: string; minutes?: number };
type Block = { type: string; heading?: string; can_edit?: boolean; items: (Item | string)[] };
type Seen = { page: { blocks: Block[] } };

async function setUp(name: string, blocks: unknown[]) {
  const me = await signUp(`Test Tele ${name}`);
  const { chat, group } = await link(me, newChat(`Test ${name} Lane`));
  await hook(said(chat, 980, "I'm here", { from: ANU }));
  await hook(said(chat, 981, "Me too", { from: BIJU }));
  await hook(said(chat, 982, "And me", { from: CARA }));
  for (const p of [ANU, BIJU, CARA]) fakeMembers.add(`${chat.id}:${p.id}`);
  const made = await call(`/api/telegram/groups/${group.id}/pages`, {
    cookie: me.cookie,
    body: { title: "Street party", notify: true, blocks },
    idempotencyKey: `tele-${name}-1`,
  });
  expect(made.status).toBe(201);
  const { page } = await json<{ page: { id: string; link: string } }>(made);
  const param = new URL(page.link).searchParams.get("startapp")!;
  await call(`/api/telegram/groups/${group.id}/guests`, {
    method: "PUT",
    cookie: me.cookie,
    body: { people: ["Test Biju"] },
    idempotencyKey: `tele-${name}-guests`,
  });
  const post = async (path: string, who: Who, body: Record<string, unknown> = {}) =>
    call(`${APP}${path}`, { body: { init_data: await initData(who.id, param, who.first_name), ...body } });
  const seen = async (who: Who) => (await json<Seen>(await post("/page", who))).page.blocks;
  const activity = async (kind: string) =>
    (
      await json<{ activity: { by: string; kind: string; what: Record<string, unknown> }[] }>(
        await call(`/api/telegram/groups/${group.id}/activity?page_id=${page.id}`, { cookie: me.cookie }),
      )
    ).activity.filter((a) => a.kind === kind);
  return { me, group, page, post, seen, activity };
}
const told = (from: number) => fakeSent.slice(from).map((s) => s.text);

describe("Telegram groups: a page's words changed from the page", () => {
  it("changes, adds and takes off a plain line for the group, never for a guest, and a change sent again or to a line gone changes nothing", async () => {
    const { post, seen, activity } = await setUp("Line Edit", [
      { type: "lines", heading: "Plan", items: ["Doors at six", "Bring a chair"] },
      { type: "lines", items: ["No heading here"] },
      { type: "lines", heading: "Twice", items: ["One"] },
      { type: "lines", heading: "Twice", items: ["Two"] },
    ]);
    const line = (who: Who, block: string, was?: string, now?: string, more: Record<string, unknown> = {}) =>
      post("/line", who, {
        ...more,
        block,
        ...(was !== undefined ? { was } : {}),
        ...(now !== undefined ? { now } : {}),
      });
    const items = async (n = 0) => (await seen(ANU))[n]!.items;

    // Who is offered it: everyone but a guest.
    expect((await seen(ANU))[0]!.can_edit).toBe(true);
    expect((await seen(BIJU))[0]!.can_edit).toBeUndefined();
    expect((await line(BIJU, "Plan", "Doors at six", "Doors at seven")).status).toBe(404);
    expect((await line(BIJU, "Plan", "Doors at six")).status).toBe(404);
    // Nothing to do, a part that is not there, words too long or empty: no.
    expect((await line(ANU, "Plan")).status).toBe(404);
    expect((await line(ANU, "Nowhere", undefined, "A line")).status).toBe(404);
    expect((await line(ANU, "Plan", "Doors at six", "   ")).status).toBe(404);
    expect((await line(ANU, "Plan", undefined, "x".repeat(301))).status).toBe(404);
    expect(await items()).toEqual(["Doors at six", "Bring a chair"]);

    // Changed: in its place, tidied, and the chat told once.
    const before = fakeSent.length;
    expect((await line(ANU, "Plan", "Doors at six", "  Doors   at seven ")).status).toBe(200);
    expect(await items()).toEqual(["Doors at seven", "Bring a chair"]);
    expect(told(before).filter((t) => t.includes("Doors at seven"))).toEqual([
      'Test Anu changed a line in Plan: "Doors at six" is now "Doors at seven"',
    ]);
    // Sent again (the line it names is gone), or by someone who still saw the old words: nothing.
    expect((await line(ANU, "Plan", "Doors at six", "Doors at seven")).status).toBe(200);
    expect((await line(CARA, "Plan", "Doors at six", "Doors at eight")).status).toBe(200);
    expect(await items()).toEqual(["Doors at seven", "Bring a chair"]);
    // Into words another line already has: nothing, and nothing lost.
    expect((await line(ANU, "Plan", "Doors at seven", "Bring a chair")).status).toBe(200);
    expect(await items()).toEqual(["Doors at seven", "Bring a chair"]);

    // Added, once.
    expect((await line(CARA, "Plan", undefined, "Parking at the back")).status).toBe(200);
    expect((await line(CARA, "Plan", undefined, "Parking at the back")).status).toBe(200);
    expect(await items()).toEqual(["Doors at seven", "Bring a chair", "Parking at the back"]);
    // Taken off, once; all of them may go, and the part stays to be added to.
    expect((await line(ANU, "Plan", "Bring a chair")).status).toBe(200);
    expect((await line(ANU, "Plan", "Bring a chair")).status).toBe(200);
    expect(await items()).toEqual(["Doors at seven", "Parking at the back"]);
    expect((await line(ANU, "", "No heading here")).status).toBe(200);
    expect(await items(1)).toEqual([]);
    expect((await line(ANU, "", undefined, "Back again")).status).toBe(200);
    expect(await items(1)).toEqual(["Back again"]);
    // Two parts of one name: the one that holds the line; a new line goes to the one the page
    // names by its place, and with none named it is not guessed.
    expect((await line(ANU, "Twice", "Two", "Second")).status).toBe(200);
    expect([await items(2), await items(3)]).toEqual([["One"], ["Second"]]);
    expect((await seen(ANU)).map((b) => (b as { n?: number }).n)).toEqual([0, 1, 2, 3]);
    expect((await line(ANU, "Twice", undefined, "Third")).status).toBe(404);
    expect((await line(ANU, "Twice", undefined, "Third", { n: 3 })).status).toBe(200);
    expect((await line(ANU, "Twice", "Second", undefined, { n: 2 })).status).toBe(200);
    expect([await items(2), await items(3)]).toEqual([["One"], ["Second", "Third"]]);
    // The place it names is another part now: by the heading, when only one has it.
    expect((await line(ANU, "Plan", undefined, "By heading", { n: 3 })).status).toBe(200);
    expect((await items()).at(-1)).toBe("By heading");
    expect((await line(ANU, "Plan", "By heading", undefined, { n: 0 })).status).toBe(200);
    // A change whose answer was lost is sent again after someone else changed the line back:
    // it is the same change (its key), and is not made twice.
    const KEY = "TESTLINEKEY0001";
    expect((await line(ANU, "Twice", "One", "First", { key: KEY })).status).toBe(200);
    expect((await line(CARA, "Twice", "First", "One")).status).toBe(200);
    expect((await line(ANU, "Twice", "One", "First", { key: KEY })).status).toBe(200);
    expect(await items(2)).toEqual(["One"]);
    expect((await line(ANU, "Twice", "One", "First", { key: "bad key" })).status).toBe(404);
    const kept = await activity("line");
    expect(kept.map((a) => [a.by, a.what.block, a.what.in])).toEqual(
      ["Cara", "Anu", "Anu", "Anu", "Anu", "Anu", "Anu", "Anu", "Anu", "Cara", "Anu"].map((n, k) => [
        `Test ${n}`,
        k < 2 ? "Twice" : k < 4 ? "Plan" : k < 6 ? "Twice" : k < 8 ? "Street party" : "Plan",
        "page",
      ]),
    );
    // Full: no more.
    for (let n = 0; n < 58; n++) expect((await line(ANU, "Plan", undefined, `Line ${n}`)).status).toBe(200);
    expect((await line(ANU, "Plan", undefined, "One too many")).status).toBe(404);
    expect(await items()).toHaveLength(60);
  });

  it("changes any dated thing or takes it off for the group: one the page was written with is named by how it stood, and the chat hears when it ends", async () => {
    const soon = (days: number, time = "18:00") =>
      `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}:00+05:30`;
    const first = {
      title: "Tidy-up",
      at: soon(3, "11:00"),
      minutes: 180,
      place: "Test Yard",
      place_url: "https://maps.test/yard",
    };
    const second = { title: "Street party", at: soon(9, "19:00"), place: "Test Lane" };
    const { me, group, page, post, seen, activity } = await setUp("Event Edit", [
      { type: "events", heading: "Coming up", items: [first, second] },
    ]);
    const event = (who: Who, id: string, more: Record<string, unknown> = {}) =>
      post("/event", who, { block: "Coming up", id, ...more });
    const items = async () => (await seen(ANU))[0]!.items as Item[];
    const ID = (n: number) => `TESTEDIT${String(n).padStart(5, "0")}`;
    const was = { title: first.title, at: first.at };

    // Offered to everyone but a guest, though the block takes no new things from the page.
    expect((await seen(ANU))[0]).toMatchObject({ can_edit: true, can_add: false });
    expect((await seen(BIJU))[0]!.can_edit).toBeUndefined();
    const later = { title: "Big tidy-up", at: soon(3, "22:30"), minutes: 180, place: "Test Yard" };
    expect((await event(BIJU, ID(1), { was, set: later })).status).toBe(404);
    expect((await event(BIJU, ID(1), { was })).status).toBe(404);
    expect((await event(ANU, ID(1), { was, set: { ...later, title: " " } })).status).toBe(404);
    expect((await event(ANU, ID(1), { was, set: { ...later, at: "tomorrow" } })).status).toBe(404);
    expect((await event(ANU, ID(1), { was, set: { ...later, minutes: 0 } })).status).toBe(404);
    expect((await items())[0]).toMatchObject(first);

    // Changed: its name and start; the chat hears from when to when, past midnight too. The
    // place is the same, so the link to it stays.
    const before = fakeSent.length;
    expect((await event(ANU, ID(1), { was, set: later })).status).toBe(200);
    expect((await items())[0]).toMatchObject({ ...later, id: ID(1), place_url: "https://maps.test/yard" });
    const said = told(before).filter((t) => t.includes("Big tidy-up"));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(
      /^Test Anu changed Tidy-up, .+, 11:00 AM to 2:00 PM in Coming up: now Big tidy-up, .+, 10:30 PM to 1:30 AM, Test Yard$/,
    );
    // Sent again as it was (it has its id now), or by someone who still saw it as it stood: one change.
    expect((await event(ANU, ID(1), { was, set: later })).status).toBe(200);
    expect((await event(CARA, ID(2), { was, set: { ...later, title: "Other" } })).status).toBe(200);
    expect((await items()).map((i) => i.title)).toEqual(["Big tidy-up", "Street party"]);
    expect(told(before).filter((t) => t.includes("changed"))).toHaveLength(1);
    // Onto another thing's name and moment: nothing.
    expect((await event(ANU, ID(1), { set: { title: second.title, at: second.at } })).status).toBe(200);
    expect((await items()).map((i) => i.title)).toEqual(["Big tidy-up", "Street party"]);
    // A change whose answer was lost, sent again after someone else's newer change: the same
    // change (its key), not made twice over theirs.
    const KEY = "TESTEVENTKEY001";
    const mine = { title: "Big tidy-up", at: later.at, minutes: 60, place: "Test Yard" };
    expect((await event(ANU, ID(1), { key: KEY, set: mine })).status).toBe(200);
    expect((await event(CARA, ID(1), { set: later })).status).toBe(200);
    expect((await event(ANU, ID(1), { key: KEY, set: mine })).status).toBe(200);
    expect((await items())[0]!.minutes).toBe(180);
    expect((await event(ANU, ID(1), { key: "bad key", set: mine })).status).toBe(404);
    // No end and another place: the length goes, and so does the link to the old place.
    expect(
      (await event(CARA, ID(1), { set: { title: "Big tidy-up", at: later.at, place: "Test Hall" } })).status,
    ).toBe(200);
    const now = (await items())[0]!;
    expect(now).toMatchObject({ title: "Big tidy-up", place: "Test Hall" });
    expect(now.minutes).toBeUndefined();
    expect(now.place_url).toBeUndefined();
    // The reminders follow where it moved to: read as the page stands.
    const read = await json<Seen>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect((read.page.blocks[0]!.items as Item[])[0]!.at).toBe(later.at);

    // Taken off: one the page was written with, by anyone of the group; once.
    const off = fakeSent.length;
    expect((await event(CARA, ID(3), { was: { title: second.title, at: second.at } })).status).toBe(200);
    expect((await event(CARA, ID(3), { was: { title: second.title, at: second.at } })).status).toBe(200);
    expect((await items()).map((i) => i.title)).toEqual(["Big tidy-up"]);
    expect(told(off).filter((t) => t.includes("took Street party"))).toHaveLength(1);
    // A thing named by words nothing stands as: nothing goes.
    expect((await event(ANU, ID(4), { was: { title: "Big tidy-up", at: first.at } })).status).toBe(200);
    expect(await items()).toHaveLength(1);

    expect((await activity("event")).map((a) => [a.by, a.what.change])).toEqual([
      ["Test Cara", "remove"],
      ["Test Cara", "set"],
      ["Test Cara", "set"],
      ["Test Anu", "set"],
      ["Test Anu", "set"],
    ]);
  });
});
