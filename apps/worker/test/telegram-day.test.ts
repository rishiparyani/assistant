// The day's sheet and the wrap (decision "The day's sheet and the wrap"): on the morning of a
// page's day the bot posts what the day holds in its topic and pins it; the morning after, a
// wrap that takes the pin off. Fake data only: made-up people and words.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakePins, fakeSent, fakeUnpins } from "../src/core/telegram/client.ts";
import { daySheetAt, type PageBody, wrapAt } from "../src/core/telegram/pages.ts";
import { type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const head = (at: string, more: Partial<PageBody> = {}): PageBody => ({
  sections: [],
  blocks: [{ type: "header", at }],
  ...more,
});
const waiting = (chat: Chat) =>
  runInDurableObject(stubOf(chat), (_o, state) =>
    state.storage.sql
      .exec<{ kind: string; text: string }>(
        `select kind, text from page_tells where kind in ('day', 'wrap') order by kind`,
      )
      .toArray()
      .map((r) => [r.kind, r.text]),
  );
/** Its time comes. */
const comes = async (chat: Chat, kind: string) => {
  await runInDurableObject(stubOf(chat), async (_o, state) => {
    state.storage.sql.exec(`update page_tells set due_at = '2000-01-01T00:00:00.000Z' where kind = ?`, kind);
    await state.storage.setAlarm(Date.now() + 1000);
  });
  await runDurableObjectAlarm(stubOf(chat));
};

describe("Telegram groups: the day's sheet and the wrap", () => {
  it("are due at eight on the day (the evening before for an early start) and at ten the morning after", () => {
    expect(daySheetAt(head("2030-01-31T19:00:00+05:30"))).toBe("2030-01-31T02:30:00.000Z");
    expect(daySheetAt(head("2030-01-31T07:00:00+05:30"))).toBe("2030-01-30T14:30:00.000Z");
    expect(wrapAt(head("2030-01-31T19:00:00+05:30"))).toBe("2030-02-01T04:30:00.000Z");
    // One in the small hours belongs to the evening before: wrapped that same morning.
    expect(wrapAt(head("2030-02-01T01:00:00+05:30"))).toBe("2030-02-01T04:30:00.000Z");
    expect(daySheetAt(head("2030-01-31T19:00:00+05:30", { day_sheet: false }))).toBeNull();
    expect(wrapAt(head("2030-01-31T19:00:00+05:30", { wrap: false }))).toBeNull();
    expect(daySheetAt({ sections: [], blocks: [{ type: "lines", items: ["x"] }] })).toBeNull();
  });

  it("posts the day's sheet and pins it, then the wrap that takes the pin off; once each, never an amount", async () => {
    const me = await signUp("Test Tele Day");
    const { chat, group } = await link(me, newChat("Test Day Lane"));
    await hook(said(chat, 900, "Hello"));
    const day = dayIn(3);
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [
          {
            type: "header",
            at: `${day}T19:00:00+05:30`,
            place: "Test Lane",
            facts: [{ label: "Wear", text: "Something warm" }],
          },
          {
            type: "events",
            heading: "Plan",
            items: [
              { title: "Set-up", at: `${day}T15:00:00+05:30`, minutes: 90, place: "Test Hall" },
              { title: "Tidy-up", at: `${dayIn(5)}T10:00:00+05:30` },
            ],
          },
          { type: "checklist", heading: "To do", items: ["Test cups"] },
          { type: "money", heading: "Money", people: [{ name: "Test Anu" }, { name: "Test Biju" }] },
        ],
      },
      idempotencyKey: "tele-day-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string } }>(made);
    expect(await waiting(chat)).toEqual([
      ["day", new Date(`${day}T08:00:00+05:30`).toISOString()],
      ["wrap", new Date(`${dayIn(4)}T10:00:00+05:30`).toISOString()],
    ]);
    const before = fakeSent.length;
    await comes(chat, "day");
    const sheet = fakeSent.slice(before).find((m) => m.text.startsWith("Today: Street party"))!;
    expect(sheet.text).toBe(
      [
        "Today: Street party",
        "7:00 PM · Test Lane",
        "Wear: Something warm",
        "",
        "The day:",
        "• 3:00 PM to 4:30 PM Set-up, Test Hall",
        "",
        "Still to do: Test cups",
      ].join("\n"),
    );
    const pinned = fakePins.at(-1)!;
    expect(pinned.chatId).toBe(String(chat.id));
    // Said once: not again when the page changes or the alarm comes again.
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [{ type: "header", at: `${day}T19:00:00+05:30`, place: "Test Lane 2" }],
      },
      idempotencyKey: "tele-day-2",
    });
    expect((await waiting(chat)).map((w) => w[0])).toEqual(["wrap"]);
    await runDurableObjectAlarm(stubOf(chat));
    expect(fakeSent.slice(before).filter((m) => m.text.startsWith("Today:"))).toHaveLength(1);
    // The wrap: thanks, and the day's pin taken off.
    await comes(chat, "wrap");
    const wrap = fakeSent.slice(before).find((m) => m.text.startsWith("That's a wrap"))!;
    expect(wrap.text).toBe("That's a wrap: Street party. Thank you, everyone!");
    expect(fakeUnpins.at(-1)).toEqual(pinned);
    expect(await waiting(chat)).toEqual([]);
  });

  it("says nothing for a page that turns them off, or whose label is one to keep quiet at", async () => {
    const me = await signUp("Test Tele Day Off");
    const { chat, group } = await link(me, newChat("Test Day Off Lane"));
    await hook(said(chat, 900, "Hello"));
    const at = `${dayIn(3)}T19:00:00+05:30`;
    const post = (blocks: unknown[], more: Record<string, unknown>, key: string) =>
      call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: { title: "Street party", blocks, ...more },
        idempotencyKey: key,
      });
    expect(
      (await post([{ type: "header", at }], { day_sheet: false, wrap: false }, "tele-day-off-1")).status,
    ).toBe(201);
    expect(await waiting(chat)).toEqual([]);
    const quiet = await post(
      [{ type: "header", at, label: "Off", labels: ["On", "Off"] }],
      { remind_skip: ["Off"] },
      "tele-day-off-2",
    );
    expect(quiet.status).toBe(201);
    const before = fakeSent.length;
    await comes(chat, "day");
    await comes(chat, "wrap");
    expect(fakeSent.slice(before).filter((m) => /^(Today|That's a wrap)/.test(m.text))).toEqual([]);
  });
});
