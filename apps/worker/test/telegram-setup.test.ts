// Setting a Telegram group up like another with one link (decision 2026-12-15 "A group set
// up from another with one link"). Telegram is a stand-in (TELEGRAM_FAKE); every name and
// line here is made up.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeCommands,
  fakeMemberPolls,
  fakeNext,
  fakePermissionsDown,
  fakeSent,
  webhookSecret,
} from "../src/core/telegram/client.ts";
import { startCommand } from "../src/core/telegram/routes.ts";
import { finishSetup, readSetupParam, redeemCode } from "../src/core/telegram/service.ts";
import { setSetting } from "../src/core/settings.ts";

const HOOK = "/api/telegram/webhook";
const db = () => (env as unknown as { DB: D1Database }).DB;
let chatSeq = 0;
let updateSeq = 800_000;
const newChat = (title: string) => ({ id: -1003000000000 - ++chatSeq, type: "supergroup", title });
type Chat = ReturnType<typeof newChat>;
type Me = Awaited<ReturnType<typeof signUp>>;
const ANU = { id: 801, first_name: "Test Anu" };

const hook = async (update: Record<string, unknown>) =>
  call(HOOK, {
    body: { update_id: ++updateSeq, ...update },
    headers: { "x-telegram-bot-api-secret-token": (await webhookSecret({ TELEGRAM_FAKE: "1" })) as string },
  });
const say = (chat: Chat, id: number, text: string, who = ANU) =>
  hook({ message: { message_id: id, date: 1_800_000_000 + id, chat, from: who, text } });
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

const groupsOf = async (me: Me) =>
  (
    await json<{ groups: { id: string; title: string }[] }>(
      await call("/api/telegram/groups", { cookie: me.cookie }),
    )
  ).groups;

async function link(me: Me, chat: Chat) {
  const { code } = await json<{ code: string }>(
    await call("/api/telegram/link-code", { cookie: me.cookie, body: {} }),
  );
  await say(chat, 1, `/link ${code}`);
  return (await groupsOf(me)).find((g) => g.title === chat.title)!;
}

const LUNCH = {
  title: "Lunch plan",
  steps: [{ label: "Place", kind: "choice", choices: ["Test Cafe", "Test Garden"] }],
  topic: null,
  buttons: ["I'm in", "Can't make it"],
  mention: false,
  poll: true,
};
const WALK = { ...LUNCH, title: "Walk plan", poll: false };

const setForm = (me: Me, groupId: string, command: string, body: Record<string, unknown>) =>
  call(`/api/telegram/groups/${groupId}/forms/${command}`, { method: "PUT", cookie: me.cookie, body });
const formsOf = async (me: Me, groupId: string) =>
  (
    await json<{ forms: { command: string; title: string; create: { poll?: boolean } }[] }>(
      await call(`/api/telegram/groups/${groupId}/forms`, { cookie: me.cookie }),
    )
  ).forms;
type Replies = { replies: boolean; persona: string | null; personas: { name: string }[] };
const repliesOf = async (me: Me, groupId: string) =>
  json<Replies>(await call(`/api/telegram/groups/${groupId}/replies`, { cookie: me.cookie }));

