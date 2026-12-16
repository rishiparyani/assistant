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
    type Item = { text: string; done: boolean; by: string | null; added_by?: string; can_remove?: boolean };
    type Seen = { page: { blocks: { key: string; can_add: boolean; items: Item[] }[] } };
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
      ["Buy bread", undefined, undefined],
      ["Bring cups", "Test Anu", true],
      ["Sweep the yard", "Test Cara", false],
    ]);
    // The linker may take off anyone's; a guest nobody's.
    expect((await list(LINKER)).items.map((i) => i.can_remove)).toEqual([undefined, true, true]);
    expect((await list(BIJU)).items.map((i) => i.can_remove)).toEqual([undefined, false, false]);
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

    // The page written afresh, by someone who read it before the things were added: they stay,
    // with their tick, and are told back apart from the page's own words.
    const again = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: blocks(true, ["Buy bread", "Buy milk"]) },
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
    expect((await todo(ANU, "Buy bread", false)).status).toBe(200);
    expect((await list(ANU)).items).toHaveLength(4);
    // One's own, with its tick; anyone's by the linker, with the reminder of it.
    expect((await todo(ANU, "Bring cups", false)).status).toBe(200);
    expect((await todo(LINKER, "Sweep the yard", false)).status).toBe(200);
    expect((await list(ANU)).items.map((i) => i.text)).toEqual(["Buy bread", "Buy milk"]);
    await runInDurableObject(stubOf(chat), async (_o, state) => {
      const n = (q: string) => state.storage.sql.exec(q).one().n;
      expect(n(`select count(*) as n from page_added`)).toBe(0);
      expect(n(`select count(*) as n from page_marks where item in ('Bring cups', 'Sweep the yard')`)).toBe(
        0,
      );
      expect(n(`select count(*) as n from page_tells where kind = 'todo'`)).toBe(0);
    });
    // Added again after being taken off: it starts unticked.
    expect((await todo(ANU, "Bring cups")).status).toBe(200);
    expect((await list(ANU)).items[2]).toMatchObject({ text: "Bring cups", done: false });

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
      told.activity.filter((a) => a.kind === "todo").map((a) => [a.by, a.what.change, a.what.item]),
    ).toEqual([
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
  });
});
