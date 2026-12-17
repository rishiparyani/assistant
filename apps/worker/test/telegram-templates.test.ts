// Telegram groups: pages kept as patterns for new ones. Telegram is a stand-in
// (TELEGRAM_FAKE); every name and message here is made up.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, type Chat, link, newChat } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

describe("Telegram groups: patterns for pages", () => {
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
  const paramOf = (l: string) => new URL(l).searchParams.get("startapp")!;
  type Page = { id: string; title: string; link: string };
  type Block = Record<string, unknown> & { type: string };
  type Template = { id: string; name: string; parts: { type: string; heading?: string; tab?: string }[] };
  const post = (cookie: string, groupId: string, key: string, body: Record<string, unknown>) =>
    call(`/api/telegram/groups/${groupId}/pages`, { cookie, body, idempotencyKey: key });
  const read = async (cookie: string, groupId: string, pageId: string) =>
    (
      await json<{ page: { blocks: Block[] } }>(
        await call(`/api/telegram/groups/${groupId}/pages/${pageId}`, { cookie }),
      )
    ).page.blocks;
  const save = (cookie: string, groupId: string, key: string, body: Record<string, unknown>) =>
    call(`/api/telegram/groups/${groupId}/templates`, { method: "PUT", cookie, body, idempotencyKey: key });
  const BLOCKS = [
    {
      type: "header",
      at: "2030-01-31T19:00:00+05:30",
      place: "Test Park",
      image_url: "https://example.com/test-picnic.jpg",
      label: "On",
      labels: ["Maybe", "On"],
      time_open: true,
    },
    { type: "lines", heading: "Plan", items: ["Meet at the gate"] },
    { type: "checklist", heading: "To do", tab: "Jobs", add: true, items: ["Book the hall"] },
    {
      type: "events",
      heading: "Dates",
      add: true,
      titles: ["Practice"],
      items: [{ title: "Practice", at: "2030-01-29T18:00:00+05:30" }],
    },
    { type: "list", heading: "Running order", tab: "Order", rows: [{ id: "a", title: "Welcome" }] },
    {
      type: "own",
      id: "bring",
      heading: "What I'll bring",
      tab: "Bring",
      people: [{ name: "Test Dev", items: ["Only for that day"] }],
    },
  ];

  it("keeps a page as a pattern without its occasion, and makes a new page from it with the group's own lines", async () => {
    const me = await signUp("Test Tele Pattern");
    const { chat, group } = await link(me, newChat("Test Pattern Flat"));
    const home = (
      await json<{ page: Page }>(
        await post(me.cookie, group.id, "tele-pat-home", {
          title: "Test street",
          blocks: [
            { type: "pages" },
            {
              type: "own",
              id: "bring",
              heading: "What I'll bring",
              people: [{ name: "Test Biju", role: "Tea stall", items: ["Two kettles"] }],
            },
          ],
        }),
      )
    ).page;
    // Someone writes theirs on that page.
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    expect(
      (
        await call(`${APP}/own`, {
          body: {
            init_data: await initData(ANU.id, paramOf(home.link), "Test Anu"),
            block: "bring",
            role: "Cakes",
            items: ["A cake tin"],
            seq: 1,
          },
        })
      ).status,
    ).toBe(200);
    const first = (
      await json<{ page: Page }>(
        await post(me.cookie, group.id, "tele-pat-1", { title: "Test picnic", notify: true, blocks: BLOCKS }),
      )
    ).page;

    const kept = await save(me.cookie, group.id, "tele-pat-save", { page_id: first.id, name: "Day out" });
    expect(kept.status).toBe(200);
    const { template, templates } = await json<{ template: Template; templates: Template[] }>(kept);
    expect(templates).toHaveLength(1);
    expect(template.name).toBe("Day out");
    expect(template.parts.map((p) => p.type)).toEqual([
      "header",
      "lines",
      "checklist",
      "events",
      "list",
      "own",
    ]);
    expect(template.parts[2]).toEqual({ type: "checklist", heading: "To do", tab: "Jobs" });
    // The list never holds the pattern's words.
    expect(JSON.stringify(templates)).not.toContain("Meet at the gate");

    // The page it came from changes afterwards: the pattern does not.
    await call(`/api/telegram/groups/${group.id}/pages/${first.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Test picnic", blocks: [{ type: "lines", items: ["All changed"] }] },
      idempotencyKey: "tele-pat-upd",
    });

    const sentBefore = fakeSent.length;
    const body = {
      title: "Test fair",
      template: "day OUT",
      at: "2030-03-02T10:00:00+05:30",
      place: "Test Hall",
    };
    const made = await post(me.cookie, group.id, "tele-pat-2", body);
    expect(made.status).toBe(201);
    // The same request again: the same page, nothing more posted.
    const again = await post(me.cookie, group.id, "tele-pat-2", body);
    const page = (await json<{ page: Page }>(made)).page;
    expect((await json<{ page: Page }>(again)).page.id).toBe(page.id);
    expect(fakeSent.length).toBe(sentBefore + 1);

    const blocks = await read(me.cookie, group.id, page.id);
    expect(blocks.map((b) => b.type)).toEqual(["header", "lines", "checklist", "events", "list", "own"]);
    expect(blocks[0]).toMatchObject({
      at: "2030-03-02T10:00:00+05:30",
      place: "Test Hall",
      label: "Maybe",
      labels: ["Maybe", "On"],
      time_open: true,
    });
    expect(blocks[1]).toMatchObject({ heading: "Plan", items: ["Meet at the gate"] });
    expect(JSON.stringify(blocks[2])).toContain("Book the hall");
    expect(blocks[3]).toMatchObject({ heading: "Dates", items: [] });
    expect(blocks[4]).toMatchObject({ heading: "Running order", rows: [] });
    // People's own lines: what the page that lists the others has now, not the old page's.
    const people = (blocks[5] as unknown as { people: { name: string; role: string; items: string[] }[] })
      .people;
    expect(people.map((p) => [p.name, p.role, p.items.join()])).toEqual([
      ["Test Biju", "Tea stall", "Two kettles"],
      ["Test Anu", "Cakes", "A cake tin"],
    ]);

    // Changed on the new page: the group's own stay as they were.
    expect(
      (
        await call(`${APP}/own`, {
          body: {
            init_data: await initData(ANU.id, paramOf(page.link), "Test Anu"),
            block: "bring",
            role: "Cakes",
            items: ["Just plates this time"],
            seq: 1,
          },
        })
      ).status,
    ).toBe(200);
    const mine = (b: Block[]) =>
      (
        b.find((x) => x.type === "own") as unknown as { people: { name: string; items: string[] }[] }
      ).people.find((p) => p.name === "Test Anu")!.items;
    expect(mine(await read(me.cookie, group.id, page.id))).toEqual(["Just plates this time"]);
    expect(mine(await read(me.cookie, group.id, home.id))).toEqual(["A cake tin"]);
    expect(
      (
        await call(`${APP}/own`, {
          body: {
            init_data: await initData(ANU.id, paramOf(home.link), "Test Anu"),
            block: "bring",
            role: "Cakes",
            items: ["A cake tin", "A knife"],
            seq: 2,
          },
        })
      ).status,
    ).toBe(200);

    // The first request sent once more, after the group's lines and the new page have changed:
    // still that page, nothing more posted.
    const late = await post(me.cookie, group.id, "tele-pat-2", body);
    expect((await json<{ page: Page }>(late)).page.id).toBe(page.id);
    const up = await json<{ pages: Page[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie }),
    );
    expect(up.pages.filter((p) => p.title === "Test fair")).toHaveLength(1);

    // The same name again writes the pattern afresh: still one.
    const afresh = await json<{ template: Template; templates: Template[] }>(
      await save(me.cookie, group.id, "tele-pat-save-2", { page_id: first.id, name: "day out" }),
    );
    expect(afresh.templates).toHaveLength(1);
    expect(afresh.template.id).toBe(template.id);
    expect(afresh.template.parts.map((p) => p.type)).toEqual(["lines"]);
  });

  it("refuses a pattern that isn't there, parts given beside one, and anyone who didn't link the group", async () => {
    const me = await signUp("Test Tele Pattern No");
    const other = await signUp("Test Tele Pattern Other");
    const { chat, group } = await link(me, newChat("Test Pattern No Flat"));
    const first = (
      await json<{ page: Page }>(
        await post(me.cookie, group.id, "tele-patn-1", { title: "Test picnic", blocks: BLOCKS }),
      )
    ).page;
    const { template } = await json<{ template: Template }>(
      await save(me.cookie, group.id, "tele-patn-save", { page_id: first.id, name: "Day out" }),
    );
    const sentBefore = fakeSent.length;
    // A name near it is not guessed: the names there are come back.
    const near = await post(me.cookie, group.id, "tele-patn-2", { title: "Test fair", template: "Day" });
    expect(near.status).toBe(404);
    expect(JSON.stringify(await near.json())).toContain("Day out");
    expect(
      (
        await post(me.cookie, group.id, "tele-patn-3", {
          title: "Test fair",
          template: "Day out",
          blocks: [{ type: "lines", items: ["x"] }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(me.cookie, group.id, "tele-patn-4", {
          title: "Test fair",
          at: "2030-03-02T10:00:00+05:30",
          blocks: [{ type: "lines", items: ["x"] }],
        })
      ).status,
    ).toBe(400);
    // A moment that is no moment is refused like any page's.
    expect(
      (
        await post(me.cookie, group.id, "tele-patn-5", {
          title: "Test fair",
          template: "Day out",
          at: "soon",
        })
      ).status,
    ).toBe(400);
    // Someone else's account: no such group.
    expect((await call(`/api/telegram/groups/${group.id}/templates`, { cookie: other.cookie })).status).toBe(
      404,
    );
    expect(
      (await save(other.cookie, group.id, "tele-patn-o", { page_id: first.id, name: "Mine now" })).status,
    ).toBe(404);
    expect(
      (await post(other.cookie, group.id, "tele-patn-o2", { title: "Test fair", template: "Day out" }))
        .status,
    ).toBe(404);
    // A page that isn't there.
    expect(
      (
        await save(me.cookie, group.id, "tele-patn-6", {
          page_id: "01M9X53PRRYYJTA24WXGPQ1SZZ",
          name: "None",
        })
      ).status,
    ).toBe(404);
    expect(fakeSent.length).toBe(sentBefore);

    // With no moment or place given, the page has none, and no countdown to an old day.
    const bare = (
      await json<{ page: Page }>(
        await post(me.cookie, group.id, "tele-patn-7", { title: "Test bare", template: "Day out" }),
      )
    ).page;
    const head = (await read(me.cookie, group.id, bare.id))[0]!;
    expect(head.at).toBeUndefined();
    expect(head.place).toBeUndefined();
    // Nor the picture of the old day.
    expect(head.image_url).toBeUndefined();

    // Settings given with the request go before the pattern's; one turned off is off.
    const loud = (
      await json<{ page: Page }>(
        await post(me.cookie, group.id, "tele-patn-loud", {
          title: "Test loud",
          notify: true,
          reminders: ["m30"],
          blocks: BLOCKS,
        }),
      )
    ).page;
    await save(me.cookie, group.id, "tele-patn-save-loud", { page_id: loud.id, name: "Loud" });
    const kept = async (id: string) =>
      JSON.parse(
        await runInDurableObject(
          stubOf(chat),
          (_o, state) =>
            state.storage.sql.exec<{ body: string }>(`select body from pages where id = ?`, id).one().body,
        ),
      ) as { notify?: boolean; remind?: boolean; reminders?: string[] };
    const asIs = (
      await json<{ page: Page }>(
        await post(me.cookie, group.id, "tele-patn-9", { title: "Test same", template: "Loud" }),
      )
    ).page;
    expect(await kept(asIs.id)).toMatchObject({ notify: true, reminders: ["m30"] });
    const quiet = (
      await json<{ page: Page }>(
        await post(me.cookie, group.id, "tele-patn-10", {
          title: "Test quiet",
          template: "Loud",
          notify: false,
          remind: false,
        }),
      )
    ).page;
    const q = await kept(quiet.id);
    expect(q.notify).toBeUndefined();
    expect(q.reminders).toBeUndefined();
    expect(q.remind).toBe(false);

    // Taken off the list: pages made from it stay, new ones can't be made.
    const off = await call(`/api/telegram/groups/${group.id}/templates/${template.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-patn-del",
    });
    expect(off.status).toBe(200);
    expect((await json<{ templates: Template[] }>(off)).templates.map((t) => t.name)).toEqual(["Loud"]);
    expect((await read(me.cookie, group.id, bare.id)).length).toBe(6);
    expect(
      (await post(me.cookie, group.id, "tele-patn-8", { title: "Test fair", template: "Day out" })).status,
    ).toBe(404);
    // The request that made a page from it, sent again after it is gone: still that page.
    const replay = await post(me.cookie, group.id, "tele-patn-7", {
      title: "Test bare",
      template: "Day out",
    });
    expect(replay.status).toBe(201);
    expect((await json<{ page: Page }>(replay)).page.id).toBe(bare.id);
  });
});
