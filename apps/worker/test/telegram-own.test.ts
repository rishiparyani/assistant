// A block of a page where each person has their own lines, under their own name (decision
// "Each person's own lines"). Fake data only: made-up people and words.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";
import { plainSections } from "../src/core/telegram/pages.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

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

describe("Telegram groups: each person's own lines on a page", () => {
  it("lets each person write, change and take away their own, and keeps them when the page is written afresh", async () => {
    const me = await signUp("Test Tele Own");
    const { chat, group } = await link(me, newChat("Test Own Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    const bring = (extra: Record<string, unknown> = {}) => ({
      type: "own",
      id: "bring",
      heading: "What I'll bring",
      add: "Add what I'll bring",
      role_hint: "Your stall",
      people: [{ name: "Test Biju", role: "Tea stall", items: ["Two kettles", "Cups"] }],
      ...extra,
    });
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: [bring({ pdf: true })] },
      idempotencyKey: "tele-own-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    type Person = { key: string; name: string; role: string; items: string[]; mine: boolean };
    type Block = {
      type: string;
      add: string;
      role_hint?: string;
      can_add: boolean;
      names?: string[];
      people: Person[];
    };
    type Seen = { page: { blocks: Block[] } };
    const own = async (who: typeof ANU, block: string, role: string, items: unknown, seq: number) =>
      call(`${APP}/own`, {
        body: { init_data: await initData(who.id, param, who.first_name), block, role, items, seq },
      });
    const seen = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks[0]!;

    // As it was posted: the lines written for someone, nobody's own yet.
    expect(await seen(ANU)).toMatchObject({
      type: "own",
      add: "Add what I'll bring",
      role_hint: "Your stall",
      can_add: true,
      people: [{ name: "Test Biju", role: "Tea stall", items: ["Two kettles", "Cups"], mine: false }],
    });

    // One person writes theirs: under their own name, theirs alone, tidied; the group is told.
    const before = fakeSent.length;
    expect((await own(ANU, "bring", "  Cake   stall ", [" Two  cakes ", "", "A knife"], 10)).status).toBe(
      200,
    );
    expect((await seen(ANU)).people).toMatchObject([
      { name: "Test Biju", role: "Tea stall", items: ["Two kettles", "Cups"], mine: false },
      { name: "Test Anu", role: "Cake stall", items: ["Two cakes", "A knife"], mine: true },
    ]);
    expect((await seen(BIJU)).people[1]!.mine).toBe(false);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text).toBe("Test Anu added theirs in What I'll bring: Two cakes, A knife");
    // Sent again, and an older change of theirs arriving late: nothing more.
    await own(ANU, "bring", "Cake stall", ["Two cakes", "A knife"], 10);
    await own(ANU, "bring", "", ["Nothing"], 9);
    expect((await seen(BIJU)).people[1]!.items).toEqual(["Two cakes", "A knife"]);
    // The one written for takes their own place: once, not twice.
    expect((await own(BIJU, "bring", "Tea stall", ["Three kettles"], 20)).status).toBe(200);
    expect((await seen(ANU)).people).toMatchObject([
      { name: "Test Anu", role: "Cake stall", items: ["Two cakes", "A knife"], mine: true },
      { name: "Test Biju", role: "Tea stall", items: ["Three kettles"], mine: false },
    ]);
    // Changed: only theirs moves.
    await own(ANU, "bring", "", ["Three cakes"], 30);
    expect((await seen(BIJU)).people).toMatchObject([
      { name: "Test Anu", role: "", items: ["Three cakes"], mine: false },
      { name: "Test Biju", role: "Tea stall", items: ["Three kettles"], mine: true },
    ]);

    // The sheet of the view holds each person's part.
    const sheet = await call(`${APP}/pdf`, {
      body: { init_data: await initData(ANU.id, param, ANU.first_name), block: "#lines:" },
    });
    expect(sheet.status).toBe(200);

    // The page written afresh keeps what people wrote; what was written for them still gives way.
    const save = async (key: string, blocks: unknown[]) =>
      call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
        method: "PUT",
        cookie: me.cookie,
        body: { title: "Street party", blocks },
        idempotencyKey: key,
      });
    expect((await save("tele-own-2", [bring()])).status).toBe(200);
    expect((await seen(ANU)).people.map((p) => p.name)).toEqual(["Test Anu", "Test Biju"]);
    // An older change from before the page was written afresh is still known as old.
    await own(ANU, "bring", "", ["Late"], 11);
    expect((await seen(ANU)).people[0]!.items).toEqual(["Three cakes"]);

    // Too much, no such block, another kind of block, not lines, a stranger: all the same "no".
    expect((await own(ANU, "bring", "x".repeat(41), ["A"], 40)).status).toBe(404);
    expect((await own(ANU, "bring", "", ["x".repeat(201)], 41)).status).toBe(404);
    expect(
      (
        await own(
          ANU,
          "bring",
          "",
          Array.from({ length: 41 }, (_, i) => `Thing ${i}`),
          42,
        )
      ).status,
    ).toBe(404);
    expect((await own(ANU, "other", "", ["A"], 43)).status).toBe(404);
    expect((await own(ANU, "bring", "", "A", 44)).status).toBe(404);
    expect((await own({ id: 697, first_name: "Test Stranger" }, "bring", "", ["A"], 45)).status).toBe(404);
    expect((await seen(ANU)).people[0]!.items).toEqual(["Three cakes"]);

    // A guest reads and writes nothing, not even over what they wrote before.
    const guests = await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Anu"] },
      idempotencyKey: "tele-own-guests",
    });
    expect(guests.status).toBe(200);
    expect((await seen(ANU)).can_add).toBe(false);
    expect((await own(ANU, "bring", "", ["More"], 50)).status).toBe(404);

    // Taken away with no lines: gone, and what the page was written with for them stays off.
    expect((await own(BIJU, "bring", "", [], 60)).status).toBe(200);
    expect((await seen(BIJU)).people).toMatchObject([
      { name: "Test Anu", role: "", items: ["Three cakes"], mine: false },
    ]);
    // The page written afresh with the same for them: still off. With something else: back.
    expect((await save("tele-own-2b", [bring()])).status).toBe(200);
    expect((await seen(BIJU)).people.map((p) => p.name)).toEqual(["Test Anu"]);
    expect(
      (
        await save("tele-own-2c", [
          bring({ people: [{ name: "Test Biju", role: "Tea stall", items: ["One kettle"] }] }),
        ])
      ).status,
    ).toBe(200);
    expect((await seen(BIJU)).people.map((p) => p.name)).toEqual(["Test Biju", "Test Anu"]);
    // The block gone from the page: what was written in it goes with it.
    expect((await save("tele-own-3", [{ type: "lines", items: ["Soon"] }])).status).toBe(200);
    expect((await save("tele-own-4", [bring({ people: undefined })])).status).toBe(200);
    expect((await seen(BIJU)).people).toEqual([]);
  });
  it("the bot sets the asker's own lines when asked in the chat, or those of someone they name", async () => {
    const me = await signUp("Test Tele Own Bot");
    const { chat, group } = await link(me, newChat("Test Own Bot Lane"));
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/replies`, {
          method: "PUT",
          cookie: me.cookie,
          body: { on: true },
          idempotencyKey: "tele-ownbot-on",
        })
      ).status,
    ).toBe(200);
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        notify: true,
        blocks: [
          {
            type: "own",
            id: "bring",
            heading: "What I'll bring",
            people: [{ name: "Test Anu", role: "Cake stall", items: ["Two cakes"] }],
          },
        ],
      },
      idempotencyKey: "tele-ownbot-page",
    });
    const { page } = await json<{ page: { id: string } }>(made);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-ownbot-guests",
    });
    let n = 1000;
    const mention = [{ type: "mention", offset: 0, length: 14 }];
    const ask = async (who: { id: number; first_name: string }, words: string) => {
      const before = fakeSent.length;
      await hook(said(chat, ++n, `@fake_test_bot ${words}`, { from: who, entities: mention }));
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      return fakeSent
        .slice(before)
        .map((m) => m.text)
        .join(" ");
    };
    const people = async () =>
      (
        await json<{ page: { blocks: { people: { name: string; role: string; items: string[] }[] }[] } }>(
          await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
        )
      ).page.blocks[0]!.people.map((p) => ({ name: p.name, role: p.role, items: p.items }));
    const set = (args: Record<string, unknown>) =>
      `Test look up set_own ${JSON.stringify({ page: page.id, block: "What I'll bring", ...args })}`;

    // A guest asks: refused by the app, and nothing changes.
    expect(await ask(BIJU, set({ items: ["A kettle"] }))).toContain("only reads this group's pages");
    // No such part; no list of lines: said so, nothing changed.
    expect(await ask(ANU, set({ block: "Something else", items: ["A"] }))).toContain("no such part");
    expect(await ask(ANU, set({ items: "A kettle" }))).toContain("give `items`");
    expect(await people()).toEqual([{ name: "Test Anu", role: "Cake stall", items: ["Two cakes"] }]);

    // Someone who may: theirs is set, under their own name, keeping the word beside it; the group is told.
    expect(await ask(ANU, set({ items: ["Two cakes", "A knife"] }))).toContain(
      "Done: Test Anu's lines in What I'll bring are now: Two cakes; A knife.",
    );
    expect(await people()).toEqual([
      { name: "Test Anu", role: "Cake stall", items: ["Two cakes", "A knife"] },
    ]);
    await vi.waitFor(() =>
      expect(fakeSent.map((m) => m.text)).toContain(
        "Test Anu added theirs in What I'll bring: Two cakes, A knife",
      ),
    );
    // Asked again: nothing to change. With a new word beside the name, and then with none left.
    expect(await ask(ANU, set({ items: ["Two cakes", "A knife"] }))).toContain("Nothing to change");
    await ask(ANU, set({ items: ["A knife"], role: "Sweets" }));
    expect(await people()).toEqual([{ name: "Test Anu", role: "Sweets", items: ["A knife"] }]);
    expect(await ask(ANU, set({ items: [] }))).toContain("Test Anu's lines are off What I'll bring");
    // Off for good: what the page was written with for them does not come back.
    expect(await people()).toEqual([]);

    // Someone else's, by name: a part that is there is changed, a new name gets a new part.
    expect(await ask(ANU, set({ for: "Test Chitra", items: ["A tent"], role: "Shade" }))).toContain(
      "Done: Test Chitra's lines in What I'll bring are now: A tent.",
    );
    expect(await ask(ANU, set({ for: "test chitra", items: ["A tent", "Ropes"] }))).toContain(
      "Done: Test Chitra's lines in What I'll bring are now: A tent; Ropes.",
    );
    expect(await people()).toEqual([{ name: "Test Chitra", role: "Shade", items: ["A tent", "Ropes"] }]);
    await vi.waitFor(() =>
      expect(fakeSent.map((m) => m.text)).toContain(
        "Test Anu changed Test Chitra's in What I'll bring: A tent, Ropes",
      ),
    );
    // Their own name is their own part; a guest still sets nobody's.
    await ask(ANU, set({ for: "Test Anu", items: ["A knife"] }));
    expect((await people()).map((p) => p.name)).toEqual(["Test Anu", "Test Chitra"]);
    expect(await ask(BIJU, set({ for: "Test Chitra", items: [] }))).toContain(
      "only reads this group's pages",
    );
    expect(await ask(ANU, set({ for: "Test Chitra", items: [] }))).toContain(
      "Test Chitra's lines are off What I'll bring",
    );
    expect((await people()).map((p) => p.name)).toEqual(["Test Anu"]);
    // A part written for someone by someone else, then changed by that person with no word
    // about the word beside the name: it becomes theirs and keeps that word.
    const GITA = { id: 697, first_name: "Test Gita" };
    fakeMembers.add(`${chat.id}:${GITA.id}`);
    await ask(ANU, set({ for: "Test Gita", items: ["A tray"], role: "Sweets" }));
    await ask(GITA, set({ items: ["A tray", "A spoon"] }));
    expect((await people()).at(-1)).toEqual({
      name: "Test Gita",
      role: "Sweets",
      items: ["A tray", "A spoon"],
    });
    expect(await people()).toHaveLength(2);
  });
  it("lets anyone in the group write, change and take off anyone's part, and never a guest", async () => {
    const me = await signUp("Test Tele Own Any");
    const { chat, group } = await link(me, newChat("Test Own Any Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    await hook(said(chat, 991, "Me too", { from: BIJU }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        notify: true,
        blocks: [
          {
            type: "own",
            id: "bring",
            heading: "What I'll bring",
            people: [{ name: "Test Dev", role: "Lights", items: ["A lamp"] }],
          },
        ],
      },
      idempotencyKey: "tele-ownany-1",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    type Person = { key: string; name: string; role: string; items: string[]; mine: boolean };
    type Seen = { page: { blocks: { can_add: boolean; names?: string[]; people: Person[] }[] } };
    const own = async (
      who: typeof ANU,
      to: unknown,
      role: string,
      items: string[],
      seq: number,
      block = "bring",
    ) =>
      call(`${APP}/own`, {
        body: { init_data: await initData(who.id, param, who.first_name), block, role, items, seq, to },
      });
    const seen = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks[0]!;
    const parts = async (who: typeof ANU) =>
      (await seen(who)).people.map((p) => [p.name, p.role, p.items.join("; "), p.mine]);

    // The people of the group with no part yet are offered by name.
    expect((await seen(ANU)).names).toEqual(expect.arrayContaining(["Test Anu", "Test Biju"]));

    // A part for someone by name, from someone else: under that name, nobody's own; the group is told.
    const before = fakeSent.length;
    expect((await own(ANU, { name: "  Test   Chitra " }, "Shade", ["A tent"], 10)).status).toBe(200);
    expect(await parts(ANU)).toEqual([
      ["Test Dev", "Lights", "A lamp", false],
      ["Test Chitra", "Shade", "A tent", false],
    ]);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text).toBe("Test Anu added Test Chitra's in What I'll bring: A tent");
    // Sent again, and an older change of theirs to that part arriving late: nothing more. A
    // change of theirs to another part is counted by itself.
    await own(ANU, { name: "Test Chitra" }, "Shade", ["A tent"], 10);
    await own(ANU, { name: "Test Chitra" }, "", ["Old"], 9);
    expect((await own(ANU, { name: "Test Eli" }, "", ["Chairs"], 5)).status).toBe(200);
    expect(await parts(BIJU)).toEqual([
      ["Test Dev", "Lights", "A lamp", false],
      ["Test Chitra", "Shade", "A tent", false],
      ["Test Eli", "", "Chairs", false],
    ]);
    // The same name in other letters is the same part, not a second one; so is its key.
    const key = (await seen(BIJU)).people[1]!.key;
    await own(BIJU, { name: "test chitra" }, "Shade", ["A tent", "Ropes"], 20);
    await own(BIJU, { key, name: "Someone else" }, "Shade", ["A tent", "Ropes", "Pegs"], 21);
    expect((await parts(ANU))[1]).toEqual(["Test Chitra", "Shade", "A tent; Ropes; Pegs", false]);
    expect((await seen(ANU)).people).toHaveLength(3);

    // Someone's own part, written by them, changed by someone else: still theirs, under their name.
    await own(BIJU, undefined, "Tea stall", ["Two kettles"], 30);
    const bijus = (await seen(ANU)).people.find((p) => p.name === "Test Biju")!;
    await own(ANU, { key: bijus.key, name: "Test Biju" }, "Tea stall", ["Three kettles"], 31);
    expect((await parts(BIJU)).at(-1)).toEqual(["Test Biju", "Tea stall", "Three kettles", true]);
    expect((await seen(BIJU)).people).toHaveLength(4);
    // A part written for someone becomes their own when they write theirs: once, in its place.
    await own(ANU, { name: "Test Eli" }, "", [], 32);
    await own(BIJU, { name: "Test Anu" }, "Cake stall", ["Two cakes"], 33);
    expect((await parts(ANU)).at(-1)).toEqual(["Test Anu", "Cake stall", "Two cakes", false]);
    await own(ANU, undefined, "Cake stall", ["Three cakes"], 34);
    expect(await parts(ANU)).toEqual([
      ["Test Dev", "Lights", "A lamp", false],
      ["Test Chitra", "Shade", "A tent; Ropes; Pegs", false],
      ["Test Biju", "Tea stall", "Three kettles", false],
      ["Test Anu", "Cake stall", "Three cakes", true],
    ]);
    // Their own name given as someone else's is their own part.
    await own(ANU, { name: "test anu" }, "Cake stall", ["Four cakes"], 35);
    expect((await parts(ANU)).at(-1)).toEqual(["Test Anu", "Cake stall", "Four cakes", true]);

    // What the page was written with for someone: changed by anyone, and taken off for good.
    await own(BIJU, { name: "Test Dev" }, "Lights", ["Two lamps"], 40);
    expect((await parts(ANU)).at(-1)).toEqual(["Test Dev", "Lights", "Two lamps", false]);
    expect((await seen(ANU)).people).toHaveLength(4);
    await own(ANU, { name: "Test Dev" }, "", [], 41);
    expect((await parts(ANU)).map((p) => p[0])).toEqual(["Test Chitra", "Test Biju", "Test Anu"]);
    // Taken off twice, and a part that is gone taken off: nothing, and no error.
    expect((await own(BIJU, { name: "Test Dev" }, "", [], 42)).status).toBe(200);
    expect((await own(BIJU, { key: "n:test eli", name: "Test Eli" }, "", [], 43)).status).toBe(200);
    expect((await seen(ANU)).people).toHaveLength(3);

    // A part kept under its person, changed and then taken off by someone else: the change
    // sent again late does not bring it back. Nor does one from before the part became theirs.
    const bk = (await seen(ANU)).people.find((p) => p.name === "Test Biju")!.key;
    await own(ANU, { key: bk, name: "Test Biju" }, "Tea stall", ["Four kettles"], 44);
    await own(ANU, { key: bk, name: "Test Biju" }, "", [], 45);
    await own(ANU, { key: bk, name: "Test Biju" }, "Tea stall", ["Four kettles"], 44);
    expect((await parts(ANU)).map((p) => p[0])).toEqual(["Test Chitra", "Test Anu"]);
    await own(ANU, { name: "Test Biju" }, "Tea stall", ["One kettle"], 46);
    await own(BIJU, undefined, "Tea stall", ["Two kettles"], 47);
    await own(ANU, { name: "Test Biju" }, "Tea stall", ["Old"], 46);
    await own(ANU, { key: String(BIJU.id), name: "Test Biju" }, "Tea stall", ["Older"], 45);
    expect((await parts(ANU)).at(-1)).toEqual(["Test Biju", "Tea stall", "Two kettles", false]);
    expect((await parts(ANU)).map((p) => p[0])).toEqual(["Test Chitra", "Test Anu", "Test Biju"]);

    // No name, too long a name, not a name, another block, a stranger: all the same "no".
    expect((await own(ANU, { name: "  " }, "", ["A"], 50)).status).toBe(404);
    expect((await own(ANU, { name: "x".repeat(61) }, "", ["A"], 51)).status).toBe(404);
    expect((await own(ANU, "Test Chitra", "", ["A"], 52)).status).toBe(404);
    expect((await own(ANU, { name: 7 }, "", ["A"], 53)).status).toBe(404);
    expect((await own(ANU, { name: "Test Chitra" }, "", ["A"], 54, "other")).status).toBe(404);
    expect(
      (await own({ id: 698, first_name: "Test Stranger" }, { name: "Test Chitra" }, "", ["A"], 55)).status,
    ).toBe(404);
    // A guest reads, and writes nobody's.
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-ownany-guests",
    });
    expect((await seen(BIJU)).can_add).toBe(false);
    expect((await seen(BIJU)).names).toBeUndefined();
    expect((await own(BIJU, { name: "Test Chitra" }, "", [], 60)).status).toBe(404);
    expect((await own(BIJU, { name: "Test Fay" }, "", ["A"], 61)).status).toBe(404);
    expect((await parts(ANU)).map((p) => p[0])).toEqual(["Test Chitra", "Test Anu", "Test Biju"]);

    // The sheet of everyone's parts holds them all, each under its name.
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [{ type: "own", id: "bring", heading: "What I'll bring", pdf: true }],
      },
      idempotencyKey: "tele-ownany-2",
    });
    const sheet = await call(`${APP}/pdf`, {
      body: { init_data: await initData(ANU.id, param, ANU.first_name), block: "#lines:" },
    });
    expect(sheet.status).toBe(200);
    const file = await call(new URL((await json<{ url: string }>(sheet)).url).pathname);
    const text = String.fromCharCode(...new Uint8Array(await file.arrayBuffer()));
    for (const words of ["TEST CHITRA", "A tent", "TEST BIJU", "Two kettles", "TEST ANU", "Four cakes"])
      expect(text).toContain(words);
  });
});

describe("Telegram groups: own lines that are counted", () => {
  it("says how many there are, to the page and to the bot's notes", async () => {
    const me = await signUp("Test Tele Own Count");
    const { chat, group } = await link(me, newChat("Test Own Count Lane"));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [
          {
            type: "own",
            id: "bringing",
            heading: "Who I'm bringing",
            count: true,
            people: [
              { name: "Test Biju", items: ["Test Dev", "Test Esha"] },
              { name: "Test Cara", items: ["Test Farid"] },
            ],
          },
        ],
      },
      idempotencyKey: "tele-own-count-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const seen = async () =>
      (
        await json<{ page: { blocks: { count?: boolean; people: { name: string; items: string[] }[] }[] } }>(
          await call(`${APP}/page`, { body: { init_data: await initData(ANU.id, param, "Test Anu") } }),
        )
      ).page.blocks[0]!;
    expect((await seen()).count).toBe(true);
    // What the bot is told of it.
    const told = plainSections(
      {
        sections: [],
        blocks: [
          {
            type: "own",
            heading: "Who I'm bringing",
            count: true,
            people: [
              { name: "Test Biju", items: ["Test Dev", "Test Esha"] },
              { name: "Test Cara", items: ["Test Farid +2"] },
            ],
          },
        ],
      },
      [],
      false,
      [],
      () => [{ who: "1", name: "Test Anu", role: "", items: ["Test Gita", "Test Hari"] }],
    )
      .flatMap((s) => s.items)
      .join("\n");
    // One with two more is three.
    expect(told).toContain(
      '"Who I\'m bringing" is counted, one to a line (a line ending "+2" is that one and two more with them): 7 in all (Test Biju 2, Test Cara 3, Test Anu 2)',
    );
    // (What people wrote on the page itself is told too, not only what the page was written with.)
    expect(told).toContain("Test Anu: Test Gita; Test Hari");
  });
});
