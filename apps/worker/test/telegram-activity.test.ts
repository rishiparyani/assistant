// Everything people in a group do that changes something is kept, with who, what and when
// (decision "Everything is kept"): fake people, fake words.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeLastMessageId,
  fakeMembers,
  fakeRewrites,
  fakeSent,
  initDataHash,
} from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, forum, hook, link, said, tap, topicNotice, topicsOf } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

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

  it("lets the group change the label at the top, and tells the group what people change", async () => {
    const me = await signUp("Test Tele Told");
    const { chat, group } = await link(me);
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const posted = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Meeting on Saturday\nIn the hall",
        buttons: [{ text: "Coming" }, { text: "Not coming" }],
      },
      idempotencyKey: "tele-told-post",
    });
    const post = (await json<{ message: { id: string } }>(posted)).message.id;
    const blocks = [
      { type: "header", label: "Not confirmed", labels: ["Not confirmed", "Confirmed", "Called off"] },
      { type: "checklist", heading: "To bring", items: ["Plates"] },
      { type: "choices", id: "days", heading: "Which day?", options: ["Sat", "Sun"] },
      {
        type: "list",
        heading: "Running order",
        rows: [
          { id: "a", title: "Welcome" },
          { id: "b", title: "Budget" },
        ],
      },
      { type: "polls" },
    ];
    const page = async (key: string, notify: boolean) => {
      const made = await call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: { title: "Residents' meeting", blocks, notify },
        idempotencyKey: key,
      });
      expect(made.status).toBe(201);
      const { page } = await json<{ page: { id: string; link: string } }>(made);
      return { id: page.id, param: new URL(page.link).searchParams.get("startapp")! };
    };
    const quiet = await page("tele-told-quiet", false);
    const loud = await page("tele-told-loud", true);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    let seq = 0;
    const mark = async (
      p: { param: string },
      who: { id: number; first_name: string },
      block: string,
      item: string,
      on = true,
      at = ++seq,
    ) =>
      call(`${APP}/mark`, {
        body: { init_data: await initData(who.id, p.param, who.first_name), block, item, on, seq: at },
      });
    type Seen = { page: { blocks: { type: string; label?: string; can_set?: boolean }[] } };
    const top = async (p: { param: string }, who: { id: number; first_name: string }) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, p.param, who.first_name) } }),
        )
      ).page.blocks[0]!;
    const said0 = fakeSent.length;
    const lines = () => fakeSent.slice(said0).map((m) => m.text);
    const settle = (n: number) => vi.waitFor(() => expect(lines()).toHaveLength(n));

    // A page that doesn't ask for it says nothing; the label still changes for everyone.
    expect(await top(quiet, ANU)).toMatchObject({ label: "Not confirmed", can_set: true });
    expect((await mark(quiet, ANU, "#label", "Confirmed")).status).toBe(200);
    expect(await top(quiet, BIJU)).toMatchObject({ label: "Confirmed" });
    await mark(quiet, ANU, "To bring", "Plates");
    // Not a label the page may take; and a guest reads only.
    expect((await mark(quiet, ANU, "#label", "Anything")).status).toBe(404);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-told-guests",
    });
    expect(await top(quiet, BIJU)).toMatchObject({ can_set: false });
    expect((await mark(quiet, BIJU, "#label", "Called off")).status).toBe(404);
    expect(await top(quiet, ANU)).toMatchObject({ label: "Confirmed" });
    // An older change of theirs arriving late changes nothing.
    await mark(quiet, ANU, "#label", "Called off", true, 1);
    expect(await top(quiet, ANU)).toMatchObject({ label: "Confirmed" });
    expect(lines()).toEqual([]);
    // It is kept, from what to what.
    const kept = await json<{ activity: { kind: string; by: string; what: unknown }[] }>(
      await call(`/api/telegram/groups/${group.id}/activity?page_id=${quiet.id}`, { cookie: me.cookie }),
    );
    expect(kept.activity.find((a) => a.kind === "label")).toMatchObject({
      by: "Test Anu",
      what: { from: "Not confirmed", to: "Confirmed" },
    });

    // A page that asks: a line each, at once, naming who. The same change twice is one line.
    await mark(loud, ANU, "#label", "Confirmed");
    await settle(1);
    await mark(loud, ANU, "#label", "Confirmed");
    await mark(loud, ANU, "To bring", "Plates");
    await settle(2);
    await mark(loud, ANU, "To bring", "Plates", false);
    await mark(loud, BIJU, "days", "Sun");
    await settle(4);
    await call(`${APP}/pick`, {
      body: { init_data: await initData(ANU.id, loud.param, "Test Anu"), message: post, choice: 0, seq: 1 },
    });
    await settle(5);
    expect(lines()).toEqual([
      `Test Anu changed "Residents' meeting" from Not confirmed to Confirmed`,
      `Test Anu ticked "Plates" (To bring)`,
      `Test Anu unticked "Plates" (To bring)`,
      `Test Biju picked Sun (Which day?)`,
      `Test Anu answered "Coming" (Meeting on Saturday)`,
    ]);
    expect(JSON.stringify(fakeSent[fakeSent.length - 1]!.keyboard)).toContain(loud.id);
    // An answer tapped in the chat itself gets no line: the post already shows it.
    await tap(chat, fakeLastMessageId() - 100, BIJU, "c:0", "told-tap-none");

    // A list: nothing while they are at it, then one line for all of it.
    let n = 0;
    const edit = async (e: Record<string, unknown>) =>
      expect(
        (
          await call(`${APP}/edit`, {
            body: {
              init_data: await initData(ANU.id, loud.param, "Test Anu"),
              block: "Running order",
              key: `told-edit-${++n}`,
              edit: e,
            },
          })
        ).status,
      ).toBe(200);
    const pass = async () => {
      await runInDurableObject(stubOf(chat), (_o, state) => {
        state.storage.sql.exec(
          `update page_tells set due_at = '2000-01-01T00:00:00.000Z' where due_at is not null`,
        );
      });
      await runDurableObjectAlarm(stubOf(chat));
    };
    await edit({ kind: "add", row: { id: "c", title: "Repairs" }, after: "b" });
    await edit({ kind: "add", row: { id: "d", title: "Parking" }, after: "c" });
    await edit({ kind: "set", row: { id: "a", title: "Welcome and tea" } });
    await edit({ kind: "remove", id: "d" });
    await edit({ kind: "move", id: "b", after: null });
    await runDurableObjectAlarm(stubOf(chat));
    expect(lines()).toHaveLength(5);
    await pass();
    expect(lines()[5]).toBe("Test Anu changed Running order: added 1, changed 1, reordered");
    const line = fakeLastMessageId();
    // They carry on soon after: the same line is rewritten, no new one.
    const rewrites = fakeRewrites.length;
    await edit({ kind: "remove", id: "c" });
    await pass();
    expect(lines()).toHaveLength(6);
    expect(fakeRewrites.slice(rewrites)).toMatchObject([
      { messageId: line, text: "Test Anu changed Running order: changed 1, reordered" },
    ]);
    // Long after, a change is a new line; one that comes to nothing is none.
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(`update page_tells set until = '2000-01-01T00:00:00.000Z'`);
    });
    await edit({ kind: "add", row: { id: "e", title: "Any other business" }, after: null });
    await edit({ kind: "remove", id: "e" });
    await pass();
    expect(lines()).toHaveLength(6);
    await edit({ kind: "add", row: { id: "f", title: "Thanks" }, after: null });
    await pass();
    expect(lines()[6]).toBe("Test Anu changed Running order: added 1");

    // The page taken down while a line waits: nothing more is said.
    await edit({ kind: "remove", id: "f" });
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${loud.id}`, {
          method: "DELETE",
          cookie: me.cookie,
          idempotencyKey: "tele-told-remove",
        })
      ).status,
    ).toBe(200);
    await pass();
    expect(lines()).toHaveLength(7);
  });

  it("a deleted topic takes the answers given in it, even ones whose post was let go long ago", async () => {
    const me = await signUp("Test Tele Kept Topic");
    const { chat, group } = await link(me, forum("Test Kept Building"));
    await hook(topicNotice(chat, 60, 60, { forum_topic_created: { name: "Meeting" } }));
    const meeting = (await topicsOf(me.cookie, group.id)).find((t) => t.name === "Meeting")!;
    const post = async (key: string, topic_id?: string) => {
      const made = await call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: {
          text: "Coming on Saturday?",
          topic_id,
          buttons: [{ text: "Coming" }, { text: "Not coming" }],
        },
        idempotencyKey: key,
      });
      expect(made.status).toBe(201);
      return fakeLastMessageId();
    };
    const inTopic = await post("tele-kept-t1", meeting.id);
    const outside = await post("tele-kept-t2");
    await tap(chat, inTopic, BIJU, "c:0", "kept-topic-tap-1");
    await tap(chat, outside, BIJU, "c:1", "kept-topic-tap-2");
    const kinds = async () =>
      (
        await json<Told>(await call(`/api/telegram/groups/${group.id}/activity`, { cookie: me.cookie }))
      ).activity.map((a) => a.what.to);
    expect(await kinds()).toEqual(["Not coming", "Coming"]);
    // The post in the topic is let go, as the group's older messages are in time.
    await runInDurableObject(stubOf(chat), (_o, state) => {
      for (const table of ["messages", "answers", "taps"])
        state.storage.sql.exec(`delete from ${table} where tg_id = ?`, inTopic);
    });
    expect(await kinds()).toEqual(["Not coming", "Coming"]);
    const asked = await call(`/api/telegram/groups/${group.id}/topics/${meeting.id}/delete-request`, {
      cookie: me.cookie,
      body: {},
      idempotencyKey: "tele-kept-topic-delete",
    });
    expect(asked.status).toBe(201);
    const approve = fakeSent
      .at(-1)!
      .keyboard!.flat()
      .find((k) => k.text === "Approve") as { callback_data: string };
    // Whoever linked the group approves, in the bot's private chat.
    const linker = { id: 501, first_name: "Test" };
    await tap({ id: linker.id, type: "private" } as unknown as Chat, 1, linker, approve.callback_data);
    await vi.waitFor(async () => expect(await kinds()).toEqual(["Not coming"]));
  });

  it("the bot changes a page's label when someone who may asks it, and says only what happened", async () => {
    const me = await signUp("Test Tele Bot Label");
    const { chat, group } = await link(me);
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/replies`, {
          method: "PUT",
          cookie: me.cookie,
          body: { on: true },
          idempotencyKey: "tele-botlabel-on",
        })
      ).status,
    ).toBe(200);
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Residents' meeting",
        notify: true,
        blocks: [{ type: "header", label: "Not confirmed", labels: ["Not confirmed", "Confirmed"] }],
      },
      idempotencyKey: "tele-botlabel-page",
    });
    const { page } = await json<{ page: { id: string } }>(made);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-botlabel-guests",
    });
    let n = 1000;
    const mention = [{ type: "mention", offset: 0, length: 14 }];
    const ask = async (who: { id: number; first_name: string }, words: string) => {
      const before = fakeSent.length;
      await hook(said(chat, ++n, `@fake_test_bot ${words}`, { from: who, entities: mention }));
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      return fakeSent.slice(before).map((m) => m.text);
    };
    const label = async () =>
      (
        await json<{ page: { blocks: { label?: string }[] } }>(
          await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
        )
      ).page.blocks[0]!.label;
    const set = (to: string, id = page.id) => `Test look up set_label {"page":"${id}","label":"${to}"}`;

    // A guest asks: refused by the app, and the bot is told so.
    expect((await ask(BIJU, set("Confirmed"))).join(" ")).toContain("only reads this group's pages");
    expect(await label()).toBe("Not confirmed");
    // Not a label the page takes; not a page of this part of the chat.
    expect((await ask(ANU, set("Anything"))).join(" ")).toContain(
      "can only say one of: Not confirmed, Confirmed",
    );
    expect((await ask(ANU, set("Confirmed", "01ARZ3NDEKTSV4RRFFQ69G5FAV"))).join(" ")).toContain(
      "no such page",
    );
    expect(await label()).toBe("Not confirmed");
    // A guest's ask and a member's words waiting on the same answer: nobody's right is lent.
    {
      const before = fakeSent.length;
      await hook(said(chat, ++n, `@fake_test_bot ${set("Confirmed")}`, { from: BIJU, entities: mention }));
      await hook(said(chat, ++n, "@fake_test_bot and hello", { from: ANU, entities: mention }));
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      expect(
        fakeSent
          .slice(before)
          .map((m) => m.text)
          .join(" "),
      ).toContain("more than one person wrote");
      expect(await label()).toBe("Not confirmed");
    }
    // Someone who may: changed, the group told by the usual line, and kept with who asked.
    const said1 = await ask(ANU, set("Confirmed"));
    expect(said1.join(" ")).toContain(`Done: "Residents' meeting" now says Confirmed.`);
    await vi.waitFor(() =>
      expect(fakeSent.map((m) => m.text)).toContain(
        `Test Anu changed "Residents' meeting" from Not confirmed to Confirmed`,
      ),
    );
    expect(await label()).toBe("Confirmed");
    const kept = await json<Told>(
      await call(`/api/telegram/groups/${group.id}/activity?page_id=${page.id}`, { cookie: me.cookie }),
    );
    expect(kept.activity[0]).toMatchObject({ by: "Test Anu", kind: "label", what: { to: "Confirmed" } });
    // Asked again: nothing to change, and no second line.
    expect((await ask(ANU, set("Confirmed"))).join(" ")).toContain("already says Confirmed");
    expect(kept.activity.filter((a) => a.kind === "label")).toHaveLength(1);
  });
  it("a time that is a guess says so until someone in the group sets it, on the page or by asking the bot", async () => {
    const me = await signUp("Test Tele Time");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/replies`, {
      method: "PUT",
      cookie: me.cookie,
      body: { on: true },
      idempotencyKey: "tele-time-on",
    });
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    const make = async (key: string, header: Record<string, unknown>) => {
      const made = await call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: { title: "Residents' meeting", notify: true, blocks: [{ type: "header", ...header }] },
        idempotencyKey: key,
      });
      expect(made.status).toBe(201);
      const { page } = await json<{ page: { id: string; link: string } }>(made);
      return { id: page.id, param: new URL(page.link).searchParams.get("startapp")! };
    };
    const guess = await make("tele-time-guess", { at: "2031-03-08T18:00:00+05:30", tbc: true });
    const fixed = await make("tele-time-fixed", { at: "2031-03-08T18:00:00+05:30" });
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-time-guests",
    });
    const mark = async (
      p: { param: string },
      who: { id: number; first_name: string },
      item: string,
      seq: number,
    ) =>
      call(`${APP}/mark`, {
        body: {
          init_data: await initData(who.id, p.param, who.first_name),
          block: "#time",
          item,
          on: true,
          seq,
        },
      });
    type Top = { at?: string; tbc?: boolean; time_open?: boolean; can_time?: boolean };
    const top = async (p: { param: string }, who: { id: number; first_name: string }) =>
      (
        await json<{ page: { blocks: Top[] } }>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, p.param, who.first_name) } }),
        )
      ).page.blocks[0]!;

    // A guess is the group's to set, never a guest's; a time nobody opened is nobody's to change.
    expect(await top(guess, ANU)).toMatchObject({ tbc: true, can_time: true });
    expect(await top(guess, BIJU)).toMatchObject({ tbc: true, can_time: false });
    expect((await top(fixed, ANU)).can_time).toBeUndefined();
    expect((await mark(guess, BIJU, "19:30", 1)).status).toBe(404);
    expect((await mark(fixed, ANU, "19:30", 1)).status).toBe(404);
    // Not a time of day.
    expect((await mark(guess, ANU, "25:00", 1)).status).toBe(404);
    expect((await mark(guess, ANU, "7 pm", 2)).status).toBe(404);
    expect(await top(guess, ANU)).toMatchObject({ at: "2031-03-08T18:00:00+05:30", tbc: true });

    // Set: the same day and clock, no longer a guess, still theirs to change, and the group is told.
    expect((await mark(guess, ANU, "19:30", 3)).status).toBe(200);
    const now = await top(guess, BIJU);
    expect(now).toMatchObject({ at: "2031-03-08T19:30:00+05:30", time_open: true });
    expect(now.tbc).toBeUndefined();
    await vi.waitFor(() =>
      expect(fakeSent.map((m) => m.text)).toContain(
        `Test Anu set the time of "Residents' meeting" to 7:30 PM`,
      ),
    );
    // The same tap delivered again, and an older one arriving late, change nothing.
    await mark(guess, ANU, "19:30", 3);
    await mark(guess, ANU, "08:00", 2);
    expect((await top(guess, ANU)).at).toBe("2031-03-08T19:30:00+05:30");

    // Asked of the bot: as the person who asked, under the same rule.
    let n = 1000;
    const mention = [{ type: "mention", offset: 0, length: 14 }];
    const ask = async (who: { id: number; first_name: string }, id: string, time: string) => {
      const before = fakeSent.length;
      await hook(
        said(chat, ++n, `@fake_test_bot Test look up set_time {"page":"${id}","time":"${time}"}`, {
          from: who,
          entities: mention,
        }),
      );
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      return fakeSent
        .slice(before)
        .map((m) => m.text)
        .join(" ");
    };
    expect(await ask(BIJU, guess.id, "20:00")).toContain("only reads this group's pages");
    expect(await ask(ANU, fixed.id, "20:00")).toContain("can't be changed from here");
    expect(await ask(ANU, guess.id, "8 pm")).toContain("must be like 18:30");
    expect((await top(guess, ANU)).at).toBe("2031-03-08T19:30:00+05:30");
    expect(await ask(ANU, guess.id, "20:00")).toContain(`is now at 8:00 PM, the same day`);
    expect((await top(guess, ANU)).at).toBe("2031-03-08T20:00:00+05:30");
    expect(await ask(ANU, guess.id, "20:00")).toContain("already at 8:00 PM");
    const kept = await json<Told>(
      await call(`/api/telegram/groups/${group.id}/activity?page_id=${guess.id}`, { cookie: me.cookie }),
    );
    expect(kept.activity.filter((a) => a.kind === "time").map((a) => a.what)).toEqual([
      { from: "19:30", to: "20:00" },
      { from: "18:00", to: "19:30" },
    ]);

    // Changed through the account, the page keeps what it was sent; a guess confirmed as it stands is told too.
    const again = await make("tele-time-again", { at: "2031-03-09T10:00:00+05:30", tbc: true });
    expect((await mark(again, ANU, "10:00", 1)).status).toBe(200);
    expect((await top(again, ANU)).tbc).toBeUndefined();
    await vi.waitFor(() =>
      expect(fakeSent.map((m) => m.text)).toContain(
        `Test Anu confirmed the time of "Residents' meeting": 10:00 AM`,
      ),
    );
  });
});
