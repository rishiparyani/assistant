// A group's shared song list (decision "A row knows its entry", step 2), reached through its
// own library object. Fake data only: made-up people, titles and words.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, signUp } from "./http.ts";
import { exportMusic, importMusic } from "../src/modules/music/backup.ts";
import { fakeMembers, forgetMembers } from "../src/core/telegram/client.ts";
import { groupLibraryName } from "../src/modules/music/objects/names.ts";
import type { LibraryObject } from "../src/modules/music/objects/library.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const libraries = (env as unknown as { LIBRARIES: DurableObjectNamespace<LibraryObject> }).LIBRARIES;
const listOf = (chat: Chat) => libraries.getByName(groupLibraryName(`tg:${chat.id}`));
const as = (chat: Chat, who: { id: number; first_name: string }) => ({
  group: `tg:${chat.id}`,
  id: String(who.id),
  name: who.first_name,
});
const STRANGER = { id: 699, first_name: "Test Stranger" };
/** What an object call was refused with: the code and, when it has one, the reason. */
const refusal = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (err) {
    const text = String((err as Error).message);
    const got = JSON.parse(text.slice(text.indexOf("{"))) as { code: string; details?: { reason?: string } };
    return got.details?.reason ?? got.code;
  }
  return "allowed";
};
let n = 0;
const key = () => `group-songs-${++n}-${Math.random().toString(36).slice(2)}`;

async function setUp(name: string) {
  const me = await signUp(`Test Songs ${name}`);
  const { chat, group } = await link(me, newChat(`Test Songs ${name}`));
  fakeMembers.add(`${chat.id}:${ANU.id}`);
  fakeMembers.add(`${chat.id}:${BIJU.id}`);
  await hook(said(chat, 900, "hello", { from: ANU }));
  await hook(said(chat, 901, "hello", { from: BIJU }));
  return { me, chat, group, list: listOf(chat), anu: as(chat, ANU), biju: as(chat, BIJU) };
}

