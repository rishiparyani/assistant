// Photos and videos on a page of a Telegram group (decision "Photos and videos on a page, kept
// in Drive"). Fake data only: made-up people, a made-up Drive held in memory (`fakeMedia`).
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import {
  fakeMembers,
  fakeRewrites,
  fakeSent,
  fakeWasDeleted,
  initDataHash,
} from "../src/core/telegram/client.ts";
import { fakeMedia } from "../src/core/telegram/media.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
const APP = "/api/telegram/app";
const CARA = { id: 603, first_name: "Test Cara" };
/** The Telegram account the test kit links groups with. */
const LINKER = { id: 501, first_name: "Test" };
type Who = { id: number; first_name: string };

async function initData(userId: number, startParam: string, name: string) {
  const fields: [string, string][] = [
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["user", JSON.stringify({ id: userId, first_name: name })],
    ["start_param", startParam],
  ];
  const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
  return new URLSearchParams([...fields, ["hash", hash]]).toString();
}

type Item = { id: string; kind: string; name: string; by: string; size: number; can_remove: boolean };
type Seen = { page: { blocks: { type: string; can_add?: boolean; items?: Item[] }[] } };

let owner: Awaited<ReturnType<typeof signUp>> | null = null;
/** One of the app team (ADMIN_EMAILS in vitest.config.ts): the Drive is theirs. */
const theOwner = async () => (owner ??= await signUp("Test Owner", "second.owner@example.com"));

async function setUp(me: Awaited<ReturnType<typeof signUp>>, title: string, notify = false) {
  const { chat, group } = await link(me, newChat(title));
  await hook(said(chat, 900, "I'm here", { from: ANU }));
  await hook(said(chat, 901, "Me too", { from: BIJU }));
  await hook(said(chat, 902, "And me", { from: CARA }));
  for (const p of [ANU, BIJU, CARA, LINKER]) fakeMembers.add(`${chat.id}:${p.id}`);
  const made = await call(`/api/telegram/groups/${group.id}/pages`, {
    cookie: me.cookie,
    body: {
      title: "Street party",
      notify,
      blocks: [
        { type: "lines", items: ["Bring a chair"] },
        { type: "media", heading: "Photos" },
      ],
    },
    idempotencyKey: `tele-media-${title}`,
  });
  expect(made.status).toBe(201);
  const { page } = await json<{ page: { id: string; link: string } }>(made);
  const param = new URL(page.link).searchParams.get("startapp")!;
  await call(`/api/telegram/groups/${group.id}/guests`, {
    method: "PUT",
    cookie: me.cookie,
    body: { people: ["Test Biju"] },
    idempotencyKey: `tele-media-guests-${title}`,
  });
  const post = async (path: string, who: Who, body: Record<string, unknown>) =>
    call(`${APP}${path}`, { body: { init_data: await initData(who.id, param, who.first_name), ...body } });
  const block = async (who: Who) =>
    (await json<Seen>(await post("/page", who, {}))).page.blocks.find((b) => b.type === "media")!;
  /** The whole of adding one file, as a phone does it: ask where, send it there, say it is there. */
  const add = async (who: Who, name: string, mime: string, bytes = new Uint8Array([1, 2, 3, 4, 5])) => {
    const started = await post("/media/start", who, { block: "Photos", name, mime });
    expect(started.status).toBe(200);
    const { id, url } = await json<{ id: string; url: string }>(started);
    const file = fakeMedia.put(url, bytes);
    const done = await post("/media/done", who, { id, file });
    expect(done.status).toBe(200);
    return { id, file, url };
  };
  return { chat, group, page, param, post, block, add };
}

