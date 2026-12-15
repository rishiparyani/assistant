// Everything people in a group do that changes something is kept, with who, what and when
// (decision "Everything is kept"): fake people, fake words.
import { describe, expect, it } from "vitest";
import { call, json, signUp } from "./http.ts";
import { fakeLastMessageId, fakeMembers, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, hook, link, said, tap } from "./telegram-kit.ts";

describe("Telegram groups: what people did", () => {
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
  type Line = {
    id: string;
    at: string;
    by: string;
    kind: string;
    page_id?: string;
    message_id?: string | null;
    what: Record<string, unknown>;
  };
  type Told = { activity: Line[]; next: number | null };

  it("keeps every change with who, what and when, once each, and without end", async () => {
    const me = await signUp("Test Tele Kept");
    const { chat, group } = await link(me);
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    const told = async (query = "") =>
      json<Told>(await call(`/api/telegram/groups/${group.id}/activity${query}`, { cookie: me.cookie }));
    expect(await told()).toMatchObject({ activity: [], next: null });

    const posted = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Meeting on Saturday", buttons: [{ text: "Coming" }, { text: "Not coming" }] },
      idempotencyKey: "tele-kept-post",
    });
    expect(posted.status).toBe(201);
    const post = {
      id: (await json<{ message: { id: string } }>(posted)).message.id,
      tg: fakeLastMessageId(),
    };
    const asked = await call(`/api/telegram/groups/${group.id}/polls`, {
      cookie: me.cookie,
      body: { question: "Which day?", options: ["Saturday", "Sunday"] },
      idempotencyKey: "tele-kept-poll",
    });
    expect(asked.status).toBe(201);
    const pollId = `fake-poll-${fakeLastMessageId()}`;
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Residents' meeting",
        blocks: [
          { type: "choices", id: "days", heading: "Which day?", options: ["Sat", "Sun"] },
          { type: "checklist", heading: "To bring", items: ["Plates", "Lemonade"] },
          {
            type: "list",
            heading: "Running order",
            rows: [
              { id: "a", title: "Welcome" },
              { id: "b", title: "Budget" },
            ],
          },
          { type: "polls" },
        ],
      },
      idempotencyKey: "tele-kept-page",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const anu = () => initData(ANU.id, param, "Test Anu");
    const biju = () => initData(BIJU.id, param, "Test Biju");
    const mark = async (init: string, block: string, item: string, on: boolean, seq: number) =>
      call(`${APP}/mark`, { body: { init_data: init, block, item, on, seq } });
    const edit = async (init: string, e: Record<string, unknown>, key: string) =>
      call(`${APP}/edit`, { body: { init_data: init, block: "Running order", key, edit: e } });
    const newest = async (query = "") => (await told(query)).activity[0]!;
    const count = async () => (await told("?limit=200")).activity.length;

    // A tick, and the same tick sent again (or arriving late) leaves one line.
    expect((await mark(await anu(), "To bring", "Plates", true, 1)).status).toBe(200);
    await mark(await anu(), "To bring", "Plates", true, 1);
    await mark(await biju(), "To bring", "Plates", true, 1);
    expect(await count()).toBe(1);
    expect(await newest()).toMatchObject({
      by: "Test Anu",
      kind: "tick",
      page_id: page.id,
      what: { block: "To bring", item: "Plates" },
    });
    await mark(await biju(), "To bring", "Plates", false, 2);
    expect(await newest()).toMatchObject({ by: "Test Biju", kind: "untick", what: { item: "Plates" } });

    // A pick moved from one option to another says both.
    await mark(await anu(), "days", "Sat", true, 3);
    await mark(await anu(), "days", "Sun", true, 4);
    expect(await newest()).toMatchObject({
      kind: "pick",
      what: { block: "days", from: ["Sat"], to: ["Sun"] },
    });
    // An older change of theirs arriving late changes nothing and is not kept.
    await mark(await anu(), "days", "Sat", true, 3);
    expect(await count()).toBe(4);

    // An answer under a post: in the chat, then changed on the page. A tap delivered twice is one.
    await tap(chat, post.tg, BIJU, "c:0", "kept-tap-1");
    await tap(chat, post.tg, BIJU, "c:0", "kept-tap-1");
    expect(await count()).toBe(5);
    expect(await newest()).toMatchObject({
      by: "Test Biju",
      kind: "answer",
      message_id: post.id,
      what: { from: null, to: "Coming", in: "chat" },
    });
    expect(
      (
        await call(`${APP}/pick`, {
          body: { init_data: await biju(), message: post.id, choice: 1, seq: 1 },
        })
      ).status,
    ).toBe(200);
    expect(await newest()).toMatchObject({
      kind: "answer",
      page_id: page.id,
      what: { from: "Coming", to: "Not coming", in: "page" },
    });

    // A vote, a changed vote, and an older delivery arriving late (not kept).
    const vote = (update_id: number, option_ids: number[]) =>
      hook({ update_id, poll_answer: { poll_id: pollId, user: ANU, option_ids } });
    await vote(5001, [0]);
    await vote(5003, [1]);
    await vote(5002, [0]);
    await vote(5004, [1]);
    expect(await count()).toBe(8);
    expect(await newest()).toMatchObject({
      by: "Test Anu",
      kind: "vote",
      what: { from: ["Saturday"], to: ["Sunday"] },
    });

    // A list: the words as they were and as they are; the same change sent again is one.
    await edit(await anu(), { kind: "set", row: { id: "a", title: "Welcome and tea" } }, "kept-set");
    await edit(await anu(), { kind: "set", row: { id: "a", title: "Welcome and tea" } }, "kept-set");
    expect(await count()).toBe(9);
    expect(await newest()).toMatchObject({
      kind: "list",
      what: {
        block: "Running order",
        change: "set",
        changed: [{ from: { id: "a", title: "Welcome" }, to: { id: "a", title: "Welcome and tea" } }],
        added: [],
        removed: [],
        moved: false,
      },
    });
    await edit(await anu(), { kind: "move", id: "b", after: null }, "kept-move");
    expect((await newest()).what).toMatchObject({ change: "move", moved: true, changed: [] });
    await edit(await anu(), { kind: "remove", id: "b" }, "kept-remove");
    expect((await newest()).what).toMatchObject({ removed: [{ id: "b", title: "Budget" }] });
    await edit(await anu(), { kind: "undo" }, "kept-undo");
    expect((await newest()).what).toMatchObject({ change: "undo", added: [{ id: "b", title: "Budget" }] });

    // Far more changes than Undo remembers: every one is still there, read a part at a time.
    for (let i = 0; i < 30; i++)
      await edit(await anu(), { kind: "set", row: { id: "a", title: `Welcome ${i}` } }, `kept-many-${i}`);
    expect(await count()).toBe(42);
    const seen: string[] = [];
    let before: number | null = null;
    do {
      const part: Told = await told(`?limit=10${before ? `&before=${before}` : ""}`);
      seen.push(...part.activity.map((a) => a.id));
      before = part.next;
    } while (before);
    expect(new Set(seen).size).toBe(42);
    // On one page: not the answer given in the chat, nor the votes.
    const onPage = (await told(`?page_id=${page.id}&limit=200`)).activity;
    expect(onPage.length).toBe(39);
    expect(onPage.every((a) => a.page_id === page.id)).toBe(true);

    // Replacing what the page says keeps what was done on it.
    const again = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title: "Residents' meeting", blocks: [{ type: "lines", items: ["Moved to Sunday"] }] },
      idempotencyKey: "tele-kept-replace",
    });
    expect(again.status).toBe(200);
    expect(await count()).toBe(42);

    // Only someone who has the group linked reads it; unlinked, it is gone.
    const other = await signUp("Test Tele Kept Other");
    expect((await call(`/api/telegram/groups/${group.id}/activity`, { cookie: other.cookie })).status).toBe(
      404,
    );
    expect((await call(`/api/telegram/groups/${group.id}/activity`)).status).toBe(401);
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const back = await link(me, chat);
    expect(
      await json<Told>(await call(`/api/telegram/groups/${back.group.id}/activity`, { cookie: me.cookie })),
    ).toMatchObject({ activity: [] });
  });
});
