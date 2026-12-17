// A person's song library (docs/design/music.md): one small database per person, like
// their gigs index. Only they reach it (the service picks the object from the signed-in
// user), so no other access checks are needed here.
import { DurableObject } from "cloudflare:workers";
import { SONG_LIMITS, songWords, ulid, type SongSummary, type SongView } from "@assistant/shared";
import type { GroupSong, GroupSongChange, GroupSongOverwrite, GroupSongPatch } from "../group-songs.ts";
import {
  BASE_TABLES,
  audit,
  getMeta,
  hashOf,
  idempotent,
  migrate,
  nowIso,
  setMeta,
  type Actor,
  type Migrations,
  wipeStorage,
} from "../../../core/objects/storage.ts";
import { ObjectError } from "../../../core/objects/errors.ts";
import {
  GROUP_SONGS_TABLES,
  type GroupSongsKept,
  exportGroupSongs,
  forgetGroupSongs,
  importGroupSongs,
  groupSongChanges,
  groupSongs,
  putGroupSong,
  removeGroupSong,
} from "./group-songs.ts";

const MIGRATIONS: Migrations = [
  BASE_TABLES,
  `create table songs (
     id text primary key,
     title text not null,
     title_key text not null,
     artist text,
     key text,
     tempo_bpm integer,
     capo integer,
     notes text,
     chart text,
     created_at text not null,
     updated_at text not null,
     deleted_at text
   );
   create index songs_title_idx on songs (deleted_at, title_key);`,
  // Search by word start (indexed): each word of a song's title and artist.
  `create table song_words (
     word text not null,
     song_id text not null,
     primary key (word, song_id)
   ) without rowid;
   create index song_words_song_idx on song_words (song_id);`,
  // Every audit entry gets a ULID (architecture rule 4): "what changed" names entries by it.
  `alter table _audit add column change_id text;
   create index _audit_change_idx on _audit (change_id);`,
  // A group's shared list (a library object of the group's own, never a person's).
  GROUP_SONGS_TABLES,
];

