// The bot saves photos and videos sent in the chat to a page, for the person who asked: what
// it can, and for each one it can't, why (decision "The bot saves photos and videos from the
// chat"). Fake data only: made-up people, a made-up Drive and made-up files held in memory.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeFiles,
  fakeFilesHold,
  fakeMembers,
  fakeSent,
  initDataHash,
} from "../src/core/telegram/client.ts";
import { fakeMedia } from "../src/core/telegram/media.ts";
import { mediaOf } from "../src/core/telegram/routes.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const CARA = { id: 736, first_name: "Test Cara" };
const LINKER = { id: 501, first_name: "Test" };
type Who = { id: number; first_name: string };
const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

let n = 0;
/** One of the app team (ADMIN_EMAILS in vitest.config.ts): the Drive is theirs. */
const team = () => signUp("Test Owner", `second.owner@example.com`).catch(() => null);
let owner: Awaited<ReturnType<typeof signUp>> | null = null;

async function setUp(name: string, me?: Awaited<ReturnType<typeof signUp>>, auto = false) {
  owner ??= await team();
  const mine = me ?? owner!;
  const { chat, group } = await link(mine, newChat(`Test Bot Media ${name} Lane`));
  expect(
    (
      await call(`/api/telegram/groups/${group.id}/replies`, {
        method: "PUT",
        cookie: mine.cookie,
        body: { on: true },
        idempotencyKey: `tele-botmedia-on-${name}`,
      })
    ).status,
  ).toBe(200);
  await hook(said(chat, 900, "I'm here", { from: ANU }));
  await hook(said(chat, 901, "Me too", { from: BIJU }));
  await hook(said(chat, 902, "And me", { from: CARA }));
  for (const p of [ANU, BIJU, CARA, LINKER]) fakeMembers.add(`${chat.id}:${p.id}`);
  const made = await call(`/api/telegram/groups/${group.id}/pages`, {
    cookie: mine.cookie,
    body: {
      title: "Street party",
      blocks: [
        { type: "lines", items: ["Bring a chair"] },
        // Saved only when asked here (the ones that save by themselves are tested at the end).
        { type: "media", heading: "Photos", ...(auto ? {} : { from_chat: false }) },
      ],
    },
    idempotencyKey: `tele-botmedia-page-${name}`,
  });
  expect(made.status).toBe(201);
  const { page } = await json<{ page: { id: string; link: string } }>(made);
  await call(`/api/telegram/groups/${group.id}/guests`, {
    method: "PUT",
    cookie: mine.cookie,
    body: { people: ["Test Biju"] },
    idempotencyKey: `tele-botmedia-guests-${name}`,
  });
  let id = 1000;
  /** Someone sends a photo (or a video) in the chat; the "file" is held by the stand-in Telegram. */
  const send = async (
    who: Who,
    o: { video?: { name?: string; size?: number; mime?: string }; group?: string; bytes?: number } = {},
  ) => {
    const file = `fake-tg-file-${++n}`;
    fakeFiles.set(file, new Uint8Array(o.bytes ?? 5).fill(7));
    await hook(
      said(chat, ++id, "", {
        from: who,
        text: undefined,
        ...(o.video
          ? {
              video: {
                file_id: file,
                mime_type: o.video.mime ?? "video/mp4",
                ...(o.video.name ? { file_name: o.video.name } : {}),
                file_size: o.video.size ?? 5,
              },
            }
          : {
              photo: [
                { file_id: `${file}-small`, width: 90, height: 60, file_size: 2 },
                { file_id: file, width: 1280, height: 853, file_size: 5 },
              ],
            }),
        ...(o.group ? { media_group_id: o.group } : {}),
      }),
    );
    return { file, id };
  };
  const mention = [{ type: "mention", offset: 0, length: 14 }];
  const ask = async (who: Who, args: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const before = fakeSent.length;
    const words = `@fake_test_bot Test look up save_media ${JSON.stringify({ page: page.id, ...args })}`;
    await hook(
      said(chat, ++id, words, {
        from: who,
        ...("photo" in extra
          ? { text: undefined, caption: words, caption_entities: mention }
          : { entities: mention }),
        ...extra,
      }),
    );
    expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
    await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
    return fakeSent
      .slice(before)
      .map((m) => m.text)
      .join(" ");
  };
  const param = new URL(page.link).searchParams.get("startapp")!;
  const items = async () => {
    const fields: [string, string][] = [
      ["auth_date", String(Math.floor(Date.now() / 1000))],
      ["user", JSON.stringify({ id: ANU.id, first_name: ANU.first_name })],
      ["start_param", param],
    ];
    const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
    const seen = await json<{
      page: {
        blocks: { type: string; items?: { kind: string; name: string; by: string; size: number }[] }[];
      };
    }>(
      await call("/api/telegram/app/page", {
        body: { init_data: new URLSearchParams([...fields, ["hash", hash]]).toString() },
      }),
    );
    return seen.page.blocks
      .find((b) => b.type === "media")!
      .items!.map((i) => [i.kind, i.name, i.by])
      .reverse();
  };
  const guests = (people: string[]) =>
    call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: mine.cookie,
      body: { people },
      idempotencyKey: `tele-botmedia-guests-${name}-${people.length}`,
    });
  return { chat, send, ask, items, guests, mine, group };
}

