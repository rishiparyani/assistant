// A picture chosen from a phone to go behind the top of a page (decision "A picture behind the
// top, from a phone"). Fake data only: made-up people, and bytes that only start like a picture.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeFiles,
  fakeFilesHold,
  fakeMembers,
  fakeSent,
  fileToken,
  initDataHash,
} from "../src/core/telegram/client.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

/** Whoever sent the link code in the kit: the group's linker. */
const LINKER = { id: 501, first_name: "Test" };
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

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
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9];

describe("Telegram groups: a picture behind the top of a page, from a phone", () => {
  it("is the linker's alone to choose and take away, and everyone in the group sees it", async () => {
    const me = await signUp("Test Tele Backdrop");
    const { chat, group } = await link(me, newChat("Test Backdrop Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    const blocks = [{ type: "header", subtitle: "Bring a chair" }];
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: false, blocks },
      idempotencyKey: "tele-backdrop-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    for (const p of [ANU, BIJU, LINKER]) fakeMembers.add(`${chat.id}:${p.id}`);
    type Who = { id: number; first_name: string };
    type Seen = { page: { backdrop?: string; can_backdrop?: boolean } };
    const post = async (path: string, who: Who, body: Record<string, unknown> = {}) =>
      call(`${APP}${path}`, { body: { init_data: await initData(who.id, param, who.first_name), ...body } });
    const seen = async (who: Who) => (await json<Seen>(await post("/page", who))).page;

    // Nothing yet: only the linker is offered the choice, and there is no picture to ask for.
    expect(await seen(LINKER)).toMatchObject({ can_backdrop: true });
    expect((await seen(LINKER)).backdrop).toBeUndefined();
    expect((await seen(ANU)).can_backdrop).toBeUndefined();
    expect((await post("/backdrop/file", ANU)).status).toBe(404);

    // Not anyone else's to set; not something that isn't a picture; not one too heavy.
    expect((await post("/backdrop", ANU, { data: b64(JPEG), seq: 1 })).status).toBe(404);
    expect((await post("/backdrop", LINKER, { data: b64([1, 2, 3, 4, 5, 6]), seq: 1 })).status).toBe(404);
    expect((await post("/backdrop", LINKER, { data: "not base64 !!", seq: 1 })).status).toBe(404);
    const heavy = new Uint8Array(600_001);
    heavy.set([0xff, 0xd8, 0xff]);
    let big = "";
    for (let i = 0; i < heavy.length; i += 30_000)
      big += String.fromCharCode(...heavy.subarray(i, i + 30_000));
    expect((await post("/backdrop", LINKER, { data: btoa(big), seq: 1 })).status).toBe(404);
    expect((await seen(ANU)).backdrop).toBeUndefined();

    // The linker sets one: everyone in the group gets it, nobody outside does.
    const set = await post("/backdrop", LINKER, { data: b64(JPEG), seq: 5 });
    expect(set.status).toBe(200);
    const v = (await json<Seen>(set)).page.backdrop!;
    expect(v).toBeTruthy();
    expect((await seen(ANU)).backdrop).toBe(v);
    const got = await post("/backdrop/file", ANU);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/jpeg");
    expect([...new Uint8Array(await got.arrayBuffer())]).toEqual(JPEG);
    expect((await post("/backdrop/file", { id: 777, first_name: "Test Passer" })).status).toBe(404);

    // Sent again, or an older change arriving late: nothing changes.
    expect(
      (await json<Seen>(await post("/backdrop", LINKER, { data: b64(JPEG), seq: 5 }))).page.backdrop,
    ).toBe(v);
    expect((await json<Seen>(await post("/backdrop", LINKER, { data: null, seq: 4 }))).page.backdrop).toBe(v);

    // Another one replaces it; the page written afresh keeps it.
    const v2 = (await json<Seen>(await post("/backdrop", LINKER, { data: b64(PNG), seq: 6 }))).page.backdrop!;
    expect(v2).not.toBe(v);
    expect((await post("/backdrop/file", BIJU)).headers.get("content-type")).toBe("image/png");
    const again = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: {
        title: "Street party",
        notify: false,
        blocks: [{ type: "header", subtitle: "Bring two chairs" }],
      },
      idempotencyKey: "tele-backdrop-2",
    });
    expect(again.status).toBe(200);
    expect((await seen(ANU)).backdrop).toBe(v2);

    // Taken away by the linker alone; then there is nothing to ask for.
    expect((await post("/backdrop", ANU, { data: null, seq: 9 })).status).toBe(404);
    expect(
      (await json<Seen>(await post("/backdrop", LINKER, { data: null, seq: 7 }))).page.backdrop,
    ).toBeUndefined();
    expect((await post("/backdrop/file", ANU)).status).toBe(404);

    // Kept in the record, once each, without the picture.
    const told = await json<{ activity: { by: string; kind: string; what: Record<string, unknown> }[] }>(
      await call(`/api/telegram/groups/${group.id}/activity?page_id=${page.id}`, { cookie: me.cookie }),
    );
    expect(told.activity.filter((a) => a.kind === "backdrop").map((a) => [a.by, a.what])).toEqual([
      ["Test", { change: "remove" }],
      ["Test", { change: "set" }],
      ["Test", { change: "set" }],
    ]);

    // The picture goes with the page.
    expect((await post("/backdrop", LINKER, { data: b64(JPEG), seq: 8 })).status).toBe(200);
    const gone = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-backdrop-3",
    });
    expect(gone.status).toBeLessThan(300);
    await runInDurableObject(stubOf(chat), async (_o, state) => {
      expect(state.storage.sql.exec(`select count(*) as n from page_backdrop`).one().n).toBe(0);
    });
  });
  it("is set and taken away from outside Telegram by whoever has the group linked, through an address that takes the bytes", async () => {
    const me = await signUp("Test Tele Backdrop Far");
    const other = await signUp("Test Tele Backdrop Other", "backdrop.other@example.com");
    const { chat, group } = await link(me, { ...newChat("Test Backdrop Far Lane"), type: "group" });
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: false, blocks: [{ type: "header", subtitle: "Bring a chair" }] },
      idempotencyKey: "tele-backdrop-far-1",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    const seen = async () =>
      (
        await json<{ page: { backdrop?: string } }>(
          await call(`${APP}/page`, { body: { init_data: await initData(ANU.id, param, ANU.first_name) } }),
        )
      ).page.backdrop;
    const file = async () =>
      call(`${APP}/backdrop/file`, { body: { init_data: await initData(ANU.id, param, ANU.first_name) } });
    const at = `/api/telegram/groups/${group.id}/pages/${page.id}/backdrop`;
    const op = (body: Record<string, unknown>, who = me, key?: string) =>
      call(at, { method: "PUT", cookie: who.cookie, body, ...(key ? { idempotencyKey: key } : {}) });

    // Not someone else's group; not both at once; not a page that isn't there.
    expect((await op({}, other)).status).toBe(404);
    expect((await op({ clear: true }, other)).status).toBe(404);
    expect((await op({ image_base64: b64(JPEG), clear: true })).status).toBe(400);
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/01ARZ3NDEKTSV4RRFFQ69G5FAV/backdrop`, {
          method: "PUT",
          cookie: me.cookie,
          body: {},
        })
      ).status,
    ).toBe(404);

    // Asked with nothing: an address for the bytes, and nothing changed.
    const asked = await op({});
    expect(asked.status).toBe(200);
    const ticket = await json<{ upload_url: string; minutes: number; how: string }>(asked);
    expect(ticket.minutes).toBe(10);
    expect(await seen()).toBeUndefined();
    const put = new URL(ticket.upload_url).pathname;
    expect(put.startsWith(`${APP}/backdrop/put/`)).toBe(true);
    const send = (path: string, bytes: number[] | Uint8Array, method = "PUT") =>
      call(path, {
        method,
        raw: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
        idempotencyKey: null,
      });

    // Not a picture, nothing at all, too heavy, an address changed by hand, one signed for something else.
    expect((await send(put, [1, 2, 3, 4, 5, 6])).status).toBe(400);
    expect((await send(put, [])).status).toBe(400);
    const heavy = new Uint8Array(600_001);
    heavy.set([0xff, 0xd8, 0xff]);
    expect((await send(put, heavy)).status).toBe(413);
    expect((await send(`${put.slice(0, -1)}${put.endsWith("0") ? "1" : "0"}`, JPEG)).status).toBe(404);
    const pdfKind = await fileToken(
      { TELEGRAM_FAKE: "1" },
      { key: String(chat.id), page: page.id, block: "Photos", who: "someone" },
    );
    expect((await send(`${APP}/backdrop/put/${pdfKind}`, JPEG)).status).toBe(404);
    expect(await seen()).toBeUndefined();

    // The bytes sent there: kept, and everyone in the group gets them. Sent again: the same.
    const kept = await send(put, JPEG);
    expect(kept.status).toBe(200);
    const v = (await json<{ kept: boolean; backdrop: string }>(kept)).backdrop;
    expect(await seen()).toBe(v);
    expect([...new Uint8Array(await (await file()).arrayBuffer())]).toEqual(JPEG);
    // The address takes one picture: other bytes are refused there, and a new address takes them.
    expect((await send(put, PNG, "POST")).status).toBe(409);
    expect(await seen()).toBe(v);
    const put2 = new URL((await json<{ upload_url: string }>(await op({}))).upload_url).pathname;
    expect((await send(put2, PNG, "POST")).status).toBe(200);
    expect((await file()).headers.get("content-type")).toBe("image/png");

    // A very small one as words; the same call again with its key changes nothing more.
    const small = await op({ image_base64: b64(JPEG) }, me, "tele-backdrop-far-2");
    expect(small.status).toBe(200);
    const v2 = (await json<{ backdrop: string }>(small)).backdrop;
    expect(
      (await json<{ backdrop: string }>(await op({ image_base64: b64(JPEG) }, me, "tele-backdrop-far-2")))
        .backdrop,
    ).toBe(v2);
    expect(await seen()).toBe(v2);
    expect((await op({ image_base64: "not base64 !!" })).status).toBe(400);
    expect((await op({ image_base64: b64([1, 2, 3, 4, 5, 6]) })).status).toBe(400);

    // Taken away; and with nothing there, taking away again is no error.
    expect((await json<{ backdrop: string | null }>(await op({ clear: true }))).backdrop).toBeNull();
    expect((await op({ clear: true })).status).toBe(200);
    expect(await seen()).toBeUndefined();
    expect((await file()).status).toBe(404);
    // An upload whose answer was lost, sent again after that: its first answer, and nothing put back.
    const late = await send(put, JPEG);
    expect(late.status).toBe(200);
    expect((await json<{ backdrop: string }>(late)).backdrop).toBe(v);
    expect(await seen()).toBeUndefined();

    // Telegram gives the group another id: a new address still reaches where the page is kept.
    const next = { ...chat, id: chat.id - 13_000_000, type: "supergroup" };
    await hook({ message: { message_id: 9, date: 1_800_000_009, chat, migrate_to_chat_id: next.id } });
    fakeMembers.add(`${next.id}:${ANU.id}`);
    const put3 = new URL((await json<{ upload_url: string }>(await op({}))).upload_url).pathname;
    const moved = await send(put3, PNG);
    expect(moved.status).toBe(200);
    expect(await seen()).toBe((await json<{ backdrop: string }>(moved)).backdrop);

    // The page taken down, or the group no longer theirs: the address takes nothing.
    const put4 = new URL((await json<{ upload_url: string }>(await op({}))).upload_url).pathname;
    await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: "tele-backdrop-far-3",
    });
    expect((await send(put4, JPEG)).status).toBe(404);
    await runInDurableObject(stubOf(chat), async (_o, state) => {
      expect(state.storage.sql.exec(`select count(*) as n from page_backdrop`).one().n).toBe(0);
    });
  });
  it("is set by the bot from a picture sent with the ask or replied to, for the linker alone", async () => {
    const me = await signUp("Test Tele Backdrop Bot");
    const { chat, group } = await link(me, newChat("Test Backdrop Bot Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    const turned = await call(`/api/telegram/groups/${group.id}/replies`, {
      method: "PUT",
      cookie: me.cookie,
      body: { on: true },
      idempotencyKey: "tele-backdrop-bot-0",
    });
    expect(turned.status).toBe(200);
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: false, blocks: [{ type: "header", subtitle: "Bring a chair" }] },
      idempotencyKey: "tele-backdrop-bot-1",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    for (const p of [ANU, LINKER]) fakeMembers.add(`${chat.id}:${p.id}`);
    const seen = async () =>
      (
        await json<{ page: { backdrop?: string } }>(
          await call(`${APP}/page`, { body: { init_data: await initData(ANU.id, param, ANU.first_name) } }),
        )
      ).page.backdrop;
    const file = async () =>
      call(`${APP}/backdrop/file`, { body: { init_data: await initData(ANU.id, param, ANU.first_name) } });
    fakeFiles.set("test-poster-large", new Uint8Array(JPEG));
    fakeFiles.set("test-poster-other", new Uint8Array(PNG));
    fakeFiles.set("test-notes", new Uint8Array([1, 2, 3, 4, 5, 6]));
    const photo = (id: string) => [
      { file_id: `${id}-thumb`, width: 90, height: 60, file_size: 900 },
      { file_id: id, width: 1280, height: 853, file_size: 90_000 },
      { file_id: `${id}-huge`, width: 2560, height: 1706, file_size: 900_000 },
    ];
    let n = 1000;
    const mention = [{ type: "mention", offset: 0, length: 14 }];
    type Who = { id: number; first_name: string };
    const ask = async (
      who: Who | null,
      args: Record<string, unknown>,
      extra: Record<string, unknown> = {},
    ) => {
      const before = fakeSent.length;
      const words = `@fake_test_bot Test look up set_backdrop ${JSON.stringify({ page: page.id, ...args })}`;
      const withPhoto = "photo" in extra || "document" in extra;
      const base = said(chat, ++n, words, who ? { from: who } : {}).message as Record<string, unknown>;
      if (withPhoto) delete base.text;
      await hook({
        message: {
          ...base,
          ...(withPhoto ? { caption: words, caption_entities: mention } : { entities: mention }),
          ...extra,
        },
      });
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      return fakeSent
        .slice(before)
        .map((m) => m.text)
        .join(" ");
    };

    // Someone else, even with a picture: told who may, nothing set.
    expect(await ask(ANU, {}, { photo: photo("test-poster-large") })).toContain("is not that person");
    expect(await seen()).toBeUndefined();
    // The linker with no picture anywhere; with something that isn't one; with one Telegram can't give.
    expect(await ask(null, {})).toContain("there is no picture to use");
    expect(
      await ask(null, {}, { document: { file_id: "test-notes", mime_type: "image/png", file_size: 6 } }),
    ).toContain("could not give that picture");
    expect(await ask(null, {}, { photo: photo("test-gone") })).toContain("could not give that picture");
    // A picture sent as a file that is too heavy is not one to use.
    expect(
      await ask(null, {}, { document: { file_id: "test-big", mime_type: "image/jpeg", file_size: 900_000 } }),
    ).toContain("there is no picture to use");
    expect(await seen()).toBeUndefined();

    // The linker with a photo: the largest size that fits goes behind the top.
    expect(await ask(null, {}, { photo: photo("test-poster-large") })).toContain(
      'Done: that picture is now behind the top of "Street party".',
    );
    const v = await seen();
    expect(v).toBeTruthy();
    expect([...new Uint8Array(await (await file()).arrayBuffer())]).toEqual(JPEG);

    // A picture someone else posted, replied to by the linker with the ask.
    await hook({
      message: {
        ...(said(chat, 2000, "", { from: ANU }).message as object),
        text: undefined,
        photo: photo("test-poster-other"),
      },
    });
    expect(await ask(null, {}, { reply_to_message: { message_id: 2000, from: ANU } })).toContain("Done");
    expect((await file()).headers.get("content-type")).toBe("image/png");
    expect(await seen()).not.toBe(v);

    // That message's picture swapped for another by an edit: the one it now carries is used.
    await hook({
      edited_message: {
        ...(said(chat, 2000, "", { from: ANU }).message as object),
        text: undefined,
        edit_date: 1_800_009_000,
        photo: photo("test-poster-large"),
      },
    });
    expect(await ask(null, {}, { reply_to_message: { message_id: 2000, from: ANU } })).toContain("Done");
    expect((await file()).headers.get("content-type")).toBe("image/jpeg");

    // While Telegram is slow to hand a picture over, the linker takes the picture off on the
    // page: that is the newer change, and the bot's late one is not put over it.
    let free = () => {};
    fakeFilesHold.taken = false;
    fakeFilesHold.wait = new Promise<void>((r) => (free = r));
    const slow = ask(null, {}, { photo: photo("test-poster-other") });
    await vi.waitFor(() => expect(fakeFilesHold.taken).toBe(true));
    const off = await call(`${APP}/backdrop`, {
      body: {
        init_data: await initData(LINKER.id, param, LINKER.first_name),
        data: null,
        seq: Date.now() + 1,
      },
    });
    expect(off.status).toBe(200);
    free();
    expect(await slow).toContain("a newer change of theirs to that picture is already in");
    expect(await seen()).toBeUndefined();
    expect(await ask(null, {}, { photo: photo("test-poster-other") })).toContain("Done");

    // Taken away: not by someone else; by the linker; and then there is nothing to take.
    expect(await ask(ANU, { clear: true })).toContain("is not that person");
    expect(await seen()).toBeTruthy();
    expect(await ask(null, { clear: true })).toContain("has no picture behind its top now");
    expect(await seen()).toBeUndefined();
    expect(await ask(null, { clear: true })).toContain("Nothing to change");

    // A page that isn't in this part of the chat.
    expect(
      await ask(null, { page: "01ARZ3NDEKTSV4RRFFQ69G5FAV" }, { photo: photo("test-poster-large") }),
    ).toContain("no such page");
  });
});