type SongRow = {
  id: string;
  title: string;
  artist: string | null;
  key: string | null;
  tempo_bpm: number | null;
  capo: number | null;
  notes: string | null;
  chart: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type SongFields = {
  title: string;
  artist?: string | null;
  key?: string | null;
  tempo_bpm?: number | null;
  capo?: number | null;
  notes?: string | null;
  chart?: string | null;
};

/** Who is asking for a group's shared list: the group (its object's name) and the person. */
export interface GroupCaller {
  group: string;
  id: string;
  name: string;
}

const summary = (r: SongRow): SongSummary => ({
  id: r.id,
  title: r.title,
  artist: r.artist,
  key: r.key,
  tempo_bpm: r.tempo_bpm,
  updated_at: r.updated_at,
});
const view = (r: SongRow): SongView => ({
  ...summary(r),
  capo: r.capo,
  notes: r.notes,
  chart: r.chart,
  created_at: r.created_at,
});
/** Title for sorting and search: lower case, leading "the"/"a" ignored. */
const titleKey = (title: string) =>
  title
    .toLowerCase()
    .replace(/^(the|a|an)\s+/, "")
    .trim();

export class LibraryObject extends DurableObject<Env> {
  /** The test-phase reset: erases everything this object holds (core/objects/storage.ts). */
  async wipe(): Promise<boolean> {
    return wipeStorage(this.ctx);
  }

  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      migrate(this.sql, MIGRATIONS);
      // Libraries made before the word index: fill it once.
      if (
        !this.sql.exec(`select 1 from song_words limit 1`).toArray().length &&
        this.sql.exec(`select 1 from songs where deleted_at is null limit 1`).toArray().length
      )
        for (const r of this.sql.exec<SongRow>(`select * from songs where deleted_at is null`).toArray())
          this.indexWords(r.id, r.title, r.artist);
    });
  }

  /** My songs by title; `search`: every word typed starts a word of the title or artist. */
  async songs(opts: { search?: string; limit?: number } = {}): Promise<SongSummary[]> {
    const limit = Math.min(opts.limit ?? SONG_LIMITS.songs, SONG_LIMITS.songs);
    const words = songWords(opts.search ?? "").slice(0, 5);
    const rows = words.length
      ? this.sql
          .exec<SongRow>(
            `select * from songs where deleted_at is null
               ${words.map(() => `and id in (select song_id from song_words where word >= ? and word < ?)`).join(" ")}
             order by title_key limit ?`,
            ...words.flatMap((w) => [w, `${w}\uffff`]),
            limit,
          )
          .toArray()
      : this.sql
          .exec<SongRow>(`select * from songs where deleted_at is null order by title_key limit ?`, limit)
          .toArray();
    return rows.map(summary);
  }

  async song(id: string): Promise<SongView> {
    return view(this.require(id));
  }

  /** Every song with its chart (saving the library on the device for offline use). */
  async allSongs(): Promise<SongView[]> {
    return this.sql
      .exec<SongRow>(`select * from songs where deleted_at is null order by title_key`)
      .toArray()
      .map(view);
  }

  async createSong(actor: Actor, key: string | null, input: SongFields & { id?: string }): Promise<SongView> {
    return idempotent(this.ctx.storage, key, await hashOf(["create_song", input]), () => {
      const count = this.sql
        .exec<{ n: number }>(`select count(*) as n from songs where deleted_at is null`)
        .toArray()[0]!.n;
      if (count >= SONG_LIMITS.songs)
        throw new ObjectError("validation_failed", `A library can hold at most ${SONG_LIMITS.songs} songs`);
      const id = input.id ?? ulid();
      if (input.id && this.sql.exec(`select 1 from songs where id = ?`, id).toArray().length)
        throw new ObjectError("conflict", "That id is taken", { reason: "id_taken" });
      const now = nowIso();
      this.sql.exec(
        `insert into songs (id, title, title_key, artist, key, tempo_bpm, capo, notes, chart, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        input.title,
        titleKey(input.title),
        input.artist ?? null,
        input.key ?? null,
        input.tempo_bpm ?? null,
        input.capo ?? null,
        input.notes ?? null,
        input.chart ?? null,
        now,
        now,
      );
      this.indexWords(id, input.title, input.artist ?? null);
      const song = view(this.require(id));
      audit(this.sql, actor, { action: "create_song", entityType: "song", entityId: id, after: song });
      return song;
    });
  }

  async updateSong(
    actor: Actor,
    key: string | null,
    songId: string,
    input: Partial<SongFields>,
  ): Promise<SongView> {
    return idempotent(this.ctx.storage, key, await hashOf(["update_song", songId, input]), () => {
      const before = this.require(songId);
      const next = { ...before };
      for (const f of ["title", "artist", "key", "tempo_bpm", "capo", "notes", "chart"] as const)
        if (input[f] !== undefined) (next as Record<string, unknown>)[f] = input[f];
      this.sql.exec(
        `update songs set title = ?, title_key = ?, artist = ?, key = ?, tempo_bpm = ?, capo = ?, notes = ?, chart = ?,
           updated_at = ? where id = ?`,
        next.title,
        titleKey(next.title),
        next.artist,
        next.key,
        next.tempo_bpm,
        next.capo,
        next.notes,
        next.chart,
        nowIso(),
        songId,
      );
      this.indexWords(songId, next.title, next.artist);
      const song = view(this.require(songId));
      audit(this.sql, actor, {
        action: "update_song",
        entityType: "song",
        entityId: songId,
        before: view(before),
        after: song,
      });
      return song;
    });
  }

  async removeSong(actor: Actor, key: string | null, songId: string): Promise<{ removed: true }> {
    return idempotent(this.ctx.storage, key, await hashOf(["remove_song", songId]), () => {
      const before = this.require(songId);
      this.sql.exec(`update songs set deleted_at = ? where id = ?`, nowIso(), songId);
      this.sql.exec(`delete from song_words where song_id = ?`, songId);
      audit(this.sql, actor, {
        action: "remove_song",
        entityType: "song",
        entityId: songId,
        before: view(before),
      });
      return { removed: true as const };
    });
  }

  // --- A group's shared list (decision "A row knows its entry") ---------------------------
  // The library object named for a group (`groupLibraryName`) holds the songs the group
  // plays. Who may: the group's own object is asked each time (authorization lives with the
  // group, which knows who is in it and who only reads); a caller it does not know gets
  // "not found", and one who only reads is refused a write.

  private async groupRole(caller: GroupCaller, write: boolean): Promise<void> {
    const bound = getMeta(this.sql, "group");
    // The first call for a group ties this library to it; no other group can ever use it.
    if (bound !== null && bound !== caller.group) throw new ObjectError("not_found", "No such list");
    const role = await this.env.TELEGRAM.getByName(caller.group).roleOf(caller.id);
    if (role === null) throw new ObjectError("not_found", "No such list");
    if (write && role !== "member")
      throw new ObjectError("forbidden", "You can read this list, not change it", { reason: "read_only" });
    if (bound === null) setMeta(this.sql, "group", caller.group);
    await this.keepPace(caller.group);
  }

  /**
   * A group unlinked from every account lets go of what it kept; so does its song list. The
   * group counts each time that happens (`linkRun`): a count other than the one this list
   * was filled under means the list is from before, and it goes.
   */
  private async keepPace(group: string): Promise<void> {
    const run = await this.env.TELEGRAM.getByName(group).linkRun();
    const was = getMeta(this.sql, "group_run");
    if (was === run) return;
    this.ctx.storage.transactionSync(() => {
      if (was !== null) {
        forgetGroupSongs(this.sql);
        // The answers remembered for keyed writes hold the songs' words too: those go, and
        // each key stays taken, so a late repeat of an old write is refused, not made again.
        this.sql.exec(`update _idempotency set response_json = 'null'`);
      }
      setMeta(this.sql, "group_run", run);
    });
  }

  /** A keyed write to a group's list; a repeat of one made before the list was let go is refused. */
  private stillThere<T>(storage: DurableObjectStorage, key: string, hash: string, write: () => T): T {
    const done = idempotent(storage, key, hash, write);
    if (done === null)
      throw new ObjectError("conflict", "This list was started again; read it afresh", {
        reason: "list_restarted",
      });
    return done;
  }

  /** Looked at once a day while the list holds anything, so a list nobody opens goes too. */
  override async alarm(): Promise<void> {
    const group = getMeta(this.sql, "group");
    if (group === null) return;
    await this.keepPace(group);
    if (this.sql.exec(`select 1 from group_songs limit 1`).toArray().length)
      await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
  }

  async groupSongs(caller: GroupCaller): Promise<{ cursor: number; songs: GroupSong[] }> {
    await this.groupRole(caller, false);
    return groupSongs(this.sql);
  }

  /** Null: the number is not one this list can answer from; read the whole list again. */
  async groupSongChanges(
    caller: GroupCaller,
    since: number,
  ): Promise<{ cursor: number; changes: GroupSongChange[]; more: boolean } | null> {
    await this.groupRole(caller, false);
    return groupSongChanges(this.sql, since);
  }

  async putGroupSong(
    caller: GroupCaller,
    key: string,
    songId: string,
    patch: GroupSongPatch,
  ): Promise<{ song: GroupSong; overwrote: GroupSongOverwrite[] }> {
    await this.groupRole(caller, true);
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
    const actor: Actor = { userId: null, source: "link" };
    return this.stillThere(
      this.ctx.storage,
      key,
      await hashOf(["group_song_put", caller.id, songId, patch]),
      () => {
        const before = this.sql
          .exec<{ version: number }>(`select version from group_songs where id = ?`, songId)
          .toArray()[0];
        const done = putGroupSong(this.sql, caller, songId, patch);
        // The log holds which fields were sent and the versions, never the words.
        if (done.song.version !== before?.version)
          audit(this.sql, actor, {
            action: before ? "group_song_update" : "group_song_create",
            entityType: "group_song",
            entityId: songId,
            before: before ? { version: before.version } : undefined,
            after: { version: done.song.version, fields: Object.keys(patch.fields).sort(), by: caller.id },
          });
        return done;
      },
    );
  }

  async removeGroupSong(caller: GroupCaller, key: string, songId: string): Promise<{ removed: boolean }> {
    await this.groupRole(caller, true);
    const actor: Actor = { userId: null, source: "link" };
    return this.stillThere(
      this.ctx.storage,
      key,
      await hashOf(["group_song_remove", caller.id, songId]),
      () => {
        const removed = removeGroupSong(this.sql, caller, songId);
        if (removed)
          audit(this.sql, actor, {
            action: "group_song_remove",
            entityType: "group_song",
            entityId: songId,
            after: { by: caller.id },
          });
        return { removed };
      },
    );
  }

  // --- Backups (core/backup): the whole library, and putting it back ---------------------

  /** A group's list as kept (null: none, or this is a person's library). */
  async exportGroup(): Promise<GroupSongsKept | null> {
    const group = getMeta(this.sql, "group");
    // A list from before its group was let go is not kept anywhere, a backup included.
    if (group !== null) await this.keepPace(group);
    return exportGroupSongs(this.sql);
  }

  /** Back into an empty list only, tied to its group; the group is still asked who may. */
  async importGroup(group: string, kept: GroupSongsKept): Promise<number> {
    const bound = getMeta(this.sql, "group");
    if (bound !== null && bound !== group) return 0;
    // Tied to the group as it is linked now, so a later unlink is seen (`keepPace`).
    const run = await this.env.TELEGRAM.getByName(group).linkRun();
    const done = this.ctx.storage.transactionSync(() => {
      if (!importGroupSongs(this.sql, kept)) return false;
      setMeta(this.sql, "group", group);
      setMeta(this.sql, "group_run", run);
      return true;
    });
    if (!done) return 0;
    await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
    return 1;
  }

  async exportAll(): Promise<SongRow[]> {
    return this.sql.exec<SongRow>(`select * from songs`).toArray();
  }

  /** Restores into an empty library only (a restore never overwrites songs). */
  async importAll(rows: SongRow[]): Promise<number> {
    if (this.sql.exec(`select 1 from songs limit 1`).toArray().length) return 0;
    this.ctx.storage.transactionSync(() => {
      for (const r of rows)
        this.sql.exec(
          `insert into songs (id, title, title_key, artist, key, tempo_bpm, capo, notes, chart, created_at, updated_at, deleted_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.id,
          r.title,
          titleKey(r.title),
          r.artist,
          r.key,
          r.tempo_bpm,
          r.capo,
          r.notes,
          r.chart,
          r.created_at,
          r.updated_at,
          r.deleted_at,
        );
      for (const r of rows) if (!r.deleted_at) this.indexWords(r.id, r.title, r.artist);
    });
    return rows.length;
  }

  /** Replaces a song's search words. */
  private indexWords(songId: string, title: string, artist: string | null) {
    this.sql.exec(`delete from song_words where song_id = ?`, songId);
    for (const w of songWords(`${title} ${artist ?? ""}`))
      this.sql.exec(`insert into song_words (word, song_id) values (?, ?)`, w, songId);
  }

  private require(id: string): SongRow {
    const row = this.sql
      .exec<SongRow>(`select * from songs where id = ? and deleted_at is null`, id)
      .toArray()[0];
    if (!row) throw new ObjectError("not_found", "No such song");
    return row;
  }
}
