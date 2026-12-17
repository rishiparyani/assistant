// A group's shared song list, kept in a library object of its own (decision "A row knows
// its entry", step 2). Everything here runs inside that object's one database, in one
// transaction per write:
// - a song is its fields, a version that goes up by one with each change, and who and when;
// - each field remembers the version it last changed at and who changed it, so a write made
//   from an older copy can say what it has replaced (last write wins per field);
// - a counter goes up with every change, and each song holds the number of its latest one,
//   so "what changed since N" is one indexed read and repeats are harmless.
import {
  GROUP_SONG_FIELDS,
  GROUP_SONG_LIMITS,
  GroupSongFieldsSchema,
  type GroupSong,
  type GroupSongChange,
  type GroupSongFields,
  type GroupSongOverwrite,
  type GroupSongPatch,
} from "../group-songs.ts";
import { getMeta, nowIso, setMeta } from "../../../core/objects/storage.ts";
import { ObjectError } from "../../../core/objects/errors.ts";

export const GROUP_SONGS_TABLES = `
  create table group_songs (
    id text primary key,
    fields_json text not null,
    version integer not null,
    seq integer not null,
    created_at text not null,
    updated_at text not null,
    updated_by text,
    updated_by_id text,
    deleted_at text
  );
  create unique index group_songs_seq_idx on group_songs (seq);
  create index group_songs_deleted_idx on group_songs (deleted_at);
  create table group_song_fields (
    song_id text not null,
    field text not null,
    version integer not null,
    by text,
    by_id text,
    at text not null,
    primary key (song_id, field)
  ) without rowid;
`;

/** Who is writing: their id in the group's chat app, and the name the others see. */
export interface GroupWriter {
  id: string;
  name: string;
}

type Row = {
  id: string;
  fields_json: string;
  version: number;
  seq: number;
  updated_at: string;
  updated_by: string | null;
  deleted_at: string | null;
};

const song = (r: Row): GroupSong => ({
  ...(JSON.parse(r.fields_json) as GroupSongFields),
  id: r.id,
  version: r.version,
  updated_at: r.updated_at,
  ...(r.updated_by ? { updated_by: r.updated_by } : {}),
});

const SEQ = "group_seq";
const seqNow = (sql: SqlStorage) => Number(getMeta(sql, SEQ) ?? "0");
function nextSeq(sql: SqlStorage): number {
  const n = seqNow(sql) + 1;
  setMeta(sql, SEQ, String(n));
  return n;
}

const FLOOR = "group_floor";
/**
 * Lets the whole list go (its group was unlinked from every account). Numbers given out
 * before are no longer answered from, so nobody keeps showing what is gone.
 */
export function forgetGroupSongs(sql: SqlStorage): void {
  sql.exec(`delete from group_song_fields`);
  sql.exec(`delete from group_songs`);
  setMeta(sql, FLOOR, String(nextSeq(sql)));
}

