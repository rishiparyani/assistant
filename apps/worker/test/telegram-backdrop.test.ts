// A picture chosen from a phone to go behind the top of a page (decision "A picture behind the
// top, from a phone"). Fake data only: made-up people, and bytes that only start like a picture.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, initDataHash } from "../src/core/telegram/client.ts";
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
});
