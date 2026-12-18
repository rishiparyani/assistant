// Telegram groups: pages opened inside Telegram. Telegram is a stand-in (TELEGRAM_FAKE);
// every name and message here is made up.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeBot,
  fakeLastMessageId,
  fakeEdits,
  fakeMembers,
  fakeMembersDown,
  forgetMembers,
  fakePins,
  fileToken,
  initDataHash,
  readFileToken,
  fakeNext,
  fakeSent,
} from "../src/core/telegram/client.ts";
import { ListRowSchema } from "../src/core/telegram/pages.ts";
import { linesPdf, listPdf } from "../src/core/telegram/page-pdf.ts";
import {
  ANU,
  BIJU,
  type WithButtons,
  forum,
  hook,
  link,
  newChat,
  said,
  tap,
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
    forgetMembers();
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
      { text: "Plates", done: true, by: "Test Anu", at: expect.any(String), reminders: [] },
      { text: "Lemonade", done: false, by: null, at: null, reminders: [] },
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
    forgetMembers();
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
    // A row's steps (decision "Steps on a row"): kept in their order, a part's too, by
    // anyone who may change the list; too many, or one that is not a short line, is refused.
    const stepped = await json<{
      page: {
        blocks: {
          rows: {
            id: string;
            steps?: unknown;
            song_id?: string;
            parts?: { steps?: unknown; song_id?: string }[];
          }[];
        }[];
      };
    }>(
      await edit(await anu(), {
        kind: "set",
        row: {
          id: "a",
          title: "Welcome",
          tag: "7m",
          steps: [{ name: "Start" }, { name: "Start" }, { name: "Close", note: "everyone" }],
          parts: [{ title: "Test part", steps: [{ name: "Hello" }], song_id: "testentry02" }],
          song_id: "testentry01",
        },
      }),
    );
    const rowA = stepped.page.blocks[0]!.rows.find((r) => r.id === "a")!;
    expect(rowA.steps).toEqual([{ name: "Start" }, { name: "Start" }, { name: "Close", note: "everyone" }]);
    expect(rowA.parts![0]!.steps).toEqual([{ name: "Hello" }]);
    // Which entry of the group's shared list a row and a part are (decision "A row knows
    // its entry") is kept; one that is not an id is refused.
    expect(rowA.song_id).toBe("testentry01");
    expect(rowA.parts![0]!.song_id).toBe("testentry02");
    for (const bad of ["short", "has space 1", "x".repeat(41)]) {
      const row = { id: "a", title: "Welcome", song_id: bad };
      expect((await edit(await anu(), { kind: "set", row })).status).toBe(400);
      const part = { id: "a", title: "Welcome", parts: [{ title: "Test part", song_id: bad }] };
      expect((await edit(await anu(), { kind: "set", row: part })).status).toBe(400);
    }
    const step = (steps: unknown) => ({ kind: "set", row: { id: "a", title: "Welcome", tag: "7m", steps } });
    expect((await edit(await biju(), step([{ name: "Start" }]))).status).toBe(404);
    for (const bad of [
      Array.from({ length: 25 }, () => ({ name: "Start" })),
      [{ name: "" }],
      [{ name: "x".repeat(25) }],
      [{ name: "Start - again" }],
      [{ name: "Two\nlines" }],
      [{ name: "Start", note: "y".repeat(41) }],
      [{ name: "Start", html: "<b>" }],
    ])
      expect((await edit(await anu(), step(bad))).status).toBe(400);
    await edit(await anu(), { kind: "set", row: { id: "a", title: "Welcome", tag: "7m" } });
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
    // Someone who left the group gets nothing, guest or not (once the minute a yes is kept for has passed).
    expect((await edit(await biju(), { kind: "move", id: "a", after: null })).status).toBe(200);
    fakeMembers.delete(`${chat.id}:${BIJU.id}`);
    forgetMembers();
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

  type PollOnPage = {
    id: string;
    question: string;
    options: { text: string; people: string[]; mine: boolean }[];
    answered: number;
    waiting: string[];
    waiting_me: boolean;
    link: string | null;
  };
  type Live = {
    page: {
      id: string;
      title: string;
      others: { id: string; title: string; at: string | null }[];
      blocks: {
        type: string;
        tab?: string;
        polls?: PollOnPage[];
        items?: { title: string; poll?: string; answer?: { text: string; n: number; answered: number } }[];
      }[];
    };
  };

  it("shows the polls of the page's topic as they stand, who has not answered, and how many answered a dated thing", async () => {
    const me = await signUp("Test Tele Page Polls");
    const { chat, group } = await link(me, forum("Test Polls Building"));
    await hook(topicNotice(chat, 60, 60, { forum_topic_created: { name: "Meeting" } }));
    await hook(topicNotice(chat, 61, 61, { forum_topic_created: { name: "Garden" } }));
    const topics = await topicsOf(me.cookie, group.id);
    const meeting = topics.find((t) => t.name === "Meeting")!;
    const garden = topics.find((t) => t.name === "Garden")!;
    // Two people have written in the group; a third only ever votes.
    const CHITRA = { id: 603, first_name: "Test Chitra" };
    await hook(said(chat, 70, "Hello", { from: ANU, message_thread_id: 60, is_topic_message: true }));
    await hook(said(chat, 71, "Hi", { from: BIJU }));
    const poll = async (key: string, question: string, topic_id: string) => {
      const made = await call(`/api/telegram/groups/${group.id}/polls`, {
        cookie: me.cookie,
        body: { question, options: ["Coming", "Can't make it"], topic_id },
        idempotencyKey: key,
      });
      expect(made.status).toBe(201);
      return {
        id: (await json<{ message: { id: string } }>(made)).message.id,
        tg: fakeLastMessageId(),
        pollId: `fake-poll-${fakeLastMessageId()}`,
      };
    };
    const first = await poll("tele-pp-1", "Coming on Saturday?", meeting.id);
    const second = await poll("tele-pp-2", "Coming to the practice?", meeting.id);
    const elsewhere = await poll("tele-pp-3", "Water the plants?", garden.id);
    const vote = (pollId: string, who: { id: number; first_name: string }, option_ids: number[]) =>
      hook({ poll_answer: { poll_id: pollId, user: who, option_ids } });
    await vote(first.pollId, ANU, [0]);
    await vote(first.pollId, CHITRA, [1]);
    await vote(elsewhere.pollId, BIJU, [0]);

    const made = await postPage(me.cookie, group.id, "tele-pp-page", {
      sections: undefined,
      topic_id: meeting.id,
      blocks: [
        { type: "header", at: "2030-01-31T19:00:00+05:30", label: "Not confirmed" },
        {
          type: "events",
          heading: "Coming up",
          items: [
            { title: "The day itself", at: "2030-01-31T19:00:00+05:30", poll: first.id },
            {
              title: "Practice",
              at: "2030-01-29T18:00:00+05:30",
              minutes: 90,
              place: "Test Room",
              poll: second.id,
            },
            { title: "Nothing asked", at: "2030-01-30T18:00:00+05:30", poll: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
          ],
        },
        { type: "polls", tab: "Who is coming" },
        { type: "checklist", heading: "To bring", items: ["Plates"], tab: "To do" },
      ],
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: Page }>(made);
    const param = paramOf(page.link);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const seenBy = async (who: { id: number; first_name: string }) =>
      (await json<Live>(await open(await initData(who.id, param, { name: who.first_name })))).page;

    const anu = await seenBy(ANU);
    expect(anu.blocks.map((b) => [b.type, b.tab])).toEqual([
      ["header", undefined],
      ["events", undefined],
      ["polls", "Who is coming"],
      ["checklist", "To do"],
    ]);
    // Only the polls of the page's own topic, newest first.
    const polls = anu.blocks[2]!.polls!;
    expect(polls.map((p) => p.question)).toEqual(["Coming to the practice?", "Coming on Saturday?"]);
    expect(polls[1]).toEqual({
      id: first.id,
      question: "Coming on Saturday?",
      multiple: false,
      pick: false,
      options: [
        { text: "Coming", people: ["Test Anu"], mine: true },
        { text: "Can't make it", people: ["Test Chitra"], mine: false },
      ],
      answered: 2,
      // Biju wrote in the group and has not answered. Telegram's own ids stay inside.
      waiting: ["Test Biju"],
      waiting_me: false,
      link: `https://t.me/c/${String(chat.id).slice(4)}/60/${first.tg}`,
    });
    // Someone who only voted (in another of these polls) is known to be waited for too.
    expect(polls[0]).toMatchObject({ answered: 0, waiting_me: true });
    expect(polls[0]!.waiting.sort()).toEqual(["Test Biju", "Test Chitra"]);
    expect(JSON.stringify(anu)).not.toContain("fake-poll");
    // The dated things in order of time, each with how many answered its poll; the poll's id is not handed on.
    expect(anu.blocks[1]!.items).toEqual([
      {
        title: "Practice",
        at: "2030-01-29T18:00:00+05:30",
        minutes: 90,
        place: "Test Room",
        answer: { text: "Coming", n: 0, answered: 0 },
      },
      { title: "Nothing asked", at: "2030-01-30T18:00:00+05:30" },
      {
        title: "The day itself",
        at: "2030-01-31T19:00:00+05:30",
        answer: { text: "Coming", n: 1, answered: 2 },
      },
    ]);

    // Each person sees their own answer as theirs, and a vote taken back is no answer.
    const biju = await seenBy(BIJU);
    expect(biju.blocks[2]!.polls![1]).toMatchObject({ waiting_me: true, waiting: [] });
    expect(biju.blocks[2]!.polls![1]!.options.map((o) => o.mine)).toEqual([false, false]);
    await vote(first.pollId, ANU, []);
    await vote(first.pollId, BIJU, [0]);
    const later = (await seenBy(ANU)).blocks[2]!.polls![1]!;
    expect(later).toMatchObject({ answered: 2, waiting_me: true, waiting: [] });
    expect(later.options[0]).toEqual({ text: "Coming", people: ["Test Biju"], mine: false });

    // The person who linked the group reads the same through their own tools.
    const read = await json<Live>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect(read.page.blocks[2]!.polls!.map((p) => p.answered)).toEqual([0, 2]);

    // A page takes one polls block, five tabs, and dated things with a real moment.
    const refused = async (key: string, blocks: unknown[]) =>
      (await postPage(me.cookie, group.id, key, { sections: undefined, blocks })).status;
    expect(await refused("tele-pp-bad-1", [{ type: "polls" }, { type: "polls", tab: "Again" }])).toBe(400);
    expect(
      await refused(
        "tele-pp-bad-2",
        ["A", "B", "C", "D", "E", "F"].map((tab) => ({ type: "lines", items: ["Test"], tab })),
      ),
    ).toBe(400);
    expect(
      await refused("tele-pp-bad-3", [
        { type: "events", heading: "Soon", items: [{ title: "Test", at: "soon" }] },
      ]),
    ).toBe(400);
  });

  it("answers the choices under a post from the page: one answer, the same in the chat and on the page", async () => {
    const me = await signUp("Test Tele Page Picks");
    const { chat, group } = await link(me, forum("Test Picks Building"));
    await hook(topicNotice(chat, 60, 60, { forum_topic_created: { name: "Meeting" } }));
    await hook(topicNotice(chat, 61, 61, { forum_topic_created: { name: "Garden" } }));
    const topics = await topicsOf(me.cookie, group.id);
    const meeting = topics.find((t) => t.name === "Meeting")!;
    const garden = topics.find((t) => t.name === "Garden")!;
    const post = async (key: string, text: string, topic_id: string) => {
      const made = await call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: {
          text,
          topic_id,
          buttons: [
            { text: "Notice", url: "https://example.com/notice" },
            { text: "Coming" },
            { text: "Not coming" },
          ],
        },
        idempotencyKey: key,
      });
      expect(made.status).toBe(201);
      return { id: (await json<{ message: { id: string } }>(made)).message.id, tg: fakeLastMessageId() };
    };
    const asked = await post(
      "tele-pk-1",
      "Meeting on Saturday, 10 am\nIn the hall. Bring a mug.",
      meeting.id,
    );
    const elsewhere = await post("tele-pk-2", "Watering on Sunday", garden.id);
    const made = await postPage(me.cookie, group.id, "tele-pk-page", {
      sections: undefined,
      topic_id: meeting.id,
      blocks: [
        { type: "header" },
        {
          type: "events",
          heading: "Coming up",
          items: [{ title: "The day", at: "2030-01-31T19:00:00+05:30", poll: asked.id }],
        },
        { type: "polls" },
      ],
    });
    const { page } = await json<{ page: Page }>(made);
    const param = paramOf(page.link);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const init = (who: { id: number; first_name: string }) =>
      initData(who.id, param, { name: who.first_name });
    const seenBy = async (who: { id: number; first_name: string }) =>
      (await json<Live>(await open(await init(who)))).page;
    let n = 0;
    const pick = async (
      who: { id: number; first_name: string },
      message: string,
      choice: number | null,
      seq = ++n,
    ) => call(`${APP}/pick`, { body: { init_data: await init(who), message, choice, seq } });
    const stands = async (who = ANU) =>
      (await seenBy(who)).blocks[2]!.polls![0]!.options.map((o) => [o.text, o.people, o.mine]);

    // The page shows the post's choices (not its link, and not the page's own post), asked by its first line.
    const first = (await seenBy(ANU)).blocks[2]!.polls!;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      id: asked.id,
      question: "Meeting on Saturday, 10 am",
      pick: true,
      multiple: false,
      answered: 0,
      waiting_me: true,
    });

    // A tap in the chat shows on the page; an answer on the page shows in the chat, numbers and all.
    await tap(chat, asked.tg, BIJU, "c:2");
    expect(await stands()).toEqual([
      ["Coming", [], false],
      ["Not coming", ["Test Biju"], false],
    ]);
    const done = await pick(ANU, asked.id, 0);
    expect(done.status).toBe(200);
    expect((await json<Live>(done)).page.blocks[2]!.polls![0]).toMatchObject({
      answered: 2,
      waiting_me: false,
    });
    expect(await stands()).toEqual([
      ["Coming", ["Test Anu"], true],
      ["Not coming", ["Test Biju"], false],
    ]);
    const inChat = async () => (await lastFromId(asked.id)).choices!.map((c) => c.people);
    const lastFromId = async (id: string) =>
      (
        await json<{ messages: WithButtons[] }>(
          await call(`/api/telegram/groups/${group.id}/messages`, { cookie: me.cookie }),
        )
      ).messages.find((m) => m.id === id)!;
    expect(await inChat()).toEqual([["Test Anu"], ["Test Biju"]]);
    await vi.waitFor(() =>
      expect(fakeEdits.at(-1)).toMatchObject({
        messageId: asked.tg,
        keyboard: [
          [
            { text: "Coming · 1", callback_data: "c:1" },
            { text: "Not coming · 1", callback_data: "c:2" },
          ],
          [{ text: "Notice", url: "https://example.com/notice" }],
        ],
      }),
    );
    // The dated thing that names the post counts the same answers.
    expect((await seenBy(BIJU)).blocks[1]!.items![0]!.answer).toEqual({ text: "Coming", n: 1, answered: 2 });

    // The same answer again changes nothing (a page says what it wants; it is not a second tap).
    await pick(ANU, asked.id, 0);
    expect(await inChat()).toEqual([["Test Anu"], ["Test Biju"]]);
    // Changed in the chat after answering on the page: the chat's tap moves the same answer.
    await tap(chat, asked.tg, ANU, "c:2");
    expect(await stands()).toEqual([
      ["Coming", [], false],
      ["Not coming", ["Test Biju", "Test Anu"], true],
    ]);
    // And back on the page; then taken back there.
    await pick(ANU, asked.id, 0);
    expect(await inChat()).toEqual([["Test Anu"], ["Test Biju"]]);
    const before = n;
    await pick(ANU, asked.id, null);
    expect(await inChat()).toEqual([[], ["Test Biju"]]);
    // A change that arrives late (an older number) or twice changes nothing.
    expect((await pick(ANU, asked.id, 1, before)).status).toBe(200);
    expect((await pick(ANU, asked.id, 1, n)).status).toBe(200);
    expect(await inChat()).toEqual([[], ["Test Biju"]]);
    // A tap from the chat that Telegram delivers again is still counted once.
    await tap(chat, asked.tg, ANU, "c:1", "tap-pk-again");
    await pick(ANU, asked.id, 1);
    await tap(chat, asked.tg, ANU, "c:1", "tap-pk-again");
    expect(await inChat()).toEqual([[], ["Test Biju", "Test Anu"]]);

    // Only what the page shows: not a post of another topic, a choice that is not there, the link, or nothing.
    expect((await pick(ANU, elsewhere.id, 0)).status).toBe(404);
    expect((await pick(ANU, asked.id, 2)).status).toBe(404);
    expect((await pick(ANU, "01ARZ3NDEKTSV4RRFFQ69G5FAV", 0)).status).toBe(404);
    expect((await pick(ANU, asked.id, 0.5 as number)).status).toBe(404);
    // Only people in the group, and only with Telegram's proof.
    const CHITRA = { id: 603, first_name: "Test Chitra" };
    expect((await pick(CHITRA, asked.id, 0)).status).toBe(404);
    expect(
      (
        await call(`${APP}/pick`, {
          body: {
            init_data: await initData(ANU.id, param, { tamper: true }),
            message: asked.id,
            choice: 0,
            seq: 999,
          },
        })
      ).status,
    ).toBe(404);
    expect(await inChat()).toEqual([[], ["Test Biju", "Test Anu"]]);
  });

  it("takes Telegram's yes that someone is in the group as true for a minute, and never its silence as a no", async () => {
    const me = await signUp("Test Tele Page Minute");
    const { chat, group } = await link(me);
    const made = await postPage(me.cookie, group.id, "tele-min-page", {
      sections: undefined,
      blocks: [{ type: "checklist", heading: "To bring", items: ["Plates", "Cups"] }],
    });
    const param = paramOf((await json<{ page: Page }>(made)).page.link);
    let n = 0;
    const tick = async (who: { id: number }, item: string) =>
      call(`${APP}/mark`, {
        body: { init_data: await initData(who.id, param), block: "To bring", item, on: true, seq: ++n },
      });
    forgetMembers();
    // Telegram can't be asked and nothing is remembered: not a no, and nothing is shown on a guess.
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembersDown.on = true;
    try {
      expect((await tick(ANU, "Plates")).status).toBe(503);
      fakeMembersDown.on = false;
      expect((await tick(ANU, "Plates")).status).toBe(200);
      // Within the minute, a tick saves though Telegram has stopped answering.
      fakeMembersDown.on = true;
      const second = await tick(ANU, "Cups");
      expect(second.status).toBe(200);
      const items = (await json<{ page: { blocks: { items: { done: boolean }[] }[] } }>(second)).page
        .blocks[0]!.items;
      expect(items.map((i) => i.done)).toEqual([true, true]);
      // Someone never seen in the group gets no such benefit.
      expect((await tick(BIJU, "Cups")).status).toBe(503);
    } finally {
      fakeMembersDown.on = false;
    }
    // Only a yes is remembered: a no is asked again, and a yes holds for the minute after they left.
    expect((await tick(BIJU, "Cups")).status).toBe(404);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    expect((await tick(BIJU, "Cups")).status).toBe(200);
    fakeMembers.delete(`${chat.id}:${BIJU.id}`);
    expect((await tick(BIJU, "Cups")).status).toBe(200);
    // The minute over, they are out.
    forgetMembers();
    expect((await tick(BIJU, "Cups")).status).toBe(404);
    // A page taken down is gone at once, minute or no minute.
    expect((await tick(ANU, "Cups")).status).toBe(200);
    const page = (
      await json<{ pages: Page[] }>(
        await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
      )
    ).pages[0]!;
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-min-del",
    });
    expect((await tick(ANU, "Cups")).status).toBe(404);
  });

  it("moves between the pages of one group, and never to another group's", async () => {
    const me = await signUp("Test Tele Page Moves");
    const { chat, group } = await link(me, newChat("Test Moves Flat"));
    const other = await link(me, newChat("Test Other Flat"));
    const post = async (groupId: string, key: string, title: string, at?: string) =>
      (
        await json<{ page: Page }>(
          await postPage(me.cookie, groupId, key, {
            title,
            sections: undefined,
            blocks: [
              ...(at ? [{ type: "header", at }] : []),
              { type: "checklist", heading: "To bring", items: ["Plates"] },
            ],
          }),
        )
      ).page;
    const one = await post(group.id, "tele-moves-1", "Test first", "2030-01-31T19:00:00+05:30");
    const two = await post(group.id, "tele-moves-2", "Test second");
    const theirs = await post(other.group.id, "tele-moves-3", "Test elsewhere");
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${other.chat.id}:${ANU.id}`);
    const init = () => initData(ANU.id, paramOf(one.link), { name: "Test Anu" });
    const at = async (page?: unknown) => call(`${APP}/page`, { body: { init_data: await init(), page } });

    const first = await json<Live>(await at());
    expect(first.page).toMatchObject({ id: one.id, title: "Test first" });
    expect(first.page.others).toEqual([{ id: two.id, title: "Test second", at: null }]);
    const second = await json<Live>(await at(two.id));
    expect(second.page).toMatchObject({ id: two.id, title: "Test second" });
    expect(second.page.others).toEqual([
      { id: one.id, title: "Test first", at: "2030-01-31T19:00:00+05:30" },
    ]);
    // A page of another group they are in, too: the link they opened is for this group only.
    expect((await at(theirs.id)).status).toBe(404);
    expect((await at("../" + two.id)).status).toBe(404);
    expect((await at(7)).status).toBe(404);

    // A tick made on the page moved to lands there, not on the page the link names.
    const ticked = await call(`${APP}/mark`, {
      body: { init_data: await init(), page: two.id, block: "To bring", item: "Plates", on: true, seq: 5 },
    });
    expect(ticked.status).toBe(200);
    const done = async (page?: string) =>
      (await json<Seen>(await at(page))).page.blocks.find((b) => b.type === "checklist")!.items![0]!.done;
    expect(await done(two.id)).toBe(true);
    expect(await done()).toBe(false);
    // A page taken down is no longer among the others, nor opened by its id.
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${two.id}`, {
          method: "DELETE",
          cookie: me.cookie,
        })
      ).status,
    ).toBe(200);
    expect((await json<Live>(await at())).page.others).toEqual([]);
    expect((await at(two.id)).status).toBe(404);
  });

  it("says on the page that lists the others what waits on the ones to come, and gives every other page the way back to it", async () => {
    const me = await signUp("Test Tele Page Needs");
    const { chat, group } = await link(me, newChat("Test Needs Flat"));
    const post = async (key: string, title: string, blocks: Record<string, unknown>[]) =>
      (
        await json<{ page: Page }>(
          await postPage(me.cookie, group.id, key, { title, sections: undefined, blocks }),
        )
      ).page;
    const home = await post("tele-needs-home", "Test street", [{ type: "pages", next: true }]);
    const soon = await post("tele-needs-1", "Test picnic", [
      { type: "header", at: "2030-01-31T19:00:00+05:30" },
      { type: "checklist", heading: "To bring", items: ["Plates", "Lemonade"] },
    ]);
    const gone = await post("tele-needs-2", "Test clean-up", [
      { type: "header", at: "2020-01-31T19:00:00+05:30" },
      { type: "checklist", heading: "To bring", items: ["Gloves"] },
    ]);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    type Shown = { page: { home?: unknown; blocks: { type: string; pages?: Record<string, unknown>[] }[] } };
    const see = async (p: Page, page?: string) =>
      (
        await json<Shown>(
          await call(`${APP}/page`, {
            body: { init_data: await initData(ANU.id, paramOf(p.link), { name: "Test Anu" }), page },
          }),
        )
      ).page;
    const listed = async () => (await see(home)).blocks.find((b) => b.type === "pages")!.pages!;
    // Two things to do on the one to come; the one gone by says nothing.
    expect(await listed()).toEqual([
      { id: gone.id, title: "Test clean-up", at: "2020-01-31T19:00:00+05:30" },
      {
        id: soon.id,
        title: "Test picnic",
        at: "2030-01-31T19:00:00+05:30",
        needs: { todo: 2, ask: 0, waiting: 0 },
      },
    ]);
    // One ticked there: one left, the next time the list is looked at; both ticked: nothing waits.
    const tick = async (item: string, seq: number) =>
      call(`${APP}/mark`, {
        body: {
          init_data: await initData(ANU.id, paramOf(soon.link), { name: "Test Anu" }),
          block: "To bring",
          item,
          on: true,
          seq,
        },
      });
    expect((await tick("Plates", 1)).status).toBe(200);
    expect((await listed())[1]).toMatchObject({ needs: { todo: 1, ask: 0, waiting: 0 } });
    expect((await tick("Lemonade", 2)).status).toBe(200);
    expect((await listed())[1]).not.toHaveProperty("needs");
    // Every other page knows the way back; the page that lists them has none to itself.
    expect((await see(soon)).home).toEqual({ id: home.id, title: "Test street" });
    expect((await see(home)).home).toBeUndefined();
    // A second page that lists the others, with a day of its own to come: each lists the
    // other without reading it for what waits (they would read each other without end).
    const twin = await post("tele-needs-twin", "Test lane", [
      { type: "header", at: "2030-02-01T19:00:00+05:30" },
      { type: "pages", next: true },
    ]);
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${home.id}`, {
          method: "PUT",
          cookie: me.cookie,
          body: {
            title: "Test street",
            blocks: [
              { type: "header", at: "2030-02-02T19:00:00+05:30" },
              { type: "pages", next: true },
            ],
          },
          idempotencyKey: "tele-needs-home-dated",
        })
      ).status,
    ).toBe(200);
    expect((await listed()).map((p) => p.title)).toContain("Test lane");
    expect((await see(twin)).blocks.find((b) => b.type === "pages")!.pages!.map((p) => p.title)).toContain(
      "Test picnic",
    );
    await call(`/api/telegram/groups/${group.id}/pages/${twin.id}`, { method: "DELETE", cookie: me.cookie });
    // That page taken down: no way back is offered to it.
    await call(`/api/telegram/groups/${group.id}/pages/${home.id}`, { method: "DELETE", cookie: me.cookie });
    expect((await see(soon)).home).toBeUndefined();
  });

  it("lists the group's other pages on a page that asks for it, as their tops read now, and offers that page first", async () => {
    const me = await signUp("Test Tele Page Lists");
    const { chat, group } = await link(me, newChat("Test Lists Flat"));
    const post = async (key: string, title: string, blocks: Record<string, unknown>[]) =>
      (
        await json<{ page: Page }>(
          await postPage(me.cookie, group.id, key, { title, sections: undefined, blocks }),
        )
      ).page;
    const home = await post("tele-lists-home", "Test street", [
      { type: "lines", items: ["Who we are"] },
      { type: "pages", heading: "Coming up" },
    ]);
    const one = await post("tele-lists-1", "Test picnic", [
      {
        type: "header",
        at: "2030-01-31T19:00:00+05:30",
        place: "Test Park",
        label: "Maybe",
        labels: ["Maybe", "On"],
      },
    ]);
    const two = await post("tele-lists-2", "Test clean-up", [{ type: "lines", items: ["Bring gloves"] }]);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const init = () => initData(ANU.id, paramOf(home.link), { name: "Test Anu" });
    const listed = async () =>
      (
        (await json<Seen>(await call(`${APP}/page`, { body: { init_data: await init() } }))).page.blocks.find(
          (b) => b.type === "pages",
        ) as unknown as { heading: string; pages: Record<string, unknown>[] }
      ).pages;
    expect(await listed()).toEqual([
      { id: two.id, title: "Test clean-up", at: null },
      {
        id: one.id,
        title: "Test picnic",
        at: "2030-01-31T19:00:00+05:30",
        place: "Test Park",
        label: "Maybe",
      },
    ]);
    // Its label changed from that page: the list reads so the next time it is looked at.
    expect(
      (
        await call(`${APP}/mark`, {
          body: { init_data: await init(), page: one.id, block: "#label", item: "On", on: true, seq: 3 },
        })
      ).status,
    ).toBe(200);
    expect((await listed())[1]).toMatchObject({ label: "On" });
    // Taken down: gone from the list.
    await call(`/api/telegram/groups/${group.id}/pages/${two.id}`, { method: "DELETE", cookie: me.cookie });
    expect((await listed()).map((p) => p.title)).toEqual(["Test picnic"]);
    // Two such lists on one page are refused.
    expect(
      (
        await postPage(me.cookie, group.id, "tele-lists-bad", {
          title: "Test twice",
          sections: undefined,
          blocks: [{ type: "pages" }, { type: "pages", heading: "Again" }],
        })
      ).status,
    ).toBe(400);
    // "/app" where nothing is up in that part of the chat: the page that lists the others first.
    await post("tele-lists-3", "Test later", [{ type: "lines", items: ["x"] }]);
    await hook(said(chat, 700, "/app", { from: ANU }));
    expect(
      fakeSent
        .at(-1)!
        .keyboard?.flat()
        .map((k) => k.text),
    ).toEqual(["Test street", "Test later", "Test picnic"]);
  });

  it("lists every other page however many there are, and offers each part of the chat its own page of that kind", async () => {
    const me = await signUp("Test Tele Page Lists Many");
    const { chat, group } = await link(me, newChat("Test Lists Many"));
    await hook(topicNotice(chat, 60, 60, { forum_topic_created: { name: "Street" } }));
    await hook(topicNotice(chat, 61, 61, { forum_topic_created: { name: "Garden" } }));
    const topics = await topicsOf(me.cookie, group.id);
    const street = topics.find((t) => t.name === "Street")!;
    const garden = topics.find((t) => t.name === "Garden")!;
    const post = async (n: number, title: string, blocks: Record<string, unknown>[], topic_id?: string) =>
      (
        await json<{ page: Page }>(
          await postPage(me.cookie, group.id, `tele-many-${n}`, {
            title,
            sections: undefined,
            blocks,
            ...(topic_id ? { topic_id } : {}),
          }),
        )
      ).page;
    const home = await post(0, "Test street", [{ type: "pages" }], street.id);
    await post(1, "Test garden", [{ type: "pages" }], garden.id);
    // The oldest of many is the one that comes soonest: it is still listed.
    await post(2, "Test first", [{ type: "header", at: "2030-01-05T10:00:00+05:30" }], street.id);
    for (let n = 3; n < 36; n++) await post(n, `Test day ${n}`, [{ type: "lines", items: ["x"] }], street.id);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const seen = await json<Seen>(
      await call(`${APP}/page`, {
        body: { init_data: await initData(ANU.id, paramOf(home.link), { name: "Test Anu" }) },
      }),
    );
    const listed = (
      seen.page.blocks.find((b) => b.type === "pages") as unknown as { pages: { title: string }[] }
    ).pages.map((p) => p.title);
    expect(listed).toHaveLength(35);
    expect(listed).toContain("Test first");
    // "/app" in a part of the chat with many newer pages and another part's page of the kind newer still.
    await hook(said(chat, 700, "/app", { from: ANU, message_thread_id: 60, is_topic_message: true }));
    const offered = fakeSent
      .at(-1)!
      .keyboard?.flat()
      .map((k) => k.text);
    expect(offered).toHaveLength(6);
    expect(offered![0]).toBe("Test street");
    expect(offered).not.toContain("Test garden");
  });

  it("a sheet holds the lines of the view it is asked from, as the page shows the views", async () => {
    const me = await signUp("Test Tele Page Lines Views");
    const { chat, group } = await link(me);
    const { page } = await json<{ page: Page }>(
      await postPage(me.cookie, group.id, "tele-lines-views-1", {
        title: "Test fair",
        sections: undefined,
        blocks: [
          { type: "lines", heading: "Plan", items: ["Test plan words"] },
          { type: "lines", heading: "Bring", pdf: true, items: ["Test rug"] },
          { type: "lines", items: ["Test flask"] },
          { type: "lines", heading: "Stall", tab: "Needs", pdf: true, items: ["Test tables"] },
          { type: "lines", items: ["Test chairs"] },
        ],
      }),
    );
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const sheet = async (block: string) => {
      const made = await call(`${APP}/pdf`, {
        body: { init_data: await initData(ANU.id, paramOf(page.link), { name: "Test Anu" }), block },
      });
      if (made.status !== 200) return null;
      const file = await call(new URL((await json<{ url: string }>(made)).url).pathname);
      return String.fromCharCode(...new Uint8Array(await file.arrayBuffer()));
    };
    // A part with no tab is a view by its heading, with the heading-less part after it.
    const bring = await sheet("#lines:Bring");
    expect(bring).toContain("(Test rug)");
    expect(bring).toContain("(Test flask)");
    expect(bring).not.toContain("Test plan words");
    expect(bring).not.toContain("Test tables");
    // A heading-less part after a tab's goes with that tab.
    const needs = await sheet("#lines:Needs");
    expect(needs).toContain("(Test tables)");
    expect(needs).toContain("(Test chairs)");
    expect(needs).not.toContain("Test rug");
    // A view where no part says so has no sheet.
    expect(await sheet("#lines:Plan")).toBeNull();
    // A page app from before: the parts with no tab together, as it showed them.
    const old = await sheet("#lines:");
    expect(old).toContain("(Test rug)");
    expect(old).toContain("(Test plan words)");
    expect(old).not.toContain("Test tables");
  });

  it("makes a view's plain lines into a sheet when one of them says so, every word of them", async () => {
    const me = await signUp("Test Tele Page Lines Sheet");
    const { chat, group } = await link(me);
    const long = `Test power: ${"two sockets near the table and a long lead ".repeat(6)}end`;
    const { page } = await json<{ page: Page }>(
      await postPage(me.cookie, group.id, "tele-lines-sheet-1", {
        title: "Test fair",
        sections: undefined,
        blocks: [
          { type: "header", place: "Test Hall" },
          { type: "lines", heading: "Plan", items: ["Not for the sheet"] },
          { type: "lines", heading: "Stall", tab: "Needs", pdf: true, items: ["Tables: 2 (café ♭)", long] },
          {
            type: "lines",
            heading: "Helpers",
            tab: "Needs",
            items: Array.from({ length: 58 }, (_, i) => `Test helper ${i + 1}`),
          },
          { type: "lines", heading: "Elsewhere", tab: "Other", items: ["Another view"] },
        ],
      }),
    );
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const init = () => initData(ANU.id, paramOf(page.link), { name: "Test Anu" });
    const ask = async (block: unknown) => call(`${APP}/pdf`, { body: { init_data: await init(), block } });
    // Only a view where a block says so: not the first view, not another tab, not a made-up one.
    expect((await ask("#lines:")).status).toBe(404);
    expect((await ask("#lines:Other")).status).toBe(404);
    expect((await ask("#lines:Nowhere")).status).toBe(404);
    const made = await ask("#lines:Needs");
    expect(made.status).toBe(200);
    const { url, name } = await json<{ url: string; name: string }>(made);
    expect(name).toBe("Test fair.pdf");
    const file = await call(new URL(url).pathname);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    const text = String.fromCharCode(...new Uint8Array(await file.arrayBuffer()));
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("(Test fair)");
    expect(text).toContain("(STALL)");
    expect(text).toContain("(HELPERS)");
    // A name before a colon is set apart; signs the faces lack are written plainly.
    expect(text).toContain("(Tables:)");
    expect(text).toContain("(2 \\(caf\xe9 b\\))");
    // Every word is there: a long line is broken, never cut, and the sheet runs to a second page.
    expect(text).not.toContain("...");
    expect(text.match(/long lead/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
    expect(text).toContain("end)");
    expect(text).toContain("(Test helper 58)");
    expect(text).toContain("/Count 2");
    expect(text).not.toContain("Not for the sheet");
    expect(text).not.toContain("Another view");
    // No line runs past the sheet's right edge (by the faces' own widths, roughly 5.3 a letter at this size).
    for (const m of text.matchAll(/\/F1 11\.00 Tf [\d.]+ g ([\d.]+) [\d.]+ Td \((.*)\) Tj/g))
      expect(Number(m[1]) + m[2]!.length * 4.2).toBeLessThan(560);
    const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    // A title that takes three lines: what is under it starts below its last line.
    const tall = String.fromCharCode(
      ...linesPdf("WWWWWWWW MMMMMMMM ".repeat(5).trim(), "Test group", [{ items: ["First line"] }]),
    );
    const down = (t: string) => 841.89 - Number(new RegExp(`([\\d.]+) Td \\(${t}`).exec(tall)![1]);
    const titles = [...tall.matchAll(/\/F2 18\.00 Tf [\d.]+ g [\d.]+ ([\d.]+) Td/g)].map(
      (m) => 841.89 - Number(m[1]),
    );
    expect(titles.length).toBe(3);
    expect(down("Test group")).toBeGreaterThan(titles[2]! + 8);
    expect(down("First line")).toBeGreaterThan(down("Test group") + 12);

    fakeMembers.delete(`${chat.id}:${ANU.id}`);
    forgetMembers();
  });

  it("makes a list into a sheet to print, through a link that works for a few minutes and only for someone in the group", async () => {
    const me = await signUp("Test Tele Page Sheet");
    const { chat, group } = await link(me);
    const rows = [
      { id: "a", title: "Test soup (with café ♭ notes)", tag: "10m" },
      { id: "p", divider: "Pause" },
      {
        id: "b",
        title: "Test mains",
        parts: [
          { title: "Test rice", tag: "20m" },
          { title: "Test dal", tag: "30m" },
        ],
      },
      { id: "c", title: "Test extra", tag: "5m", spare: true },
    ];
    const { page } = await json<{ page: Page }>(
      await postPage(me.cookie, group.id, "tele-sheet-1", {
        title: "Test dinner",
        sections: undefined,
        blocks: [{ type: "list", heading: "Order", spare_heading: "Backup", rows }],
      }),
    );
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const init = () => initData(ANU.id, paramOf(page.link), { name: "Test Anu" });
    const ask = async (block: unknown) => call(`${APP}/pdf`, { body: { init_data: await init(), block } });
    expect((await ask("No such list")).status).toBe(404);
    expect((await call(`${APP}/pdf`, { body: { init_data: "nonsense", block: "Order" } })).status).toBe(404);
    const made = await ask("Order");
    expect(made.status).toBe(200);
    const { url, name } = await json<{ url: string; name: string }>(made);
    expect(name).toBe("Test dinner.pdf");
    const path = new URL(url).pathname;
    expect(path.startsWith(`${APP}/file/`)).toBe(true);

    const file = await call(path);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = String.fromCharCode(...bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("(Test dinner)");
    // Signs the sheet's faces lack are written plainly; brackets are kept as text.
    expect(text).toContain("(Test soup \\(with caf\xe9 b notes\\))");
    expect(text).toContain("(BACKUP)");
    expect(text).toContain("(B1)");
    // The table of where each part of the file starts points at those parts.
    const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]));
    expect(offsets.length).toBeGreaterThan(6);
    offsets.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));

    // A link changed by hand, one past its time, and one used after its person left the group: all the same "no".
    expect((await call(path.slice(0, -1) + (path.endsWith("0") ? "1" : "0"))).status).toBe(404);
    expect((await call(`${APP}/file/nonsense`)).status).toBe(404);
    const token = (await fileToken(
      { TELEGRAM_FAKE: "1" },
      { key: "1", page: "p", block: "b", who: "9" },
      1_000_000,
    ))!;
    expect(await readFileToken({ TELEGRAM_FAKE: "1" }, token, 1_000_000 + 299_000)).toEqual({
      key: "1",
      page: "p",
      block: "b",
      who: "9",
    });
    expect(await readFileToken({ TELEGRAM_FAKE: "1" }, token, 1_000_000 + 301_000)).toBeNull();
    fakeMembers.delete(`${chat.id}:${ANU.id}`);
    forgetMembers();
    expect((await call(path)).status).toBe(404);

    // Many rows go over several sheets rather than off the page.
    const long = listPdf("Test long", "", {
      rows: Array.from({ length: 150 }, (_, i) => ({ id: `r${i}`, title: `Test row ${i}` })),
    });
    expect(String.fromCharCode(...long.slice(0, 2000))).toMatch(/\/Count [2-9]/);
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
    // Its letters come from this app and nowhere else, and never change under a name.
    expect(csp).toContain("font-src 'self'");
    expect(csp).not.toContain("fonts.g");
    for (const name of ["display", "text", "mono"]) {
      const font = await call(`${APP}/font/${name}.woff2`);
      expect(font.status).toBe(200);
      expect(font.headers.get("content-type")).toBe("font/woff2");
      expect(font.headers.get("cache-control")).toContain("immutable");
      expect(new TextDecoder().decode((await font.arrayBuffer()).slice(0, 4))).toBe("wOF2");
    }
    expect((await call(`${APP}/font/other.woff2`)).status).toBe(404);
    expect(csp).toContain("img-src 'self' https:");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain(`<script nonce="${nonce}"`);
    expect(html).not.toContain("innerHTML");
    for (const name of ["display", "text", "mono"]) expect(html).toContain(`/font/${name}.woff2`);
    // A fresh nonce every time.
    expect((await call(APP)).headers.get("content-security-policy")).not.toBe(csp);
  });
});