describe("Telegram groups: the bot saves photos and videos from the chat", () => {
  it("keeps of a message only Telegram's id for its photo or video and what it is", () => {
    const m = { message_id: 7, date: 1, chat: { id: 1, type: "supergroup" } };
    expect(
      JSON.parse(
        mediaOf({
          ...m,
          photo: [
            { file_id: "s", width: 9, height: 9 },
            { file_id: "big", width: 90, height: 90, file_size: 44 },
          ],
          media_group_id: "g1",
        })!,
      ),
    ).toEqual({ file: "big", kind: "photo", mime: "image/jpeg", name: "photo-7.jpg", size: 44, group: "g1" });
    expect(
      JSON.parse(
        mediaOf({ ...m, video: { file_id: "v", file_name: "a/b.mov", mime_type: "video/quicktime" } })!,
      ),
    ).toEqual({
      file: "v",
      kind: "video",
      mime: "video/quicktime",
      name: "a b.mov",
      size: 0,
    });
    expect(JSON.parse(mediaOf({ ...m, document: { file_id: "d", mime_type: "image/png" } })!).kind).toBe(
      "photo",
    );
    expect(mediaOf({ ...m, document: { file_id: "d", mime_type: "application/pdf" } })).toBeNull();
    expect(mediaOf({ ...m, text: "hello" })).toBeNull();
  });

  it("saves the ones just sent, names each it could not with the reason, and saves none twice", async () => {
    const { send, ask, items } = await setUp("One");
    // A guest; nobody's photos yet.
    expect(await ask(BIJU)).toContain("only reads");
    expect(await ask(ANU)).toContain("no photo or video was found");
    // Anu sends two photos, a video too heavy for Telegram to hand over, one Telegram has lost,
    // and one Drive will not take; Cara sends one of her own.
    await send(ANU);
    await send(ANU);
    await send(ANU, { video: { name: "long.mp4", size: 31_000_000 } });
    const lost = await send(ANU, { video: { name: "lost.mp4" } });
    fakeFiles.delete(lost.file);
    await send(ANU, { video: { name: "stuck.mp4" } });
    fakeMedia.refuse.add("stuck.mp4");
    await send(CARA);
    const said1 = await ask(ANU);
    expect(said1).toContain('Done: saved 2 photos to Photos of "Street party".');
    expect(said1).toContain('a video "long.mp4" (31.0 MB): over 20 MB');
    expect(said1).toContain('a video "lost.mp4"');
    expect(said1).toContain("Telegram did not hand it over");
    expect(said1).toContain('a video "stuck.mp4"');
    expect(said1).toContain("Google Drive did not take it");
    expect((await items()).map((i) => [i[0], i[2]])).toEqual([
      ["photo", "Test Anu"],
      ["photo", "Test Anu"],
    ]);
    // Asked again: the two are not saved twice; the one Drive refused goes in now.
    fakeMedia.refuse.clear();
    const said2 = await ask(ANU);
    expect(said2).toContain("Done: saved 1 video");
    expect(said2).toContain("2 of them were already on the page");
    expect((await items()).map((i) => i[1])).toContain("stuck.mp4");
    expect(await items()).toHaveLength(3);
    // Someone else's, by name; a name that is nobody's.
    expect(await ask(ANU, { from: "Test Nobody" })).toContain("not one person");
    expect(await ask(ANU, { from: "test cara" })).toContain("Done: saved 1 photo");
    expect(await items()).toHaveLength(4);
    expect(await ask(ANU, { part: "Nowhere" })).toContain("say which part");
  });

  it("takes the ones in the message replied to with all sent together, the one with the ask itself, and only so many at once", async () => {
    const { send, ask, items } = await setUp("Two");
    await send(CARA);
    const first = await send(CARA, { group: "album-1" });
    await send(CARA, { group: "album-1" });
    await send(CARA, { video: { name: "clip.mp4" }, group: "album-1" });
    // A reply to one of three sent together saves the three, whoever sent them, and no other.
    expect(await ask(ANU, {}, { reply_to_message: { message_id: first.id, from: CARA } })).toContain(
      "Done: saved 2 photos and 1 video",
    );
    expect(await items()).toHaveLength(3);
    // A photo sent with the words that ask.
    fakeFiles.set("fake-tg-own", new Uint8Array([1, 2, 3]));
    expect(
      await ask(ANU, {}, { photo: [{ file_id: "fake-tg-own", width: 10, height: 10, file_size: 3 }] }),
    ).toContain("Done: saved 1 photo");
    expect(await items()).toHaveLength(4);
    // Ten at once: eight now, and the answer says two wait; asked again, those go in.
    for (let i = 0; i < 10; i++) await send(ANU);
    const many = await ask(ANU);
    expect(many).toContain("Done: saved 8 photos");
    expect(many).toContain("2 more were not tried");
    expect(await items()).toHaveLength(12);
    expect(await ask(ANU)).toContain("Done: saved 2 photos");
    expect(await items()).toHaveLength(14);
    expect(await ask(ANU)).toContain("Nothing to save");
  });

  it("never lets the ones that can't be saved keep the rest waiting, and stops when the asker may no longer add", async () => {
    const { send, ask, items, guests } = await setUp("Five");
    // Nine too heavy and eight Telegram has lost come first; then two good ones.
    for (let i = 0; i < 9; i++) await send(ANU, { video: { name: `big-${i}.mp4`, size: 30_000_000 } });
    for (let i = 0; i < 8; i++)
      fakeFiles.delete((await send(ANU, { video: { name: `lost-${i}.mp4` } })).file);
    await send(ANU);
    await send(ANU);
    // The heavy ones take no place among the eight tried; the lost ones do, this once.
    const first = await ask(ANU);
    expect(first).toContain("Not done: none could be saved");
    expect(first).toContain("big-8.mp4");
    expect(first).toContain("2 more were not tried");
    // Asked again: the ones that failed go behind the ones not tried yet.
    expect(await ask(ANU)).toContain("Done: saved 2 photos");
    expect(await items()).toHaveLength(2);
    // Made someone who only reads while a file is on its way: it is not kept, and the rest stop.
    await send(ANU);
    await send(ANU);
    let let_go = () => undefined as void;
    fakeFilesHold.wait = new Promise<void>((r) => (let_go = r));
    const answer = ask(ANU);
    await vi.waitFor(() => expect(fakeFilesHold.taken).toBe(true));
    fakeFilesHold.taken = false;
    await guests(["Test Biju", "Test Anu"]);
    let_go();
    expect(await answer).toContain("may no longer add");
    expect(await items()).toHaveLength(2);
  });

  it("says so when Drive is not connected, or the group is not the app team's", async () => {
    const one = await setUp("Three");
    await one.send(ANU);
    fakeMedia.on = false;
    try {
      expect(await one.ask(ANU)).toContain("it is not connected");
    } finally {
      fakeMedia.on = true;
    }
    const other = await setUp("Four", await signUp("Test Tele Bot Media Other"));
    await other.send(ANU);
    expect(await other.ask(ANU)).toContain("it is not connected");
    expect(await other.items()).toEqual([]);
  });

  it("saves photos and videos sent where a page keeps them by themselves, as the sender's, once", async () => {
    const { chat, send, items, guests, mine, group } = await setUp("Auto", undefined, true);
    const stub = stubOf(chat);
    /** The wait for the rest of an album is over. */
    const later = () =>
      runInDurableObject(stub, (_o, state) => {
        state.storage.sql.exec(`update _meta set value = '0' where key = 'media_auto_at'`);
      });
    await send(ANU, { group: "album-1" });
    await send(ANU, { group: "album-1" });
    await send(CARA);
    // Not before the wait is over.
    await runDurableObjectAlarm(stub);
    expect(await items()).toEqual([]);
    await later();
    await runDurableObjectAlarm(stub);
    await runDurableObjectAlarm(stub);
    const got = await items();
    expect(got.map((i) => i[2])).toEqual(["Test Anu", "Test Anu", "Test Cara"]);
    // Delivered again: nothing more.
    await later();
    await runDurableObjectAlarm(stub);
    expect(await items()).toHaveLength(3);
    // A guest's are not saved; and with the part set to "only when asked", nobody's are.
    await guests(["Test Biju"]);
    await send(BIJU);
    await later();
    await runDurableObjectAlarm(stub);
    expect(await items()).toHaveLength(3);
    const { pages } = await json<{ pages: { id: string }[] }>(
      await call(`/api/telegram/groups/${group.id}/pages`, { cookie: mine.cookie }),
    );
    const off = await call(`/api/telegram/groups/${group.id}/pages/${pages[0]!.id}`, {
      method: "PUT",
      cookie: mine.cookie,
      body: {
        title: "Street party",
        blocks: [
          { type: "lines", items: ["Bring a chair"] },
          { type: "media", heading: "Photos", from_chat: false },
        ],
      },
      idempotencyKey: "tele-botmedia-auto-off",
    });
    expect(off.status).toBe(200);
    await send(ANU);
    await later();
    await runDurableObjectAlarm(stub);
    expect(await items()).toHaveLength(3);
  });
});
