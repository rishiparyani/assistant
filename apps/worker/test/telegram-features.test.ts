// One list of what a group's pages can do (decision of that name): "/help" in the group and the
// operation an assistant reads both come from it, and tell only what the pages there have.
// Fake data only.
import { describe, expect, it } from "vitest";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, hook, link, newChat, said } from "./telegram-kit.ts";
import { FEATURES, featuresOf } from "../src/core/telegram/features.ts";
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
    expect(by.place).toEqual([{ id: "P2", title: "Test fair", tab: 0 }]);
    expect(by.todo).toEqual([
      { id: "P2", title: "Test fair", tab: 1 },
      { id: "P1", title: "Test walk", tab: 1 },
    ]);
    expect(by.todo_add).toEqual([{ id: "P2", title: "Test fair", tab: 2 }]);
    expect(by.money).toEqual([{ id: "P2", title: "Test fair", tab: 2 }]);
  });

  it("lets a link name a view of the page, and nothing else after the page's id", () => {
    const id = "01M9XT6RZGJNJ52MBDYBV61V7K";
    expect(readPageParam(`n100123_${id}`)).toEqual({ key: "-100123", pageId: id });
    expect(readPageParam(`n100123_${id}_t2`)).toEqual({ key: "-100123", pageId: id });
    for (const bad of [`n100123_${id}_t`, `n100123_${id}_t123`, `n100123_${id}_x2`, `n100123_${id}_t2_t3`])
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
    expect(link2).toBe(`${made.page.link}_t2`);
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
