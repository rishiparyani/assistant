// Telegram groups for outside assistants (decision 2026-12-14): the webhook, linking a group
// with a code, reading and posting, and who may. Telegram itself is a stand-in
// (TELEGRAM_FAKE); every name and message here is made up.
import { describe, expect, it, vi } from "vitest";
import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeBot,
  fakeEdits,
  fakeLastMessageId,
  fakeMembers,
  fakePins,
  fakeUnpins,
  initDataHash,
  fakeNext,
  fakeRewrites,
  fakeSent,
  fakeToasts,
  fakeTopics,
  fakeMessagesDeleted,
  fakeTopicsDeleted,
  webhookSecret,
} from "../src/core/telegram/client.ts";
import { groupMoved, redeemCode, unlinkTelegramGroup } from "../src/core/telegram/service.ts";
import { ensureTelegramWebhook, linkCommand, toIncoming, toTopicEvent } from "../src/core/telegram/routes.ts";
import { ListRowSchema } from "../src/core/telegram/pages.ts";
import { telegramOperations } from "../src/core/telegram/operations.ts";
import { toolList } from "../src/core/mcp/server.ts";

const HOOK = "/api/telegram/webhook";
const secret = () => webhookSecret({ TELEGRAM_FAKE: "1" }) as Promise<string>;
const db = () => (env as unknown as { DB: D1Database }).DB;

let chatSeq = 0;
let updateSeq = 1000;
const newChat = (title = "Test Flat 4B") => ({ id: -1001000000000 - ++chatSeq, type: "supergroup", title });
type Chat = ReturnType<typeof newChat>;

async function hook(update: Record<string, unknown>, headers?: Record<string, string>) {
  return call(HOOK, {
    body: { update_id: ++updateSeq, ...update },
    headers: headers ?? { "x-telegram-bot-api-secret-token": await secret() },
  });
}

const said = (chat: Chat, id: number, text: string, extra: Record<string, unknown> = {}) => ({
  message: {
    message_id: id,
    date: 1_800_000_000 + id,
    chat,
    from: { id: 501, first_name: "Test", last_name: "Neighbour" },
    text,
    ...extra,
  },
});

/** Links a fresh group to this person the way they would: ask for a code, send it there. */
async function link(me: Awaited<ReturnType<typeof signUp>>, chat = newChat()) {
  const made = await call("/api/telegram/link-code", { cookie: me.cookie, body: {} });
  expect(made.status).toBe(201);
  const { code } = await json<{ code: string }>(made);
  expect((await hook(said(chat, 1, `/link ${code}`))).status).toBe(200);
  const { groups } = await json<{ groups: { id: string; title: string; messages_kept: number }[] }>(
    await call("/api/telegram/groups", { cookie: me.cookie }),
  );
  const group = groups.find((g) => g.title === chat.title)!;
  expect(group).toBeTruthy();
  return { chat, group, code };
}

const read = async (cookie: string, groupId: string, query = "") =>
  call(`/api/telegram/groups/${groupId}/messages${query}`, { cookie });

