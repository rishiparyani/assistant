// Dated things added from a page to a block of them (decision "Dated things added from the
// page"). Fake data only: made-up people and everyday plans.
import { describe, expect, it } from "vitest";
import { call, json, signUp } from "./http.ts";
import { fakeLastMessageId, fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, hook, link, newChat, said, tap } from "./telegram-kit.ts";

const LINKER = { id: 501, first_name: "Test" };
const CARA = { id: 733, first_name: "Test Cara" };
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

describe("Telegram groups: dated things added from the page", () => {
  it("lets the group add one, asks the chat about it where the block can, takes it off, and keeps it when the page is written afresh", async () => {
    const me = await signUp("Test Tele Event Add");
    const { chat, group } = await link(me, newChat("Test Event Add Lane"));
    await hook(said(chat, 980, "I'm here", { from: ANU }));
    await hook(said(chat, 981, "Me too", { from: BIJU }));
    await hook(said(chat, 982, "And me", { from: CARA }));
    for (const p of [ANU, BIJU, CARA, LINKER]) fakeMembers.add(`${chat.id}:${p.id}`);
    const soon = (days: number, time = "18:00") =>
      `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}:00+05:30`;
    const own = { title: "Street party", at: soon(9, "19:00"), place: "Test Lane" };
    const blocks = (
      more: Record<string, unknown> = { add: true, titles: ["Tidy-up"], ask: ["Coming", "Can't"] },
    ) => [
      { type: "header", at: soon(9, "19:00") },
      { type: "events", heading: "Coming up", items: [own], ...more },
      { type: "events", heading: "Shut", items: [own] },
    ];
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks() },
      idempotencyKey: "tele-event-add-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-event-add-guests",
    });
    type Who = { id: number; first_name: string };
    type Item = {
      title: string;
      at: string;
      id?: string;
      place?: string;
      minutes?: number;
      added_by?: string;
      can_remove?: boolean;
      answer?: { text: string; n: number; answered: number };
    };
    type Block = { key: string; can_add: boolean; titles?: string[]; asks?: boolean; items: Item[] };
    type Seen = { page: { blocks: Block[] } };
    const post = async (path: string, who: Who, body: Record<string, unknown> = {}) =>
      call(`${APP}${path}`, { body: { init_data: await initData(who.id, param, who.first_name), ...body } });
    const list = async (who: Who, n = 1) => (await json<Seen>(await post("/page", who))).page.blocks[n]!;
    const event = (who: Who, id: string, add?: Record<string, unknown>, block = "Coming up") =>
      post("/event", who, { block, id, ...(add ? { add } : {}) });
    const ID = (n: number) => `TESTEVENT${String(n).padStart(4, "0")}`;

    // Who is offered it: everyone but a guest, and only on the block that takes them.
    expect(await list(ANU)).toMatchObject({ can_add: true, titles: ["Tidy-up"], asks: true });
    expect((await list(BIJU)).can_add).toBe(false);
    expect((await list(BIJU)).titles).toBeUndefined();
    expect((await list(ANU, 2)).can_add).toBe(false);
    const tidy = { title: "  Tidy-up ", at: soon(3), minutes: 60, place: "Test Yard" };
    expect((await event(BIJU, ID(1), tidy)).status).toBe(404);
    expect((await event(ANU, ID(1), tidy, "Shut")).status).toBe(404);
    expect((await event(ANU, ID(1), tidy, "Nowhere")).status).toBe(404);
    expect((await event(ANU, "short", tidy)).status).toBe(404);
    expect((await event(ANU, ID(1), { ...tidy, title: " " })).status).toBe(404);
    expect((await event(ANU, ID(1), { ...tidy, at: "tomorrow" })).status).toBe(404);
    expect((await event(ANU, ID(1), { ...tidy, minutes: 0 })).status).toBe(404);

    // Added without asking the chat: on the page in order of time, and the chat told in a line.
    const before = fakeSent.length;
    expect((await event(ANU, ID(1), tidy)).status).toBe(200);
    expect(
      (await list(ANU)).items.map((i) => [i.title, i.place, i.minutes, i.added_by, i.can_remove]),
    ).toEqual([
      ["Tidy-up", "Test Yard", 60, "Test Anu", true],
      ["Street party", "Test Lane", undefined, undefined, undefined],
    ]);
    // Sent again with the same id, or the same thing at the same moment under another: one thing.
    expect((await event(ANU, ID(1), tidy)).status).toBe(200);
    expect((await event(CARA, ID(2), { title: "Tidy-up", at: tidy.at })).status).toBe(200);
    expect((await list(ANU)).items).toHaveLength(2);
    expect(
      fakeSent.slice(before).filter((s) => s.keyboard?.flat().some((k) => k.text.startsWith("Coming"))),
    ).toEqual([]);

    // Added with the chat asked: one post in the page's topic with the block's answers, linked
    // to the thing, so an answer tapped in the chat shows on the page.
    const asked = fakeSent.length;
    expect((await event(CARA, ID(3), { title: "Set-up", at: soon(5), ask: true })).status).toBe(200);
    const posts = fakeSent
      .slice(asked)
      .filter((s) => s.keyboard?.flat().some((k) => k.text.startsWith("Coming")));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.text).toContain("Set-up, ");
    const postTg = fakeLastMessageId();
    const setUp = (await list(ANU)).items.find((i) => i.title === "Set-up")!;
    expect(setUp).toMatchObject({ added_by: "Test Cara", can_remove: true, answer: { n: 0, answered: 0 } });
    await tap(chat, postTg, ANU, "c:0", "event-tap-1");
    expect((await list(ANU)).items.find((i) => i.title === "Set-up")!.answer).toMatchObject({
      text: "Coming",
      n: 1,
      answered: 1,
    });
    // Sent again: not posted twice.
    expect((await event(CARA, ID(3), { title: "Set-up", at: soon(5), ask: true })).status).toBe(200);
    expect(
      fakeSent.slice(asked).filter((s) => s.keyboard?.flat().some((k) => k.text.startsWith("Coming"))),
    ).toHaveLength(1);

    // The page written afresh by someone who read it before: what people added stays, with its
    // post; a copy of an added thing sent back in is the same thing, not a second one.
    const again = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: {
        title: "Street party",
        notify: true,
        blocks: [
          blocks()[0],
          { ...blocks()[1], items: [own, { title: "Set-up", at: soon(5) }] },
          blocks()[2],
        ],
      },
      idempotencyKey: "tele-event-add-2",
    });
    expect(again.status).toBe(200);
    const kept = (await list(CARA)).items;
    expect(kept.map((i) => [i.title, i.added_by, i.can_remove])).toEqual([
      ["Tidy-up", "Test Anu", true],
      ["Set-up", "Test Cara", true],
      ["Street party", undefined, undefined],
    ]);
    expect(kept[1]!.answer).toMatchObject({ n: 1 });
    const read = await json<Seen>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect(read.page.blocks[1]!.items.map((i) => i.added_by)).toEqual(["Test Anu", "Test Cara", undefined]);

    // Taken off by anyone of the group (decision "A page's words, changed on the page"), never by a guest.
    expect((await event(BIJU, ID(1))).status).toBe(404);
    expect((await list(ANU)).items).toHaveLength(3);
    expect((await event(ANU, ID(1))).status).toBe(200);
    // Again, or one never there: nothing more. Someone else's too.
    expect((await event(ANU, ID(1))).status).toBe(200);
    expect((await event(LINKER, ID(3))).status).toBe(200);
    expect((await list(ANU)).items.map((i) => i.title)).toEqual(["Street party"]);

    // The block no longer takes them: nothing new goes on. Sent to take their place, the
    // added things go too.
    expect((await event(ANU, ID(4), tidy)).status).toBe(200);
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks({}) },
      idempotencyKey: "tele-event-add-3",
    });
    expect((await list(ANU)).can_add).toBe(false);
    expect((await list(ANU)).items).toHaveLength(2);
    expect((await event(ANU, ID(5), { title: "Late thing", at: soon(4) })).status).toBe(404);
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks({ items_replace: true }) },
      idempotencyKey: "tele-event-add-4",
    });
    expect((await list(ANU)).items.map((i) => i.title)).toEqual(["Street party"]);

    // Kept in the record, without the words.
    const told = await json<{ activity: { by: string; kind: string; what: Record<string, unknown> }[] }>(
      await call(`/api/telegram/groups/${group.id}/activity?page_id=${page.id}`, { cookie: me.cookie }),
    );
    expect(told.activity.filter((a) => a.kind === "event").map((a) => [a.by, a.what.change])).toEqual([
      ["Test Anu", "add"],
      ["Test", "remove"],
      ["Test Anu", "remove"],
      ["Test Cara", "add"],
      ["Test Anu", "add"],
    ]);
  });

  it("offers the names a block already has and asks the chat who comes with I'm in / Can't make it when it names nothing", async () => {
    const me = await signUp("Test Tele Event Default");
    const { chat, group } = await link(me, newChat("Test Event Default Lane"));
    await hook(said(chat, 980, "I'm here", { from: ANU }));
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const soon = (days: number, time = "18:00") =>
      `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}:00+05:30`;
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [
          { type: "header", at: soon(9, "19:00") },
          {
            type: "events",
            heading: "Plan",
            add: true,
            items: [
              { title: "Practice", at: soon(2, "11:00"), minutes: 180, place: "Test Hall" },
              { title: "practice", at: soon(4, "11:00") },
              { title: "Street party", at: soon(9, "19:00") },
            ],
          },
        ],
      },
      idempotencyKey: "tele-event-default-1",
    });
    const { page } = await json<{ page: { link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    const post = async (path: string, body: Record<string, unknown> = {}) =>
      call(`${APP}${path}`, { body: { init_data: await initData(ANU.id, param, ANU.first_name), ...body } });
    const seen = await json<{ page: { blocks: { titles?: string[]; asks?: boolean }[] } }>(
      await post("/page"),
    );
    expect(seen.page.blocks[1]).toMatchObject({ titles: ["Practice", "Street party"], asks: true });
    const before = fakeSent.length;
    expect(
      (
        await post("/event", {
          block: "Plan",
          id: "TESTDEFAULT0001",
          add: { title: "Practice", at: soon(6, "11:00"), minutes: 180, place: "Test Hall", ask: true },
        })
      ).status,
    ).toBe(200);
    const asked = fakeSent.slice(before).filter((m) => m.keyboard);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.text).toContain("Practice, ");
    expect(asked[0]!.keyboard!.flat().map((k) => k.text.replace(/ \(\d+\)$/, ""))).toEqual([
      "I'm in",
      "Can't make it",
    ]);
  });
});
