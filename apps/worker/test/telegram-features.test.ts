// One list of what a group's pages can do (decision of that name): "/help" in the group and the
// operation an assistant reads both come from it, and tell only what the pages there have.
// Fake data only.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakePhotoDown, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";
import { FEATURES, featuresOf, tipsOf } from "../src/core/telegram/features.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
import { readPageParam } from "../src/core/telegram/telegram-object.ts";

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

describe("what the pages can do: the list", () => {
  it("tells a thing only where a page has its part, with the view it is on", () => {
    expect(new Set(FEATURES.map((f) => f.id)).size).toBe(FEATURES.length);
    for (const f of FEATURES) {
      expect(f.name.length).toBeLessThanOrEqual(40);
      expect(f.how.length).toBeLessThanOrEqual(220);
    }
    expect(featuresOf([])).toEqual([]);
    expect(
      featuresOf([{ id: "P1", title: "Test notes", blocks: [{ type: "lines", items: ["x"] }] }]),
    ).toEqual([]);
    const seen = featuresOf([
      {
        id: "P2",
        title: "Test fair",
        blocks: [
          { type: "header", place: "Test Hall" },
          { type: "checklist", heading: "To do", items: ["Test tent"], tab: "Do" },
          { type: "money", heading: "Test money", tab: "Money" },
          { type: "checklist", heading: "More", items: [], add: true, tab: "Money" },
        ],
      },
      {
        id: "P1",
        title: "Test walk",
        blocks: [{ type: "checklist", heading: "To do", items: [], tab: "Only" }],
      },
    ]);
    expect(seen.map((f) => f.id)).toEqual(["place", "todo", "todo_add", "money", "pay"]);
    const by = Object.fromEntries(seen.map((f) => [f.id, f.pages]));
    expect(by.place).toEqual([{ id: "P2", title: "Test fair", tab: 0, view: "" }]);
    expect(by.todo).toEqual([
      { id: "P2", title: "Test fair", tab: 1, view: "Do" },
      { id: "P1", title: "Test walk", tab: 1, view: "Only" },
    ]);
    expect(by.todo_add).toEqual([{ id: "P2", title: "Test fair", tab: 2, view: "Money" }]);
    expect(by.money).toEqual([{ id: "P2", title: "Test fair", tab: 2, view: "Money" }]);
  });

  it("names the view of a part that has only a heading, as the page's own tiles count them", () => {
    // (The owner, 2026-12-18: "Show me" opened the top of the page, not the question.)
    const seen = featuresOf([
      {
        id: "P3",
        title: "Test picnic",
        blocks: [
          { type: "header", place: "Test Park" },
          { type: "lines", heading: "Plan", items: ["x"] },
          { type: "lines", items: ["goes with the plan"] },
          { type: "checklist", heading: "To do", items: ["Test rug"] },
          { type: "money", heading: "Test money", tab: "Money" },
        ],
      },
      // No view is named anywhere on it: the page is one sheet, and there is nothing to name.
      { id: "P4", title: "Test stroll", blocks: [{ type: "checklist", heading: "To do", items: ["x"] }] },
    ]);
    const by = Object.fromEntries(seen.map((f) => [f.id, f.pages]));
    expect(by.todo).toEqual([
      { id: "P3", title: "Test picnic", tab: 2, view: "To do" },
      { id: "P4", title: "Test stroll", tab: 0, view: "" },
    ]);
    expect(by.money).toEqual([{ id: "P3", title: "Test picnic", tab: 3, view: "Money" }]);
  });

  it("lets a link name a view of the page, and nothing else after the page's id", () => {
    const id = "01M9XT6RZGJNJ52MBDYBV61V7K";
    expect(readPageParam(`n100123_${id}`)).toEqual({ key: "-100123", pageId: id });
    expect(readPageParam(`n100123_${id}_v2`)).toEqual({ key: "-100123", pageId: id });
    // (A link posted before views were counted this way still opens its page.)
    expect(readPageParam(`n100123_${id}_t2`)).toEqual({ key: "-100123", pageId: id });
    for (const bad of [`n100123_${id}_v`, `n100123_${id}_v123`, `n100123_${id}_x2`, `n100123_${id}_v2_v3`])
      expect(readPageParam(bad)).toBeNull();
  });
});