describe("Telegram groups", () => {
  it("answers nothing to a caller without Telegram's secret", async () => {
    const chat = newChat();
    expect((await hook(said(chat, 1, "hello"), {})).status).toBe(404);
    expect((await hook(said(chat, 1, "hello"), { "x-telegram-bot-api-secret-token": "wrong" })).status).toBe(
      404,
    );
  });

  it("takes Telegram's call as Telegram makes it: no cookie, origin or idempotency key", async () => {
    const res = await (exports as unknown as { default: Fetcher }).default.fetch(
      `http://localhost:8787${HOOK}`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": await secret() },
        body: JSON.stringify({ update_id: 1, message: said(newChat(), 1, "hello").message }),
      },
    );
    expect(res.status).toBe(200);
    // Something that isn't an update is acknowledged, never an error Telegram would retry.
    const odd = await call(HOOK, {
      raw: "not json",
      headers: { "x-telegram-bot-api-secret-token": await secret() },
    });
    expect(odd.status).toBe(200);
  });

  it("keeps nothing from a group nobody linked", async () => {
    const me = await signUp("Test Tele One");
    const chat = newChat("Test Unlinked");
    expect((await hook(said(chat, 5, "before anyone linked"))).status).toBe(200);
    const { chat: same, group } = await link(me, chat);
    expect(same.id).toBe(chat.id);
    const page = await json<{ messages: { text: string }[] }>(await read(me.cookie, group.id));
    // Not the earlier message, and never the /link line itself (it carried the code).
    expect(page.messages).toEqual([]);
  });

  it("links with a one-use code, says so in the group, then keeps and returns messages", async () => {
    const me = await signUp("Test Tele Two");
    const before = fakeSent.length;
    const { chat, group, code } = await link(me);
    expect(fakeSent.slice(before).at(-1)?.text).toContain("Linked to Test Tele Two's Gigspree");
    // The code is spent: a second group can't use it.
    const other = newChat("Test Other Group");
    await hook(said(other, 1, `/link ${code}`));
    expect(fakeSent.at(-1)?.text).toContain("isn't right or has run out");
    await hook(said(chat, 2, "Water tank cleaning on Sunday"));
    await hook(said(chat, 3, "", { text: undefined, photo: [{}], caption: "the notice" }));
    await hook(said(chat, 4, "Thanks", { reply_to_message: { message_id: 2 } }));
    // Delivered twice, and an edit arriving, then an older copy arriving late.
    await hook(said(chat, 4, "Thanks", { reply_to_message: { message_id: 2 } }));
    await hook({
      edited_message: {
        ...said(chat, 2, "Water tank cleaning on Saturday").message,
        edit_date: 1_800_000_500,
      },
    });
    await hook(said(chat, 2, "Water tank cleaning on Sunday"));
    const page = await json<{
      messages: {
        id: string;
        from: string;
        kind: string;
        text: string;
        reply_to: string | null;
        edited: boolean;
      }[];
      more: boolean;
    }>(await read(me.cookie, group.id));
    expect(page.messages.map((m) => [m.kind, m.text, m.edited])).toEqual([
      ["text", "Water tank cleaning on Saturday", true],
      ["photo", "the notice", false],
      ["text", "Thanks", false],
    ]);
    expect(page.messages[0]!.from).toBe("Test Neighbour");
    expect(page.messages[2]!.reply_to).toBe(page.messages[0]!.id);
    expect(page.more).toBe(false);
    // Paging: what came since the first, and what was before the last.
    const since = await json<{ messages: { text: string }[] }>(
      await read(me.cookie, group.id, `?after=${page.messages[0]!.id}`),
    );
    expect(since.messages.map((m) => m.text)).toEqual(["the notice", "Thanks"]);
    const back = await json<{ messages: { text: string }[]; more: boolean }>(
      await read(me.cookie, group.id, `?before=${page.messages[2]!.id}&limit=1`),
    );
    expect(back.messages.map((m) => m.text)).toEqual(["the notice"]);
    expect(back.more).toBe(true);
  });

  it("is only for the person who linked it", async () => {
    const me = await signUp("Test Tele Three");
    const them = await signUp("Test Tele Stranger");
    const { chat, group } = await link(me);
    await hook(said(chat, 2, "Only for the flat"));
    expect((await read(them.cookie, group.id)).status).toBe(404);
    const send = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: them.cookie,
      body: { text: "hello from a stranger" },
    });
    expect(send.status).toBe(404);
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: them.cookie })).status,
    ).toBe(404);
    const theirs = await json<{ groups: unknown[] }>(
      await call("/api/telegram/groups", { cookie: them.cookie }),
    );
    expect(theirs.groups).toEqual([]);
    // The person who linked it still reads it.
    expect(JSON.stringify(await json(await read(me.cookie, group.id)))).toContain("Only for the flat");
  });

  it("posts once per key, as a reply when asked, and keeps what it posted", async () => {
    const me = await signUp("Test Tele Four");
    const { chat, group } = await link(me);
    await hook(said(chat, 2, "Who has the terrace key?"));
    const first = (await json<{ messages: { id: string }[] }>(await read(me.cookie, group.id))).messages[0]!;
    const before = fakeSent.length;
    const body = { text: "It is with the watchman.", reply_to: first.id };
    const a = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body,
      idempotencyKey: "tele-send-1",
    });
    expect(a.status).toBe(201);
    const b = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body,
      idempotencyKey: "tele-send-1",
    });
    expect(b.status).toBe(201);
    expect((await json<{ message: { id: string } }>(b)).message.id).toBe(
      (await json<{ message: { id: string } }>(a)).message.id,
    );
    // Sent to Telegram once, to this chat, as a reply to that message.
    expect(fakeSent.slice(before)).toEqual([
      { chatId: String(chat.id), text: "It is with the watchman.", replyTo: 2, topic: null },
    ]);
    // The same key with other words is refused, not posted.
    const c = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Something else" },
      idempotencyKey: "tele-send-1",
    });
    expect(c.status).toBe(409);
    expect(fakeSent.length).toBe(before + 1);
    const page = await json<{ messages: { text: string; from_bot: boolean; reply_to: string | null }[] }>(
      await read(me.cookie, group.id),
    );
    expect(page.messages.at(-1)).toMatchObject({
      text: "It is with the watchman.",
      from_bot: true,
      reply_to: first.id,
    });
  });

  it("never posts twice for one key when Telegram's answer is lost", async () => {
    const me = await signUp("Test Tele Lost");
    const { group } = await link(me);
    const before = fakeSent.length;
    const post = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Meeting at 7 in the lobby" },
        idempotencyKey: "tele-lost-1",
      });
    // Telegram posts it, but its answer never arrives: the outcome isn't known.
    fakeNext.lost = true;
    const first = await post();
    expect(first.status).toBe(409);
    expect((await json<{ error: { details: { reason: string } } }>(first)).error.details.reason).toBe(
      "send_outcome_unknown",
    );
    // The retry with the same key is refused the same way, and nothing more reaches Telegram.
    const again = await post();
    expect(again.status).toBe(409);
    expect(fakeSent.length).toBe(before + 1);
    // A refusal from Telegram is different: nothing was posted, so the same key may try again.
    // (Covered by the bot-removed case below: a 409 there, then a post once it is back.)
  });

  it("keeps nothing from a send that finishes after the group was taken off", async () => {
    const me = await signUp("Test Tele Late");
    const { chat, group } = await link(me);
    let release!: () => void;
    fakeNext.hold = new Promise<void>((r) => (release = r));
    const sending = call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Sent just before leaving" },
    });
    // Let the send reach Telegram and wait there, then take the group off.
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const gone = await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie });
    expect(await json(gone)).toMatchObject({ messages_removed: true });
    release();
    expect((await sending).status).toBe(409);
    const again = await link(me, chat);
    const page = await json<{ messages: unknown[] }>(await read(me.cookie, again.group.id));
    expect(page.messages).toEqual([]);
  });

  it("keeps an earlier link code good when another is asked for", async () => {
    const me = await signUp("Test Tele Codes");
    const ask = async () =>
      (await json<{ code: string }>(await call("/api/telegram/link-code", { cookie: me.cookie, body: {} })))
        .code;
    const first = await ask();
    const second = await ask();
    expect(second).not.toBe(first);
    const chat = newChat("Test Code Group");
    const before = fakeSent.length;
    await hook(said(chat, 1, `/link ${first}`));
    expect(fakeSent.slice(before).at(-1)?.text).toContain("Linked to Test Tele Codes's Gigspree");
    // Only a handful at once: the oldest of many is gone.
    const many = [];
    for (let i = 0; i < 6; i++) many.push(await ask());
    const other = newChat("Test Many Codes");
    await hook(said(other, 1, `/link ${many[0]}`));
    expect(fakeSent.at(-1)?.text).toContain("isn't right or has run out");
    await hook(said(other, 2, `/link ${many[5]}`));
    expect(fakeSent.at(-1)?.text).toContain("Linked to");
  });

  it("finishes a link on the second delivery when the list could not be written the first time", async () => {
    const me = await signUp("Test Tele Link Twice");
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    const chat = { ...newChat("Test Half Link"), id: String(-1001000000000 - ++chatSeq) };
    const real = db();
    let failed = false;
    // The list of groups can't be written the first time.
    const flakyDb = {
      prepare: (sql: string) => {
        if (sql.includes("insert into telegram_links") && !failed) {
          failed = true;
          throw new Error("the database was busy");
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;
    const flakyEnv = { DB: flakyDb, TELEGRAM: (env as unknown as Env).TELEGRAM };
    await expect(redeemCode(flakyEnv, made.code, chat)).rejects.toThrow();
    // The same message again: the code is still good, the link is finished and reads as new.
    expect(await redeemCode(flakyEnv, made.code, chat)).toMatchObject({
      name: "Test Tele Link Twice",
      already: false,
    });
    const list = await json<{ groups: { title: string }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    expect(list.groups.map((g) => g.title)).toContain("Test Half Link");
    // And the code is used up now.
    expect(
      await redeemCode(flakyEnv, made.code, { ...chat, id: String(-1001000000000 - ++chatSeq) }),
    ).toBeNull();
  });

  it("keeps a group linked again when the old unlink is sent once more", async () => {
    const me = await signUp("Test Tele Unlink Twice");
    const { chat, group } = await link(me, newChat("Test Linked Again"));
    const unlink = () =>
      call(`/api/telegram/groups/${group.id}`, {
        method: "DELETE",
        cookie: me.cookie,
        idempotencyKey: "tele-unlink-old-1",
      });
    expect((await unlink()).status).toBe(200);
    await link(me, chat);
    // The same request again (a retry that arrives late): answered, and the new link stays.
    expect((await unlink()).status).toBe(200);
    const list = await json<{ groups: { id: string }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    expect(list.groups.map((g) => g.id)).toContain(group.id);
    expect((await read(me.cookie, group.id)).status).toBe(200);
  });

  it("gives a link code to the first group it is sent in, and to no other", async () => {
    const me = await signUp("Test Tele One Group");
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    const first = { id: String(-1001000000000 - ++chatSeq), title: "Test First Group", type: "supergroup" };
    const second = { id: String(-1001000000000 - ++chatSeq), title: "Test Second Group", type: "supergroup" };
    const real = db();
    let failed = false;
    // The first group's link stops half-way...
    const flakyDb = {
      prepare: (sql: string) => {
        if (sql.includes("insert into telegram_links") && !failed) {
          failed = true;
          throw new Error("the database was busy");
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;
    const flakyEnv = { DB: flakyDb, TELEGRAM: (env as unknown as Env).TELEGRAM };
    await expect(redeemCode(flakyEnv, made.code, first)).rejects.toThrow();
    // ...and meanwhile the code is no good anywhere else, but still good where it was sent.
    expect(await redeemCode(flakyEnv, made.code, second)).toBeNull();
    expect(await redeemCode(flakyEnv, made.code, first)).toMatchObject({ already: false });
    // Sent in two groups at once, one gets it.
    const again = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    const a = { id: String(-1001000000000 - ++chatSeq), title: "Test Race A", type: "supergroup" };
    const b = { id: String(-1001000000000 - ++chatSeq), title: "Test Race B", type: "supergroup" };
    const both = await Promise.all([
      redeemCode(flakyEnv, again.code, a),
      redeemCode(flakyEnv, again.code, b),
    ]);
    expect(both.filter(Boolean)).toHaveLength(1);
  });

  it("finishes a group's move on the second delivery when the first stopped half-way", async () => {
    const me = await signUp("Test Tele Move Twice");
    const { chat, group } = await link(me, { ...newChat("Test Half Move"), type: "group" });
    const next = { id: String(chat.id - 7_000_000), title: chat.title, type: "supergroup" };
    const real = (env as unknown as Env).TELEGRAM;
    let failed = false;
    // The new group's object can't be reached the first time.
    const flaky = {
      getByName: (name: string) => {
        if (name === `tg:${next.id}` && !failed) {
          failed = true;
          return {
            aliasTo: async () => {
              throw new Error("the object was reset");
            },
          };
        }
        return real.getByName(name);
      },
    } as unknown as Env["TELEGRAM"];
    const flakyEnv = { DB: db(), TELEGRAM: flaky };
    await expect(groupMoved(flakyEnv, String(chat.id), next)).rejects.toThrow();
    // Still readable where it was, and still listed.
    expect((await read(me.cookie, group.id)).status).toBe(200);
    await groupMoved(flakyEnv, String(chat.id), next);
    await hook(said({ id: Number(next.id), type: "supergroup", title: chat.title }, 1, "After the move"));
    const page = await json<{ messages: { text: string }[] }>(await read(me.cookie, group.id));
    expect(page.messages.map((m) => m.text)).toEqual(["After the move"]);
    const list = await json<{ groups: { id: string }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    expect(list.groups.map((g) => g.id)).toContain(group.id);
  });

  it("stops posting once the bot is removed, and starts again when it is back", async () => {
    const me = await signUp("Test Tele Five");
    const { chat, group } = await link(me);
    await hook({ my_chat_member: { chat, new_chat_member: { status: "kicked" } } });
    const list = await json<{ groups: { id: string; bot_in_group: boolean }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    expect(list.groups.find((g) => g.id === group.id)?.bot_in_group).toBe(false);
    const send = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Anyone there?" },
    });
    expect(send.status).toBe(409);
    await hook({ my_chat_member: { chat, new_chat_member: { status: "member" } } });
    expect(
      (await call(`/api/telegram/groups/${group.id}/messages`, { cookie: me.cookie, body: { text: "Back" } }))
        .status,
    ).toBe(201);
  });

  it("knows the bot is back from something said in the group after it left, not from an old message arriving late", async () => {
    const me = await signUp("Test Tele Bot Swapped");
    const { chat, group } = await link(me);
    const inGroup = async () =>
      (
        await json<{ groups: { id: string; bot_in_group: boolean }[] }>(
          await call("/api/telegram/groups", { cookie: me.cookie }),
        )
      ).groups.find((g) => g.id === group.id)?.bot_in_group;
    const send = (text: string) =>
      call(`/api/telegram/groups/${group.id}/messages`, { cookie: me.cookie, body: { text } });
    await hook({ my_chat_member: { chat, new_chat_member: { status: "left" } } });
    // A message from before it left, delivered late, says nothing about now.
    await hook({ message: { ...said(chat, 31, "From last year").message, date: 1_600_000_000 } });
    expect(await inGroup()).toBe(false);
    expect((await send("Anyone there?")).status).toBe(409);
    // Another bot was put in its place and its notice of joining never came: what is said
    // in the group now reaches here, so the bot is there.
    await hook(said(chat, 32, "Is the new one working?"));
    expect(await inGroup()).toBe(true);
    expect((await send("It is")).status).toBe(201);
  });

  it("erases the kept messages when the last person takes the group off", async () => {
    const me = await signUp("Test Tele Six");
    const { chat, group } = await link(me);
    await hook(said(chat, 2, "Kept for now"));
    const gone = await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie });
    expect(gone.status).toBe(200);
    expect(await json(gone)).toMatchObject({ unlinked: true, messages_removed: true });
    expect((await read(me.cookie, group.id)).status).toBe(404);
    // Nothing more is kept from the group, and linking it again starts empty.
    await hook(said(chat, 3, "After it was taken off"));
    const again = await link(me, chat);
    const page = await json<{ messages: unknown[] }>(await read(me.cookie, again.group.id));
    expect(page.messages).toEqual([]);
    const rows = await db()
      .prepare(`select count(*) as n from telegram_links where chat_id = ?`)
      .bind(String(chat.id))
      .first<{ n: number }>();
    expect(rows?.n).toBe(1);
  });

  it("follows a group that Telegram gives a new id (it became a supergroup)", async () => {
    const me = await signUp("Test Tele Seven");
    const { chat, group } = await link(me, { ...newChat("Test Moving Group"), type: "group" });
    const next = { ...chat, id: chat.id - 5_000_000, type: "supergroup" };
    const notice = { message: { message_id: 7, date: 1_800_000_007, chat, migrate_to_chat_id: next.id } };
    await hook(notice);
    await hook(notice);
    await hook(said(next, 1, "Same people, new id"));
    const page = await json<{ messages: { text: string }[] }>(await read(me.cookie, group.id));
    expect(page.messages.map((m) => m.text)).toEqual(["Same people, new id"]);
    const before = fakeSent.length;
    const sent = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Still here" },
    });
    expect(sent.status).toBe(201);
    expect(fakeSent.slice(before)[0]?.chatId).toBe(String(next.id));
  });

  it("posts once for a key sent again after the group got a new id", async () => {
    const me = await signUp("Test Tele Move Key");
    const { chat, group } = await link(me, { ...newChat("Test Move Key"), type: "group" });
    const post = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Bins go out tonight" },
        idempotencyKey: "tele-move-key-1",
      });
    const before = fakeSent.length;
    expect((await post()).status).toBe(201);
    const next = { id: String(chat.id - 9_000_000), title: chat.title, type: "supergroup" };
    await groupMoved({ DB: db(), TELEGRAM: (env as unknown as Env).TELEGRAM }, String(chat.id), next);
    expect((await post()).status).toBe(201);
    expect(fakeSent.slice(before).filter((m) => m.text === "Bins go out tonight")).toHaveLength(1);
  });

  it("keeps nothing at the new id once the group was taken off, and links again in the same place", async () => {
    const me = await signUp("Test Tele Move Off");
    const { chat, group } = await link(me, { ...newChat("Test Move Off"), type: "group" });
    const next = { ...chat, id: chat.id - 11_000_000, type: "supergroup" };
    await hook({ message: { message_id: 9, date: 1_800_000_009, chat, migrate_to_chat_id: next.id } });
    const gone = await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie });
    expect(gone.status).toBe(200);
    await hook(said(next, 1, "Said after it was taken off"));
    const list = async () =>
      (
        await json<{ groups: { id: string; messages_kept: number }[] }>(
          await call("/api/telegram/groups", { cookie: me.cookie }),
        )
      ).groups;
    expect((await list()).map((g) => g.id)).not.toContain(group.id);
    // Linked again from the group as it is now: the same entry, with nothing from in between.
    const again = await link(me, next);
    expect(again.group.id).toBe(group.id);
    expect(again.group.messages_kept).toBe(0);
    // A late word from the old id changes nothing.
    await hook(said(chat, 50, "From the old id"));
    const page = await json<{ messages: { text: string }[] }>(await read(me.cookie, group.id));
    expect(page.messages).toEqual([]);
  });

  it("answers a reply already posted even after the message it replied to has gone", async () => {
    const me = await signUp("Test Tele Reply Gone");
    const { chat, group } = await link(me, { ...newChat("Test Reply Gone"), type: "group" });
    await hook(said(chat, 2, "Who has the spare key?"));
    const first = await json<{ messages: { id: string }[] }>(await read(me.cookie, group.id));
    const post = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "It is with the neighbour", reply_to: first.messages[0]!.id },
        idempotencyKey: "tele-reply-gone-1",
      });
    const before = fakeSent.length;
    expect((await post()).status).toBe(201);
    // The group gets a new id: what was kept under the old numbers is let go.
    const next = { id: String(chat.id - 13_000_000), title: chat.title, type: "supergroup" };
    await groupMoved({ DB: db(), TELEGRAM: (env as unknown as Env).TELEGRAM }, String(chat.id), next);
    expect((await post()).status).toBe(201);
    expect(fakeSent.slice(before).filter((m) => m.text === "It is with the neighbour")).toHaveLength(1);
    // A new request to reply to it is still told the message isn't there, and takes no key.
    const fresh = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Thanks", reply_to: first.messages[0]!.id },
      idempotencyKey: "tele-reply-gone-2",
    });
    expect(fresh.status).toBe(404);
  });

  it("keeps a group listed when it is linked again while an unlink is still being written", async () => {
    const me = await signUp("Test Tele Unlink Race");
    const { chat, group } = await link(me, newChat("Test Unlink Race"));
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    const real = db();
    const plain = { DB: real, TELEGRAM: (env as unknown as Env).TELEGRAM };
    const who = await real
      .prepare(`select user_id from telegram_links where id = ?`)
      .bind(group.id)
      .first<{ user_id: string }>();
    let raced = false;
    // The list's write for the unlink is held until the group has been linked again.
    const slowDb = {
      prepare: (sql: string) => {
        const stmt = real.prepare(sql);
        if (!sql.includes("update telegram_links set deleted_at") || raced) return stmt;
        raced = true;
        return {
          bind: (...args: unknown[]) => ({
            run: async () => {
              await redeemCode(plain, made.code, { ...chat, id: String(chat.id) });
              return stmt.bind(...args).run();
            },
          }),
        };
      },
    } as unknown as D1Database;
    await unlinkTelegramGroup(
      {
        d1: slowDb,
        objects: plain,
        user: { id: who!.user_id },
        source: "web",
        idempotencyKey: "tele-unlink-race-1",
      } as never,
      { group_id: group.id },
    );
    expect(raced).toBe(true);
    const list = await json<{ groups: { id: string }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    expect(list.groups.map((g) => g.id)).toContain(group.id);
    expect((await read(me.cookie, group.id)).status).toBe(200);
  });

  it("still posts to the new id when a link from the old id arrives late", async () => {
    const me = await signUp("Test Tele Late Link");
    const { chat, group } = await link(me, { ...newChat("Test Late Link"), type: "group" });
    const plain = { DB: db(), TELEGRAM: (env as unknown as Env).TELEGRAM };
    const next = { id: String(chat.id - 15_000_000), title: chat.title, type: "supergroup" };
    await groupMoved(plain, String(chat.id), next);
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    // A /link sent before the move, delivered after it.
    await redeemCode(plain, made.code, { ...chat, id: String(chat.id) });
    const before = fakeSent.length;
    const sent = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Lift is fixed" },
    });
    expect(sent.status).toBe(201);
    expect(fakeSent.slice(before)[0]?.chatId).toBe(next.id);
  });

  it("keeps nothing from a send that finishes after the group got a new id, and still answers it", async () => {
    const me = await signUp("Test Tele Late Move");
    const { chat, group } = await link(me, { ...newChat("Test Late Move"), type: "group" });
    let release!: () => void;
    fakeNext.hold = new Promise<void>((r) => (release = r));
    const post = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Sent just before the move" },
        idempotencyKey: "tele-late-move-1",
      });
    const sending = post();
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const next = { id: String(chat.id - 17_000_000), title: chat.title, type: "supergroup" };
    await groupMoved({ DB: db(), TELEGRAM: (env as unknown as Env).TELEGRAM }, String(chat.id), next);
    release();
    expect((await sending).status).toBe(201);
    // Its number belongs to the old id, so it is not among the group's messages now.
    const page = await json<{ messages: unknown[] }>(await read(me.cookie, group.id));
    expect(page.messages).toEqual([]);
    const before = fakeSent.length;
    expect((await post()).status).toBe(201);
    expect(fakeSent.length).toBe(before);
  });

  it("does not link again from a code already used once the group was taken off", async () => {
    const me = await signUp("Test Tele Code Again");
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    const chat = { id: String(-1001000000000 - ++chatSeq), title: "Test Code Again", type: "supergroup" };
    const real = db();
    let failed = false;
    // Everything is linked, but the code could not be used up the first time.
    const flakyDb = {
      prepare: (sql: string) => {
        if (sql.startsWith("delete from telegram_link_codes where code_hash") && !failed) {
          failed = true;
          throw new Error("the database was busy");
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;
    const flakyEnv = { DB: flakyDb, TELEGRAM: (env as unknown as Env).TELEGRAM };
    await expect(redeemCode(flakyEnv, made.code, chat)).rejects.toThrow();
    const listed = async () =>
      (
        await json<{ groups: { id: string; title: string }[] }>(
          await call("/api/telegram/groups", { cookie: me.cookie }),
        )
      ).groups.find((g) => g.title === "Test Code Again");
    const group = await listed();
    expect(group).toBeTruthy();
    const gone = await call(`/api/telegram/groups/${group!.id}`, { method: "DELETE", cookie: me.cookie });
    expect(gone.status).toBe(200);
    // Telegram delivers the same /link again: it is not a new request.
    expect(await redeemCode(flakyEnv, made.code, chat)).toBeNull();
    expect(await listed()).toBeUndefined();
    await hook(said({ ...chat, id: Number(chat.id) }, 3, "Said after it was taken off"));
    // A new code links it again, with nothing from in between.
    const again = await link(me, { ...chat, id: Number(chat.id) });
    expect(again.group.messages_kept).toBe(0);
  });

  it("brings over someone who linked the group under its new id before the move arrived", async () => {
    const first = await signUp("Test Tele Move First");
    const second = await signUp("Test Tele Move Second");
    const { chat, group } = await link(first, { ...newChat("Test Two Ids"), type: "group" });
    const next = { ...chat, id: chat.id - 19_000_000, type: "supergroup" };
    await link(second, next);
    await hook({ message: { message_id: 4, date: 1_800_000_004, chat, migrate_to_chat_id: next.id } });
    await hook(said(next, 1, "One group, both of us"));
    // Both read the same group, and it is listed once for each.
    const page = await json<{ messages: { text: string }[] }>(await read(first.cookie, group.id));
    expect(page.messages.map((m) => m.text)).toEqual(["One group, both of us"]);
    const theirs = (
      await json<{ groups: { id: string; title: string }[] }>(
        await call("/api/telegram/groups", { cookie: second.cookie }),
      )
    ).groups.filter((g) => g.title === "Test Two Ids");
    expect(theirs).toHaveLength(1);
    const same = await json<{ messages: { text: string }[] }>(await read(second.cookie, theirs[0]!.id));
    expect(same.messages.map((m) => m.text)).toEqual(["One group, both of us"]);
  });

  it("does not bring someone over again who took the group off before the move was retried", async () => {
    const first = await signUp("Test Tele Retry First");
    const second = await signUp("Test Tele Retry Second");
    const { chat } = await link(first, { ...newChat("Test Retry Move"), type: "group" });
    const next = { ...chat, id: chat.id - 21_000_000, type: "supergroup" };
    await link(second, next);
    const real = db();
    let failed = false;
    // The move stops after the second person was brought over, before it was finished off.
    const flakyDb = {
      prepare: (sql: string) => {
        if (
          sql.startsWith("update telegram_links set deleted_at = ? where chat_id = ? and user_id = ?") &&
          !failed
        ) {
          failed = true;
          throw new Error("the database was busy");
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;
    const flakyEnv = { DB: flakyDb, TELEGRAM: (env as unknown as Env).TELEGRAM };
    const to = { id: String(next.id), title: chat.title, type: "supergroup" };
    await expect(groupMoved(flakyEnv, String(chat.id), to)).rejects.toThrow();
    expect(failed).toBe(true);
    const theirs = async () =>
      (
        await json<{ groups: { id: string; title: string }[] }>(
          await call("/api/telegram/groups", { cookie: second.cookie }),
        )
      ).groups.filter((g) => g.title === "Test Retry Move");
    // They take off every entry they have for it, then Telegram sends the move again.
    for (const g of await theirs())
      await call(`/api/telegram/groups/${g.id}`, { method: "DELETE", cookie: second.cookie });
    await groupMoved(flakyEnv, String(chat.id), to);
    expect(await theirs()).toEqual([]);
  });

  it("still brings someone over when the move is retried after the first person took the group off", async () => {
    const first = await signUp("Test Tele Strand First");
    const second = await signUp("Test Tele Strand Second");
    const { chat, group } = await link(first, { ...newChat("Test Strand Move"), type: "group" });
    const next = { ...chat, id: chat.id - 23_000_000, type: "supergroup" };
    await link(second, next);
    const real = (env as unknown as Env).TELEGRAM;
    let failed = false;
    // The group's own object can't be reached when the second person is being brought over.
    const flaky = {
      getByName: (name: string) => {
        const stub = real.getByName(name);
        if (name !== `tg:${chat.id}`) return stub;
        return {
          movedTo: (to: never) => stub.movedTo(to),
          adoptReceipts: (rows: never) => stub.adoptReceipts(rows),
          link: async (...args: [string, never, string?]) => {
            if (!failed) {
              failed = true;
              throw new Error("the object was reset");
            }
            return stub.link(...args);
          },
        };
      },
    } as unknown as Env["TELEGRAM"];
    const flakyEnv = { DB: db(), TELEGRAM: flaky };
    const to = { id: String(next.id), title: chat.title, type: "supergroup" };
    await expect(groupMoved(flakyEnv, String(chat.id), to)).rejects.toThrow();
    const gone = await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: first.cookie });
    expect(gone.status).toBe(200);
    await groupMoved(flakyEnv, String(chat.id), to);
    await hook(said(next, 1, "Still linked for the second person"));
    const theirs = (
      await json<{ groups: { id: string; title: string }[] }>(
        await call("/api/telegram/groups", { cookie: second.cookie }),
      )
    ).groups.filter((g) => g.title === "Test Strand Move");
    expect(theirs).toHaveLength(1);
    const page = await json<{ messages: { text: string }[] }>(await read(second.cookie, theirs[0]!.id));
    expect(page.messages.map((m) => m.text)).toEqual(["Still linked for the second person"]);
  });

  it("answers a post already made even after the bot was removed", async () => {
    const me = await signUp("Test Tele Bot Gone");
    const { chat, group } = await link(me, newChat("Test Bot Gone"));
    const post = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Water is back" },
        idempotencyKey: "tele-bot-gone-1",
      });
    expect((await post()).status).toBe(201);
    await hook({ my_chat_member: { chat, new_chat_member: { status: "left" } } });
    expect((await post()).status).toBe(201);
    const fresh = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "A new one" },
    });
    expect(fresh.status).toBe(409);
  });

  it("does not link again from a code used under the new id before the group was brought together", async () => {
    const first = await signUp("Test Tele Receipt First");
    const second = await signUp("Test Tele Receipt Second");
    const { chat } = await link(first, { ...newChat("Test Receipt Move"), type: "group" });
    const next = { id: String(chat.id - 25_000_000), title: chat.title, type: "supergroup" };
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: second.cookie, body: {} }),
    );
    const real = db();
    let failed = false;
    // The second person's code links the group under its new id, but can't be used up.
    const flakyDb = {
      prepare: (sql: string) => {
        if (sql.startsWith("delete from telegram_link_codes where code_hash") && !failed) {
          failed = true;
          throw new Error("the database was busy");
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;
    const flakyEnv = { DB: flakyDb, TELEGRAM: (env as unknown as Env).TELEGRAM };
    await expect(redeemCode(flakyEnv, made.code, next)).rejects.toThrow();
    await groupMoved(flakyEnv, String(chat.id), next);
    const theirs = async () =>
      (
        await json<{ groups: { id: string; title: string }[] }>(
          await call("/api/telegram/groups", { cookie: second.cookie }),
        )
      ).groups.filter((g) => g.title === "Test Receipt Move");
    for (const g of await theirs())
      await call(`/api/telegram/groups/${g.id}`, { method: "DELETE", cookie: second.cookie });
    // Telegram delivers the same /link again.
    expect(await redeemCode(flakyEnv, made.code, next)).toBeNull();
    expect(await theirs()).toEqual([]);
  });

  it("keeps nothing until the group has been told it is linked, and tells it with the next message", async () => {
    const me = await signUp("Test Tele Untold");
    const chat = newChat("Test Untold Group");
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
    );
    // Telegram refuses the bot's message saying the group is linked.
    fakeNext.refused = true;
    const before = fakeSent.length;
    expect((await hook(said(chat, 1, `/link ${made.code}`))).status).toBe(200);
    expect(fakeSent.length).toBe(before);
    const group = (
      await json<{ groups: { id: string; title: string }[] }>(
        await call("/api/telegram/groups", { cookie: me.cookie }),
      )
    ).groups.find((g) => g.title === chat.title)!;
    expect(group).toBeTruthy();
    // Still refused when the next thing is said: that isn't kept.
    fakeNext.refused = true;
    await hook(said(chat, 2, "Said before the group was told"));
    const none = await json<{ messages: unknown[] }>(await read(me.cookie, group.id));
    expect(none.messages).toEqual([]);
    // The next time it goes through: the group is told first, then that message is kept.
    await hook(said(chat, 3, "Said as the group was told"));
    expect(fakeSent.slice(before).map((m) => m.text)).toEqual([
      expect.stringContaining("Linked to Test Tele Untold's Gigspree"),
    ]);
    await hook(said(chat, 4, "Said after"));
    const page = await json<{ messages: { text: string }[] }>(await read(me.cookie, group.id));
    expect(page.messages.map((m) => m.text)).toEqual(["Said as the group was told", "Said after"]);
    expect(fakeSent.length).toBe(before + 1);
  });

  it("still tells the group about someone brought over before they could be announced", async () => {
    const first = await signUp("Test Tele Untold First");
    const second = await signUp("Test Tele Untold Second");
    const { chat, group } = await link(first, { ...newChat("Test Untold Move"), type: "group" });
    const next = { ...chat, id: chat.id - 27_000_000, type: "supergroup" };
    const made = await json<{ code: string }>(
      await call("/api/telegram/link-code", { cookie: second.cookie, body: {} }),
    );
    // The second person links it under its new id, and Telegram refuses the bot's message.
    fakeNext.refused = true;
    await hook(said(next, 1, `/link ${made.code}`));
    await hook({ message: { message_id: 5, date: 1_800_000_005, chat, migrate_to_chat_id: next.id } });
    // Still refused: nothing said is kept, for anyone.
    fakeNext.refused = true;
    await hook(said(next, 2, "Said before the group was told"));
    const none = await json<{ messages: unknown[] }>(await read(first.cookie, group.id));
    expect(none.messages).toEqual([]);
    const before = fakeSent.length;
    await hook(said(next, 3, "Said as the group was told"));
    expect(fakeSent.slice(before).map((m) => m.text)).toEqual([
      expect.stringContaining("Linked to Test Tele Untold Second's Gigspree"),
    ]);
    const page = await json<{ messages: { text: string }[] }>(await read(first.cookie, group.id));
    expect(page.messages.map((m) => m.text)).toEqual(["Said as the group was told"]);
  });

  it("posts once for a key first used under the group's new id before it was brought together", async () => {
    const first = await signUp("Test Tele Key First");
    const second = await signUp("Test Tele Key Second");
    const { chat } = await link(first, { ...newChat("Test Key Move"), type: "group" });
    const next = { ...chat, id: chat.id - 29_000_000, type: "supergroup" };
    const theirs = await link(second, next);
    const post = () =>
      call(`/api/telegram/groups/${theirs.group.id}/messages`, {
        cookie: second.cookie,
        body: { text: "Parcel is at the gate" },
        idempotencyKey: "tele-key-move-1",
      });
    const before = fakeSent.length;
    expect((await post()).status).toBe(201);
    await hook({ message: { message_id: 6, date: 1_800_000_006, chat, migrate_to_chat_id: next.id } });
    // The same group entry still works, and the same request is answered, not posted again.
    expect((await post()).status).toBe(201);
    expect(fakeSent.slice(before).filter((m) => m.text === "Parcel is at the gate")).toHaveLength(1);
  });

  it("keeps a group linked again under its new id when the old unlink is sent once more after it was brought together", async () => {
    const first = await signUp("Test Tele Off First");
    const second = await signUp("Test Tele Off Second");
    const { chat } = await link(first, { ...newChat("Test Off Move"), type: "group" });
    const next = { ...chat, id: chat.id - 31_000_000, type: "supergroup" };
    const theirs = await link(second, next);
    const unlink = (id: string) =>
      call(`/api/telegram/groups/${id}`, {
        method: "DELETE",
        cookie: second.cookie,
        idempotencyKey: "tele-off-move-1",
      });
    expect((await unlink(theirs.group.id)).status).toBe(200);
    const again = await link(second, next);
    await hook({ message: { message_id: 7, date: 1_800_000_007, chat, migrate_to_chat_id: next.id } });
    const read = () => call(`/api/telegram/groups/${again.group.id}/messages`, { cookie: second.cookie });
    expect((await read()).status).toBe(200);
    // The old request, sent again, is answered as before: the newer link stands.
    expect((await unlink(again.group.id)).status).toBe(200);
    expect((await read()).status).toBe(200);
  });

  // Topics: a group with topics turned on. `inTopic` is a message as Telegram sends it there.
  const forum = (title: string) => ({ ...newChat(title), is_forum: true });
  const inTopic = (
    chat: Chat,
    id: number,
    topic: number,
    text: string,
    extra: Record<string, unknown> = {},
  ) => said(chat, id, text, { message_thread_id: topic, is_topic_message: true, ...extra });
  const topicNotice = (chat: Chat, id: number, topic: number, what: Record<string, unknown>) => ({
    message: { message_id: id, date: 1_800_000_000 + id, chat, message_thread_id: topic, ...what },
  });
  type Topic = { id: string; name: string; closed: boolean; messages: number };
  const topicsOf = async (cookie: string, groupId: string) =>
    (await json<{ topics: Topic[] }>(await call(`/api/telegram/groups/${groupId}/topics`, { cookie })))
      .topics;
  type Msg = { id: string; text: string; topic_id: string | null; reply_to: string | null };
  const messagesOf = async (cookie: string, groupId: string, query = "") =>
    (await json<{ messages: Msg[] }>(await read(cookie, groupId, query))).messages;

  it("keeps each message with its topic, and reads one topic or the rest", async () => {
    const me = await signUp("Test Tele Topics");
    const { chat, group } = await link(me, forum("Test Building Topics"));
    await hook(topicNotice(chat, 10, 10, { forum_topic_created: { name: "Water tank" } }));
    await hook(inTopic(chat, 11, 10, "Cleaning is on Sunday", { reply_to_message: { message_id: 10 } }));
    await hook(said(chat, 12, "Lift is working again"));
    // A topic made before the bot could see it is known from the first thing said in it,
    // by the name that message carries.
    await hook(
      inTopic(chat, 21, 20, "Guard changes at nine", {
        reply_to_message: { message_id: 20, forum_topic_created: { name: "Gate" } },
      }),
    );
    await hook(inTopic(chat, 22, 10, "Noted", { reply_to_message: { message_id: 11 } }));

    const topics = await topicsOf(me.cookie, group.id);
    expect(topics.map((t) => [t.name, t.messages, t.closed])).toEqual([
      ["Water tank", 2, false],
      ["Gate", 1, false],
    ]);
    const tank = topics[0]!;
    const all = await messagesOf(me.cookie, group.id);
    expect(all.map((m) => [m.text, m.topic_id])).toEqual([
      ["Cleaning is on Sunday", tank.id],
      ["Lift is working again", null],
      ["Guard changes at nine", topics[1]!.id],
      ["Noted", tank.id],
    ]);
    // "Replying" to the notice that made the topic is only where the message is.
    expect(all[0]!.reply_to).toBeNull();
    expect(all[3]!.reply_to).toBe(all[0]!.id);
    expect((await messagesOf(me.cookie, group.id, `?topic_id=${tank.id}`)).map((m) => m.text)).toEqual([
      "Cleaning is on Sunday",
      "Noted",
    ]);
    expect((await messagesOf(me.cookie, group.id, "?topic_id=general")).map((m) => m.text)).toEqual([
      "Lift is working again",
    ]);
    // Paging stays inside the topic.
    const newer = await messagesOf(me.cookie, group.id, `?topic_id=${tank.id}&after=${all[0]!.id}`);
    expect(newer.map((m) => m.text)).toEqual(["Noted"]);
    expect((await read(me.cookie, group.id, "?topic_id=01JNOSUCHTOPIC0000000000000")).status).toBe(404);
    const { groups } = await json<{ groups: { id: string; topics: boolean }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    );
    expect(groups.find((g) => g.id === group.id)?.topics).toBe(true);
  });

  it("follows a topic renamed, closed and opened again, in any order and twice", async () => {
    const me = await signUp("Test Tele Topic News");
    const { chat, group } = await link(me, forum("Test Topic News"));
    // The rename arrives before the notice that the topic was made (and that one twice).
    await hook(topicNotice(chat, 31, 30, { forum_topic_edited: { name: "Parking, new" } }));
    await hook(topicNotice(chat, 30, 30, { forum_topic_created: { name: "Parking" } }));
    await hook(topicNotice(chat, 30, 30, { forum_topic_created: { name: "Parking" } }));
    let topics = await topicsOf(me.cookie, group.id);
    expect(topics).toHaveLength(1);
    // The made-with name is news too, so the later of the two deliveries stands; a message's
    // own copy of that name never replaces one already known.
    await hook(topicNotice(chat, 32, 30, { forum_topic_edited: { name: "Parking, new" } }));
    await hook(
      inTopic(chat, 33, 30, "Slot 12 is free", {
        reply_to_message: { message_id: 30, forum_topic_created: { name: "Parking" } },
      }),
    );
    topics = await topicsOf(me.cookie, group.id);
    expect(topics[0]!.name).toBe("Parking, new");
    await hook(topicNotice(chat, 34, 30, { forum_topic_closed: {} }));
    const post = (key: string) =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Slot 14 too", topic_id: topics[0]!.id },
        idempotencyKey: key,
      });
    const before = fakeSent.length;
    expect((await post("tele-topic-closed-1")).status).toBe(409);
    expect(fakeSent).toHaveLength(before);
    await hook(topicNotice(chat, 35, 30, { forum_topic_reopened: {} }));
    expect((await post("tele-topic-closed-2")).status).toBe(201);
    expect(fakeSent.at(-1)).toMatchObject({ topic: 30, text: "Slot 14 too" });
    // The older "closed" and the first name, delivered again after the newer news: nothing
    // goes back.
    await hook(topicNotice(chat, 34, 30, { forum_topic_closed: {} }));
    await hook(topicNotice(chat, 30, 30, { forum_topic_created: { name: "Parking" } }));
    topics = await topicsOf(me.cookie, group.id);
    expect(topics[0]).toMatchObject({ name: "Parking, new", closed: false });
    expect((await post("tele-topic-closed-3")).status).toBe(201);
  });

  // Decision 2026-12-15 "Deleting messages waits for the same Approve tap".
  it("deletes messages in Telegram only after the person's own Approve tap, and only the ones asked for", async () => {
    const me = await signUp("Test Tele Sweep");
    const { chat, group } = await link(me, forum("Test Sweep"));
    const other = await signUp("Test Tele Sweep Other");
    type Ask = {
      request: { id: string; state: string; reason: string | null; what: string; messages: number | null };
    };
    const made = await call(`/api/telegram/groups/${group.id}/topics`, {
      cookie: me.cookie,
      body: { name: "Garden shed" },
      idempotencyKey: "tele-sweep-topic",
    });
    expect(made.status).toBe(201);
    const tg = fakeTopics.at(-1)!.topic;
    await hook(said(chat, 51, "Test line one"));
    await hook(said(chat, 52, "Test line two"));
    await hook(said(chat, 53, "Test line three"));
    await hook(said(chat, 54, "Spades are in here", { message_thread_id: tg, is_topic_message: true }));
    const ask = (key: string, body: Record<string, unknown> = {}, cookie = me.cookie) =>
      call(`/api/telegram/groups/${group.id}/messages/delete-request`, { cookie, body, idempotencyKey: key });
    const state = async (id: string) =>
      (
        await json<Ask>(
          await call(`/api/telegram/groups/${group.id}/delete-requests/${id}`, { cookie: me.cookie }),
        )
      ).request;
    const press = (id: string, yes = true) =>
      hook({
        callback_query: {
          id: `sweep-${++tapSeq}`,
          from: { id: 501, first_name: "Test" },
          message: { message_id: 1, chat: { id: 501, type: "private" } },
          data: `a:${chat.id}:${id}:${yes ? "y" : "n"}`,
        },
      });
    const texts = async () => (await messagesOf(me.cookie, group.id)).map((m) => m.text);
    const asked = fakeMessagesDeleted.length;

    // Someone else's group, and a message that isn't there: nothing is asked.
    expect((await ask("tele-sweep-1", {}, other.cookie)).status).toBe(404);
    expect((await ask("tele-sweep-2", { message_ids: ["01ARZ3NDEKTSV4RRFFQ69G5FAV"] })).status).toBe(404);
    // An empty list of messages is not "everything": nothing is asked.
    expect((await ask("tele-sweep-2b", { message_ids: [] })).status).toBe(400);

    // Everything outside topics: asking deletes nothing, and says how many it is for.
    const first = await ask("tele-sweep-3");
    expect(first.status).toBe(201);
    const a = (await json<Ask>(first)).request;
    expect(a).toMatchObject({ what: "messages", state: "waiting", messages: 3 });
    expect(fakeSent.at(-1)!.chatId).toBe("501");
    expect(fakeSent.at(-1)!.text).toContain("3 messages that are not in any topic");
    expect(fakeMessagesDeleted.length).toBe(asked);
    expect(await texts()).toHaveLength(4);
    // The same key again is the same request (one private message), also after more was said.
    await hook(said(chat, 55, "Said after asking"));
    const sent = fakeSent.length;
    expect((await json<Ask>(await ask("tele-sweep-3"))).request.id).toBe(a.id);
    expect(fakeSent.length).toBe(sent);

    // Approve: Telegram is asked for exactly those three, and they are let go of here. The
    // topic's message and the one said after asking stay.
    await press(a.id);
    expect(fakeMessagesDeleted.slice(asked)).toEqual([{ chatId: String(chat.id), messageIds: [51, 52, 53] }]);
    expect(await texts()).toEqual(expect.arrayContaining(["Spades are in here", "Said after asking"]));
    expect(await texts()).toHaveLength(2);
    expect(await state(a.id)).toMatchObject({ state: "done" });
    // Approve tapped again deletes nothing more; Telegram telling one again doesn't bring it back.
    await press(a.id);
    expect(fakeMessagesDeleted.length).toBe(asked + 1);
    await hook(said(chat, 52, "Test line two"));
    expect(await texts()).toHaveLength(2);

    // Named messages. Declined: nothing happens.
    const late = (await messagesOf(me.cookie, group.id)).find((m) => m.text === "Said after asking")!;
    const b = (await json<Ask>(await ask("tele-sweep-4", { message_ids: [late.id] }))).request;
    expect(b).toMatchObject({ what: "messages", messages: 1 });
    expect(b.id).not.toBe(a.id);
    await press(b.id, false);
    expect(await state(b.id)).toMatchObject({ state: "declined" });
    expect(fakeMessagesDeleted.length).toBe(asked + 1);
    // Telegram refuses (the bot may not delete there): it is told as failed, and the message is still kept.
    const c = (await json<Ask>(await ask("tele-sweep-5", { message_ids: [late.id] }))).request;
    fakeNext.refused = true;
    await press(c.id);
    expect(await state(c.id)).toMatchObject({ state: "failed", reason: "messages_delete_unavailable" });
    expect(await texts()).toContain("Said after asking");
    // Asked and approved again, it goes; then nothing is left outside topics to ask for.
    const d = (await json<Ask>(await ask("tele-sweep-6", { message_ids: [late.id] }))).request;
    await press(d.id);
    expect(fakeMessagesDeleted.at(-1)).toEqual({ chatId: String(chat.id), messageIds: [55] });
    expect(await texts()).toEqual(["Spades are in here"]);
    // Keyed posts: deleting one message lets go of its remembered answer only. The other
    // post's repeat is still answered with what it made.
    const post = (key: string, text: string) =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text },
        idempotencyKey: key,
      });
    const stays = await json<{ message: { id: string } }>(
      await post("tele-sweep-post-1", "Test post that stays"),
    );
    const goes = await json<{ message: { id: string } }>(
      await post("tele-sweep-post-2", "Test post that goes"),
    );
    const e = (await json<Ask>(await ask("tele-sweep-8", { message_ids: [goes.message.id] }))).request;
    await press(e.id);
    expect(await state(e.id)).toMatchObject({ state: "done" });
    const posts = fakeSent.length;
    const again = await post("tele-sweep-post-1", "Test post that stays");
    expect(again.status).toBeLessThan(300);
    expect((await json<{ message: { id: string } }>(again)).message.id).toBe(stays.message.id);
    expect(await json(await post("tele-sweep-post-2", "Test post that goes"))).toMatchObject({
      error: { details: { reason: "erased" } },
    });
    expect(fakeSent.length).toBe(posts);
    const f = (await json<Ask>(await ask("tele-sweep-9", { message_ids: [stays.message.id] }))).request;
    await press(f.id);
    // A request that is over is still told to a repeat of its key, though its messages are gone.
    expect((await json<Ask>(await ask("tele-sweep-6", { message_ids: [late.id] }))).request).toMatchObject({
      id: d.id,
      state: "done",
    });
    expect((await json<Ask>(await ask("tele-sweep-3"))).request).toMatchObject({ id: a.id, state: "done" });
    // The same key for other messages is refused.
    expect((await ask("tele-sweep-3", { message_ids: [late.id] })).status).toBe(409);
    const none = await ask("tele-sweep-7");
    expect(none.status).toBe(409);
    expect(await json(none)).toMatchObject({ error: { details: { reason: "nothing_to_delete" } } });
    // Only counts in the log, never the words.
    const log = await runInDurableObject(env.TELEGRAM.getByName(`tg:${chat.id}`), (_o, s) =>
      s.storage.sql
        .exec<{ after_json: string }>(
          `select after_json from _audit where action = 'telegram.messages_delete'`,
        )
        .toArray(),
    );
    expect(log.map((l) => l.after_json)).toEqual([
      '{"messages":3}',
      '{"messages":1}',
      '{"messages":1}',
      '{"messages":1}',
    ]);
  });

  it("deletes nothing when the group got a new id from Telegram between the asking and the Approve", async () => {
    const me = await signUp("Test Tele Sweep Move");
    const chat = { ...newChat("Test Sweep Move"), type: "group" };
    const { group } = await link(me, chat);
    await hook(said(chat, 61, "Test line before the move"));
    const asked = await call(`/api/telegram/groups/${group.id}/messages/delete-request`, {
      cookie: me.cookie,
      body: {},
      idempotencyKey: "tele-sweep-move-1",
    });
    expect(asked.status).toBe(201);
    const { request } = await json<{ request: { id: string } }>(asked);
    // Telegram turns the group into a supergroup: a new id, and messages numbered from one again.
    const moved = { ...chat, id: chat.id - 5_000_000, type: "supergroup" };
    await hook({ message: { message_id: 62, date: 1_800_000_062, chat, migrate_to_chat_id: moved.id } });
    await hook(said(moved, 61, "Another message with the same number"));
    const before = fakeMessagesDeleted.length;
    for (const id of [chat.id, moved.id])
      await hook({
        callback_query: {
          id: `sweep-move-${id}`,
          from: { id: 501, first_name: "Test" },
          message: { message_id: 1, chat: { id: 501, type: "private" } },
          data: `a:${id}:${request.id}:y`,
        },
      });
    expect(fakeMessagesDeleted.length).toBe(before);
    const kept = (await messagesOf(me.cookie, group.id)).map((m) => m.text);
    expect(kept).toContain("Another message with the same number");
  });

  it("names no tool input the way the tools name a repeat or a confirmation", () => {
    for (const op of telegramOperations) {
      const shape = (op.input as unknown as { shape?: Record<string, unknown> }).shape ?? {};
      expect(Object.keys(shape), op.tool).not.toContain("request_id");
      expect(Object.keys(shape), op.tool).not.toContain("confirm_token");
    }
  });

  it("deletes a topic, or erases what is kept of a group, only after the person's own Approve tap in Telegram", async () => {
    const me = await signUp("Test Tele Clear");
    const { chat, group } = await link(me, forum("Test Clear"));
    const other = await signUp("Test Tele Clear Other");
    type Ask = { request: { id: string; state: string; reason: string | null; what: string } };
    const makeTopic = async (name: string) => {
      const made = await call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name },
        idempotencyKey: `tele-clear-${name}`,
      });
      return { topic: (await json<{ topic: Topic }>(made)).topic, tg: fakeTopics.at(-1)!.topic };
    };
    const { topic, tg } = await makeTopic("Spring clean");
    await hook(said(chat, 41, "Mops are in the shed", { message_thread_id: tg, is_topic_message: true }));
    await hook(said(chat, 42, "Outside any topic"));
    const ask = (key: string, cookie = me.cookie, id = topic.id) =>
      call(`/api/telegram/groups/${group.id}/topics/${id}/delete-request`, {
        cookie,
        body: {},
        idempotencyKey: key,
      });
    const state = async (id: string, cookie = me.cookie) => {
      const res = await call(`/api/telegram/groups/${group.id}/delete-requests/${id}`, { cookie });
      return res.status === 200 ? (await json<Ask>(res)).request.state : res.status;
    };
    // The private chat of the account that sent the link code (501), and the buttons there.
    const mine = { id: 501, type: "private" };
    const press = (id: string, yes: boolean, who = 501, where: Record<string, unknown> = mine) =>
      hook({
        callback_query: {
          id: `approve-${++tapSeq}`,
          from: { id: who, first_name: "Test" },
          message: { message_id: 1, chat: where },
          data: `a:${chat.id}:${id}:${yes ? "y" : "n"}`,
        },
      });
    const gone = fakeTopicsDeleted.length;
    const topicIds = async () => (await topicsOf(me.cookie, group.id)).map((t) => t.id);

    // Someone else's group, and a topic that isn't there: nothing is asked.
    const asked = fakeSent.length;
    expect((await ask("tele-clear-1", other.cookie)).status).toBe(404);
    expect((await ask("tele-clear-2", me.cookie, "01ARZ3NDEKTSV4RRFFQ69G5FAV")).status).toBe(404);
    // The bot can't write to the person: nothing waits, and they are told what to do.
    fakeNext.refused = true;
    const unreachable = await ask("tele-clear-3");
    expect(unreachable.status).toBe(409);
    expect(await json(unreachable)).toMatchObject({ error: { details: { reason: "approver_unreachable" } } });
    expect(fakeSent.length).toBe(asked);

    // Asking deletes nothing: the person gets one private message with the two buttons.
    const first = await ask("tele-clear-4");
    expect(first.status).toBe(201);
    const a = (await json<Ask>(first)).request;
    expect(a).toMatchObject({ what: "topic", state: "waiting" });
    expect(fakeSent.length).toBe(asked + 1);
    const dm = fakeSent.at(-1)!;
    expect(dm.chatId).toBe("501");
    expect(dm.text).toContain(`"Spring clean"`);
    expect(dm.keyboard).toEqual([
      [
        { text: "Approve", callback_data: `a:${chat.id}:${a.id}:y` },
        { text: "Decline", callback_data: `a:${chat.id}:${a.id}:n` },
      ],
    ]);
    // The same key, and the same thing asked again while it waits: the same request, no new message.
    expect((await json<Ask>(await ask("tele-clear-4"))).request.id).toBe(a.id);
    expect((await json<Ask>(await ask("tele-clear-5"))).request.id).toBe(a.id);
    expect(fakeSent.length).toBe(asked + 1);
    expect(await topicIds()).toEqual([topic.id]);
    expect(fakeTopicsDeleted.length).toBe(gone);
    // Only who asked reads how it stands.
    expect(await state(a.id, other.cookie)).toBe(404);

    // A tap that isn't the person's own counts for nothing: another account, or the button's
    // data sent from the group.
    await press(a.id, true, 777, { id: 777, type: "private" });
    await press(a.id, true, 777, mine);
    await press(a.id, true, 501, chat);
    expect(await state(a.id)).toBe("waiting");
    expect(fakeTopicsDeleted.length).toBe(gone);

    // Declined: nothing goes, and an Approve after it changes nothing.
    await press(a.id, false);
    expect(await state(a.id)).toBe("declined");
    expect(fakeRewrites.at(-1)).toMatchObject({ chatId: "501", keyboard: [] });
    expect(fakeRewrites.at(-1)!.text).toContain("Declined: nothing was deleted.");
    await press(a.id, true);
    expect(await state(a.id)).toBe("declined");
    expect(await topicIds()).toEqual([topic.id]);

    // Not answered in time: it runs out, and a late Approve deletes nothing.
    const b = (await json<Ask>(await ask("tele-clear-6"))).request;
    expect(b.id).not.toBe(a.id);
    const stub = env.TELEGRAM.getByName(`tg:${chat.id}`);
    await runInDurableObject(stub, (_o, s) => {
      s.storage.sql.exec(
        `update delete_requests set expires_at = ? where id = ?`,
        new Date(Date.now() - 1000).toISOString(),
        b.id,
      );
    });
    expect(await state(b.id)).toBe("expired");
    await press(b.id, true);
    expect(await state(b.id)).toBe("expired");
    expect(fakeTopicsDeleted.length).toBe(gone);

    // Approved, but Telegram says no: it is told as failed, and nothing is let go of here.
    const c = (await json<Ask>(await ask("tele-clear-7"))).request;
    fakeNext.refused = true;
    await press(c.id, true);
    const failed = await json<Ask>(
      await call(`/api/telegram/groups/${group.id}/delete-requests/${c.id}`, { cookie: me.cookie }),
    );
    expect(failed.request).toMatchObject({ state: "failed", reason: "topic_delete_unavailable" });
    expect(await topicIds()).toEqual([topic.id]);

    // A post made with a key inside the topic: its remembered answer holds its words.
    const keyed = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Buckets by the door", topic_id: topic.id },
        idempotencyKey: "tele-clear-keyed",
      });
    expect((await keyed()).status).toBe(201);
    expect(JSON.stringify(await json(await keyed()))).toContain("Buckets by the door");
    const posted = fakeSent.length;
    // Approved, and tapped again while Telegram is still answering: deleted once, in Telegram
    // and here, and the second tap doesn't read the first one's unfinished work as a failure.
    const d = (await json<Ask>(await ask("tele-clear-8"))).request;
    let letGo!: () => void;
    fakeNext.hold = new Promise<void>((r) => (letGo = r));
    const firstTap = press(d.id, true);
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const secondTap = press(d.id, true);
    await new Promise((r) => setTimeout(r, 100));
    letGo();
    await Promise.all([firstTap, secondTap]);
    await press(d.id, true);
    // The keyed post's words are gone from what is remembered, and its repeat posts nothing.
    const repeat = await keyed();
    expect(repeat.status).toBe(409);
    expect(JSON.stringify(await json(repeat))).not.toContain("Buckets by the door");
    // (One more since then: the bot's private message asking for this approval.)
    expect(fakeSent.length).toBe(posted + 1);
    expect(await state(d.id)).toBe("done");
    expect(fakeTopicsDeleted.slice(gone)).toEqual([{ chatId: String(chat.id), topic: tg }]);
    expect(await topicIds()).toEqual([]);
    expect(fakeRewrites.at(-1)!.text).toContain("Approved: the topic is deleted.");
    const texts = async () => (await messagesOf(me.cookie, group.id)).map((m) => m.text);
    expect(await texts()).not.toContain("Mops are in the shed");
    expect(await texts()).toContain("Outside any topic");
    // Telegram telling an old message of the deleted topic again brings neither it nor the topic back.
    await hook(said(chat, 41, "Mops are in the shed", { message_thread_id: tg, is_topic_message: true }));
    expect(await texts()).not.toContain("Mops are in the shed");
    expect(await topicIds()).toEqual([]);

    // A key that found a request already waiting is answered with that request afterwards too.
    const shed = await makeTopic("Shed");
    const askShed = (key: string) => ask(key, me.cookie, shed.topic.id);
    // Something said in it, numbered above everything else the group will hold.
    const hoses = fakeLastMessageId() + 50_000;
    const inShed = said(chat, hoses, "Hoses coiled", { message_thread_id: shed.tg, is_topic_message: true });
    await hook(inShed);
    expect(await texts()).toContain("Hoses coiled");
    const h = (await json<Ask>(await askShed("tele-clear-shed-1"))).request;
    expect((await json<Ask>(await askShed("tele-clear-shed-2"))).request.id).toBe(h.id);
    // A post on its way into the topic while it is deleted keeps nothing when it lands.
    let land!: () => void;
    fakeNext.hold = new Promise<void>((r) => (land = r));
    const intoShed = call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Rakes on the left", topic_id: shed.topic.id },
      idempotencyKey: "tele-clear-shed-post",
    });
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    await press(h.id, true);
    expect(await state(h.id)).toBe("done");
    land();
    expect((await intoShed).status).toBe(409);
    expect(await texts()).not.toContain("Rakes on the left");
    const asks = fakeSent.length;
    const replay = await askShed("tele-clear-shed-2");
    expect(replay.status).toBe(201);
    expect((await json<Ask>(replay)).request).toMatchObject({ id: h.id, state: "done" });
    expect(fakeSent.length).toBe(asks);

    // Two topics approved one right after the other, the first still at Telegram: both go.
    const [loft, porch] = [await makeTopic("Loft"), await makeTopic("Porch")];
    const l = (await json<Ask>(await ask("tele-clear-loft", me.cookie, loft.topic.id))).request;
    const p = (await json<Ask>(await ask("tele-clear-porch", me.cookie, porch.topic.id))).request;
    let both!: () => void;
    fakeNext.hold = new Promise<void>((r) => (both = r));
    const tapLoft = press(l.id, true);
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const tapPorch = press(p.id, true);
    await new Promise((r) => setTimeout(r, 100));
    both();
    await Promise.all([tapLoft, tapPorch]);
    expect([await state(l.id), await state(p.id)]).toEqual(["done", "done"]);
    expect(await topicIds()).toEqual([]);

    // Starting afresh: a form was set up and run, then everything kept is asked to go.
    const form = { title: "Chores", steps: [{ label: "Chore", kind: "choice", choices: ["Sweep", "Dust"] }] };
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/forms/chore`, {
          method: "PUT",
          cookie: me.cookie,
          body: form,
        })
      ).status,
    ).toBe(200);
    await hook(said(chat, 43, "/chore"));
    const entries = async () =>
      (
        await json<{ entries: unknown[] }>(
          await call(`/api/telegram/groups/${group.id}/form-entries`, { cookie: me.cookie }),
        )
      ).entries;
    expect(await entries()).toHaveLength(1);
    const clear = (key: string, cookie = me.cookie) =>
      call(`/api/telegram/groups/${group.id}/kept/delete-request`, { cookie, body: {}, idempotencyKey: key });
    expect((await clear("tele-clear-9", other.cookie)).status).toBe(404);
    const e = (await json<Ask>(await clear("tele-clear-9"))).request;
    expect(e).toMatchObject({ what: "kept", state: "waiting" });
    expect(fakeSent.at(-1)!.text).toContain("1 form entries");
    // A topic asked to go while the clearing waits, approved after it: there is nothing left to delete.
    const late = await makeTopic("Attic");
    const f = (await json<Ask>(await ask("tele-clear-10", me.cookie, late.topic.id))).request;
    expect(await entries()).toHaveLength(1);
    expect(await texts()).toContain("Outside any topic");
    await press(e.id, true);
    expect(await state(e.id)).toBe("done");
    expect(await texts()).toEqual([]);
    expect(await entries()).toEqual([]);
    const before = fakeTopicsDeleted.length;
    await press(f.id, true);
    expect(await state(f.id)).toBe("failed");
    expect(fakeTopicsDeleted.length).toBe(before);
    // A post on its way to Telegram while everything is erased keeps nothing when it lands.
    let release!: () => void;
    fakeNext.hold = new Promise<void>((r) => (release = r));
    const sending = call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Sent just before the clearing" },
    });
    for (let i = 0; i < 50 && fakeNext.hold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.hold).toBeNull();
    const outside = () =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text: "Kept with a key" },
        idempotencyKey: "tele-clear-keyed-2",
      });
    expect((await outside()).status).toBe(201);
    const g = (await json<Ask>(await clear("tele-clear-12"))).request;
    await press(g.id, true);
    expect(await state(g.id)).toBe("done");
    release();
    expect((await sending).status).toBe(409);
    expect(await texts()).toEqual([]);
    const sentSoFar = fakeSent.length;
    const again = await outside();
    expect(await json(again)).toMatchObject({ error: { details: { reason: "erased" } } });
    expect(fakeSent.length).toBe(sentSoFar);
    const remembered = await runInDurableObject(stub, (_o, s) =>
      s.storage.sql.exec<{ response_json: string | null }>(`select response_json from sends`).toArray(),
    );
    expect(JSON.stringify(remembered)).not.toContain("Kept with a key");
    // A topic made in Telegram itself, known here only from its notice (numbered above every message).
    const cellar = {
      message: {
        message_id: fakeLastMessageId() + 90_000,
        date: 1_800_090_000,
        chat,
        from: { id: 501, first_name: "Test" },
        message_thread_id: 4242,
        forum_topic_created: { name: "Cellar" },
      },
    };
    await hook(cellar);
    expect((await topicsOf(me.cookie, group.id)).map((t) => t.name)).toEqual(["Cellar"]);
    // Cleared once more with nothing said in between: what went the first time still stays gone.
    const again2 = (await json<Ask>(await clear("tele-clear-once-more"))).request;
    await press(again2.id, true);
    expect(await state(again2.id)).toBe("done");
    await hook(said(chat, 42, "Outside any topic"));
    expect(await texts()).toEqual([]);
    // The link and the form are still there, and the group goes on as before.
    const forms = await json<{ forms: { command: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/forms`, { cookie: me.cookie }),
    );
    expect(forms.forms.map((x) => x.command)).toEqual(["chore"]);
    // What was said before the clearing, told again by Telegram, stays erased.
    await hook(said(chat, 42, "Outside any topic"));
    expect(await texts()).toEqual([]);
    // The notice of a topic that was cleared, told again, doesn't bring the topic back.
    await hook(cellar);
    expect(await topicIds()).toEqual([]);
    // A topic deleted before the clearings is still known as deleted after them.
    await hook(inShed);
    expect(await texts()).toEqual([]);
    expect(await topicIds()).toEqual([]);
    // (Numbers above the bot's own: Telegram counts everyone's messages in one row.)
    await hook(said(chat, fakeLastMessageId() + 100_000, "A fresh start"));
    expect(await texts()).toEqual(["A fresh start"]);
    await hook(said(chat, fakeLastMessageId() + 200_000, "/chore"));
    expect(await entries()).toHaveLength(1);

    // The account that linked isn't known: nothing can be asked, and the way out is told.
    await runInDurableObject(stub, (_o, s) => {
      s.storage.sql.exec(`delete from _meta where key = 'linker_tg'`);
    });
    const unknown = await clear("tele-clear-11");
    expect(unknown.status).toBe(409);
    expect(await json(unknown)).toMatchObject({ error: { details: { reason: "approver_unknown" } } });
    // Nothing of what was asked or answered is written into the log: only what kind, and ids.
    const logged = await runInDurableObject(stub, (_o, s) =>
      s.storage.sql
        .exec<{ after_json: string | null }>(`select * from _audit where action like 'telegram.delete_%'`)
        .toArray(),
    );
    expect(logged.length).toBeGreaterThan(5);
    expect(JSON.stringify(logged)).not.toContain("Spring clean");
  });

  it("makes a topic once per key, and posts and replies inside it", async () => {
    const me = await signUp("Test Tele Topic Make");
    const { chat, group } = await link(me, forum("Test Topic Make"));
    const make = (name: string, key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name },
        idempotencyKey: key,
      });
    const before = fakeTopics.length;
    const made = await make("Garden day", "tele-topic-make-1");
    expect(made.status).toBe(201);
    const { topic } = await json<{ topic: Topic }>(made);
    expect(topic).toMatchObject({ name: "Garden day", closed: false, messages: 0 });
    // The same request again is answered, not made again.
    expect((await json<{ topic: Topic }>(await make("Garden day", "tele-topic-make-1"))).topic.id).toBe(
      topic.id,
    );
    expect(fakeTopics.slice(before)).toHaveLength(1);
    const tg = fakeTopics.at(-1)!.topic;
    // Telegram's own notice of it, arriving after (and twice), is the same topic.
    await hook(topicNotice(chat, tg, tg, { forum_topic_created: { name: "Garden day" } }));
    await hook(topicNotice(chat, tg, tg, { forum_topic_created: { name: "Garden day" } }));
    expect((await topicsOf(me.cookie, group.id)).map((t) => t.id)).toEqual([topic.id]);
    // The same name again, as a new request: refused, with the topic that has it.
    const again = await make("garden day", "tele-topic-make-2");
    expect(again.status).toBe(409);
    expect(await json(again)).toMatchObject({
      error: { details: { reason: "name_taken", topic_id: topic.id } },
    });
    expect(fakeTopics.slice(before)).toHaveLength(1);

    const posted = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Bring gloves", topic_id: topic.id },
      idempotencyKey: "tele-topic-post-1",
    });
    expect(posted.status).toBe(201);
    const { message } = await json<{ message: Msg }>(posted);
    expect(message.topic_id).toBe(topic.id);
    expect(fakeSent.at(-1)).toMatchObject({ topic: tg, text: "Bring gloves" });
    // A reply goes where the message replied to is, with no topic named.
    await hook(inTopic(chat, 41, tg, "What time?", { reply_to_message: { message_id: tg } }));
    const asked = (await messagesOf(me.cookie, group.id, `?topic_id=${topic.id}`)).find(
      (m) => m.text === "What time?",
    )!;
    const reply = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Ten o'clock", reply_to: asked.id },
      idempotencyKey: "tele-topic-post-2",
    });
    expect((await json<{ message: Msg }>(reply)).message.topic_id).toBe(topic.id);
    expect(fakeSent.at(-1)).toMatchObject({ topic: tg, replyTo: 41 });
    // A reply named for another topic is refused, and nothing is posted.
    await hook(said(chat, 42, "Outside every topic"));
    const outside = (await messagesOf(me.cookie, group.id, "?topic_id=general")).find(
      (m) => m.text === "Outside every topic",
    )!;
    const sentBefore = fakeSent.length;
    const wrong = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Lost", reply_to: outside.id, topic_id: topic.id },
      idempotencyKey: "tele-topic-post-3",
    });
    expect(wrong.status).toBe(409);
    expect(fakeSent).toHaveLength(sentBefore);
  });

  it("makes one topic when two requests ask for the same name at the same moment", async () => {
    const me = await signUp("Test Tele Topic Race");
    const { group } = await link(me, forum("Test Topic Race"));
    const make = (key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name: "Bins" },
        idempotencyKey: key,
      });
    const before = fakeTopics.length;
    let release!: () => void;
    fakeNext.hold = new Promise<void>((r) => (release = r));
    const first = make("tele-topic-race-1");
    // The first is with Telegram; the second arrives meanwhile, under another key.
    await new Promise((r) => setTimeout(r, 150));
    const second = await make("tele-topic-race-2");
    expect(second.status).toBe(409);
    expect(await json(second)).toMatchObject({ error: { details: { reason: "name_taken" } } });
    release();
    expect((await first).status).toBe(201);
    expect(fakeTopics.slice(before)).toHaveLength(1);
    // Once it is made, the name is free to nobody, and the reservation is gone with a refusal.
    expect((await make("tele-topic-race-3")).status).toBe(409);
    fakeNext.refused = true;
    const other = (key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name: "Lights" },
        idempotencyKey: key,
      });
    expect((await other("tele-topic-race-4")).status).toBe(409);
    expect((await other("tele-topic-race-5")).status).toBe(201);
  });

  it("says why a topic could not be made, and never makes one twice for a lost answer", async () => {
    const me = await signUp("Test Tele Topic Fail");
    const { group } = await link(me, newChat("Test Topic Fail"));
    const make = (key: string) =>
      call(`/api/telegram/groups/${group.id}/topics`, {
        cookie: me.cookie,
        body: { name: "Stairs" },
        idempotencyKey: key,
      });
    // Telegram says no (topics are off, or the bot may not manage them): said plainly, and
    // the same request can be tried again once that is put right.
    fakeNext.refused = true;
    const refused = await make("tele-topic-fail-1");
    expect(refused.status).toBe(409);
    expect(await json(refused)).toMatchObject({ error: { details: { reason: "topics_unavailable" } } });
    expect((await make("tele-topic-fail-1")).status).toBe(201);
    // Telegram's answer never arrives: it may have been made, so the key is never used again.
    const other = await signUp("Test Tele Topic Lost");
    const theirs = await link(other, newChat("Test Topic Lost"));
    const lost = () =>
      call(`/api/telegram/groups/${theirs.group.id}/topics`, {
        cookie: other.cookie,
        body: { name: "Roof" },
        idempotencyKey: "tele-topic-lost-1",
      });
    const before = fakeTopics.length;
    fakeNext.lost = true;
    expect(await json(await lost())).toMatchObject({
      error: { details: { reason: "send_outcome_unknown" } },
    });
    expect(await json(await lost())).toMatchObject({
      error: { details: { reason: "send_outcome_unknown" } },
    });
    expect(fakeTopics.slice(before)).toHaveLength(1);
  });

  it("keeps topics to the people who linked the group, and lets them go with it", async () => {
    const me = await signUp("Test Tele Topic Mine");
    const them = await signUp("Test Tele Topic Theirs");
    const { chat, group } = await link(me, forum("Test Topic Mine"));
    await hook(topicNotice(chat, 50, 50, { forum_topic_created: { name: "Post room" } }));
    expect((await call(`/api/telegram/groups/${group.id}/topics`, { cookie: them.cookie })).status).toBe(404);
    const before = fakeTopics.length;
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/topics`, {
          cookie: them.cookie,
          body: { name: "Mine now" },
          idempotencyKey: "tele-topic-mine-1",
        })
      ).status,
    ).toBe(404);
    expect(fakeTopics).toHaveLength(before);
    // Taken off and linked again: the topics kept for them went with the messages.
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const again = await link(me, chat);
    expect(await topicsOf(me.cookie, again.group.id)).toEqual([]);
  });

  // Buttons under the bot's messages, and polls.
  let tapSeq = 0;
  const tap = (
    chat: Chat,
    messageId: number,
    who: { id: number; first_name: string },
    data: string,
    id?: string,
    update_id?: number,
  ) =>
    hook({
      ...(update_id ? { update_id } : {}),
      callback_query: {
        id: id ?? `tap-${++tapSeq}`,
        from: who,
        message: { message_id: messageId, chat },
        data,
      },
    });
  const ANU = { id: 601, first_name: "Test Anu" };
  const BIJU = { id: 602, first_name: "Test Biju" };
  type WithButtons = Msg & {
    links?: { text: string; url: string }[];
    choices?: { text: string; people: string[] }[];
    poll?: { question: string; multiple: boolean; options: { text: string; people: string[] }[] };
  };
  const lastFrom = async (cookie: string, groupId: string, text: string) =>
    (await json<{ messages: WithButtons[] }>(await read(cookie, groupId))).messages.find(
      (m) => m.text === text,
    )!;

  it("posts buttons: links open, choices are counted one per person and read back", async () => {
    const me = await signUp("Test Tele Buttons");
    const { chat, group } = await link(me);
    const posted = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Water is off on Saturday morning. Are you home?",
        buttons: [{ text: "Home" }, { text: "Away" }, { text: "Notice", url: "https://example.com/notice" }],
      },
      idempotencyKey: "tele-buttons-1",
    });
    expect(posted.status).toBe(201);
    const sent = fakeSent.at(-1)!;
    // The choices side by side, the link on its own row.
    expect(sent.keyboard).toEqual([
      [
        { text: "Home", callback_data: "c:0" },
        { text: "Away", callback_data: "c:1" },
      ],
      [{ text: "Notice", url: "https://example.com/notice" }],
    ]);
    const view = (await json<{ message: WithButtons }>(posted)).message;
    expect(view.links).toEqual([{ text: "Notice", url: "https://example.com/notice" }]);
    expect(view.choices).toEqual([
      { text: "Home", people: [] },
      { text: "Away", people: [] },
    ]);
    const tg = fakeLastMessageId();
    const stored = await lastFrom(me.cookie, group.id, "Water is off on Saturday morning. Are you home?");
    expect(stored.choices?.map((c) => c.people)).toEqual([[], []]);

    await tap(chat, tg, ANU, "c:0");
    await tap(chat, tg, BIJU, "c:1");
    expect(fakeToasts.at(-1)?.text).toBe("Noted: Away");
    // Changing one's mind moves the choice; it is never counted twice.
    await tap(chat, tg, ANU, "c:1");
    let now = await lastFrom(me.cookie, group.id, stored.text);
    expect(now.choices).toEqual([
      { text: "Home", people: [] },
      { text: "Away", people: ["Test Biju", "Test Anu"] },
    ]);
    expect(fakeEdits.at(-1)?.keyboard[0]).toEqual([
      { text: "Home", callback_data: "c:0" },
      { text: "Away · 2", callback_data: "c:1" },
    ]);
    // The same one again takes it back.
    await tap(chat, tg, ANU, "c:1");
    expect(fakeToasts.at(-1)?.text).toBe("Taken back: Away");
    now = await lastFrom(me.cookie, group.id, stored.text);
    expect(now.choices?.[1]?.people).toEqual(["Test Biju"]);
  });

  it("counts a tap delivered twice once, and ignores taps that name nothing here", async () => {
    const me = await signUp("Test Tele Taps");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: {
        text: "Lift repair on Monday. OK?",
        buttons: [{ text: "OK" }, { text: "Rules", url: "https://example.com/r" }],
      },
      idempotencyKey: "tele-taps-1",
    });
    const stored = await lastFrom(me.cookie, group.id, "Lift repair on Monday. OK?");
    const tg = fakeLastMessageId();
    // Telegram delivers the same tap again (its first call wasn't answered in time): still one.
    await tap(chat, tg, ANU, "c:0", "tap-same-1");
    await tap(chat, tg, ANU, "c:0", "tap-same-1");
    expect((await lastFrom(me.cookie, group.id, stored.text)).choices).toEqual([
      { text: "OK", people: ["Test Anu"] },
    ]);
    const edits = fakeEdits.length;
    // A link is not a choice; nor is a number past the end, other words, or another message.
    for (const data of ["c:1", "c:7", "x", "c:-1"]) await tap(chat, tg, BIJU, data);
    await tap(chat, tg + 5000, BIJU, "c:0");
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
    expect(fakeEdits).toHaveLength(edits);
    expect((await lastFrom(me.cookie, group.id, stored.text)).choices?.[0]?.people).toEqual(["Test Anu"]);
    // A group nobody linked: nothing is kept of a tap there.
    expect((await tap(newChat("Test Not Linked"), tg, ANU, "c:0")).status).toBe(200);
    // A link that isn't https is refused before anything is posted.
    const before = fakeSent.length;
    const bad = await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "See this", buttons: [{ text: "Open", url: "javascript:alert(1)" }] },
      idempotencyKey: "tele-taps-2",
    });
    expect(bad.status).toBe(400);
    expect(fakeSent).toHaveLength(before);
  });

  it("forgets the choices when the group is taken off, and a late tap changes nothing", async () => {
    const me = await signUp("Test Tele Taps Gone");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Gate code changes tonight. Seen?", buttons: [{ text: "Seen" }] },
      idempotencyKey: "tele-taps-gone-1",
    });
    const tg = fakeLastMessageId();
    await tap(chat, tg, ANU, "c:0");
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const edits = fakeEdits.length;
    await tap(chat, tg, BIJU, "c:0");
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
    expect(fakeEdits).toHaveLength(edits);
    const again = await link(me, chat);
    expect((await json<{ messages: Msg[] }>(await read(me.cookie, again.group.id))).messages).toEqual([]);
    await tap(chat, tg, BIJU, "c:0");
    expect(fakeToasts.at(-1)?.text).toBe("These buttons are no longer in use.");
  });

  it("posts a poll once per key and reads the votes back as they stand", async () => {
    const me = await signUp("Test Tele Poll");
    const { chat, group } = await link(me, forum("Test Poll Building"));
    await hook(topicNotice(chat, 60, 60, { forum_topic_created: { name: "Meeting" } }));
    const [topic] = await topicsOf(me.cookie, group.id);
    const post = (key: string, body: Record<string, unknown> = {}) =>
      call(`/api/telegram/groups/${group.id}/polls`, {
        cookie: me.cookie,
        body: {
          question: "Which evening suits?",
          options: ["Tuesday", "Thursday", "Sunday"],
          topic_id: topic!.id,
          ...body,
        },
        idempotencyKey: key,
      });
    const before = fakeSent.length;
    const made = await post("tele-poll-1");
    expect(made.status).toBe(201);
    expect((await post("tele-poll-1")).status).toBe(201);
    expect(fakeSent.slice(before)).toHaveLength(1);
    expect(fakeSent.at(-1)).toMatchObject({
      topic: 60,
      poll: { options: ["Tuesday", "Thursday", "Sunday"], multiple: false },
    });
    const { message } = await json<{ message: WithButtons & { poll_id?: string } }>(made);
    // Telegram's own id for the poll stays inside.
    expect(message.poll_id).toBeUndefined();
    expect(JSON.stringify(message)).not.toContain("fake-poll");
    expect(message.topic_id).toBe(topic!.id);
    const pollId = `fake-poll-${fakeLastMessageId()}`;
    const vote = (who: { id: number; first_name: string }, option_ids: number[]) =>
      hook({ poll_answer: { poll_id: pollId, user: who, option_ids } });
    await vote(ANU, [0]);
    await vote(BIJU, [1]);
    // Telegram sends a person's whole vote each time: the latest stands; none takes it back.
    await vote(ANU, [1]);
    await vote(ANU, [1]);
    let now = await lastFrom(me.cookie, group.id, "Which evening suits?");
    expect(now.poll?.options).toEqual([
      { text: "Tuesday", people: [] },
      { text: "Thursday", people: ["Test Anu", "Test Biju"] },
      { text: "Sunday", people: [] },
    ]);
    await vote(BIJU, []);
    // An option that isn't in the poll, and a poll nobody here posted, change nothing.
    await vote(BIJU, [9]);
    expect(
      (await hook({ poll_answer: { poll_id: "fake-poll-unknown", user: ANU, option_ids: [0] } })).status,
    ).toBe(200);
    now = await lastFrom(me.cookie, group.id, "Which evening suits?");
    expect(now.poll?.options.map((o) => o.people)).toEqual([[], ["Test Anu"], []]);
    // Options must differ, and there must be at least two.
    expect((await post("tele-poll-2", { options: ["Yes", "yes"] })).status).toBe(400);
    expect((await post("tele-poll-3", { options: ["Only"] })).status).toBe(400);
    // Someone else's account: no such group.
    const them = await signUp("Test Tele Poll Other");
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/polls`, {
          cookie: them.cookie,
          body: { question: "Mine?", options: ["a", "b"] },
          idempotencyKey: "tele-poll-4",
        })
      ).status,
    ).toBe(404);
    // A poll a person posts in the group is kept as its question only.
    await hook({
      message: { message_id: 61, date: 1_800_000_061, chat, from: ANU, poll: { question: "Tea or coffee?" } },
    });
    const theirs = await lastFrom(me.cookie, group.id, "Tea or coffee?");
    expect(theirs.poll).toBeUndefined();
  });

  it("keeps the later choice when an earlier tap is delivered again after it", async () => {
    const me = await signUp("Test Tele Tap Order");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Picnic on Sunday?", buttons: [{ text: "Coming" }, { text: "Not coming" }] },
      idempotencyKey: "tele-tap-order-1",
    });
    const tg = fakeLastMessageId();
    await tap(chat, tg, ANU, "c:0", "tap-order-a");
    await tap(chat, tg, ANU, "c:1", "tap-order-b");
    // Telegram sends the first tap once more (it wasn't answered in time): nothing moves back.
    await tap(chat, tg, ANU, "c:0", "tap-order-a");
    let now = await lastFrom(me.cookie, group.id, "Picnic on Sunday?");
    expect(now.choices).toEqual([
      { text: "Coming", people: [] },
      { text: "Not coming", people: ["Test Anu"] },
    ]);
    // Taken back, then the tap that picked it delivered again: it stays taken back.
    await tap(chat, tg, ANU, "c:1", "tap-order-c");
    await tap(chat, tg, ANU, "c:1", "tap-order-b");
    now = await lastFrom(me.cookie, group.id, "Picnic on Sunday?");
    expect(now.choices?.map((c) => c.people)).toEqual([[], []]);
  });

  it("counts two taps in Telegram's order when they arrive the other way round", async () => {
    const me = await signUp("Test Tele Tap Swap");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Lunch at home?", buttons: [{ text: "Home" }, { text: "Away" }] },
      idempotencyKey: "tele-tap-swap-1",
    });
    const tg = fakeLastMessageId();
    // Anu tapped Home, then Away; Away reaches the app first.
    await tap(chat, tg, ANU, "c:1", "tap-swap-away", 800_002);
    await tap(chat, tg, ANU, "c:0", "tap-swap-home", 800_001);
    let now = await lastFrom(me.cookie, group.id, "Lunch at home?");
    expect(now.choices?.map((c) => c.people)).toEqual([[], ["Test Anu"]]);
    // Biju tapped Home twice (picked, then taken back); the second reaches the app first.
    await tap(chat, tg, BIJU, "c:0", "tap-swap-b2", 800_011);
    await tap(chat, tg, BIJU, "c:0", "tap-swap-b1", 800_010);
    now = await lastFrom(me.cookie, group.id, "Lunch at home?");
    expect(now.choices?.map((c) => c.people)).toEqual([[], ["Test Anu"]]);
    expect(fakeEdits.at(-1)?.keyboard[0]).toEqual([
      { text: "Home", callback_data: "c:0" },
      { text: "Away · 1", callback_data: "c:1" },
    ]);
  });

  it("draws the counts again later when the drawing didn't reach Telegram", async () => {
    const me = await signUp("Test Tele Redraw");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Water tank cleaning on Friday. OK?", buttons: [{ text: "OK" }] },
      idempotencyKey: "tele-redraw-1",
    });
    const tg = fakeLastMessageId();
    const edits = fakeEdits.length;
    fakeNext.editDown = 1;
    expect((await tap(chat, tg, ANU, "c:0", "tap-redraw-1")).status).toBe(200);
    expect(fakeNext.editDown).toBe(0);
    expect(fakeEdits).toHaveLength(edits);
    // The same tap delivered again doesn't draw; the object's own later look does.
    await tap(chat, tg, ANU, "c:0", "tap-redraw-1");
    expect(fakeEdits).toHaveLength(edits);
    const stub = (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fakeEdits).toHaveLength(edits + 1);
    expect(fakeEdits.at(-1)).toMatchObject({ messageId: tg, keyboard: [[{ text: "OK · 1" }]] });
    // Nothing is left waiting: a later look draws nothing more.
    await runDurableObjectAlarm(stub);
    expect(fakeEdits).toHaveLength(edits + 1);
  });

  it("leaves the newest counts showing when two drawings overlap, and works through a long wait list", async () => {
    const me = await signUp("Test Tele Redraw Order");
    const { chat, group } = await link(me);
    const post = (text: string, key: string) =>
      call(`/api/telegram/groups/${group.id}/messages`, {
        cookie: me.cookie,
        body: { text, buttons: [{ text: "OK" }] },
        idempotencyKey: key,
      });
    await post("Gate code changes tonight. OK?", "tele-redraw-order-1");
    const tg = fakeLastMessageId();
    // Anu's drawing is slow to reach Telegram; Biju taps meanwhile.
    let release = () => {};
    fakeNext.editHold = new Promise<void>((r) => (release = r));
    const first = tap(chat, tg, ANU, "c:0");
    for (let i = 0; i < 50 && fakeNext.editHold; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fakeNext.editHold).toBeNull();
    const second = tap(chat, tg, BIJU, "c:0");
    await new Promise((r) => setTimeout(r, 100));
    release();
    await Promise.all([first, second]);
    expect(fakeEdits.at(-1)).toMatchObject({ messageId: tg, keyboard: [[{ text: "OK · 2" }]] });

    // Telegram can't be reached for a while: 21 messages wait for their counts.
    const tgs: number[] = [];
    for (let i = 0; i < 21; i++) {
      await post(`Notice ${i + 1}. OK?`, `tele-redraw-many-${i}`);
      tgs.push(fakeLastMessageId());
    }
    fakeNext.editDown = 21;
    for (const id of tgs) await tap(chat, id, ANU, "c:0");
    expect(fakeNext.editDown).toBe(0);
    const edits = fakeEdits.length;
    const stub = (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fakeEdits).toHaveLength(edits + 20);
    // The rest are not forgotten: the object looks again by itself.
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fakeEdits).toHaveLength(edits + 21);
    expect(new Set(fakeEdits.slice(edits).map((e) => e.messageId))).toEqual(new Set(tgs));
  });

  it("keeps the order of taps that arrived the other way round once the older-kept one is let go", async () => {
    const me = await signUp("Test Tele Tap Old");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/messages`, {
      cookie: me.cookie,
      body: { text: "Dinner at home?", buttons: [{ text: "Home" }, { text: "Away" }] },
      idempotencyKey: "tele-tap-old-1",
    });
    const tg = fakeLastMessageId();
    // Home then Away, arriving as Away then Home: Away stands.
    await tap(chat, tg, ANU, "c:1", "tap-old-away", 810_002);
    await tap(chat, tg, ANU, "c:0", "tap-old-home", 810_001);
    // More than a day passes for the one that arrived first only.
    const stub = (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
    await runInDurableObject(stub, (_i, state) => {
      state.storage.sql.exec(
        `update taps set at = ? where tap_id = 'tap-old-away'`,
        new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      );
    });
    // Anu now taps Home: it moves there (it isn't read as Home tapped twice).
    await tap(chat, tg, ANU, "c:0", "tap-old-home-2", 810_050);
    const now = await lastFrom(me.cookie, group.id, "Dinner at home?");
    expect(now.choices?.map((c) => c.people)).toEqual([["Test Anu"], []]);
  });

  it("goes by the latest vote when votes arrive out of order, and keeps one that comes early", async () => {
    const me = await signUp("Test Tele Vote Order");
    const { group } = await link(me);
    // A vote can reach the app before the app has finished noting the poll: it is kept.
    const pollId = `fake-poll-${fakeLastMessageId() + 1}`;
    const vote = (who: { id: number; first_name: string }, option_ids: number[], update_id: number) =>
      hook({ update_id, poll_answer: { poll_id: pollId, user: who, option_ids } });
    await vote(BIJU, [0], 900_010);
    await vote(BIJU, [1], 900_011);
    await call(`/api/telegram/groups/${group.id}/polls`, {
      cookie: me.cookie,
      body: { question: "Soup or salad?", options: ["Soup", "Salad"] },
      idempotencyKey: "tele-vote-order-1",
    });
    expect(`fake-poll-${fakeLastMessageId()}`).toBe(pollId);
    let now = await lastFrom(me.cookie, group.id, "Soup or salad?");
    expect(now.poll?.options.map((o) => o.people)).toEqual([[], ["Test Biju"]]);
    // Anu votes, changes it, and the first vote arrives late: the change stands.
    await vote(ANU, [1], 900_021);
    await vote(ANU, [0], 900_020);
    // Biju takes the vote back, and an older delivery arrives after: it stays taken back.
    await vote(BIJU, [], 900_030);
    await vote(BIJU, [1], 900_011);
    now = await lastFrom(me.cookie, group.id, "Soup or salad?");
    expect(now.poll?.options.map((o) => o.people)).toEqual([[], ["Test Anu"]]);
  });

  it("forgets a poll's votes with the group, and ignores a vote that comes after", async () => {
    const me = await signUp("Test Tele Poll Gone");
    const { chat, group } = await link(me);
    await call(`/api/telegram/groups/${group.id}/polls`, {
      cookie: me.cookie,
      body: { question: "Paint the hall?", options: ["Yes", "No"] },
      idempotencyKey: "tele-poll-gone-1",
    });
    const pollId = `fake-poll-${fakeLastMessageId()}`;
    await hook({ poll_answer: { poll_id: pollId, user: ANU, option_ids: [0] } });
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBe(200);
    const again = await link(me, chat);
    expect((await hook({ poll_answer: { poll_id: pollId, user: BIJU, option_ids: [1] } })).status).toBe(200);
    expect((await json<{ messages: Msg[] }>(await read(me.cookie, again.group.id))).messages).toEqual([]);
  });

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

  it("reads commands and messages as what they are", () => {
    expect(linkCommand("/link ABCD2345")).toBe("ABCD2345");
    expect(linkCommand("/link@fake_test_bot abcd2345 ")).toBe("abcd2345");
    expect(linkCommand("/link")).toBe("");
    expect(linkCommand("please /link ABCD2345")).toBeNull();
    expect(linkCommand("/linked up")).toBeNull();
    const chat = newChat();
    // A join notice or another service message has nothing to keep.
    expect(toIncoming({ message_id: 9, date: 1, chat, new_chat_members: [{}] })).toBeNull();
    expect(toIncoming({ message_id: 9, date: 1, chat, sticker: {} })?.kind).toBe("sticker");
    // Outside a group with topics, Telegram's thread number on a reply is not a topic.
    expect(toIncoming({ message_id: 9, date: 1, chat, text: "hi", message_thread_id: 4 })?.topic).toBeNull();
    expect(toTopicEvent({ message_id: 9, date: 1, chat, text: "hi", message_thread_id: 4 })).toBeNull();
    expect(
      toTopicEvent({ message_id: 9, date: 1, chat, message_thread_id: 4, forum_topic_closed: {} }),
    ).toEqual({ type: "topic", topic: 4, seq: 9, closed: true });
  });

  it("offers its tools to outside assistants, and asks before taking a group off", () => {
    const tools = toolList(telegramOperations);
    expect(tools.map((t) => t.name)).toEqual([
      "telegram_link_code",
      "telegram_setup_link",
      "telegram_groups",
      "telegram_read",
      "telegram_send",
      "telegram_poll",
      "telegram_page_post",
      "telegram_page_update",
      "telegram_pages",
      "telegram_page_read",
      "telegram_guests",
      "telegram_guests_set",
      "telegram_page_remove",
      "telegram_form_set",
      "telegram_forms",
      "telegram_form_entries",
      "telegram_form_remove",
      "telegram_replies",
      "telegram_replies_set",
      "telegram_persona_set",
      "telegram_notes",
      "telegram_note_add",
      "telegram_note_remove",
      "telegram_notes_clear",
      "telegram_persona_remove",
      "telegram_topics",
      "telegram_topic_create",
      "telegram_topic_delete",
      "telegram_clear",
      "telegram_messages_delete",
      "telegram_delete_request",
      "telegram_pin",
      "telegram_unpin",
      "telegram_unlink",
    ]);
    expect(tools.find((t) => t.name === "telegram_unlink")?.description).toContain("needs confirmation");
    expect(tools.find((t) => t.name === "telegram_read")?.annotations.readOnlyHint).toBe(true);
  });

  it("pins a message and takes the pin off, once per key, only for who linked the group", async () => {
    const me = await signUp("Test Tele Pin");
    const { chat, group } = await link(me);
    await hook(said(chat, 21, "Bins go out on Thursday"));
    const [message] = (await json<{ messages: { id: string }[] }>(await read(me.cookie, group.id))).messages;
    const pin = (method: "PUT" | "DELETE", key: string, cookie = me.cookie, id = message!.id) =>
      call(`/api/telegram/groups/${group.id}/messages/${id}/pin`, { method, cookie, idempotencyKey: key });
    const [pins, unpins] = [fakePins.length, fakeUnpins.length];
    const done = await pin("PUT", "tele-pin-1");
    expect(done.status).toBe(200);
    expect(await json(done)).toMatchObject({ message_id: message!.id, pinned: true });
    // The same request again changes nothing more.
    expect((await pin("PUT", "tele-pin-1")).status).toBe(200);
    expect(fakePins.slice(pins)).toEqual([{ chatId: String(chat.id), messageId: 21 }]);
    expect(await json(await pin("DELETE", "tele-pin-2"))).toMatchObject({ pinned: false });
    expect(fakeUnpins.slice(unpins)).toEqual([{ chatId: String(chat.id), messageId: 21 }]);
    // A message that isn't there, someone else's group, and Telegram saying no.
    expect((await pin("DELETE", "tele-pin-3", me.cookie, "01ARZ3NDEKTSV4RRFFQ69G5FAV")).status).toBe(404);
    const other = await signUp("Test Tele Pin Other");
    expect((await pin("DELETE", "tele-pin-4", other.cookie)).status).toBe(404);
    fakeNext.refused = true;
    const refused = await pin("DELETE", "tele-pin-5");
    expect(refused.status).toBe(409);
    expect(await json(refused)).toMatchObject({ error: { details: { reason: "pin_unavailable" } } });
    expect(fakeUnpins.slice(unpins)).toHaveLength(1);
  });

  it("registers the webhook only on the real app", async () => {
    expect(await ensureTelegramWebhook(env as unknown as Env)).toBe("skipped");
    const prod = { ...(env as unknown as Env), ENVIRONMENT: "production" } as Env;
    expect(await ensureTelegramWebhook(prod)).toBe("set");
    expect(await ensureTelegramWebhook(prod)).toBe("already");
    // Another bot's token (the bot was replaced): the new bot is pointed here, once.
    const swapped = { ...prod, TELEGRAM_BOT_TOKEN: "424242:made-up-token-for-tests" } as Env;
    expect(await ensureTelegramWebhook(swapped)).toBe("set");
    expect(await ensureTelegramWebhook(swapped)).toBe("already");
    const health = await json<{ telegram_webhook: boolean }>(await call("/api/health"));
    expect(health.telegram_webhook).toBe(true);
  });
});