describe("a group's shared song list", () => {
  it("makes a song, changes only the fields sent, clears with null, and counts each change", async () => {
    const { list, anu } = await setUp("Make");
    const made = await list.putGroupSong(anu, key(), "testsong0001", {
      fields: { title: "  Test Tune  ", artist: "Test Artist", key: "F#m", tempo_bpm: 120, tags: ["slow"] },
    });
    expect(made.overwrote).toEqual([]);
    expect(made.song).toMatchObject({
      id: "testsong0001",
      title: "Test Tune",
      artist: "Test Artist",
      key: "F#m",
      tempo_bpm: 120,
      tags: ["slow"],
      version: 1,
      updated_by: "Test Anu",
    });
    const next = await list.putGroupSong(anu, key(), "testsong0001", {
      fields: { capo: 2, artist: null, tags: [] },
      base_version: 1,
    });
    expect(next.song.version).toBe(2);
    expect(next.song.capo).toBe(2);
    expect(next.song.title).toBe("Test Tune");
    expect("artist" in next.song).toBe(false);
    expect("tags" in next.song).toBe(false);
    // The same again changes nothing: no new version, nothing new to hear of.
    const at = (await list.groupSongs(anu)).cursor;
    const again = await list.putGroupSong(anu, key(), "testsong0001", {
      fields: { capo: 2 },
      base_version: 2,
    });
    expect(again.song.version).toBe(2);
    expect((await list.groupSongs(anu)).cursor).toBe(at);
    expect((await list.groupSongChanges(anu, at))!.changes).toEqual([]);
  });

  it("refuses what can't be kept, and changes nothing then", async () => {
    const { list, anu } = await setUp("Bad");
    const put = (id: string, fields: Record<string, unknown>) =>
      refusal(list.putGroupSong(anu, key(), id, { fields }));
    expect(await put("testsong0002", { artist: "No title" })).toBe("validation_failed");
    expect(await put("testsong0002", { title: "   " })).toBe("validation_failed");
    await list.putGroupSong(anu, key(), "testsong0002", { fields: { title: "Test Tune" } });
    for (const bad of [
      { title: null },
      { title: "" },
      { title: "x".repeat(121) },
      { key: "H" },
      { tempo_bpm: 19 },
      { tempo_bpm: 120.5 },
      { capo: 13 },
      { duration_s: 3601 },
      { notes: "x".repeat(2001) },
      { arrangement: "x".repeat(4001) },
      { chart: "x".repeat(65537) },
      { tags: Array.from({ length: 13 }, (_, i) => `t${i}`) },
      { tags: ["ok", 5] },
      { html: "<b>" },
      { title: "Fine", capo: "two" },
    ])
      expect(await put("testsong0002", bad), JSON.stringify(bad).slice(0, 40)).toBe("validation_failed");
    const { songs } = await list.groupSongs(anu);
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({ title: "Test Tune", version: 1 });
    // A chart as long as it may be is kept whole.
    const long = await list.putGroupSong(anu, key(), "testsong0002", {
      fields: { chart: "x".repeat(65536) },
    });
    expect(long.song.chart).toHaveLength(65536);
  });

  it("lets the last write win field by field, and says what it replaced", async () => {
    const { list, anu, biju } = await setUp("Both");
    await list.putGroupSong(anu, key(), "testsong0003", {
      fields: { title: "Test Tune", key: "G", notes: "one" },
    });
    // Biju changes the key; Anu, still on version 1, changes the key and the notes.
    await list.putGroupSong(biju, key(), "testsong0003", { fields: { key: "A" }, base_version: 1 });
    const late = await list.putGroupSong(anu, key(), "testsong0003", {
      fields: { key: "D", notes: "two" },
      base_version: 1,
    });
    expect(late.song).toMatchObject({ key: "D", notes: "two", version: 3 });
    expect(late.overwrote).toHaveLength(1);
    expect(late.overwrote[0]).toMatchObject({ field: "key", previous: "A", by: "Test Biju" });
    // A field the other one did not touch is not "replaced"; nor is one's own earlier change.
    const own = await list.putGroupSong(anu, key(), "testsong0003", {
      fields: { key: "E" },
      base_version: 1,
    });
    expect(own.overwrote).toEqual([]);
    // Biju clears what Anu set after Biju's copy: told what went.
    const cleared = await list.putGroupSong(biju, key(), "testsong0003", {
      fields: { notes: null },
      base_version: 2,
    });
    expect(cleared.overwrote).toMatchObject([{ field: "notes", previous: "two", by: "Test Anu" }]);
    // With the latest copy nothing is replaced.
    const fresh = await list.putGroupSong(biju, key(), "testsong0003", {
      fields: { key: "C" },
      base_version: cleared.song.version,
    });
    expect(fresh.overwrote).toEqual([]);
  });

  it("answers a write sent twice once, and refuses its key for another write", async () => {
    const { list, anu } = await setUp("Twice");
    const k = key();
    const first = await list.putGroupSong(anu, k, "testsong0004", { fields: { title: "Test Tune" } });
    const again = await list.putGroupSong(anu, k, "testsong0004", { fields: { title: "Test Tune" } });
    expect(again).toEqual(first);
    expect(await refusal(list.putGroupSong(anu, k, "testsong0004", { fields: { title: "Other" } }))).toBe(
      "idempotency_key_reused",
    );
    // A late answer to an old write does not undo a newer one: sent again, it answers as it did.
    await list.putGroupSong(anu, key(), "testsong0004", {
      fields: { title: "Test Tune Two" },
      base_version: 1,
    });
    expect(
      (await list.putGroupSong(anu, k, "testsong0004", { fields: { title: "Test Tune" } })).song.version,
    ).toBe(1);
    expect((await list.groupSongs(anu)).songs[0]!.title).toBe("Test Tune Two");
    const rk = key();
    expect(await list.removeGroupSong(anu, rk, "testsong0004")).toEqual({ removed: true });
    expect(await list.removeGroupSong(anu, rk, "testsong0004")).toEqual({ removed: true });
    expect(await list.removeGroupSong(anu, key(), "testsong0004")).toEqual({ removed: false });
  });

  it("keeps a removed song's id taken, and tells what changed since a number, each song once", async () => {
    const { list, anu } = await setUp("Since");
    const start = (await list.groupSongs(anu)).cursor;
    await list.putGroupSong(anu, key(), "testsong0005", { fields: { title: "Test One" } });
    await list.putGroupSong(anu, key(), "testsong0006", { fields: { title: "Test Two" } });
    const mid = (await list.groupSongs(anu)).cursor;
    await list.putGroupSong(anu, key(), "testsong0005", { fields: { key: "G" }, base_version: 1 });
    await list.putGroupSong(anu, key(), "testsong0005", { fields: { key: "A" }, base_version: 2 });
    await list.removeGroupSong(anu, key(), "testsong0006");
    const all = (await list.groupSongChanges(anu, start))!;
    expect(all.more).toBe(false);
    expect(all.changes).toEqual([
      { kind: "song", song: expect.objectContaining({ id: "testsong0005", key: "A", version: 3 }) },
      { kind: "song_removed", id: "testsong0006" },
    ]);
    expect((await list.groupSongChanges(anu, mid))!.changes).toHaveLength(2);
    expect((await list.groupSongChanges(anu, all.cursor))!.changes).toEqual([]);
    // A number from ahead of this list (the list was started again) is not answered from.
    expect(await list.groupSongChanges(anu, all.cursor + 5)).toBeNull();
    expect((await list.groupSongs(anu)).songs.map((s) => s.id)).toEqual(["testsong0005"]);
    expect(await refusal(list.putGroupSong(anu, key(), "testsong0006", { fields: { title: "Back" } }))).toBe(
      "id_taken",
    );
    expect(await refusal(list.putGroupSong(anu, key(), "testsong0006", { fields: { key: "G" } }))).toBe(
      "id_taken",
    );
    // Long after, a removed song's words are gone and its mark stays.
    await runInDurableObject(list, (_o, state) => {
      state.storage.sql.exec(
        `update group_songs set deleted_at = '2000-01-01T00:00:00.000Z' where id = 'testsong0006'`,
      );
    });
    expect((await list.groupSongChanges(anu, start))!.changes).toHaveLength(2);
    const kept = await runInDurableObject(list, (_o, state) =>
      state.storage.sql
        .exec<{ fields_json: string }>(`select fields_json from group_songs where id = 'testsong0006'`)
        .one(),
    );
    expect(kept.fields_json).toBe("{}");
  });

  it("hands changes over in parts when there are many", async () => {
    const { list, anu } = await setUp("Many");
    await runInDurableObject(list, async (instance) => {
      const o = instance as unknown as LibraryObject;
      for (let i = 0; i < 205; i++)
        await o.putGroupSong(anu, `many-${i}-${Math.random()}`, `testmany${String(i).padStart(4, "0")}`, {
          fields: { title: `Test ${i}` },
        });
    });
    const first = (await list.groupSongChanges(anu, 0))!;
    expect(first.changes).toHaveLength(200);
    expect(first.more).toBe(true);
    const rest = (await list.groupSongChanges(anu, first.cursor))!;
    expect(rest.changes).toHaveLength(5);
    expect(rest.more).toBe(false);
    const ids = [...first.changes, ...rest.changes].map((c) => (c.kind === "song" ? c.song.id : c.id));
    expect(new Set(ids).size).toBe(205);
  });

  it("is only for the group: a guest reads and can't write, anyone else finds nothing", async () => {
    const { me, chat, group, list, anu, biju } = await setUp("Who");
    await list.putGroupSong(anu, key(), "testsong0007", { fields: { title: "Test Tune" } });
    const guests = await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: key(),
    });
    expect(guests.status).toBe(200);
    expect((await list.groupSongs(biju)).songs).toHaveLength(1);
    expect((await list.groupSongChanges(biju, 0))!.changes).toHaveLength(1);
    expect(await refusal(list.putGroupSong(biju, key(), "testsong0007", { fields: { key: "G" } }))).toBe(
      "read_only",
    );
    expect(await refusal(list.removeGroupSong(biju, key(), "testsong0007"))).toBe("read_only");
    const stranger = as(chat, STRANGER);
    expect(await refusal(list.groupSongs(stranger))).toBe("not_found");
    expect(await refusal(list.groupSongChanges(stranger, 0))).toBe("not_found");
    expect(
      await refusal(list.putGroupSong(stranger, key(), "testsong0008", { fields: { title: "x" } })),
    ).toBe("not_found");
    expect(await refusal(list.removeGroupSong(stranger, key(), "testsong0007"))).toBe("not_found");
    // Someone in another group can't reach this list by naming their own group to it.
    const other = await setUp("Other");
    expect(await refusal(list.groupSongs(other.anu))).toBe("not_found");
    expect(
      await refusal(list.putGroupSong(other.anu, key(), "testsong0009", { fields: { title: "x" } })),
    ).toBe("not_found");
    // A group that was never linked has no list, whoever asks.
    const none = listOf({ ...chat, id: chat.id - 77 });
    expect(
      await refusal(none.groupSongs({ group: `tg:${chat.id - 77}`, id: String(ANU.id), name: "x" })),
    ).toBe("not_found");
    // Out of the group: nothing more, once Telegram's last "yes" has run out.
    fakeMembers.delete(`${chat.id}:${ANU.id}`);
    forgetMembers();
    expect(await refusal(list.groupSongs(anu))).toBe("not_found");
    expect((await list.groupSongs(biju)).songs.map((s) => s.title)).toEqual(["Test Tune"]); // The group's link to the app taken off (its last one): no one has the list any more,
    // and one who only read is not thereby let to write.
    const off = await call(`/api/telegram/groups/${group.id}`, {
      method: "DELETE",
      cookie: me.cookie,
      idempotencyKey: key(),
    });
    expect(off.status).toBe(200);
    forgetMembers();
    expect(await refusal(list.groupSongs(biju))).toBe("not_found");
    expect(await refusal(list.putGroupSong(biju, key(), "testsong0007", { fields: { key: "G" } }))).toBe(
      "not_found",
    );
  });

  it("goes when its group is unlinked from every account: linked again, the list starts empty", async () => {
    const { me, chat, group, list, anu } = await setUp("Gone");
    const oldKey = key();
    const old = { fields: { title: "Test Old", chart: "Am F C G" } };
    await list.putGroupSong(anu, oldKey, "testsong0201", old);
    const before = await list.groupSongs(anu);
    expect(before.songs).toHaveLength(1);
    expect(
      (await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie })).status,
    ).toBeLessThan(300);
    expect(await refusal(list.groupSongs(anu))).toBe("not_found");
    // Nobody opens it: the daily look lets it go all the same, words and all.
    expect(await runDurableObjectAlarm(list)).toBe(true);
    const left = await runInDurableObject(list, (_o, state) => [
      state.storage.sql.exec(`select 1 from group_songs`).toArray().length,
      state.storage.sql.exec(`select 1 from group_song_fields`).toArray().length,
    ]);
    expect(left).toEqual([0, 0]);
    // Nor do the remembered answers to keyed writes keep the words.
    const answers = await runInDurableObject(list, (_o, state) =>
      state.storage.sql.exec<{ response_json: string }>(`select response_json from _idempotency`).toArray(),
    );
    expect(JSON.stringify(answers)).not.toContain("Am F C G");
    // Not in a backup made after the unlink either.
    const ctx = { d1: (env as unknown as { DB: D1Database }).DB, objects: env as never };
    expect((await exportMusic(ctx)).groups![`tg:${chat.id}`]).toBeUndefined();
    // Linked again (by the same person or another), it is a new, empty list; a phone that
    // still holds the old one is told to read afresh, and the old song's id is free again.
    await link(me, chat);
    const after = await list.groupSongs(anu);
    expect(after.songs).toEqual([]);
    expect(await list.groupSongChanges(anu, before.cursor)).toBeNull();
    // The old write arriving again late is refused, not made again.
    expect(await refusal(list.putGroupSong(anu, oldKey, "testsong0201", old))).toBe("list_restarted");
    expect((await list.groupSongs(anu)).songs).toEqual([]);
    expect((await list.groupSongChanges(anu, after.cursor))!.changes).toEqual([]);
    await list.putGroupSong(anu, key(), "testsong0201", { fields: { title: "Test New" } });
    expect((await list.groupSongs(anu)).songs.map((s) => s.title)).toEqual(["Test New"]);
  });

  it("goes on the first look after a relink even when the daily look never ran", async () => {
    const { me, chat, group, list, anu } = await setUp("Relink");
    await list.putGroupSong(anu, key(), "testsong0211", { fields: { title: "Test Old" } });
    // A backup made right after the unlink, before any look, holds nothing of it.
    const ctx = { d1: (env as unknown as { DB: D1Database }).DB, objects: env as never };
    const mid = await exportMusic(ctx);
    await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie });
    expect(mid.groups![`tg:${chat.id}`]!.songs).toHaveLength(1);
    expect((await exportMusic(ctx)).groups![`tg:${chat.id}`]).toBeUndefined();
    expect(await list.exportGroup()).toBeNull();
    await link(me, chat);
    expect((await list.groupSongs(anu)).songs).toEqual([]);
  });

  it("a list put back from a backup still goes when its group is unlinked before anyone opens it", async () => {
    const { me, chat, group, list, anu } = await setUp("Restore");
    await list.putGroupSong(anu, key(), "testsong0231", { fields: { title: "Test Kept" } });
    const kept = (await list.exportGroup())!;
    // As after a restore: an empty list that was never tied to anything.
    await runInDurableObject(list, (_o, state) => {
      state.storage.sql.exec(`delete from group_songs`);
      state.storage.sql.exec(`delete from group_song_fields`);
      state.storage.sql.exec(`delete from _meta where key in ('group', 'group_run')`);
    });
    expect(await list.importGroup(`tg:${chat.id}`, kept)).toBe(1);
    await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie });
    expect(await runDurableObjectAlarm(list)).toBe(true);
    await link(me, chat);
    expect((await list.groupSongs(anu)).songs).toEqual([]);
  });

  it("is in the nightly backup, and comes back only into an empty list", async () => {
    const { chat, list, anu } = await setUp("Backup");
    await list.putGroupSong(anu, key(), "testsong0221", { fields: { title: "Test Kept", key: "Dm" } });
    await list.putGroupSong(anu, key(), "testsong0222", { fields: { title: "Test Dropped" } });
    await list.removeGroupSong(anu, key(), "testsong0222");
    const ctx = { d1: (env as unknown as { DB: D1Database }).DB, objects: env as never };
    const file = await exportMusic(ctx);
    const kept = file.groups![`tg:${chat.id}`]!;
    expect(kept.songs).toHaveLength(2);
    // Over a list that has songs: nothing.
    expect(await list.importGroup(`tg:${chat.id}`, kept)).toBe(0);
    await runInDurableObject(list, (_o, state) => {
      state.storage.sql.exec(`delete from group_songs`);
      state.storage.sql.exec(`delete from group_song_fields`);
    });
    const cursor = (await list.groupSongs(anu)).cursor;
    expect(await importMusic(ctx, { songs: {}, groups: { [`tg:${chat.id}`]: kept } })).toBe(1);
    const back = await list.groupSongs(anu);
    expect(back.songs).toMatchObject([{ id: "testsong0221", title: "Test Kept", key: "Dm", version: 1 }]);
    // A number from before the restore is refused once; the removed song's id stays taken.
    expect(await list.groupSongChanges(anu, cursor)).toBeNull();
    expect(await refusal(list.putGroupSong(anu, key(), "testsong0222", { fields: { title: "Again" } }))).toBe(
      "id_taken",
    );
    // A list kept for one group never lands in another's.
    expect(await list.importGroup("tg:-999", kept)).toBe(0);
  });
});
