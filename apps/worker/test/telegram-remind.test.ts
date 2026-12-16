// The evening before a page's moment, the bot says so in its topic (decision "The evening
// before"). Fake data only: made-up people and words.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeLastMessageId, fakeSent } from "../src/core/telegram/client.ts";
import { eveningBefore } from "../src/core/telegram/pages.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said, tap } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
/** A day some days from now, as a page writes it, on India's clock. */
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const waitingFor = (chat: Chat) =>
  runInDurableObject(stubOf(chat), (_o, state) =>
    state.storage.sql
      .exec<{ text: string }>(`select text from page_tells where kind = 'remind'`)
      .toArray()
      .map((r) => r.text),
  );
/** The evening comes: what is waiting is now due. */
const evening = async (chat: Chat) => {
  await runInDurableObject(stubOf(chat), async (_o, state) => {
    state.storage.sql.exec(`update page_tells set due_at = '2000-01-01T00:00:00.000Z' where kind = 'remind'`);
    await state.storage.setAlarm(Date.now() + 1000);
  });
  await runDurableObjectAlarm(stubOf(chat));
};

describe("Telegram groups: the evening before", () => {
  it("is six the day before, on the moment's own clock", () => {
    expect(eveningBefore("2031-03-08T19:30:00+05:30")).toBe("2031-03-07T18:00:00+05:30");
    expect(eveningBefore("2031-03-01T00:15:00+05:30")).toBe("2031-02-28T18:00:00+05:30");
    expect(eveningBefore("2032-01-01T09:00:00Z")).toBe("2031-12-31T18:00:00Z");
    expect(eveningBefore("tomorrow")).toBeNull();
  });

  it("says once what is tomorrow and who has not answered, and keeps quiet when it should", async () => {
    const me = await signUp("Test Tele Remind");
    const { chat, group } = await link(me, newChat("Test Remind Lane"));
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const asked = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Coming on Saturday?\nSay by Friday",
        buttons: [{ text: "Coming" }, { text: "Not coming" }],
      },
      idempotencyKey: "tele-remind-ask",
    });
    expect(asked.status).toBe(201);
    await tap(chat, fakeLastMessageId(), ANU, "c:0");

    const day = dayIn(5);
    const blocks = (at: string, label = "Not confirmed") => [
      {
        type: "header",
        at,
        place: "Test Hall",
        label,
        labels: ["Not confirmed", "Confirmed", "Called off"],
        tbc: true,
      },
      {
        type: "events",
        heading: "The day",
        items: [
          { title: "Doors", at: `${day}T18:30:00+05:30` },
          { title: "Setting up", at: `${day}T16:00:00+05:30` },
          { title: "Clearing up", at: `${dayIn(6)}T10:00:00+05:30` },
        ],
      },
    ];
    const put = async (key: string, body: Record<string, unknown>, id?: string) => {
      const res = await call(`/api/telegram/groups/${group.id}/pages${id ? `/${id}` : ""}`, {
        method: id ? "PUT" : "POST",
        cookie: me.cookie,
        body: { title: "Street party", ...body },
        idempotencyKey: key,
      });
      expect(res.status).toBeLessThan(300);
      return (await json<{ page: { id: string } }>(res)).page.id;
    };
    const at = `${day}T19:30:00+05:30`;
    const want = new Date(`${dayIn(4)}T18:00:00+05:30`).toISOString();

    // Not asked for: nothing waits. Asked for: one thing, for the evening before.
    const quiet = await put("tele-remind-quiet", { blocks: blocks(at) });
    expect(await waitingFor(chat)).toEqual([]);
    const page = await put("tele-remind-page", {
      blocks: blocks(at),
      remind: true,
      remind_skip: ["Called off"],
    });
    expect(await waitingFor(chat)).toEqual([want]);
    // Saved again, it is still one thing; moved a day, it is for the new evening.
    await put("tele-remind-again", { blocks: blocks(at), remind: true, remind_skip: ["Called off"] }, page);
    expect(await waitingFor(chat)).toEqual([want]);
    // A moment whose evening before is already past: nothing is said late.
    const late = await put("tele-remind-late", {
      blocks: [{ type: "header", at: `${dayIn(0)}T23:59:00+05:30` }],
      remind: true,
    });
    expect(await waitingFor(chat)).toEqual([want]);

    const before = fakeSent.length;
    await evening(chat);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    const told = fakeSent.at(-1)!;
    expect(told.text).toBe(
      'Tomorrow: Street party\n7:30 PM (to be confirmed) · Test Hall\n4:00 PM  Setting up\n6:30 PM  Doors\n\nStill to answer "Coming on Saturday?": Test Biju',
    );
    // Named so Telegram tells them: the one who has not answered, never the one who has.
    expect(told.mentions).toEqual([
      { offset: told.text.length - "Test Biju".length, length: "Test Biju".length, userId: String(BIJU.id) },
    ]);
    expect(await waitingFor(chat)).toEqual([]);
    // Said for that evening: saving the page again, or the alarm again, says nothing more.
    await put("tele-remind-third", { blocks: blocks(at), remind: true }, page);
    expect(await waitingFor(chat)).toEqual([]);
    await runDurableObjectAlarm(stubOf(chat));
    expect(fakeSent.length).toBe(before + 1);

    // Called off by then: nothing is said. Turned off by then: nothing either.
    const off = await put("tele-remind-off", {
      blocks: blocks(at, "Called off"),
      remind: true,
      remind_skip: ["called off"],
    });
    const dropped = await put("tele-remind-dropped", { blocks: blocks(at), remind: true });
    await put("tele-remind-dropped-2", { blocks: blocks(at) }, dropped);
    expect(await waitingFor(chat)).toEqual([want]);
    const then = fakeSent.length;
    await evening(chat);
    await vi.waitFor(async () => expect(await waitingFor(chat)).toEqual([]));
    expect(fakeSent.length).toBe(then);
    void quiet;
    void late;
    void off;
  });
  it("is still owed when the page is saved after its evening came and before it could be said", async () => {
    const me = await signUp("Test Tele Remind Owed");
    const { chat, group } = await link(me, newChat("Test Remind Owed Lane"));
    // A moment a few hours off, on a clock where its evening before has already come.
    const soon = new Date(Date.now() + 3 * 3_600_000);
    const at = `${soon.toISOString().slice(0, 16)}:00+00:00`;
    const owed = new Date(eveningBefore(at)!).toISOString();
    expect(owed < new Date().toISOString()).toBe(true);
    const body = { title: "Street party", blocks: [{ type: "header", at }], remind: true };
    const posted = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body,
      idempotencyKey: "tele-owed-1",
    });
    const id = (await json<{ page: { id: string } }>(posted)).page.id;
    // Put up after its evening: nothing waits. As if it had been waiting since before, and a try failed:
    expect(await waitingFor(chat)).toEqual([]);
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(
        `insert into page_tells (id, page_id, kind, who, name, text, due_at, at) values ('owed', ?, 'remind', '', '', ?, ?, ?)`,
        id,
        owed,
        new Date(Date.now() + 600_000).toISOString(),
        owed,
      );
    });
    const saved = await call(`/api/telegram/groups/${group.id}/pages/${id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { ...body, title: "Street party, the big one" },
      idempotencyKey: "tele-owed-2",
    });
    expect(saved.status).toBe(200);
    expect(await waitingFor(chat)).toEqual([owed]);
    const before = fakeSent.length;
    await evening(chat);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text.split("\n")[0]).toBe("Tomorrow: Street party, the big one");
    // Said: saving again leaves nothing waiting.
    await call(`/api/telegram/groups/${group.id}/pages/${id}`, {
      method: "PUT",
      cookie: me.cookie,
      body,
      idempotencyKey: "tele-owed-3",
    });
    expect(await waitingFor(chat)).toEqual([]);
  });
});
