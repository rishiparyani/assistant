// What needs work, for the next time together (decision of that name): on a list for people,
// each person marks rows as needing work; the list shows who, the reminder before the page's
// next dated thing names them most marked first, and the bot reads them. Fake data only.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const APP = "/api/telegram/app";
const CARA = { id: 734, first_name: "Test Cara" };
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
async function initData(userId: number, startParam: string, name: string) {
  const fields: [string, string][] = [
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["user", JSON.stringify({ id: userId, first_name: name })],
    ["start_param", startParam],
  ];
  const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
  return new URLSearchParams([...fields, ["hash", hash]]).toString();
}
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe("Telegram groups: what needs work", () => {
  it("is marked by each person on a list for people, shown with who, and named before the next time together", async () => {
    const me = await signUp("Test Tele Work");
    const { chat, group } = await link(me, newChat("Test Work Lane"));
    for (const [n, p] of [ANU, BIJU, CARA].entries()) {
      await hook(said(chat, 980 + n, "Here", { from: p }));
      fakeMembers.add(`${chat.id}:${p.id}`);
    }
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [
          { type: "header", at: `${dayIn(9)}T19:00:00+05:30` },
          {
            type: "events",
            heading: "Plan",
            items: [{ title: "Practice", at: `${dayIn(4)}T11:00:00+05:30` }],
          },
          {
            type: "list",
            heading: "Order",
            people: [{ name: "Test Anu", role: "host" }],
            rows: [
              { id: "r1", title: "Welcome" },
              { id: "r2", title: "Quiz" },
              { id: "r3", divider: "Tea" },
            ],
          },
          { type: "list", heading: "Shopping", rows: [{ id: "s1", title: "Cups" }] },
        ],
      },
      idempotencyKey: "tele-work-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-work-guests",
    });
    const param = new URL(page.link).searchParams.get("startapp")!;
    type Who = { id: number; first_name: string };
    type ListView = {
      key: string;
      can_work?: boolean;
      work?: { id: string; people: string[]; mine: boolean }[];
    };
    let seq = 1;
    const post = async (path: string, who: Who, body: Record<string, unknown> = {}) =>
      call(`${APP}${path}`, { body: { init_data: await initData(who.id, param, who.first_name), ...body } });
    const lists = async (who: Who) =>
      (
        await json<{ page: { blocks: (ListView & { type: string })[] } }>(await post("/page", who))
      ).page.blocks.filter((b) => b.type === "list");
    const mark = (who: Who, item: string, on: boolean, block = "#work:Order") =>
      post("/mark", who, { block, item, on, seq: seq++ });

    // Offered on the list for people only, to someone who may change the page.
    const [order, shop] = await lists(ANU);
    expect(order).toMatchObject({ can_work: true, work: [] });
    expect(shop!.can_work).toBeUndefined();
    expect((await lists(BIJU))[0]!.can_work).toBeUndefined();
    // A guest, a list with no people, a pause, a row not there: no.
    expect((await mark(BIJU, "r2", true)).status).toBe(404);
    expect((await mark(ANU, "s1", true, "#work:Shopping")).status).toBe(404);
    expect((await mark(ANU, "r3", true)).status).toBe(404);
    expect((await mark(ANU, "nope", true)).status).toBe(404);
    // Two people mark Quiz, one marks Welcome; Anu's own mark is hers.
    expect((await mark(ANU, "r2", true)).status).toBe(200);
    expect((await mark(CARA, "r2", true)).status).toBe(200);
    expect((await mark(CARA, "r1", true)).status).toBe(200);
    expect((await lists(ANU))[0]!.work).toEqual([
      { id: "r1", people: ["Test Cara"], mine: false },
      { id: "r2", people: ["Test Anu", "Test Cara"], mine: true },
    ]);
    // An older change arriving late changes nothing; taken off, it goes.
    const late = seq - 10;
    await post("/mark", ANU, { block: "#work:Order", item: "r2", on: false, seq: late });
    expect((await lists(ANU))[0]!.work!.find((w) => w.id === "r2")!.people).toHaveLength(2);
    expect((await mark(CARA, "r1", false)).status).toBe(200);
    expect((await lists(ANU))[0]!.work).toEqual([
      { id: "r2", people: ["Test Anu", "Test Cara"], mine: true },
    ]);

    // The reminder before the next time together names them, most marked first.
    await mark(ANU, "r1", true);
    await runInDurableObject(stubOf(chat), async (_o, state) => {
      state.storage.sql.exec(
        `update page_tells set due_at = '2000-01-01T00:00:00.000Z' where kind = 'remind'`,
      );
      await state.storage.setAlarm(Date.now() + 1000);
    });
    const before = fakeSent.length;
    await runDurableObjectAlarm(stubOf(chat));
    const reminder = fakeSent.slice(before).find((m) => m.text.includes("Practice"));
    expect(reminder?.text).toContain("Needs work: Quiz (Test Anu, Test Cara); Welcome (Test Anu)");

    // The bot reads them on the page.
    await call(`/api/telegram/groups/${group.id}/replies`, {
      method: "PUT",
      cookie: me.cookie,
      body: { on: true },
      idempotencyKey: "tele-work-replies",
    });
    const asked = fakeSent.length;
    await hook(
      said(chat, 1200, `@fake_test_bot Test look up read_page {"id":"${page.id}"}`, {
        from: ANU,
        entities: [{ type: "mention", offset: 0, length: 14 }],
      }),
    );
    await runDurableObjectAlarm(stubOf(chat));
    expect(
      fakeSent
        .slice(asked)
        .map((m) => m.text)
        .join(" "),
    ).toContain("Quiz · needs work (Test Anu, Test Cara)");
  });
});
