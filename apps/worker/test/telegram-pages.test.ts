// Telegram groups: pages opened inside Telegram. Telegram is a stand-in (TELEGRAM_FAKE);
// every name and message here is made up.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeBot,
  fakeLastMessageId,
  fakeMembers,
  fakePins,
  initDataHash,
  fakeNext,
  fakeSent,
} from "../src/core/telegram/client.ts";
import { ListRowSchema } from "../src/core/telegram/pages.ts";
import {
  ANU,
  BIJU,
  type WithButtons,
  forum,
  hook,
  link,
  said,
  topicNotice,
  topicsOf,
} from "./telegram-kit.ts";

describe("Telegram groups: pages", () => {
  // Pages: something to read, opened inside Telegram by people in the group.
  const APP = "/api/telegram/app";
  /** What Telegram hands the page when this person opens this link, signed as Telegram signs it. */
  async function initData(
    userId: number,
    startParam: string | null,
    o: { at?: number; tamper?: boolean; name?: string } = {},
  ) {
    const fields: [string, string][] = [
      ["auth_date", String(o.at ?? Math.floor(Date.now() / 1000))],
      ["user", JSON.stringify({ id: userId, first_name: o.name ?? "Test" })],
      ...(startParam === null ? [] : ([["start_param", startParam]] as [string, string][])),
    ];
    const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
    if (o.tamper) fields[1] = ["user", JSON.stringify({ id: userId + 1, first_name: "Test" })];
    return new URLSearchParams([...fields, ["hash", hash]]).toString();
  }
  const open = (init_data: unknown) => call(`${APP}/page`, { body: { init_data } });
  const paramOf = (link: string) => new URL(link).searchParams.get("startapp")!;
  type Page = { id: string; title: string; link: string; topic_id: string | null };
  const SECTIONS = [
    { heading: "When", items: ["Saturday, 10 am", "Bring your own mug"] },
    { items: ["Hall on the ground floor"] },
  ];
  const postPage = (cookie: string, groupId: string, key: string, body: Record<string, unknown> = {}) =>
    call(`/api/telegram/groups/${groupId}/pages`, {
      cookie,
      body: { title: "Residents' meeting", sections: SECTIONS, ...body },
      idempotencyKey: key,
    });

  it("puts up a page once per key and shows it only to people Telegram says are in the group", async () => {
    const me = await signUp("Test Tele Page");
    const { chat, group } = await link(me, forum("Test Page Building"));
    await hook(topicNotice(chat, 70, 70, { forum_topic_created: { name: "Meeting" } }));
    const [topic] = await topicsOf(me.cookie, group.id);
    const before = fakeSent.length;
    const made = await postPage(me.cookie, group.id, "tele-page-1", { topic_id: topic!.id, pin: true });
    expect(made.status).toBe(201);
    expect(
      (await postPage(me.cookie, group.id, "tele-page-1", { topic_id: topic!.id, pin: true })).status,
    ).toBe(201);
    expect(fakeSent.slice(before)).toHaveLength(1);
    const { page, pinned, message } = await json<{ page: Page; pinned: boolean; message: WithButtons }>(made);
    expect(pinned).toBe(true);
    expect(fakePins.at(-1)).toEqual({ chatId: String(chat.id), messageId: fakeLastMessageId() });
    // The post is the title with one button that opens the page inside Telegram.
    expect(fakeSent.at(-1)).toMatchObject({
      text: "Residents' meeting",
      topic: 70,
      keyboard: [[{ text: "Open", url: page.link }]],
    });
    expect(page.link).toMatch(/^https:\/\/t\.me\/fake_test_bot\?startapp=n\d+_[0-9A-Z]{26}$/);
    expect(page.topic_id).toBe(topic!.id);
    expect(message.links).toEqual([{ text: "Open", url: page.link }]);
    const param = paramOf(page.link);

    // Someone in the group opens it.
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const seen = await open(await initData(ANU.id, param));
    expect(seen.status).toBe(200);
    expect(await json(seen)).toMatchObject({
      page: { title: "Residents' meeting", group: "Test Page Building", sections: SECTIONS },
    });
    // Someone who is not in the group, with a perfectly good link: nothing.
    expect((await open(await initData(BIJU.id, param))).status).toBe(404);
    // Not signed by Telegram, signed for someone else, too old, no link, a made-up link: nothing.
    expect((await open(`user=${encodeURIComponent('{"id":601}')}&start_param=${param}&hash=00`)).status).toBe(
      404,
    );
    expect((await open(await initData(ANU.id - 1, param, { tamper: true }))).status).toBe(404);
    expect(
      (await open(await initData(ANU.id, param, { at: Math.floor(Date.now() / 1000) - 2 * 86400 }))).status,
    ).toBe(404);
    expect((await open(await initData(ANU.id, null))).status).toBe(404);
    // (Another id: the last letter changed to one it isn't.)
    const other = param.slice(0, -1) + (param.endsWith("0") ? "1" : "0");
    expect((await open(await initData(ANU.id, other))).status).toBe(404);
    expect((await open(await initData(ANU.id, `n999_${page.id}`))).status).toBe(404);
    expect((await open(42)).status).toBe(404);
    expect(
      (await call(`${APP}/page`, { body: "not json" as unknown as Record<string, unknown> })).status,
    ).toBe(404);

    // The words change; the link and the post stay.
    const changed = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Residents' meeting (moved)", sections: [{ items: ["Sunday, 11 am"] }] },
      idempotencyKey: "tele-page-2",
    });
    expect(changed.status).toBe(200);
    expect(fakeSent.slice(before)).toHaveLength(1);
    expect(await json(await open(await initData(ANU.id, param)))).toMatchObject({
      page: { title: "Residents' meeting (moved)", sections: [{ items: ["Sunday, 11 am"] }] },
    });
    const { pages } = await json<{ pages: Page[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    expect(pages).toEqual([
      expect.objectContaining({ id: page.id, link: page.link, title: "Residents' meeting (moved)" }),
    ]);

    // They leave the group: the same link shows nothing any more.
    fakeMembers.delete(`${chat.id}:${ANU.id}`);
    expect((await open(await initData(ANU.id, param))).status).toBe(404);
  });

  it("keeps pages to the people who linked the group, and takes them down for good", async () => {
    const me = await signUp("Test Tele Page Mine");
    const them = await signUp("Test Tele Page Theirs");
    const { chat, group } = await link(me);
    const made = await json<{ page: Page }>(await postPage(me.cookie, group.id, "tele-page-mine-1"));
    const param = paramOf(made.page.link);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    // Another account can't list, post, change or take down.
    const before = fakeSent.length;
    expect((await call(`/api/telegram/groups/${group.id}/pages`, { cookie: them.cookie })).status).toBe(404);
    expect((await postPage(them.cookie, group.id, "tele-page-mine-2")).status).toBe(404);
    expect(fakeSent).toHaveLength(before);
    const theirs = (method: string, body?: Record<string, unknown>) =>
      call(`/api/telegram/groups/${group.id}/pages/${made.page.id}`, {
        method,
        cookie: them.cookie,
        ...(body ? { body } : {}),
        idempotencyKey: `tele-page-mine-${method}`,
      });
    expect((await theirs("PUT", { title: "Mine now", sections: [{ items: ["x"] }] })).status).toBe(404);
    expect((await theirs("DELETE")).status).toBe(404);
    expect(await json(await open(await initData(ANU.id, param)))).toMatchObject({
      page: { title: "Residents' meeting" },
    });
    // Taken down: the link says nothing, the page can't be changed, and the same request again
    // is answered the same.
    const down = () =>
      call(`/api/telegram/groups/${group.id}/pages/${made.page.id}`, {
        method: "DELETE",
        cookie: me.cookie,
        idempotencyKey: "tele-page-mine-3",
      });
    expect((await down()).status).toBe(200);
    expect((await down()).status).toBe(200);
    expect((await open(await initData(ANU.id, param))).status).toBe(404);
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${made.page.id}`, {
          method: "PUT",
          cookie: me.cookie,
          body: { title: "Back", sections: [{ items: ["x"] }] },
          idempotencyKey: "tele-page-mine-4",
        })
      ).status,
    ).toBe(404);
    // The group taken off the account: its other pages go with it, for members too.
    const other = await json<{ page: Page }>(await postPage(me.cookie, group.id, "tele-page-mine-5"));
    expect((await open(await initData(ANU.id, paramOf(other.page.link)))).status).toBe(200);
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    expect((await open(await initData(ANU.id, paramOf(other.page.link)))).status).toBe(404);
    const again = await link(me, chat);
    expect((await open(await initData(ANU.id, paramOf(other.page.link)))).status).toBe(404);
    expect(
      (
        await json<{ pages: Page[] }>(
          await call(`/api/telegram/groups/${again.group.id}/pages`, { cookie: me.cookie }),
        )
      ).pages,
    ).toEqual([]);
  });

  const BLOCKS = [
    {
      type: "header",
      subtitle: "Bring a dish to share",
      at: "2030-01-31T19:00:00+05:30",
      place: "Test Hall",
    },
    { type: "choices", heading: "Coming?", options: ["Coming", "Can't make it"] },
    {
      type: "choices",
      id: "days",
      heading: "Which days suit?",
      options: ["Fri", "Sat", "Sun"],
      multiple: true,
    },
    { type: "checklist", heading: "To bring", items: ["Plates", "Lemonade"] },
    { type: "button", text: "Open the map", url: "https://maps.example.test/hall" },
    { type: "lines", heading: "Notes", items: ["Gate closes at 10 pm"] },
  ];
  type Seen = {
    page: {
      seq?: number;
      blocks: {
        type: string;
        key?: string;
        options?: { text: string; people: string[]; mine: boolean }[];
        items?: { text: string; done: boolean; by: string | null }[];
      }[];
    };
  };

  it("draws a page from blocks and keeps what people in the group pick and tick", async () => {
    const me = await signUp("Test Tele Blocks");
    const { chat, group } = await link(me);
    const made = await postPage(me.cookie, group.id, "tele-blocks-1", {
      sections: undefined,
      blocks: BLOCKS,
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: Page }>(made);
    const param = paramOf(page.link);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const anu = () => initData(ANU.id, param, { name: "Test Anu" });
    const biju = () => initData(BIJU.id, param, { name: "Test Biju" });
    let seq = 100;
    const mark = async (init: string, block: string, item: string, on: boolean, at = ++seq) =>
      call(`${APP}/mark`, { body: { init_data: init, block, item, on, seq: at } });
    const picks = (seen: Seen, key: string) =>
      Object.fromEntries(
        seen.page.blocks.find((b) => b.key === key)!.options!.map((o) => [o.text, o.people]),
      );

    const first = await json<Seen>(await open(await anu()));
    expect(first.page.blocks.map((b) => b.type)).toEqual([
      "header",
      "choices",
      "choices",
      "checklist",
      "button",
      "lines",
    ]);
    expect(first.page.blocks[0]).toMatchObject({ at: "2030-01-31T19:00:00+05:30", place: "Test Hall" });

    // One pick each: picking another lets go of the first.
    expect((await mark(await anu(), "Coming?", "Coming", true)).status).toBe(200);
    await mark(await biju(), "Coming?", "Coming", true);
    const moved = await json<Seen>(await mark(await anu(), "Coming?", "Can't make it", true));
    expect(picks(moved, "Coming?")).toEqual({ Coming: ["Test Biju"], "Can't make it": ["Test Anu"] });
    expect(moved.page.blocks[1]!.options!.map((o) => o.mine)).toEqual([false, true]);
    // The same change sent again, and an older one arriving late, change nothing.
    const last = seq;
    await mark(await anu(), "Coming?", "Can't make it", true, last);
    await mark(await anu(), "Coming?", "Can't make it", false, last - 50);
    await mark(await anu(), "Coming?", "Coming", true, last - 50);
    expect(picks(await json<Seen>(await open(await biju())), "Coming?")).toEqual({
      Coming: ["Test Biju"],
      "Can't make it": ["Test Anu"],
    });
    // Several where the block says so; a second tap takes one back.
    await mark(await anu(), "days", "Fri", true);
    await mark(await anu(), "days", "Sun", true);
    await mark(await anu(), "days", "Fri", false);
    expect(picks(await json<Seen>(await open(await anu())), "days")).toEqual({
      Fri: [],
      Sat: [],
      Sun: ["Test Anu"],
    });
    // A tick is the group's: one person ticks, another may take it back.
    const ticked = await json<Seen>(await mark(await anu(), "To bring", "Plates", true));
    expect(ticked.page.blocks[3]!.items).toEqual([
      { text: "Plates", done: true, by: "Test Anu" },
      { text: "Lemonade", done: false, by: null },
    ]);
    await mark(await biju(), "To bring", "Lemonade", true);
    const undone = await json<Seen>(await mark(await biju(), "To bring", "Plates", false));
    expect(undone.page.blocks[3]!.items!.map((i) => i.done)).toEqual([false, true]);

    // Two changes reaching the server the wrong way round, with nothing marked there yet: the
    // newer one stands, whichever it was.
    const later = seq + 1000;
    seq = later + 10;
    const cem = () => initData(803, param, { name: "Test Cem" });
    fakeMembers.add(`${chat.id}:803`);
    await mark(await cem(), "Coming?", "Can't make it", true, later + 2);
    await mark(await cem(), "Coming?", "Coming", true, later + 1);
    expect(picks(await json<Seen>(await open(await cem())), "Coming?")).toEqual({
      Coming: ["Test Biju"],
      "Can't make it": ["Test Anu", "Test Cem"],
    });
    await mark(await cem(), "days", "Sat", false, later + 4);
    await mark(await cem(), "days", "Sat", true, later + 3);
    expect(picks(await json<Seen>(await open(await cem())), "days").Sat).toEqual([]);
    // In a block of several, each thing has its own order: an older change to another one still lands.
    await mark(await cem(), "days", "Fri", true, later + 2);
    expect(picks(await json<Seen>(await open(await cem())), "days").Fri).toEqual(["Test Cem"]);
    // Someone's old tick sent again, after another person took it back, changes nothing.
    await mark(await cem(), "To bring", "Plates", true, later + 5);
    await mark(await biju(), "To bring", "Plates", false);
    const replayed = await json<Seen>(await mark(await cem(), "To bring", "Plates", true, later + 5));
    expect(replayed.page.blocks[3]!.items![0]).toMatchObject({ text: "Plates", done: false });

    // Nothing that isn't on the page, nobody outside the group, nothing unsigned.
    expect((await mark(await anu(), "Coming?", "Maybe", true)).status).toBe(404);
    expect((await mark(await anu(), "Nope", "Coming", true)).status).toBe(404);
    expect((await mark(await anu(), "Notes", "Gate closes at 10 pm", true)).status).toBe(404);
    expect((await mark(await initData(777, param), "Coming?", "Coming", true)).status).toBe(404);
    expect(
      (await mark(await initData(ANU.id, param, { tamper: true }), "Coming?", "Coming", true)).status,
    ).toBe(404);
    expect(
      (
        await call(`${APP}/mark`, {
          body: { init_data: await anu(), block: "Coming?", item: "Coming", on: "yes", seq: 1 },
        })
      ).status,
    ).toBe(404);

    // The person who put it up reads who picked what.
    const read = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie });
    expect(read.status).toBe(200);
    expect(picks(await json<Seen>(read), "Coming?")).toEqual({
      Coming: ["Test Biju"],
      "Can't make it": ["Test Anu", "Test Cem"],
    });
    const other = await signUp("Test Tele Blocks Other");
    expect(
      (await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: other.cookie })).status,
    ).toBe(404);

    // The page changes: marks stay on what is still there, and go with what isn't.
    const changed = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: {
        title: "Residents' meeting",
        blocks: [
          { type: "choices", heading: "Coming?", options: ["Coming", "Maybe"] },
          { type: "checklist", heading: "To bring", items: ["Lemonade", "Cups"] },
        ],
      },
      idempotencyKey: "tele-blocks-2",
    });
    expect(changed.status).toBe(200);
    const after = await json<Seen>(await open(await anu()));
    expect(picks(after, "Coming?")).toEqual({ Coming: ["Test Biju"], Maybe: [] });
    expect(after.page.blocks[1]!.items!.map((i) => i.done)).toEqual([true, false]);

    // Left the group: no more marking. Taken down: the marks go with it.
    fakeMembers.delete(`${chat.id}:${BIJU.id}`);
    expect((await mark(await biju(), "Coming?", "Maybe", true)).status).toBe(404);
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-blocks-3",
    });
    expect((await mark(await anu(), "Coming?", "Coming", true)).status).toBe(404);
    const kept = await runInDurableObject(
      env.TELEGRAM.getByName(`tg:${chat.id}`),
      (_o, state) => state.storage.sql.exec<{ n: number }>(`select count(*) as n from page_marks`).one().n,
    );
    expect(kept).toBe(0);
  });

  it("keeps a person's newest pick when a block on a page starts taking one pick each", async () => {
    const me = await signUp("Test Tele Blocks One");
    const { chat, group } = await link(me);
    const days = (multiple: boolean) => ({
      type: "choices",
      id: "days",
      heading: "Which days suit?",
      options: ["Fri", "Sat", "Sun"],
      multiple,
    });
    const { page } = await json<{ page: Page }>(
      await postPage(me.cookie, group.id, "tele-one-1", { sections: undefined, blocks: [days(true)] }),
    );
    const param = paramOf(page.link);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const as = (who: { id: number }, name: string) => initData(who.id, param, { name });
    const mark = async (init: string, item: string, on: boolean, seq: number) =>
      call(`${APP}/mark`, { body: { init_data: init, block: "days", item, on, seq } });
    const picks = (seen: Seen) =>
      Object.fromEntries(seen.page.blocks[0]!.options!.map((o) => [o.text, o.people]));
    await mark(await as(ANU, "Test Anu"), "Sat", true, 201);
    await mark(await as(ANU, "Test Anu"), "Fri", true, 205);
    await mark(await as(ANU, "Test Anu"), "Sun", true, 203);
    await mark(await as(BIJU, "Test Biju"), "Sat", true, 202);

    const changed = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: page.title, blocks: [days(false)] },
      idempotencyKey: "tele-one-2",
    });
    expect(changed.status).toBe(200);
    const after = await json<Seen>(await open(await as(ANU, "Test Anu")));
    expect(picks(after)).toEqual({ Fri: ["Test Anu"], Sat: ["Test Biju"], Sun: [] });
    expect(after.page.blocks[0]!.options!.map((o) => o.mine)).toEqual([true, false, false]);
    // An older change of theirs arriving late changes nothing; a newer one moves the pick.
    await mark(await as(ANU, "Test Anu"), "Sun", true, 204);
    expect(picks(await json<Seen>(await open(await as(ANU, "Test Anu"))))).toEqual({
      Fri: ["Test Anu"],
      Sat: ["Test Biju"],
      Sun: [],
    });
    const moved = await json<Seen>(await mark(await as(ANU, "Test Anu"), "Sun", true, 206));
    expect(picks(moved)).toEqual({ Fri: [], Sat: ["Test Biju"], Sun: ["Test Anu"] });

    // Back to several picks each: an old pick from before, arriving late, is still old.
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
          method: "PUT",
          cookie: me.cookie,
          body: { title: page.title, blocks: [days(true)] },
          idempotencyKey: "tele-one-3",
        })
      ).status,
    ).toBe(200);
    await mark(await as(ANU, "Test Anu"), "Fri", true, 205);
    await mark(await as(BIJU, "Test Biju"), "Sun", true, 150);
    const late = await json<Seen>(await open(await as(ANU, "Test Anu")));
    expect(picks(late)).toEqual({ Fri: [], Sat: ["Test Biju"], Sun: ["Test Anu"] });
    const more = await json<Seen>(await mark(await as(ANU, "Test Anu"), "Fri", true, 207));
    expect(picks(more)).toEqual({ Fri: ["Test Anu"], Sat: ["Test Biju"], Sun: ["Test Anu"] });

    // Each person is told the newest number of theirs the page holds, so another phone of
    // theirs with a slower clock starts above it. The person who put the page up gets none.
    expect(more.page.seq).toBe(207);
    expect((await json<Seen>(await open(await as(BIJU, "Test Biju")))).page.seq).toBe(202);
    const mine = await json<Seen>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect(mine.page.seq).toBeUndefined();
  });

  const ROWS = [
    { id: "a", title: "Welcome", tag: "5m", people: [{ role: "Lead", name: "Test Anu" }] },
    { id: "b", title: "Budget", tag: "20m" },
    { id: "p", divider: "Tea" },
    { id: "c", title: "Repairs", parts: [{ title: "Lift", tag: "5m" }] },
    { id: "d", title: "Parking", spare: true },
  ];
  type Listed = {
    page: {
      blocks: { key: string; rows: { id: string; tag?: string }[]; can_edit: boolean; undo: unknown }[];
    };
  };

  it("takes a list part's title on one line and its tag without a bar", () => {
    const row = (part: Record<string, unknown>) =>
      ListRowSchema.safeParse({ id: "a", title: "Test snacks", parts: [part] }).success;
    expect(row({ title: "Test bread | butter", tag: "5m" })).toBe(true);
    expect(row({ title: "Test bread\nTest butter" })).toBe(false);
    expect(row({ title: "Test bread", tag: "5|m" })).toBe(false);
  });

  it("knows a person in the group by the name on their newest message", async () => {
    const me = await signUp("Test Tele Renamed");
    const { chat, group } = await link(me);
    await hook(said(chat, 940, "Hello", { from: { id: 611, first_name: "Test Zoe" } }));
    await hook(said(chat, 941, "Hello again", { from: { id: 611, first_name: "Test Amy" } }));
    const guests = (people: string[], key: string) =>
      call(`/api/telegram/groups/${group.id}/guests`, {
        method: "PUT",
        cookie: me.cookie,
        body: { people },
        idempotencyKey: key,
      });
    // The name they go by now is the one that works; the one they dropped fits nobody.
    expect((await guests(["Test Zoe"], "tele-renamed-0")).status).toBe(400);
    expect(await json(await guests(["Test Amy"], "tele-renamed-1"))).toMatchObject({ guests: ["Test Amy"] });
  });

  it("lets everyone in the group but its guests change a page's list, keeps who changed what, and undoes", async () => {
    const me = await signUp("Test Tele List");
    const { chat, group } = await link(me);
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const made = await postPage(me.cookie, group.id, "tele-list-1", {
      sections: undefined,
      blocks: [{ type: "list", heading: "Running order", rows: ROWS }],
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: Page }>(made);
    const param = paramOf(page.link);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const anu = () => initData(ANU.id, param, { name: "Test Anu" });
    const biju = () => initData(BIJU.id, param, { name: "Test Biju" });
    let n = 0;
    const edit = async (init: string, e: Record<string, unknown>, key = `test-key-${++n}`) =>
      call(`${APP}/edit`, { body: { init_data: init, block: "Running order", key, edit: e } });
    const order = (seen: Listed) => seen.page.blocks[0]!.rows.map((r) => r.id).join("");
    const guests = (people: string[], key: string) =>
      call(`/api/telegram/groups/${group.id}/guests`, {
        method: "PUT",
        cookie: me.cookie,
        body: { people },
        idempotencyKey: key,
      });

    // Being in the group is all it takes: nobody signed up for anything.
    expect((await json<Listed>(await open(await anu()))).page.blocks[0]).toMatchObject({
      can_edit: true,
      undo: null,
    });
    // A guest's name that fits nobody is refused, with the names there are.
    const wrong = await guests(["Test Nobody"], "tele-list-ed-0");
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(await wrong.json())).toContain("Test Anu");
    expect(await json(await guests(["test biju"], "tele-list-ed-1"))).toMatchObject({
      guests: ["Test Biju"],
    });

    // Anu changes it; Biju, a guest, reads and can't.
    const moved = await edit(await anu(), { kind: "move", id: "b", after: null }, "test-key-move");
    expect(moved.status).toBe(200);
    expect(order(await json<Listed>(moved))).toBe("bapcd");
    expect((await edit(await biju(), { kind: "remove", id: "a" })).status).toBe(404);
    expect((await json<Listed>(await open(await biju()))).page.blocks[0]!.can_edit).toBe(false);
    // The same change sent again is the same change.
    await edit(await anu(), { kind: "move", id: "a", after: null }, "test-key-move");
    expect(order(await json<Listed>(await open(await anu())))).toBe("bapcd");
    // Add (the same row again adds nothing), change, remove; a row that is gone changes nothing.
    await edit(await anu(), { kind: "add", row: { id: "e", title: "Any other business" }, after: "c" });
    await edit(await anu(), { kind: "add", row: { id: "e", title: "Any other business" }, after: null });
    await edit(await anu(), { kind: "set", row: { id: "a", title: "Welcome", tag: "7m" } });
    const removed = await json<Listed>(await edit(await anu(), { kind: "remove", id: "p" }));
    expect(order(removed)).toBe("baced");
    expect(removed.page.blocks[0]!.rows.find((r) => r.id === "a")!.tag).toBe("7m");
    expect(order(await json<Listed>(await edit(await anu(), { kind: "remove", id: "p" })))).toBe("baced");
    expect(order(await json<Listed>(await edit(await anu(), { kind: "move", id: "zz", after: null })))).toBe(
      "baced",
    );
    // What can't be drawn is never kept.
    expect((await edit(await anu(), { kind: "set", row: { id: "a", title: "" } })).status).toBe(400);
    expect(
      (
        await edit(await anu(), {
          kind: "set",
          row: { id: "a", title: "x", links: [{ text: "x", url: "javascript:alert(1)" }] },
        })
      ).status,
    ).toBe(400);
    expect((await edit(await anu(), { kind: "set", row: { id: "a", title: "x", html: "<b>" } })).status).toBe(
      400,
    );

    // No longer a guest (the list is replaced): two people's changes both land.
    expect(await json(await guests([], "tele-list-ed-2"))).toMatchObject({ guests: [] });
    await Promise.all([
      edit(await anu(), { kind: "move", id: "d", after: null }),
      edit(await biju(), { kind: "set", row: { id: "c", title: "Repairs and paint" } }),
    ]);
    const both = await json<Listed & { page: { blocks: { rows: { title?: string }[] }[] } }>(
      await open(await anu()),
    );
    expect(order(both)).toBe("dbace");
    expect(JSON.stringify(both.page.blocks[0]!.rows)).toContain("Repairs and paint");

    // Undo takes back the newest change still standing, one at a time, and says whose it was.
    expect(both.page.blocks[0]!.undo).toMatchObject({ by: expect.stringMatching(/^Test (Anu|Biju)$/) });
    await edit(await anu(), { kind: "remove", id: "e" });
    expect(order(await json<Listed>(await edit(await biju(), { kind: "undo" })))).toBe("dbace");

    // The person who put it up sees the guests and the last changes: who, what kind, never the words.
    const read = await json<{
      guests: string[];
      changes: { by: string; kind: string; undone: boolean }[];
    }>(await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }));
    expect(read.guests).toEqual([]);
    expect(read.changes.slice(0, 2)).toMatchObject([
      { by: "Test Biju", kind: "undo" },
      { by: "Test Anu", kind: "remove", undone: true },
    ]);
    const stub = env.TELEGRAM.getByName(`tg:${chat.id}`);
    const logged = await runInDurableObject(stub, (_o, state) =>
      JSON.stringify(
        state.storage.sql
          .exec(`select * from _audit where action in ('telegram.page_edit', 'telegram.guests_set')`)
          .toArray(),
      ),
    );
    expect(logged).toContain("telegram.page_edit");
    expect(logged).toContain("telegram.guests_set");
    expect(logged).not.toContain("Repairs");
    expect(logged).not.toContain("Test Anu");
    expect(logged).not.toContain("Test Biju");

    // Only so many changes a day in a group: the rest are refused, and change nothing.
    await runInDurableObject(stub, (_o, state) => {
      state.storage.sql.exec(
        `insert or replace into _meta (key, value) values ('page_edits', ?)`,
        JSON.stringify({ day: new Date().toISOString().slice(0, 10), n: 500 }),
      );
    });
    expect((await edit(await anu(), { kind: "remove", id: "a" })).status).toBe(429);
    expect(order(await json<Listed>(await open(await anu())))).toBe("dbace");
    await runInDurableObject(stub, (_o, state) => {
      state.storage.sql.exec(`delete from _meta where key = 'page_edits'`);
    });

    // Made a guest while the page is open: it reads, and changes no more. A guest already on
    // the list can be named again though they are matched by it alone.
    expect((await guests(["Test Anu"], "tele-list-ed-3")).status).toBe(200);
    expect((await guests(["Test Anu"], "tele-list-ed-3b")).status).toBe(200);
    expect((await edit(await anu(), { kind: "remove", id: "a" })).status).toBe(404);
    expect((await json<Listed>(await open(await anu()))).page.blocks[0]!.can_edit).toBe(false);
    expect(
      await json(await call(`/api/telegram/groups/${group.id}/guests`, { cookie: me.cookie })),
    ).toMatchObject({ guests: ["Test Anu"] });
    // Someone who left the group gets nothing, guest or not; Telegram is asked each time.
    expect((await edit(await biju(), { kind: "move", id: "a", after: null })).status).toBe(200);
    fakeMembers.delete(`${chat.id}:${BIJU.id}`);
    expect((await edit(await biju(), { kind: "remove", id: "a" })).status).toBe(404);
    expect((await open(await biju())).status).toBe(404);
    // Another account can't say who the guests are, or see them.
    const other = await signUp("Test Tele List Other");
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/guests`, {
          method: "PUT",
          cookie: other.cookie,
          body: { people: [] },
          idempotencyKey: "tele-list-ed-4",
        })
      ).status,
    ).toBe(404);
    expect((await call(`/api/telegram/groups/${group.id}/guests`, { cookie: other.cookie })).status).toBe(
      404,
    );
    // Taken off every account, the guest list goes with the rest.
    const stubG = env.TELEGRAM.getByName(`tg:${chat.id}`);
    await call(`/api/telegram/groups/${group.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-list-unlink",
    });
    expect(
      await runInDurableObject(
        stubG,
        (_o, state) => state.storage.sql.exec<{ n: number }>(`select count(*) as n from guests`).one().n,
      ),
    ).toBe(0);
  });

  it("ignores a list change sent again after many others, and takes back changes made in one instant newest first", async () => {
    const me = await signUp("Test Tele List Order");
    const { chat, group } = await link(me);
    const { page } = await json<{ page: Page }>(
      await postPage(me.cookie, group.id, "tele-order-1", {
        sections: undefined,
        blocks: [{ type: "list", heading: "Running order", rows: ROWS }],
      }),
    );
    const param = paramOf(page.link);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const anu = () => initData(ANU.id, param, { name: "Test Anu" });
    let n = 0;
    const edit = async (e: Record<string, unknown>, key = `test-order-${++n}`) =>
      json<Listed>(
        await call(`${APP}/edit`, { body: { init_data: await anu(), block: "Running order", key, edit: e } }),
      );
    const order = (seen: Listed) => seen.page.blocks[0]!.rows.map((r) => r.id).join("");
    const first = (id: string) => ({ kind: "move", id, after: null });

    // More changes after it than the record of changes holds; then it arrives once more.
    expect(order(await edit(first("d"), "test-order-old"))).toBe("dabpc");
    let now = "";
    for (let i = 0; i < 22; i++) now = order(await edit(first(i % 2 ? "b" : "a")));
    expect(now).toBe("badpc");
    expect(order(await edit(first("d"), "test-order-old"))).toBe("badpc");

    // Six changes in the same millisecond, then taken back one by one: newest first.
    const at = Date.now();
    const frozen = vi.spyOn(Date, "now").mockReturnValue(at);
    try {
      const was = [now];
      for (let i = 0; i < 6; i++) was.push(order(await edit(first(["c", "p", "d"][i % 3]!))));
      expect(new Set(was).size).toBeGreaterThan(3);
      for (let i = 5; i >= 0; i--) expect(order(await edit({ kind: "undo" }))).toBe(was[i]);
    } finally {
      frozen.mockRestore();
    }
  });

  it("refuses a page with nothing on it, two blocks of one name, or a link that isn't https", async () => {
    const me = await signUp("Test Tele Blocks Bad");
    const { group } = await link(me);
    const before = fakeSent.length;
    const bad = async (blocks: unknown, key: string) =>
      (await postPage(me.cookie, group.id, key, { sections: undefined, blocks })).status;
    expect(await bad([], "tele-bad-1")).toBe(400);
    expect(
      await bad(
        [
          { type: "choices", heading: "Coming?", options: ["Yes", "No"] },
          { type: "checklist", heading: "Coming?", items: ["Plates"] },
        ],
        "tele-bad-2",
      ),
    ).toBe(400);
    expect(await bad([{ type: "choices", heading: "Coming?", options: ["Yes", "Yes"] }], "tele-bad-3")).toBe(
      400,
    );
    expect(await bad([{ type: "button", text: "Map", url: "http://maps.example.test" }], "tele-bad-4")).toBe(
      400,
    );
    expect(await bad([{ type: "button", text: "Map", url: "javascript:alert(1)" }], "tele-bad-5")).toBe(400);
    expect(await bad([{ type: "header", at: "next Friday" }], "tele-bad-6")).toBe(400);
    expect(await bad([{ type: "dance", items: ["x"] }], "tele-bad-7")).toBe(400);
    expect(fakeSent).toHaveLength(before);
  });

  it("posts no page while the bot's page inside Telegram is off, and says how to turn it on", async () => {
    const me = await signUp("Test Tele Page Off");
    const { group } = await link(me);
    const before = fakeSent.length;
    fakeBot.miniApp = false;
    try {
      const refused = await postPage(me.cookie, group.id, "tele-page-off-1");
      expect(refused.status).toBe(409);
      const body = await json<{ error: { message: string; details: { reason: string } } }>(refused);
      expect(body.error.details.reason).toBe("mini_app_off");
      expect(body.error.message).toContain("/api/telegram/app");
      expect(fakeSent).toHaveLength(before);
    } finally {
      fakeBot.miniApp = true;
    }
    // The bot isn't an admin in the group: it couldn't check who opens the page, so none is posted.
    fakeBot.admin = false;
    try {
      const refused = await postPage(me.cookie, group.id, "tele-page-off-1");
      expect(refused.status).toBe(409);
      const body = await json<{ error: { message: string; details: { reason: string } } }>(refused);
      expect(body.error.details.reason).toBe("bot_not_admin");
      expect(body.error.message).toContain("Administrators");
      expect(fakeSent).toHaveLength(before);
    } finally {
      fakeBot.admin = true;
    }
    // Once both are so, the same request goes through.
    expect((await postPage(me.cookie, group.id, "tele-page-off-1")).status).toBe(201);
    // Telegram won't pin (the bot isn't an admin): the post stands and says it isn't pinned.
    fakeNext.refused = false;
    const pins = fakePins.length;
    const { pinned } = await json<{ pinned: boolean }>(
      await postPage(me.cookie, group.id, "tele-page-off-2"),
    );
    expect(pinned).toBe(false);
    expect(fakePins).toHaveLength(pins);
    // Too much, or nothing, to show is refused before anything is posted.
    const sent = fakeSent.length;
    expect((await postPage(me.cookie, group.id, "tele-page-off-3", { sections: [] })).status).toBe(400);
    expect(
      (await postPage(me.cookie, group.id, "tele-page-off-4", { sections: [{ items: [] }] })).status,
    ).toBe(400);
    expect(fakeSent).toHaveLength(sent);
  });

  it("serves the page's document with nothing in it and a policy that runs only its own script", async () => {
    const res = await call(APP);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const csp = res.headers.get("content-security-policy") ?? "";
    const nonce = /script-src 'nonce-([0-9a-f]+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("img-src https:");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain(`<script nonce="${nonce}"`);
    expect(html).not.toContain("innerHTML");
    // A fresh nonce every time.
    expect((await call(APP)).headers.get("content-security-policy")).not.toBe(csp);
  });
});
