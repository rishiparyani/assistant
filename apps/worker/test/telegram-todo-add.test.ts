// Things added from a page to one of its lists of things to do (decision "Things to do added
// from the page"). Fake data only: made-up people and everyday chores.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const LINKER = { id: 501, first_name: "Test" };
const CARA = { id: 733, first_name: "Test Cara" };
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

describe("Telegram groups: things to do added from the page", () => {
  it("lets the group add to a list that takes them, tick and take off what was added, and keeps it when the page is written afresh", async () => {
    const me = await signUp("Test Tele Todo Add");
    const { chat, group } = await link(me, newChat("Test Todo Add Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    await hook(said(chat, 991, "Me too", { from: BIJU }));
    await hook(said(chat, 992, "And me", { from: CARA }));
    for (const p of [ANU, BIJU, CARA, LINKER]) fakeMembers.add(`${chat.id}:${p.id}`);
    const blocks = (add: boolean, items = ["Buy bread"]) => [
      { type: "checklist", id: "todo", heading: "To do", items, ...(add ? { add: true } : {}) },
      { type: "checklist", id: "shut", heading: "Shut list", items: ["Lock up"] },
    ];
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks(true) },
      idempotencyKey: "tele-todo-add-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-todo-add-guests",
    });
    type Who = { id: number; first_name: string };
    type Item = {
      text: string;
      done: boolean;
      by: string | null;
      added_by?: string;
      can_remove?: boolean;
      for?: string;
      for_me?: boolean;
      due?: string;
    };
    type Seen = {
      page: {
        blocks: { key: string; can_add: boolean; people?: { id: string; name: string }[]; items: Item[] }[];
      };
    };
    const post = async (path: string, who: Who, body: Record<string, unknown> = {}) =>
      call(`${APP}${path}`, { body: { init_data: await initData(who.id, param, who.first_name), ...body } });
    const list = async (who: Who, n = 0) => (await json<Seen>(await post("/page", who))).page.blocks[n]!;
    let seq = 100;
    const todo = (who: Who, text: string, on = true, block = "todo", at = ++seq) =>
      post("/todo", who, { block, text, on, seq: at });

    // Who is offered it: everyone but a guest, and only on the list that takes them.
    expect((await list(ANU)).can_add).toBe(true);
    expect((await list(BIJU)).can_add).toBe(false);
    expect((await list(ANU, 1)).can_add).toBe(false);
    expect((await todo(BIJU, "Bring cups")).status).toBe(404);
    expect((await todo(ANU, "Bring cups", true, "shut")).status).toBe(404);
    expect((await todo(ANU, "Bring cups", true, "nowhere")).status).toBe(404);
    expect((await todo(ANU, "   ")).status).toBe(404);
    expect((await todo(ANU, "x".repeat(101))).status).toBe(404);

    // Added: after the things the page was written with, under the name of who added it.
    expect((await todo(ANU, "  Bring   cups ")).status).toBe(200);
    expect((await todo(CARA, "Sweep the yard")).status).toBe(200);
    expect((await list(ANU)).items.map((i) => [i.text, i.added_by, i.can_remove])).toEqual([
      ["Buy bread", undefined, false],
      ["Bring cups", "Test Anu", true],
      ["Sweep the yard", "Test Cara", false],
    ]);
    // The linker may take off anything, the page's own things too; a guest nothing.
    expect((await list(LINKER)).items.map((i) => i.can_remove)).toEqual([true, true, true]);
    expect((await list(BIJU)).items.map((i) => i.can_remove)).toEqual([false, false, false]);
    // Already there, in any letters, or the same change sent again or late: nothing more.
    expect((await todo(CARA, "bring CUPS")).status).toBe(200);
    expect((await todo(CARA, "buy bread")).status).toBe(200);
    expect((await todo(ANU, "Bring cups", true, "todo", 101)).status).toBe(200);
    expect((await list(ANU)).items).toHaveLength(3);
    // Two different things sent close together, the later one arriving first: both land.
    expect((await todo(CARA, "Hang lamps", true, "todo", seq + 2)).status).toBe(200);
    expect((await todo(CARA, "Carry tables", true, "todo", seq + 1)).status).toBe(200);
    seq += 2;
    expect((await list(ANU)).items.map((i) => i.text).slice(3)).toEqual(["Hang lamps", "Carry tables"]);
    // A taking off that arrives before its own adding stops that adding.
    expect((await todo(CARA, "Late thing", false, "todo", seq + 2)).status).toBe(200);
    expect((await todo(CARA, "Late thing", true, "todo", seq + 1)).status).toBe(200);
    seq += 2;
    expect((await list(ANU)).items).toHaveLength(5);
    expect((await todo(CARA, "Hang lamps", false)).status).toBe(200);
    expect((await todo(CARA, "Carry tables", false)).status).toBe(200);
    expect((await list(ANU)).items).toHaveLength(3);

    // Ticked like any other, by anyone in the group; a reminder of it can be set.
    expect((await post("/mark", BIJU, { block: "todo", item: "Bring cups", on: true, seq: 7 })).status).toBe(
      200,
    );
    expect((await list(ANU)).items[1]).toMatchObject({ done: true, by: "Test Biju" });
    const when = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16) + "+00:00";
    expect(
      (
        await post("/mark", ANU, {
          block: "#todo:todo",
          item: `${when}|Sweep the yard`,
          on: true,
          seq: ++seq,
        })
      ).status,
    ).toBe(200);

    // The page written afresh, by someone who read it before the things were added: the list
    // is the page's now, and stays exactly as it stands whatever the new words say of it.
    const stale = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks(true, ["Something else"]) },
      idempotencyKey: "tele-todo-add-2a",
    });
    expect(stale.status).toBe(200);
    expect((await list(ANU)).items.map((i) => [i.text, i.done])).toEqual([
      ["Buy bread", false],
      ["Bring cups", true],
      ["Sweep the yard", false],
    ]);
    // Only when the new words are sent to take its place does it become them: in their order,
    // with the ticks and the names of what stays.
    const swap = blocks(true, ["Buy bread", "Buy milk", "Bring cups", "Sweep the yard"]);
    const again = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: [{ ...swap[0], items_replace: true }, swap[1]] },
      idempotencyKey: "tele-todo-add-2",
    });
    expect(again.status).toBe(200);
    expect((await list(ANU)).items.map((i) => [i.text, i.done])).toEqual([
      ["Buy bread", false],
      ["Buy milk", false],
      ["Bring cups", true],
      ["Sweep the yard", false],
    ]);
    const read = await json<Seen>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect(read.page.blocks[0]!.items.map((i) => i.added_by)).toEqual([
      undefined,
      undefined,
      "Test Anu",
      "Test Cara",
    ]);

    // Taken off: not someone else's, not by a guest, not a thing the page was written with.
    expect((await todo(ANU, "Sweep the yard", false)).status).toBe(404);
    expect((await todo(BIJU, "Bring cups", false)).status).toBe(404);
    expect((await todo(ANU, "Buy bread", false)).status).toBe(404);
    expect((await list(ANU)).items).toHaveLength(4);

    // Changed from the page: its words (the tick and the reminder go with it), who it is for,
    // the day it is due, its place. Never by a guest, never on a list that takes nothing.
    const set = (who: Who, text: string, more: Record<string, unknown>, block = "todo", at = ++seq) =>
      post("/todo/set", who, { block, text, seq: at, ...more });
    expect((await set(BIJU, "Buy milk", { to: "Buy oat milk" })).status).toBe(404);
    expect((await set(ANU, "Lock up", { to: "Lock it" }, "shut")).status).toBe(404);
    expect((await set(ANU, "Buy milk", { to: " " })).status).toBe(404);
    expect((await set(ANU, "Buy milk", { due: "soon" })).status).toBe(404);
    expect((await set(ANU, "Buy milk", { move: 2 })).status).toBe(404);
    expect((await set(CARA, "Sweep the yard", { to: "Sweep the  whole yard" })).status).toBe(200);
    expect((await set(CARA, "Bring cups", { to: "Bring forty cups" })).status).toBe(200);
    // The words of another thing, in any letters: left as it was.
    expect((await set(CARA, "Buy milk", { to: "buy BREAD" })).status).toBe(200);
    expect((await list(ANU)).items.map((i) => [i.text, i.done])).toEqual([
      ["Buy bread", false],
      ["Buy milk", false],
      ["Bring forty cups", true],
      ["Sweep the whole yard", false],
    ]);
    await runInDurableObject(stubOf(chat), async (_o, state) => {
      const rows = state.storage.sql
        .exec(`select text from page_tells where kind = 'todo'`)
        .toArray()
        .map((r) => r.text);
      expect(rows).toEqual(["Sweep the whole yard"]);
    });
    // Who it is for: someone of the group, not a guest, not a stranger; and nobody again.
    const people = (await list(ANU)).people!;
    expect(people.map((p) => p.name)).toEqual(["Test Anu", "Test Cara"]);
    expect((await list(BIJU)).people).toBeUndefined();
    expect((await set(CARA, "Buy milk", { for: String(ANU.id), due: "2031-03-08" })).status).toBe(200);
    expect((await set(CARA, "Buy bread", { for: String(BIJU.id) })).status).toBe(404);
    expect((await set(CARA, "Buy bread", { for: "12345678" })).status).toBe(404);
    expect((await list(ANU)).items[1]).toMatchObject({ for: "Test Anu", for_me: true, due: "2031-03-08" });
    expect((await list(CARA)).items[1]).toMatchObject({ for: "Test Anu", for_me: false });
    // Its place: one up, one down; at the end there is nowhere further.
    expect((await set(ANU, "Buy milk", { move: -1 })).status).toBe(200);
    expect((await set(ANU, "Buy milk", { move: -1 })).status).toBe(200);
    expect((await set(ANU, "Sweep the whole yard", { move: -1 })).status).toBe(200);
    expect((await list(ANU)).items.map((i) => i.text)).toEqual([
      "Buy milk",
      "Buy bread",
      "Sweep the whole yard",
      "Bring forty cups",
    ]);
    // A change arriving after a newer one of theirs for the same thing changes nothing.
    expect((await set(ANU, "Buy milk", { due: "2031-03-09" }, "todo", seq + 2)).status).toBe(200);
    expect((await set(ANU, "Buy milk", { due: "2031-01-01" }, "todo", seq + 1)).status).toBe(200);
    seq += 2;
    expect((await list(ANU)).items[0]).toMatchObject({ due: "2031-03-09", for: "Test Anu" });
    // The page written afresh keeps all of it; the day and the name are taken off again.
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks(true) },
      idempotencyKey: "tele-todo-add-2b",
    });
    expect((await list(ANU)).items.map((i) => [i.text, i.for, i.due, i.done])).toEqual([
      ["Buy milk", "Test Anu", "2031-03-09", false],
      ["Buy bread", undefined, undefined, false],
      ["Sweep the whole yard", undefined, undefined, false],
      ["Bring forty cups", undefined, undefined, true],
    ]);
    expect((await set(CARA, "Buy milk", { for: null, due: null })).status).toBe(200);
    expect((await list(ANU)).items[0]).toEqual(expect.not.objectContaining({ for: "Test Anu" }));
    expect((await set(CARA, "Buy milk", { move: 1 })).status).toBe(200);
    expect((await set(CARA, "Sweep the whole yard", { to: "Sweep the yard" })).status).toBe(200);
    expect((await set(CARA, "Bring forty cups", { to: "Bring cups", move: -1 })).status).toBe(200);
    expect((await list(ANU)).items.map((i) => i.text)).toEqual([
      "Buy bread",
      "Buy milk",
      "Bring cups",
      "Sweep the yard",
    ]);
    // One's own, with its tick; anyone's by the linker, with the reminder of it.
    expect((await todo(ANU, "Bring cups", false)).status).toBe(200);
    expect((await todo(LINKER, "Sweep the yard", false)).status).toBe(200);
    expect((await list(ANU)).items.map((i) => i.text)).toEqual(["Buy bread", "Buy milk"]);
    await runInDurableObject(stubOf(chat), async (_o, state) => {
      const n = (q: string) => state.storage.sql.exec(q).one().n;
      expect(n(`select count(*) as n from page_added`)).toBe(2);
      expect(n(`select count(*) as n from page_marks where item in ('Bring cups', 'Sweep the yard')`)).toBe(
        0,
      );
      expect(n(`select count(*) as n from page_tells where kind = 'todo'`)).toBe(0);
    });
    // Added again after being taken off: it starts unticked.
    expect((await todo(ANU, "Bring cups")).status).toBe(200);
    expect((await list(ANU)).items[2]).toMatchObject({ text: "Bring cups", done: false });

    // Every thing taken off: the list is empty, not the page's first words again; and it
    // fills again from there.
    for (const t of ["Buy bread", "Buy milk", "Bring cups"])
      expect((await todo(LINKER, t, false)).status).toBe(200);
    expect((await list(ANU)).items).toEqual([]);
    expect((await todo(LINKER, "Buy bread")).status).toBe(200);
    expect((await todo(ANU, "Bring cups")).status).toBe(200);
    expect((await list(ANU)).items.map((i) => i.text)).toEqual(["Buy bread", "Bring cups"]);

    // The list no longer takes them: what was added stays and can still be taken off; nothing new goes on.
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks(false) },
      idempotencyKey: "tele-todo-add-3",
    });
    expect((await list(ANU)).can_add).toBe(false);
    expect((await list(ANU)).items.map((i) => i.text)).toEqual(["Buy bread", "Bring cups"]);
    expect((await todo(ANU, "Hang lights")).status).toBe(404);
    // The list gone from the page: what was added to it goes too.
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: [blocks(false)[1]] },
      idempotencyKey: "tele-todo-add-4",
    });
    await runInDurableObject(stubOf(chat), async (_o, state) => {
      expect(state.storage.sql.exec(`select count(*) as n from page_added`).one().n).toBe(0);
    });

    // Kept in the record, once each.
    const told = await json<{ activity: { by: string; kind: string; what: Record<string, unknown> }[] }>(
      await call(`/api/telegram/groups/${group.id}/activity?page_id=${page.id}`, { cookie: me.cookie }),
    );
    expect(
      told.activity
        .filter((a) => a.kind === "todo" && (a.what.change === "add" || a.what.change === "remove"))
        .map((a) => [a.by, a.what.change, a.what.item]),
    ).toEqual([
      ["Test Anu", "add", "Bring cups"],
      ["Test", "add", "Buy bread"],
      ["Test", "remove", "Bring cups"],
      ["Test", "remove", "Buy milk"],
      ["Test", "remove", "Buy bread"],
      ["Test Anu", "add", "Bring cups"],
      ["Test", "remove", "Sweep the yard"],
      ["Test Anu", "remove", "Bring cups"],
      ["Test Cara", "remove", "Carry tables"],
      ["Test Cara", "remove", "Hang lamps"],
      ["Test Cara", "add", "Carry tables"],
      ["Test Cara", "add", "Hang lamps"],
      ["Test Cara", "add", "Sweep the yard"],
      ["Test Anu", "add", "Bring cups"],
    ]);
    // And every change made from the page, each once (a move with nowhere to go is none).
    const count = (change: string) =>
      told.activity.filter((a) => a.kind === "todo" && a.what.change === change).length;
    expect([count("edit"), count("assign"), count("due"), count("move")]).toEqual([4, 2, 3, 4]);
  });
});