type FieldRow = {
  song_id: string;
  field: string;
  version: number;
  by: string | null;
  by_id: string | null;
  at: string;
};
type FullRow = Row & { created_at: string; updated_by_id: string | null };
/** The list as it is kept, for a backup; null when there is nothing on it. */
export interface GroupSongsKept {
  seq: number;
  songs: FullRow[];
  fields: FieldRow[];
}
export function exportGroupSongs(sql: SqlStorage): GroupSongsKept | null {
  const songs = sql.exec<FullRow>(`select * from group_songs order by seq`).toArray();
  if (!songs.length) return null;
  return {
    seq: seqNow(sql),
    songs,
    fields: sql.exec<FieldRow>(`select * from group_song_fields`).toArray(),
  };
}
/** Puts a kept list back into an empty one only; says whether it did. */
export function importGroupSongs(sql: SqlStorage, kept: GroupSongsKept): boolean {
  if (sql.exec(`select 1 from group_songs limit 1`).toArray().length) return false;
  for (const r of kept.songs)
    sql.exec(
      `insert into group_songs (id, fields_json, version, seq, created_at, updated_at, updated_by, updated_by_id, deleted_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id,
      r.fields_json,
      r.version,
      r.seq,
      r.created_at,
      r.updated_at,
      r.updated_by,
      r.updated_by_id,
      r.deleted_at,
    );
  for (const f of kept.fields)
    sql.exec(
      `insert into group_song_fields (song_id, field, version, by, by_id, at) values (?, ?, ?, ?, ?, ?)`,
      f.song_id,
      f.field,
      f.version,
      f.by,
      f.by_id,
      f.at,
    );
  // Numbers given out before the restore may not match what came back: all are refused once.
  setMeta(sql, SEQ, String(Math.max(seqNow(sql), kept.seq)));
  setMeta(sql, FLOOR, String(nextSeq(sql)));
  return true;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The fields a write names, checked: only known fields, `null` (or an empty text or list)
 * clears one that may be empty, the title is never cleared.
 */
function readPatch(raw: Record<string, unknown>): Map<keyof GroupSongFields, unknown> {
  const out = new Map<keyof GroupSongFields, unknown>();
  for (const [name, value] of Object.entries(raw)) {
    if (!(GROUP_SONG_FIELDS as string[]).includes(name))
      throw new ObjectError("validation_failed", `A song has no "${name.slice(0, 40)}"`);
    const field = name as keyof GroupSongFields;
    const empty = value === null || value === "" || (Array.isArray(value) && value.length === 0);
    if (empty) {
      if (field === "title") throw new ObjectError("validation_failed", "A song needs a title");
      out.set(field, undefined);
      continue;
    }
    const got = GroupSongFieldsSchema.shape[field].safeParse(value);
    if (!got.success)
      throw new ObjectError("validation_failed", `${field}: ${got.error.issues[0]?.message ?? "not valid"}`);
    // A text that is only spaces is trimmed to nothing: cleared.
    out.set(field, got.data === "" ? undefined : got.data);
  }
  return out;
}

/** Makes the song when its id is new, else changes the fields sent. */
export function putGroupSong(
  sql: SqlStorage,
  by: GroupWriter,
  id: string,
  patch: GroupSongPatch,
): { song: GroupSong; overwrote: GroupSongOverwrite[] } {
  const want = readPatch(patch.fields);
  const row = sql.exec<Row>(`select * from group_songs where id = ?`, id).toArray()[0];
  const now = nowIso();
  if (!row) {
    if (!want.get("title")) throw new ObjectError("validation_failed", "A new song needs a title");
    const count = sql
      .exec<{ n: number }>(`select count(*) as n from group_songs where deleted_at is null`)
      .toArray()[0]!.n;
    if (count >= GROUP_SONG_LIMITS.songs)
      throw new ObjectError("validation_failed", `The list holds at most ${GROUP_SONG_LIMITS.songs} songs`, {
        reason: "limit_reached",
      });
    const fields: Record<string, unknown> = {};
    for (const [f, v] of want) if (v !== undefined) fields[f] = v;
    sql.exec(
      `insert into group_songs (id, fields_json, version, seq, created_at, updated_at, updated_by, updated_by_id)
       values (?, ?, 1, ?, ?, ?, ?, ?)`,
      id,
      JSON.stringify(fields),
      nextSeq(sql),
      now,
      now,
      by.name,
      by.id,
    );
    for (const f of Object.keys(fields))
      sql.exec(
        `insert into group_song_fields (song_id, field, version, by, by_id, at) values (?, ?, 1, ?, ?, ?)`,
        id,
        f,
        by.name,
        by.id,
        now,
      );
    return {
      song: song(sql.exec<Row>(`select * from group_songs where id = ?`, id).toArray()[0]!),
      overwrote: [],
    };
  }
  if (row.deleted_at !== null)
    throw new ObjectError("conflict", "That id was a song that has been removed", { reason: "id_taken" });

  const fields = JSON.parse(row.fields_json) as Record<string, unknown>;
  const marks = new Map(
    sql
      .exec<{
        field: string;
        version: number;
        by: string | null;
        by_id: string | null;
        at: string;
      }>(`select field, version, by, by_id, at from group_song_fields where song_id = ?`, id)
      .toArray()
      .map((m) => [m.field, m]),
  );
  const overwrote: GroupSongOverwrite[] = [];
  const changed: string[] = [];
  for (const [f, v] of want) {
    if (same(fields[f], v)) continue;
    const mark = marks.get(f);
    // Someone else changed it after the copy this write was made from: say what is replaced.
    if (patch.base_version !== undefined && mark && mark.version > patch.base_version && mark.by_id !== by.id)
      overwrote.push({
        field: f,
        previous: (fields[f] ?? null) as GroupSongOverwrite["previous"],
        ...(mark.by ? { by: mark.by } : {}),
        at: mark.at,
      });
    if (v === undefined) delete fields[f];
    else fields[f] = v;
    changed.push(f);
  }
  if (!changed.length) return { song: song(row), overwrote: [] };
  const version = row.version + 1;
  sql.exec(
    `update group_songs set fields_json = ?, version = ?, seq = ?, updated_at = ?, updated_by = ?, updated_by_id = ?
     where id = ?`,
    JSON.stringify(fields),
    version,
    nextSeq(sql),
    now,
    by.name,
    by.id,
    id,
  );
  for (const f of changed)
    sql.exec(
      `insert into group_song_fields (song_id, field, version, by, by_id, at) values (?, ?, ?, ?, ?, ?)
       on conflict (song_id, field) do update set version = excluded.version, by = excluded.by,
         by_id = excluded.by_id, at = excluded.at`,
      id,
      f,
      version,
      by.name,
      by.id,
      now,
    );
  return { song: song(sql.exec<Row>(`select * from group_songs where id = ?`, id).toArray()[0]!), overwrote };
}

/** Takes a song off the list (kept, marked removed). False when it was not there. */
export function removeGroupSong(sql: SqlStorage, by: GroupWriter, id: string): boolean {
  const row = sql.exec<Row>(`select * from group_songs where id = ? and deleted_at is null`, id).toArray()[0];
  if (!row) return false;
  const now = nowIso();
  sql.exec(
    `update group_songs set deleted_at = ?, seq = ?, updated_at = ?, updated_by = ?, updated_by_id = ? where id = ?`,
    now,
    nextSeq(sql),
    now,
    by.name,
    by.id,
    id,
  );
  return true;
}

/** Every song on the list, and the number to ask for changes from. */
export function groupSongs(sql: SqlStorage): { cursor: number; songs: GroupSong[] } {
  return {
    cursor: seqNow(sql),
    songs: sql
      .exec<Row>(`select * from group_songs where deleted_at is null order by id`)
      .toArray()
      .map(song),
  };
}

/**
 * What changed after `since`, oldest first, each song once as it is now. A removed song
 * stays as a mark (its id is never used again), so any older number can still be answered.
 * Null when the number is not one this list can answer from (it is ahead of the list, or
 * from before the list was let go, `forgetGroupSongs`): the caller reads the whole list again.
 */
export function groupSongChanges(
  sql: SqlStorage,
  since: number,
  limit: number = GROUP_SONG_LIMITS.changes,
): { cursor: number; changes: GroupSongChange[]; more: boolean } | null {
  forgetOld(sql);
  if (since > seqNow(sql) || since < Number(getMeta(sql, FLOOR) ?? "0")) return null;
  const rows = sql
    .exec<Row>(`select * from group_songs where seq > ? order by seq limit ?`, since, limit + 1)
    .toArray();
  const page = rows.slice(0, limit);
  return {
    cursor: rows.length > limit ? page.at(-1)!.seq : seqNow(sql),
    changes: page.map((r) =>
      r.deleted_at === null ? { kind: "song", song: song(r) } : { kind: "song_removed", id: r.id },
    ),
    more: rows.length > limit,
  };
}

/** A removed song's words go after the history's days; only its id and its mark stay. */
function forgetOld(sql: SqlStorage) {
  const cutoff = new Date(Date.now() - GROUP_SONG_LIMITS.history_days * 86_400_000).toISOString();
  const old = sql
    .exec(
      `select 1 from group_songs where deleted_at is not null and deleted_at < ? and fields_json <> '{}' limit 1`,
      cutoff,
    )
    .toArray();
  if (!old.length) return;
  sql.exec(
    `delete from group_song_fields where song_id in
       (select id from group_songs where deleted_at is not null and deleted_at < ?)`,
    cutoff,
  );
  sql.exec(
    `update group_songs set fields_json = '{}' where deleted_at is not null and deleted_at < ? and fields_json <> '{}'`,
    cutoff,
  );
}