describe("Telegram groups: what the pages can do", () => {
  it("is told by /help and read by whoever linked the group, as the pages stand", async () => {
    const me = await signUp("Test Tele Features");
    const other = await signUp("Test Tele Features Other");
    const { chat, group } = await link(me, newChat("Test Feature Lane"));
    const say = (id: number, text: string) =>
      hook({ message: { message_id: id, date: 1_800_000_000 + id, chat, from: ANU, text } });
    const at = `/api/telegram/groups/${group.id}/features`;
    type Out = {
      features: { id: string; how: string; pages: { id: string; title: string; link: string }[] }[];
    };
    // No pages yet: nothing is promised.
    await say(5, "/help");
    expect(fakeSent.at(-1)!.text).not.toContain("On this group's pages");
    expect((await json<Out>(await call(at, { cookie: me.cookie }))).features).toEqual([]);
    expect((await call(at, { cookie: other.cookie })).status).toBe(404);

    const made = await json<{ page: { id: string; link: string } }>(
      await call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: {
          title: "Test fair",
          blocks: [
            { type: "header", place: "Test Hall" },
            { type: "checklist", heading: "To do", items: ["Test tent"], tab: "Do" },
            { type: "money", id: "pot", heading: "Test money", tab: "Money" },
          ],
        },
        idempotencyKey: "tele-features-1",
      }),
    );
    await say(100, "/help");
    const help = fakeSent.at(-1)!.text;
    expect(help).toContain(
      "/help: this list.\n\nOn this group's pages you can:\n- Find the place. Tap the place",
    );
    expect(help).toContain("- Tick things off.");
    expect(help).toContain("- Keep track of shared money.");
    expect(help).not.toContain("Add a date");
    expect(help.length).toBeLessThan(4000);

    const { features } = await json<Out>(await call(at, { cookie: me.cookie }));
    expect(features.map((f) => f.id)).toEqual(["place", "todo", "money", "pay"]);
    const link1 = features.find((f) => f.id === "place")!.pages[0]!.link;
    const link2 = features.find((f) => f.id === "money")!.pages[0]!.link;
    expect(link1).toBe(made.page.link);
    expect(link2).toBe(`${made.page.link}_v2`);
    // The link that names a view opens the same page, for someone of the group only.
    const param = new URL(link2).searchParams.get("startapp")!;
    expect(
      (await call(`${APP}/page`, { body: { init_data: await initData(ANU.id, param, "Test Anu") } })).status,
    ).toBe(404);
    await hook(said(chat, 300, "I'm here", { from: ANU }));
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const read = await json<{ page: { id: string } }>(
      await call(`${APP}/page`, { body: { init_data: await initData(ANU.id, param, "Test Anu") } }),
    );
    expect(read.page.id).toBe(made.page.id);

    // The page taken down: nothing of it is told any more.
    await call(`/api/telegram/groups/${group.id}/pages/${made.page.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-features-off",
    });
    expect((await json<Out>(await call(at, { cookie: me.cookie }))).features).toEqual([]);
    await say(400, "/help");
    expect(fakeSent.at(-1)!.text).not.toContain("On this group's pages");
  });

  it("keeps /help inside one message when the group has many long forms", async () => {
    const me = await signUp("Test Tele Features Long");
    const { chat, group } = await link(me, newChat("Test Feature Long Lane"));
    for (let i = 0; i < 20; i++) {
      const res = await call(
        `/api/telegram/groups/${group.id}/forms/${`plan${String(i).padStart(2, "0")}`.padEnd(32, "x")}`,
        {
          method: "PUT",
          cookie: me.cookie,
          body: {
            title: `Test plan ${i} `.padEnd(60, "y"),
            steps: [{ label: "Meal", kind: "choice", choices: ["Dinner", "Lunch"] }],
          },
        },
      );
      expect(res.status).toBeLessThan(300);
    }
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Test fair",
        blocks: [
          { type: "header", place: "Test Hall" },
          { type: "checklist", heading: "To do", items: ["Test tent"], tab: "Do", add: true },
          {
            type: "events",
            heading: "Test days",
            items: [{ title: "Test party", at: "2030-01-05T19:00:00+05:30" }],
            add: true,
          },
          { type: "pages", calendar: true },
          { type: "money", id: "pot", heading: "Test money", tab: "Money" },
        ],
      },
      idempotencyKey: "tele-features-long-1",
    });
    expect(made.status, await made.clone().text()).toBeLessThan(300);
    const before = fakeSent.length;
    await hook({ message: { message_id: 50, date: 1_800_000_050, chat, from: ANU, text: "/help" } });
    expect(fakeSent.length).toBe(before + 1);
    const help = fakeSent.at(-1)!.text;
    expect(help).toContain("/help: this list.");
    expect(help).toContain("On this group's pages you can:\n- Find the place.");
    expect(help.length).toBeLessThanOrEqual(4096);
  });
});

describe("Telegram groups: how-to pictures", () => {
  const FAIR = {
    title: "Test fair",
    notify: false,
    blocks: [
      { type: "header", place: "Test Hall" },
      { type: "checklist", heading: "To do", items: ["Test tent"], tab: "Do" },
      { type: "money", id: "pot", heading: "Test money", tab: "Money" },
    ],
  };
  type Sent = { message: { id: string; text: string } };

  it("every thing the pages can do keeps its money tips from a guest", () => {
    const seen = featuresOf([{ id: "P1", title: "Test fair", blocks: FAIR.blocks as never }]);
    expect(tipsOf(seen, false).map((t) => t.id)).toEqual(["place", "todo", "money", "pay"]);
    expect(tipsOf(seen, true).map((t) => t.id)).toEqual(["place", "todo"]);
    expect(tipsOf(seen, false)[2]).toMatchObject({ picture: "/tips/money.jpg", page: "P1", view: "Money" });
  });

  it("are posted by whoever linked the group: the picture, the steps and a button to the page; once for a key", async () => {
    const me = await signUp("Test Tele Pictures");
    const other = await signUp("Test Tele Pictures Other");
    const { group } = await link(me, newChat("Test Picture Lane"));
    const made = await json<{ page: { id: string; link: string } }>(
      await call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: FAIR,
        idempotencyKey: "tele-pictures-1",
      }),
    );
    const show = (feature: string, key: string, cookie = me.cookie, body: Record<string, unknown> = {}) =>
      call(`/api/telegram/groups/${group.id}/features/${feature}/show`, {
        cookie,
        body,
        idempotencyKey: key,
      });

    // The list names each thing's picture.
    const { features } = await json<{ features: { id: string; picture: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/features`, { cookie: me.cookie }),
    );
    expect(features.find((f) => f.id === "money")!.picture).toMatch(/^https?:\/\/[^/]+\/tips\/money\.jpg$/);

    const before = fakeSent.length;
    const first = await show("money", "tele-pictures-show-1");
    expect(first.status).toBe(201);
    const sent = fakeSent.at(-1)!;
    expect(sent.photo).toMatch(/\/tips\/money\.jpg$/);
    expect(sent.text).toContain("Keep track of shared money\n\nAdd what was spent");
    expect(sent.text.length).toBeLessThanOrEqual(1024);
    expect(sent.keyboard).toEqual([[{ text: "Show me", url: `${made.page.link}_v2` }]]);
    // The same key again (a retry): the same answer, nothing posted twice.
    const firstId = (await json<Sent>(first)).message.id;
    const again = await show("money", "tele-pictures-show-1");
    expect((await json<Sent>(again)).message.id).toBe(firstId);
    expect(fakeSent.length).toBe(before + 1);
    // The same key for another thing is refused, not posted.
    expect((await show("place", "tele-pictures-show-1")).status).toBe(409);
    expect(fakeSent.length).toBe(before + 1);

    // A newer page gets the part before the retry: still the same request, the first answer.
    const newer = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Test newer",
        notify: false,
        blocks: [{ type: "money", id: "pot", heading: "Test pot" }],
      },
      idempotencyKey: "tele-pictures-newer",
    });
    const newerId = (await json<{ page: { id: string } }>(newer)).page.id;
    const posted = fakeSent.length;
    const retried = await show("money", "tele-pictures-show-1");
    expect(retried.status).toBe(201);
    expect((await json<Sent>(retried)).message.id).toBe(firstId);
    expect(fakeSent.length).toBe(posted);
    await call(`/api/telegram/groups/${group.id}/pages/${newerId}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-pictures-newer-off",
    });
    const settled = fakeSent.length;

    // A thing no page of the group has, a thing that does not exist, and someone else's group.
    expect((await show("calendar", "tele-pictures-show-2")).status).toBe(404);
    expect((await show("nonsense", "tele-pictures-show-3")).status).toBe(404);
    expect((await show("money", "tele-pictures-show-4", other.cookie)).status).toBe(404);
    expect(fakeSent.length).toBe(settled);

    // A picture Telegram can't fetch just then never costs the words.
    fakePhotoDown.on = true;
    expect((await show("place", "tele-pictures-show-5")).status).toBe(201);
    expect(fakeSent.length).toBe(settled + 1);
    expect(fakeSent.at(-1)!.photo).toBeUndefined();
    expect(fakeSent.at(-1)!.text).toContain("Find the place");
    expect(fakeSent.at(-1)!.keyboard).toEqual([[{ text: "Show me", url: made.page.link }]]);

    // The page taken down: nothing of it is shown any more.
    await call(`/api/telegram/groups/${group.id}/pages/${made.page.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-pictures-off",
    });
    expect((await show("money", "tele-pictures-show-6")).status).toBe(404);
    // A retry of what was posted while the page was up still gets its first answer.
    const late = await show("money", "tele-pictures-show-1");
    expect((await json<Sent>(late)).message.id).toBe(firstId);
  });

  it("are sent by the bot to whoever asks how: one for a message, and none for what no page has", async () => {
    const me = await signUp("Test Tele Pictures Bot");
    const { chat, group } = await link(me, newChat("Test Picture Bot Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/replies`, {
          method: "PUT",
          cookie: me.cookie,
          body: { on: true },
          idempotencyKey: "tele-pictures-bot-0",
        })
      ).status,
    ).toBe(200);
    const made = await json<{ page: { id: string; link: string } }>(
      await call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: FAIR,
        idempotencyKey: "tele-pictures-bot-1",
      }),
    );
    for (const p of [ANU, BIJU]) fakeMembers.add(`${chat.id}:${p.id}`);
    let n = 1000;
    const mention = [{ type: "mention", offset: 0, length: 14 }];
    const ask = async (thing: string) => {
      const before = fakeSent.length;
      const words = `@fake_test_bot Test look up show_how ${JSON.stringify({ thing })}`;
      const base = said(chat, ++n, words, { from: ANU }).message as Record<string, unknown>;
      await hook({ message: { ...base, entities: mention } });
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      return fakeSent.slice(before);
    };

    // Asked how: the picture goes to the asker as an answer to their message, then the bot's own line.
    const got = await ask("todo");
    const pic = got.find((m) => m.photo);
    expect(pic).toBeDefined();
    expect(pic!.photo).toMatch(/\/tips\/todo\.jpg$/);
    expect(pic!.replyTo).toBe(n);
    expect(pic!.text).toContain("Tick things off");
    expect(pic!.keyboard).toEqual([[{ text: "Show me", url: `${made.page.link}_v1` }]]);
    expect(got.filter((m) => m.photo)).toHaveLength(1);
    expect(got.map((m) => m.text).join(" ")).toContain("Done: a picture");

    // A thing no page here has, and a thing that isn't one: no picture, and the model is told why.
    const none = await ask("calendar");
    expect(none.some((m) => m.photo)).toBe(false);
    expect(none.map((m) => m.text).join(" ")).toContain("none of this group's pages has a part");
    const odd = await ask("nonsense");
    expect(odd.some((m) => m.photo)).toBe(false);
    expect(odd.map((m) => m.text).join(" ")).toContain("there is no such thing");

    // Telegram can't fetch the picture: the steps still reach them, as words.
    fakePhotoDown.on = true;
    const plain = await ask("place");
    expect(plain.some((m) => m.photo)).toBe(false);
    expect(plain.some((m) => m.text.startsWith("Find the place"))).toBe(true);
  });

  it("are told on the home page as tips, as the pages stand, and never the money ones to a guest", async () => {
    const me = await signUp("Test Tele Pictures Home");
    const { chat, group } = await link(me, newChat("Test Picture Home Lane"));
    const post = (body: unknown, key: string) =>
      call(`/api/telegram/groups/${group.id}/pages`, { cookie: me.cookie, body, idempotencyKey: key });
    const fair = await json<{ page: { id: string } }>(await post(FAIR, "tele-pictures-home-1"));
    const home = await json<{ page: { id: string; link: string } }>(
      await post(
        { title: "Test home", notify: false, blocks: [{ type: "pages", heading: "Coming up", tips: true }] },
        "tele-pictures-home-2",
      ),
    );
    await hook(said(chat, 300, "I'm here", { from: ANU }));
    await hook(said(chat, 301, "Me too", { from: BIJU }));
    for (const p of [ANU, BIJU]) fakeMembers.add(`${chat.id}:${p.id}`);
    const param = new URL(home.page.link).searchParams.get("startapp")!;
    type Seen = {
      page: {
        blocks: { type: string; tips?: { id: string; picture: string; page: string; view: string }[] }[];
      };
    };
    const tips = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks.find((b) => b.type === "pages")!.tips!;
    const seen = await tips(ANU);
    expect(seen.map((t) => t.id)).toEqual(["place", "todo", "money", "pay", "pages"]);
    expect(seen.find((t) => t.id === "money")).toMatchObject({
      picture: "/tips/money.jpg",
      page: fair.page.id,
      view: "Money",
    });
    // A guest of the group is told nothing about money.
    const guests = await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-pictures-home-3",
    });
    expect(guests.status).toBe(200);
    expect((await tips(BIJU)).map((t) => t.id)).toEqual(["place", "todo", "pages"]);
    expect((await tips(ANU)).map((t) => t.id)).toContain("money");
  });
});