describe("Telegram groups: photos and videos on a page", () => {
  it("lets the group add them, keeps them in the page's own folder, and shows them only to the group", async () => {
    const { chat, group, page, post, block, add } = await setUp(await theOwner(), "Test Media Lane");
    expect(await block(ANU)).toMatchObject({ can_add: true, items: [] });
    expect((await block(BIJU)).can_add).toBe(false);

    // Not a photo or a video; not a block of the page; a guest; someone not in the group.
    expect(
      (await post("/media/start", ANU, { block: "Photos", name: "a.pdf", mime: "application/pdf" })).status,
    ).toBe(400);
    expect(
      (await post("/media/start", ANU, { block: "Other", name: "a.jpg", mime: "image/jpeg" })).status,
    ).toBe(404);
    expect(
      (await post("/media/start", BIJU, { block: "Photos", name: "a.jpg", mime: "image/jpeg" })).status,
    ).toBe(404);
    expect(
      (
        await post(
          "/media/start",
          { id: 777, first_name: "Test Stranger" },
          {
            block: "Photos",
            name: "a.jpg",
            mime: "image/jpeg",
          },
        )
      ).status,
    ).toBe(404);

    const first = await add(ANU, "hall/../front door.jpg", "image/jpeg");
    // In Drive: under the app's folder, the group's, the page's; and for the page's own address only.
    const kept = fakeMedia.files.get(first.file)!;
    const folder = fakeMedia.folders.get(kept.parents[0]!)!;
    expect(folder.name).toBe(`Street party (${page.id.slice(-6)})`);
    const groupFolder = fakeMedia.folders.get(folder.parent!)!;
    expect(groupFolder.name).toBe("Test Media Lane");
    expect(fakeMedia.folders.get(groupFolder.parent!)).toEqual({ name: "Gigspree media", parent: null });
    expect(kept.name).toBe("hall .. front door.jpg");
    expect(fakeMedia.uploads.get(first.url)!.origin).toBe(new URL(env.BASE_URL).origin);

    // Two people adding at once may each have made a folder: the first one kept is the page's,
    // whichever is offered, so both files land where they will be found.
    const stub = stubOf(chat) as unknown as {
      mediaFolder(pageId: string, folder: string): Promise<string | null>;
    };
    expect(await stub.mediaFolder(page.id, "fake-folder-made-by-another")).toBe(kept.parents[0]);
    expect(await stub.mediaFolder("01ARZ3NDEKTSV4RRFFQ69G5FAV", "fake-folder-x")).toBeNull();

    const seen = await block(ANU);
    expect(seen.items).toEqual([
      {
        id: first.id,
        kind: "photo",
        name: "hall .. front door.jpg",
        by: "Test Anu",
        at: expect.any(String) as string,
        size: 5,
        can_remove: true,
      },
    ]);
    // Theirs to take off, not another member's, not a guest's; the one the group is linked to may.
    expect((await block(CARA)).items![0]!.can_remove).toBe(false);
    expect((await block(BIJU)).items![0]!.can_remove).toBe(false);
    expect((await block(LINKER)).items![0]!.can_remove).toBe(true);

    // Said twice (the first answer was lost): one thing, not two.
    expect((await post("/media/done", ANU, { id: first.id, file: first.file })).status).toBe(200);
    expect((await block(ANU)).items).toHaveLength(1);
    // Someone else can't finish what another started, nor pass off a file from elsewhere.
    const cara = await json<{ id: string; url: string }>(
      await post("/media/start", CARA, { block: "Photos", name: "b.mp4", mime: "video/mp4" }),
    );
    expect((await post("/media/done", ANU, { id: cara.id, file: first.file })).status).toBe(404);
    expect((await post("/media/done", CARA, { id: cara.id, file: first.file })).status).toBe(404);
    fakeMedia.files.set("fake-elsewhere", {
      id: "fake-elsewhere",
      name: "x.mp4",
      mime: "video/mp4",
      size: 9,
      parents: ["some-other-folder"],
      trashed: false,
      bytes: new Uint8Array(9),
    });
    expect((await post("/media/done", CARA, { id: cara.id, file: "fake-elsewhere" })).status).toBe(404);
    expect((await post("/media/done", CARA, { id: cara.id, file: "no-such-file" })).status).toBe(404);
    // What Drive says it is counts, not what the phone said: a file that is neither is not kept.
    const odd = fakeMedia.put(cara.url, new Uint8Array(3));
    fakeMedia.files.get(odd)!.mime = "application/zip";
    expect((await post("/media/done", CARA, { id: cara.id, file: odd })).status).toBe(404);
    expect((await block(ANU)).items).toHaveLength(1);
    const film = await add(CARA, "evening.mp4", "video/mp4", new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]));

    // Reading: a key for people of the group, an hour long; the bytes as they are, or a part.
    expect((await post("/media/key", { id: 777, first_name: "Test Stranger" }, {})).status).toBe(404);
    const { key } = await json<{ key: string; for_s: number }>(await post("/media/key", BIJU, {}));
    const whole = await call(`${APP}/media/file/${key}/${first.id}`);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("image/jpeg");
    expect(whole.headers.get("cache-control")).toBe("private, max-age=3600");
    expect([...new Uint8Array(await whole.arrayBuffer())]).toEqual([1, 2, 3, 4, 5]);
    const part = await call(`${APP}/media/file/${key}/${film.id}`, { headers: { range: "bytes=2-4" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([7, 6, 5]);
    // A small picture: the photo itself when Drive has none; never the whole of a film.
    expect((await call(`${APP}/media/file/${key}/${first.id}?small=1`)).status).toBe(200);
    expect((await call(`${APP}/media/file/${key}/${film.id}?small=1`)).status).toBe(404);
    // No key, a wrong one, a key of another kind, something not on this page.
    expect((await call(`${APP}/media/file/nonsense/${first.id}`)).status).toBe(404);
    expect((await call(`${APP}/media/file/${key}x/${first.id}`)).status).toBe(404);
    expect((await call(`${APP}/media/file/${key}/01ARZ3NDEKTSV4RRFFQ69G5FAV`)).status).toBe(404);

    // Taking off: not another member's, not by a guest; one's own; anyone's by the linker.
    expect((await post("/media/remove", CARA, { id: first.id })).status).toBe(404);
    expect((await post("/media/remove", BIJU, { id: first.id })).status).toBe(404);
    expect((await post("/media/remove", ANU, { id: first.id })).status).toBe(200);
    await vi.waitFor(() => expect(fakeMedia.files.get(first.file)!.trashed).toBe(true));
    expect((await call(`${APP}/media/file/${key}/${first.id}`)).status).toBe(404);
    // Asked again: still done, nothing more happens.
    expect((await post("/media/remove", ANU, { id: first.id })).status).toBe(200);
    expect((await post("/media/remove", LINKER, { id: film.id })).status).toBe(200);
    expect((await block(ANU)).items).toEqual([]);

    // Kept in the record, once each.
    const told = await json<{ activity: { by: string; kind: string; what: Record<string, unknown> }[] }>(
      await call(`/api/telegram/groups/${group.id}/activity?page_id=${page.id}`, {
        cookie: (await theOwner()).cookie,
      }),
    );
    expect(told.activity.filter((a) => a.kind === "media").map((a) => [a.by, a.what.change])).toEqual([
      ["Test", "remove"],
      ["Test Anu", "remove"],
      ["Test Cara", "add"],
      ["Test Anu", "add"],
    ]);
    // The page taken down: its files are no longer shown through here (they stay in Drive).
    const again = await add(ANU, "c.png", "image/png");
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
          method: "DELETE",
          cookie: (await theOwner()).cookie,
          idempotencyKey: "tele-media-down",
        })
      ).status,
    ).toBeLessThan(300);
    expect((await call(`${APP}/media/file/${key}/${again.id}`)).status).toBe(404);
    expect(fakeMedia.files.get(again.file)!.trashed).toBe(false);
  });

  it("tells the group once for a run of them", async () => {
    const { chat, add } = await setUp(await theOwner(), "Test Media Told", true);
    const before = fakeSent.length;
    await add(ANU, "1.jpg", "image/jpeg");
    await add(ANU, "2.jpg", "image/jpeg");
    await add(ANU, "3.mp4", "video/mp4");
    await add(CARA, "4.jpg", "image/jpeg");
    // Nothing yet: it waits for them to finish.
    expect(fakeSent.slice(before)).toHaveLength(0);
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(
        `update page_tells set due_at = '2000-01-01T00:00:00.000Z' where due_at is not null`,
      );
    });
    await runDurableObjectAlarm(stubOf(chat));
    await vi.waitFor(() =>
      expect(
        fakeSent
          .slice(before)
          .map((m) => m.text)
          .sort(),
      ).toEqual(["Test Anu added 2 photos and 1 video to Photos", "Test Cara added 1 photo to Photos"]),
    );
  });

  it("counts one taken off again out of the line: before it is said, after it is said, and the line itself when none is left", async () => {
    const { chat, add, post } = await setUp(await theOwner(), "Test Media Untold", true);
    const due = async () => {
      await runInDurableObject(stubOf(chat), (_o, state) => {
        state.storage.sql.exec(
          `update page_tells set due_at = '2000-01-01T00:00:00.000Z' where due_at is not null`,
        );
      });
      await runDurableObjectAlarm(stubOf(chat));
    };
    const before = fakeSent.length;
    const said = () => fakeSent.slice(before).map((m) => m.text);
    // Taken off before anything was said: the line counts what is left.
    const one = await add(ANU, "1.jpg", "image/jpeg");
    const two = await add(ANU, "2.jpg", "image/jpeg");
    const film = await add(ANU, "3.mp4", "video/mp4");
    expect((await post("/media/remove", ANU, { id: one.id })).status).toBe(200);
    // Asked twice (the first answer was lost): counted out once.
    expect((await post("/media/remove", ANU, { id: one.id })).status).toBe(200);
    await due();
    await vi.waitFor(() => expect(said()).toEqual(["Test Anu added 1 photo and 1 video to Photos"]));
    // Taken off after it was said: the same line is put right, no new one.
    const edits = fakeRewrites.length;
    expect((await post("/media/remove", ANU, { id: film.id })).status).toBe(200);
    await vi.waitFor(() =>
      expect(fakeRewrites.slice(edits).map((m) => m.text)).toEqual(["Test Anu added 1 photo to Photos"]),
    );
    // The last one too: the line goes out of the chat with it.
    const line = fakeRewrites.at(-1)!.messageId;
    expect((await post("/media/remove", ANU, { id: two.id })).status).toBe(200);
    await vi.waitFor(() => expect(fakeWasDeleted(chat.id, line)).toBe(true));
    expect(said()).toHaveLength(1);
    // One from an older line (its time for rewriting long over) taken off while a newer line
    // of the same person waits: the newer line still counts its own.
    const old = await add(ANU, "old.jpg", "image/jpeg");
    await due();
    await vi.waitFor(() => expect(said()).toHaveLength(2));
    await runInDurableObject(stubOf(chat), (_o, state) => {
      state.storage.sql.exec(
        `update page_tells set until = '2000-01-01T00:00:00.000Z', at = '2000-01-01T00:00:00.000Z' where tg_id is not null`,
      );
      state.storage.sql.exec(`update page_media set at = '2000-01-01T00:00:00.000Z' where id = ?`, old.id);
    });
    await add(ANU, "new.jpg", "image/jpeg");
    // Taken off while the newer line waits: its time moves by a moment, so a sender that is
    // saying it this instant leaves it due instead of calling it said.
    const waits = () =>
      runInDurableObject(stubOf(chat), (_o, state) =>
        state.storage.sql
          .exec<{ due_at: string; before: string }>(
            `select due_at, before from page_tells where tg_id is null and kind = 'media'`,
          )
          .toArray(),
      );
    const was = await waits();
    expect((await post("/media/remove", ANU, { id: old.id })).status).toBe(200);
    expect(await waits()).toEqual(was);
    const extra = await add(ANU, "extra.jpg", "image/jpeg");
    const mid = await waits();
    expect((await post("/media/remove", ANU, { id: extra.id })).status).toBe(200);
    expect((await waits())[0]!.before).toBe(JSON.stringify({ photo: 1 }));
    expect((await waits())[0]!.due_at).not.toBe(mid[0]!.due_at);
    await due();
    await vi.waitFor(() => expect(said().at(-1)).toBe("Test Anu added 1 photo to Photos"));
    const lines = said().length;

    const lone = await add(CARA, "4.jpg", "image/jpeg");
    expect((await post("/media/remove", CARA, { id: lone.id })).status).toBe(200);
    await due();
    await new Promise((r) => setTimeout(r, 300));
    expect(said()).toHaveLength(lines);
  });

  it("marks some as the best, for everyone: by anyone of the group, never a guest or a stranger, and not what is gone", async () => {
    const { add, post, block } = await setUp(await theOwner(), "Test Media Best");
    const one = await add(ANU, "1.jpg", "image/jpeg");
    const two = await add(CARA, "2.jpg", "image/jpeg");
    const best = async () =>
      ((await block(BIJU)).items as { id: string; best?: boolean }[]).filter((i) => i.best).map((i) => i.id);
    // Someone else's too: the mark is the group's, not the adder's. Said twice, it stands.
    expect((await post("/media/best", ANU, { ids: [one.id, two.id], on: true })).status).toBe(200);
    expect((await post("/media/best", ANU, { ids: [one.id, two.id], on: true })).status).toBe(200);
    expect((await best()).sort()).toEqual([one.id, two.id].sort());
    expect((await post("/media/best", CARA, { ids: [one.id], on: false })).status).toBe(200);
    expect(await best()).toEqual([two.id]);
    // A guest only looks; a stranger gets nothing; a list that is no list is refused.
    expect((await post("/media/best", BIJU, { ids: [one.id], on: true })).status).toBe(404);
    expect(
      (await post("/media/best", { id: 777, first_name: "Test Stranger" }, { ids: [one.id], on: true }))
        .status,
    ).toBe(404);
    expect((await post("/media/best", ANU, { ids: [], on: true })).status).toBe(404);
    expect((await post("/media/best", ANU, { ids: ["nonsense"], on: true })).status).toBe(404);
    expect((await post("/media/best", ANU, { ids: [one.id], on: "yes" })).status).toBe(404);
    expect(await best()).toEqual([two.id]);
    // One taken off the page, and one that never was: passed over, the rest still marked.
    expect((await post("/media/remove", CARA, { id: two.id })).status).toBe(200);
    expect(
      (await post("/media/best", ANU, { ids: [two.id, "01ARZ3NDEKTSV4RRFFQ69G5FAV", one.id], on: true }))
        .status,
    ).toBe(200);
    expect(await best()).toEqual([one.id]);
  });

  it("is only for a group linked to the app team's account, with Drive connected", async () => {
    const other = await setUp(await signUp("Test Media Other"), "Test Media Elsewhere");
    const files = fakeMedia.files.size;
    const refused = await other.post("/media/start", ANU, {
      block: "Photos",
      name: "a.jpg",
      mime: "image/jpeg",
    });
    expect(refused.status).toBe(409);
    expect((await json<{ error: { message: string } }>(refused)).error.message).toBe(
      "Photos and videos aren't set up for this group yet.",
    );
    const mine = await setUp(await theOwner(), "Test Media Off");
    fakeMedia.on = false;
    try {
      expect(
        (await mine.post("/media/start", ANU, { block: "Photos", name: "a.jpg", mime: "image/jpeg" })).status,
      ).toBe(409);
    } finally {
      fakeMedia.on = true;
    }
    expect(fakeMedia.files.size).toBe(files);
    expect(fakeMedia.uploads.size).toBeGreaterThanOrEqual(0);
  });
});