/** A linked group with two forms, a voice in use and answering turned on. */
async function source(name: string) {
  await setSetting(db(), "telegram_bot_username", "fake_test_bot");
  const me = await signUp(name);
  const chat = newChat(`${name} Source`);
  const group = await link(me, chat);
  expect((await setForm(me, group.id, "lunch", LUNCH)).status).toBe(200);
  expect((await setForm(me, group.id, "walk", WALK)).status).toBe(200);
  expect(
    (
      await call(`/api/telegram/groups/${group.id}/personas/Test%20Cheerful`, {
        method: "PUT",
        cookie: me.cookie,
        body: { style: "Short and cheerful." },
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call(`/api/telegram/groups/${group.id}/replies`, {
        method: "PUT",
        cookie: me.cookie,
        body: { on: true, persona: "Test Cheerful" },
      })
    ).status,
  ).toBe(200);
  return { me, chat, group };
}

async function setupLink(me: Me, groupId: string, body: Record<string, unknown> = {}) {
  const res = await call(`/api/telegram/groups/${groupId}/setup-link`, { cookie: me.cookie, body });
  expect(res.status).toBe(201);
  const out = await json<{ link: string; expires_at: string; copies_from: string }>(res);
  const param = new URL(out.link).searchParams.get("startgroup")!;
  return { ...out, param };
}

describe("A Telegram group set up from another with one link", () => {
  it("links the new group, copies the forms, voices and answering, and says what can be sent, once", async () => {
    const { me, group } = await source("Test Setup One");
    const made = await setupLink(me, group.id, { member_polls: false });
    expect(made.link).toMatch(
      /^https:\/\/t\.me\/fake_test_bot\?startgroup=[0-9A-Z]{8}_[0-9A-Z]{26}_n&admin=manage_topics\+pin_messages\+delete_messages\+restrict_members$/,
    );
    expect(made.copies_from).toBe("Test Setup One Source");
    expect(Date.parse(made.expires_at) - Date.now()).toBeGreaterThan(50 * 60_000);

    const fresh = newChat("Test Setup One New");
    const before = fakeSent.length;
    // Telegram sends this itself when the bot is added through the link.
    expect((await say(fresh, 1, `/start@fake_test_bot ${made.param}`)).status).toBe(200);
    const next = (await groupsOf(me)).find((g) => g.title === fresh.title)!;
    expect(next).toBeTruthy();
    const forms = await formsOf(me, next.id);
    expect(forms.map((f) => [f.command, f.title, f.create.poll === true])).toEqual([
      ["lunch", "Lunch plan", true],
      ["walk", "Walk plan", false],
    ]);
    const replies = await repliesOf(me, next.id);
    expect(replies.replies).toBe(true);
    expect(replies.persona).toBe("Test Cheerful");
    expect(replies.personas.map((p) => p.name)).toEqual(["Test Cheerful"]);
    // Telegram suggests the copied commands, and members' own polls are off.
    expect(fakeCommands.get(String(fresh.id))?.map((c) => c.command)).toEqual([
      "lunch",
      "walk",
      "app",
      "help",
    ]);
    expect(fakeMemberPolls.get(String(fresh.id))).toBe(false);
    // The group is told it is linked first, then what it can send.
    const posts = fakeSent
      .slice(before)
      .filter((s) => s.chatId === String(fresh.id))
      .map((s) => s.text);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toContain("Linked to Test Setup One's Gigspree");
    expect(posts[1]).toBe(
      "Hello everyone. This group is ready.\n\nHere is what you can send here:\n\n/lunch: Lunch plan. I ask a few questions with buttons, then post it.\n/walk: Walk plan. I ask a few questions with buttons, then post it.\n/app: open this group's pages (the lists, plans and notes put up for it).\n/persona: pick the voice I answer in (only for the person who set me up here).\n/help: this list.\n\nTo ask me something, write to me with @ and my name, or reply to one of my messages.",
    );
    // The line with the code is never kept; the bot's own welcome is.
    const kept = await json<{ messages: { text: string; from_bot: boolean }[] }>(
      await call(`/api/telegram/groups/${next.id}/messages`, { cookie: me.cookie }),
    );
    expect(kept.messages.map((m) => m.from_bot)).toEqual([true]);
    // The person who used the link is the one the bot asks before deleting anything.
    const linker = await runInDurableObject(stubOf(fresh), (_o, state) =>
      state.storage.sql.exec<{ value: string }>(`select value from _meta where key = 'linker_tg'`).one(),
    );
    expect(Object.values(JSON.parse(linker.value) as Record<string, string>)).toEqual(["801"]);

    // The link is spent: sent again there, or in another group, it does nothing more.
    const again = fakeSent.length;
    await say(fresh, 2, `/start@fake_test_bot ${made.param}`);
    expect(fakeSent.slice(again).map((s) => s.text)).toEqual([
      "That link has run out or was already used. Ask for a new one.",
    ]);
    const other = newChat("Test Setup One Other");
    await say(other, 1, `/start ${made.param}`);
    expect((await groupsOf(me)).map((g) => g.title)).not.toContain(other.title);
    expect(await formsOf(me, next.id)).toHaveLength(2);
  });

  it("copies nothing from a group that is not the same person's, or one they took off", async () => {
    const { group } = await source("Test Setup Two");
    const { me: other, group: theirs } = await source("Test Setup Two Other");
    const made = await setupLink(other, theirs.id);
    // The link's group swapped for someone else's: the new group is linked, with nothing in it.
    const fresh = newChat("Test Setup Two New");
    const swapped = made.param.replace(theirs.id, group.id);
    expect(readSetupParam(swapped)?.from).toBe(group.id);
    await say(fresh, 1, `/start ${swapped}`);
    const next = (await groupsOf(other)).find((g) => g.title === fresh.title)!;
    expect(next).toBeTruthy();
    expect(await formsOf(other, next.id)).toEqual([]);
    expect((await repliesOf(other, next.id)).replies).toBe(false);
    // A link asked for, then its group taken off the account before the link is used.
    const late = await setupLink(other, theirs.id);
    const gone = await call(`/api/telegram/groups/${theirs.id}`, { method: "DELETE", cookie: other.cookie });
    expect([200, 201]).toContain(gone.status);
    const { confirm_token } = await json<{ confirm_token?: string }>(gone);
    if (confirm_token)
      await call(`/api/telegram/groups/${theirs.id}`, {
        method: "DELETE",
        cookie: other.cookie,
        body: { confirm_token },
      });
    expect((await groupsOf(other)).map((g) => g.id)).not.toContain(theirs.id);
    const second = newChat("Test Setup Two Late");
    await say(second, 1, `/start ${late.param}`);
    const linked = (await groupsOf(other)).find((g) => g.title === second.title)!;
    expect(linked).toBeTruthy();
    expect(await formsOf(other, linked.id)).toEqual([]);
    // Someone else's group gives no link at all.
    expect(
      (await call(`/api/telegram/groups/${group.id}/setup-link`, { cookie: other.cookie, body: {} })).status,
    ).toBe(404);
  });

  it("keeps what a group already has: its own voice and forms stay, a same-named form is replaced", async () => {
    const { me, group } = await source("Test Setup Three");
    const chat = newChat("Test Setup Three Has");
    const has = await link(me, chat);
    await setForm(me, has.id, "lunch", { ...LUNCH, title: "Old lunch", poll: false });
    await setForm(me, has.id, "tea", { ...WALK, title: "Tea plan" });
    await call(`/api/telegram/groups/${has.id}/personas/test%20cheerful`, {
      method: "PUT",
      cookie: me.cookie,
      body: { style: "This group's own." },
    });
    const made = await setupLink(me, group.id);
    expect(readSetupParam(made.param)?.memberPolls).toBe(true);
    const before = fakeSent.length;
    await say(chat, 5, `/start ${made.param}`);
    expect((await formsOf(me, has.id)).map((f) => [f.command, f.title])).toEqual([
      ["lunch", "Lunch plan"],
      ["tea", "Tea plan"],
      ["walk", "Walk plan"],
    ]);
    const replies = await json<{ personas: { name: string; style: string }[] }>(
      await call(`/api/telegram/groups/${has.id}/replies`, { cookie: me.cookie }),
    );
    expect(replies.personas).toEqual([{ name: "test cheerful", style: "This group's own." }]);
    // Members' polls were not asked to change, and an already linked group is not told twice.
    expect(fakeMemberPolls.has(String(chat.id))).toBe(false);
    expect(fakeSent.slice(before).map((s) => s.text.split("\n")[0])).toEqual([
      "Hello everyone. This group is ready.",
    ]);
  });

  it("finishes when Telegram refuses the permissions, and applies a repeat of the same link once", async () => {
    const { me, group } = await source("Test Setup Four");
    const made = await setupLink(me, group.id, { member_polls: false });
    const fresh = newChat("Test Setup Four New");
    fakePermissionsDown.on = true;
    try {
      await say(fresh, 1, `/start ${made.param}`);
    } finally {
      fakePermissionsDown.on = false;
    }
    const next = (await groupsOf(me)).find((g) => g.title === fresh.title)!;
    expect(await formsOf(me, next.id)).toHaveLength(2);
    expect(fakeMemberPolls.has(String(fresh.id))).toBe(false);
    // Telegram delivering the same thing again after a step failed: the copy and the welcome
    // are each done once for the link.
    const user = await db()
      .prepare(`select user_id from telegram_links where id = ?`)
      .bind(next.id)
      .first<{ user_id: string }>();
    const linked = { userId: user!.user_id, key: String(fresh.id), hash: "test-repeat" };
    const how = { from: group.id, memberPolls: true };
    const tg = { ...fresh, id: String(fresh.id), type: "supergroup" as const };
    const testEnv = env as unknown as Parameters<typeof finishSetup>[0];
    const before = fakeSent.length;
    await finishSetup(testEnv, linked, tg, how);
    await finishSetup(testEnv, linked, tg, how);
    expect(fakeSent.slice(before)).toHaveLength(1);
    const audits = await runInDurableObject(stubOf(fresh), (_o, state) =>
      state.storage.sql
        .exec<{ n: number }>(`select count(*) as n from _audit where action = 'telegram.setup_apply'`)
        .one(),
    );
    // Once by the link itself, once by the repeated pair.
    expect(audits.n).toBe(2);
  });

  it("leaves the link good when the other group could not be read, so the next delivery finishes it", async () => {
    const { me, chat: from, group } = await source("Test Setup Seven");
    const made = await setupLink(me, group.id);
    const how = readSetupParam(made.param)!;
    const fresh = newChat("Test Setup Seven New");
    const tg = { ...fresh, id: String(fresh.id), type: "supergroup" as const };
    const real = env as unknown as Parameters<typeof finishSetup>[0] & Parameters<typeof redeemCode>[0];
    let failed = false;
    // The group copied from can't be reached the first time.
    const flaky = {
      ...real,
      DB: real.DB,
      TELEGRAM: {
        getByName: (name: string) => {
          const stub = real.TELEGRAM.getByName(name);
          if (name !== `tg:${from.id}` || failed) return stub;
          failed = true;
          return { setup: () => Promise.reject(new Error("Network connection lost.")) };
        },
      },
    } as unknown as typeof real;
    const linked = (await redeemCode(real, how.code, tg, "801", true))!;
    const before = fakeSent.length;
    await expect(finishSetup(flaky, linked, tg, how)).rejects.toThrow();
    expect(fakeSent.slice(before)).toHaveLength(0);
    const next = (await groupsOf(me)).find((g) => g.title === fresh.title)!;
    expect(await formsOf(me, next.id)).toEqual([]);
    // Telegram delivers the same message again: the code is still good, and it finishes.
    await say(fresh, 1, `/start ${made.param}`);
    expect(await formsOf(me, next.id)).toHaveLength(2);
    expect(fakeSent.slice(before).map((s) => s.text.split("\n")[0])).toEqual([
      "Linked to Test Setup Seven's Gigspree. From now on, messages here are kept so Test Setup Seven's assistant can read them and post here. Remove this bot from the group to stop.",
      "Hello everyone. This group is ready.",
    ]);
  });

  it("finishes a repeated link with the first copy when the other group changed in between", async () => {
    const { me, chat: from, group } = await source("Test Setup Eight");
    const made = await setupLink(me, group.id, { member_polls: false });
    const how = readSetupParam(made.param)!;
    const fresh = newChat("Test Setup Eight New");
    const tg = { ...fresh, id: String(fresh.id), type: "supergroup" as const };
    const real = env as unknown as Parameters<typeof finishSetup>[0] & Parameters<typeof redeemCode>[0];
    const linked = (await redeemCode(real, how.code, tg, "801", true))!;
    // The copy was made, but its answer never arrived: nothing after it was done.
    const copied = await real.TELEGRAM.getByName(`tg:${from.id}`).setup(linked.userId);
    await real.TELEGRAM.getByName(`tg:${fresh.id}`).applySetup(
      { userId: linked.userId, source: "system" },
      copied,
      `setup:${linked.hash}`,
    );
    // Meanwhile a form is changed in the group copied from.
    await setForm(me, group.id, "walk", { ...WALK, title: "Walk plan, changed" });
    const before = fakeSent.length;
    await say(fresh, 1, `/start ${made.param}`);
    const next = (await groupsOf(me)).find((g) => g.title === fresh.title)!;
    expect((await formsOf(me, next.id)).map((f) => f.title)).toEqual(["Lunch plan", "Walk plan"]);
    expect(fakeMemberPolls.get(String(fresh.id))).toBe(false);
    expect(fakeSent.slice(before).map((s) => s.text.split("\n")[0])).toContain(
      "Hello everyone. This group is ready.",
    );
  });

  it("tries the members' polls again with the next delivery when Telegram could not be reached", async () => {
    const { me, group } = await source("Test Setup Nine");
    const made = await setupLink(me, group.id, { member_polls: false });
    const fresh = newChat("Test Setup Nine New");
    const before = fakeSent.length;
    fakePermissionsDown.unreachable = true;
    try {
      // Not acknowledged, so Telegram delivers it again.
      expect((await say(fresh, 1, `/start ${made.param}`)).status).toBeGreaterThanOrEqual(500);
    } finally {
      fakePermissionsDown.unreachable = false;
    }
    const welcomes = () =>
      fakeSent.slice(before).filter((s) => s.text.startsWith("Hello everyone. This group is ready."));
    expect(welcomes()).toHaveLength(0);
    expect(fakeMemberPolls.has(String(fresh.id))).toBe(false);
    expect((await say(fresh, 1, `/start ${made.param}`)).status).toBe(200);
    expect(fakeMemberPolls.get(String(fresh.id))).toBe(false);
    expect(welcomes()).toHaveLength(1);
    const next = (await groupsOf(me)).find((g) => g.title === fresh.title)!;
    expect(await formsOf(me, next.id)).toHaveLength(2);
  });

  it("still copies the setup when the group could not be told, and tells it with the next thing said", async () => {
    const { me, group } = await source("Test Setup Five");
    const made = await setupLink(me, group.id);
    const fresh = newChat("Test Setup Five New");
    fakeNext.refused = true;
    await say(fresh, 1, `/start ${made.param}`);
    fakeNext.refused = false;
    const next = (await groupsOf(me)).find((g) => g.title === fresh.title)!;
    expect(await formsOf(me, next.id)).toHaveLength(2);
    const before = fakeSent.length;
    await say(fresh, 2, "hello there");
    expect(fakeSent.slice(before).map((s) => s.text)[0]).toContain("Linked to Test Setup Five's Gigspree");
  });

  it("reads only Telegram's own form of the command and the link's own form of what it carries", () => {
    expect(startCommand("/start ABCDEFGH")).toEqual({ param: "ABCDEFGH", bot: null });
    expect(startCommand("/start@some_bot  X_y-1 ")).toEqual({ param: "X_y-1", bot: "some_bot" });
    expect(startCommand("/start")).toBeNull();
    expect(startCommand("please /start now")).toBeNull();
    const id = "01HZZZZZZZZZZZZZZZZZZZZZZZ";
    expect(readSetupParam(`ABCD2345_${id}`)).toEqual({ code: "ABCD2345", from: id, memberPolls: true });
    expect(readSetupParam(`ABCD2345_${id}_n`)?.memberPolls).toBe(false);
    expect(readSetupParam("ABCD2345")).toBeNull();
    expect(readSetupParam(`abcd2345_${id}`)).toBeNull();
    expect(readSetupParam(`ABCD2345_${id}_x`)).toBeNull();
  });

  it("leaves a command for another bot alone", async () => {
    const { me, group } = await source("Test Setup Six");
    const made = await setupLink(me, group.id);
    const fresh = newChat("Test Setup Six New");
    await say(fresh, 1, `/start@another_bot ${made.param}`);
    expect((await groupsOf(me)).map((g) => g.title)).not.toContain(fresh.title);
    // Still good for the group it was meant for.
    await say(fresh, 2, `/start@Fake_Test_Bot ${made.param}`);
    expect((await groupsOf(me)).map((g) => g.title)).toContain(fresh.title);
  });
});
