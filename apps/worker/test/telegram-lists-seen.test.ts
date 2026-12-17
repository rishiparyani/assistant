// A group's lists as another app reads them (decision "A list counts its changes"): each list
// counts its own changes, however it was changed. Telegram is a stand-in; all names made up.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, initDataHash } from "../src/core/telegram/client.ts";
import type { ListsSeen, TelegramGroupObject } from "../src/core/telegram/telegram-object.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const groups = (env as unknown as { TELEGRAM: DurableObjectNamespace<TelegramGroupObject> }).TELEGRAM;
const ROWS = [
  { id: "a", title: "Welcome", tag: "5m" },
  { id: "b", title: "Budget", tag: "20m" },
  { id: "c", title: "Repairs" },
];
type Made = { page: { id: string } };

async function setUp(name: string) {
  const me = await signUp(`Test Lists ${name}`);
  const { chat, group } = await link(me, newChat(`Test Lists ${name}`));
  fakeMembers.add(`${chat.id}:${ANU.id}`);
  fakeMembers.add(`${chat.id}:${BIJU.id}`);
  await hook(said(chat, 900, "hello", { from: ANU }));
  await hook(said(chat, 901, "hello", { from: BIJU }));
  let n = 0;
  const key = () => `lists-seen-${name}-${++n}`;
  const post = async (title: string, blocks: unknown[]) =>
    (
      await json<Made>(
        await call(`/api/telegram/groups/${group.id}/pages`, {
          cookie: me.cookie,
          body: { title, blocks },
          idempotencyKey: key(),
        }),
      )
    ).page.id;
  const put = async (id: string, title: string, blocks: unknown[]) =>
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${id}`, {
          method: "PUT",
          cookie: me.cookie,
          body: { title, blocks },
          idempotencyKey: key(),
        })
      ).status,
    ).toBe(200);
  const seen = async (who: { id: number }, since: number | null = null) =>
    groups.getByName(`tg:${(chat as Chat).id}`).listsSeen(String(who.id), since);
  const all = async (since: number | null = null) => (await seen(ANU, since)) as ListsSeen;
  return { me, chat, group, post, put, seen, all, key };
}
const list = (heading: string, rows: unknown[]) => ({ type: "list", heading, rows });

describe("a group's lists, as another app reads them", () => {
  it("gives every list with its page, and counts a list's changes one at a time", async () => {
    const { post, put, all } = await setUp("Count");
    const page = await post("Residents' meeting", [
      { type: "header", at: "2031-03-01T10:00:00+05:30", place: "Ground floor hall" },
      list("Running order", ROWS),
      list("To bring", [{ id: "x", title: "Mugs" }]),
    ]);
    const first = await all();
    expect(first.role).toBe("member");
    expect(first.lists.map((l) => [l.heading, l.rev, l.rows.length])).toEqual([
      ["Running order", 1, 3],
      ["To bring", 1, 1],
    ]);
    const order = first.lists[0]!;
    expect(order.id.startsWith(`${page}:`)).toBe(true);
    expect(order.page).toEqual({
      id: page,
      title: "Residents' meeting",
      at: "2031-03-01T10:00:00+05:30",
      place: "Ground floor hall",
    });
    // Nothing changed: asking again counts nothing, and nothing is new after the number.
    const again = await all();
    expect(again.cursor).toBe(first.cursor);
    expect(await all(first.cursor)).toMatchObject({ lists: [], removed: [] });
    // The page saved whole with the same lists: still nothing.
    await put(page, "Residents' meeting (moved)", [
      { type: "header", at: "2031-03-02T10:00:00+05:30", place: "Ground floor hall" },
      list("Running order", ROWS),
      list("To bring", [{ id: "x", title: "Mugs" }]),
    ]);
    expect((await all(first.cursor)).lists).toEqual([]);
    // One list's rows change places (the same words, the same length): that list alone counts.
    await put(page, "Residents' meeting (moved)", [
      { type: "header", at: "2031-03-02T10:00:00+05:30", place: "Ground floor hall" },
      list("Running order", [ROWS[1], ROWS[0], ROWS[2]]),
      list("To bring", [{ id: "x", title: "Mugs" }]),
    ]);
    const moved = await all(first.cursor);
    expect(moved.lists.map((l) => [l.id, l.rev, l.rows.map((r) => r.id).join("")])).toEqual([
      [order.id, 2, "bac"],
    ]);
    expect(moved.lists[0]!.page.title).toBe("Residents' meeting (moved)");
    expect(moved.cursor).toBeGreaterThan(first.cursor);
    expect((await all(moved.cursor)).lists).toEqual([]);
    // Everything, asked afresh, has both with their own counts.
    expect((await all()).lists.map((l) => l.rev).sort()).toEqual([1, 2]);
  });

  it("counts a change made on the page itself, and says who made it", async () => {
    const { post, all, group, me } = await setUp("Form");
    const page = await post("Outing", [list("Running order", ROWS)]);
    const first = await all();
    const { pages } = await json<{ pages: { id: string; link: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    expect(pages.some((p) => p.id === page)).toBe(true);
    const param = new URL(pages.find((p) => p.id === page)!.link).searchParams.get("startapp")!;
    const fields: [string, string][] = [
      ["auth_date", String(Math.floor(Date.now() / 1000))],
      ["user", JSON.stringify({ id: ANU.id, first_name: "Test Anu" })],
      ["start_param", param],
    ];
    const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
    const edited = await call("/api/telegram/app/edit", {
      body: {
        init_data: new URLSearchParams([...fields, ["hash", hash]]).toString(),
        block: "Running order",
        key: "lists-seen-form-edit",
        edit: { kind: "move", id: "c", after: null },
      },
    });
    expect(edited.status).toBe(200);
    const after = await all(first.cursor);
    expect(after.lists).toHaveLength(1);
    expect(after.lists[0]).toMatchObject({ rev: 2, updated_by: "Test Anu" });
    expect(after.lists[0]!.rows.map((r) => r.id).join("")).toBe("cab");
  });

  it("tells of a list taken off its page, of a page removed, and of one that came back", async () => {
    const { post, put, all, group, me, key } = await setUp("Gone");
    const one = await post("Outing", [
      list("Running order", ROWS),
      list("To bring", [{ id: "x", title: "Mugs" }]),
    ]);
    const two = await post("Clean-up day", [list("Jobs", [{ id: "j", title: "Sweep" }])]);
    const first = await all();
    expect(first.lists).toHaveLength(3);
    const bring = first.lists.find((l) => l.heading === "To bring")!;
    const jobs = first.lists.find((l) => l.heading === "Jobs")!;
    await put(one, "Outing", [list("Running order", ROWS)]);
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${two}`, {
          method: "DELETE",
          cookie: me.cookie,
          idempotencyKey: key(),
        })
      ).status,
    ).toBeLessThan(300);
    const gone = await all(first.cursor);
    expect(gone.lists).toEqual([]);
    expect([...gone.removed].sort()).toEqual([bring.id, jobs.id].sort());
    // Afresh, the gone ones are simply not there.
    const fresh = await all();
    expect(fresh.lists.map((l) => l.heading)).toEqual(["Running order"]);
    expect(fresh.removed).toEqual([]);
    // Put back, it is the same list going on from where it was.
    await put(one, "Outing", [list("Running order", ROWS), list("To bring", [{ id: "x", title: "Mugs" }])]);
    const back = await all(gone.cursor);
    expect(back.lists.map((l) => [l.id, l.rev])).toEqual([[bring.id, 2]]);
    expect(back.removed).toEqual([]);
  });

  it("is for people in the group only: a guest reads, a stranger gets nothing, a number from elsewhere is refused", async () => {
    const { post, seen, all, group, me, key, chat } = await setUp("Who");
    await post("Outing", [list("Running order", ROWS)]);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: key(),
    });
    const guest = (await seen(BIJU)) as ListsSeen;
    expect(guest.role).toBe("guest");
    expect(guest.lists).toHaveLength(1);
    expect(await seen({ id: 699 })).toBeNull();
    const now = await all();
    expect(await seen(ANU, now.cursor + 5)).toBe("expired");
    // Unlinked, the group answers nobody.
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBeLessThan(300);
    expect(await seen(ANU)).toBeNull();
    // Linked again: nothing of before, and a number from before is told to read afresh.
    await link(me, chat);
    expect((await all()).lists).toEqual([]);
    expect(await seen(ANU, now.cursor)).toBe("expired");
  });
});
