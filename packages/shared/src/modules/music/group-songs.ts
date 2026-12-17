// A group's shared song list (decision "A row knows its entry", step 2): the songs a group
// plays, kept once for everyone in it. The phone songbook app reads and writes it; its
// contract is `docs/api-contract.md` in the Gigbook repository, and these shapes follow it.
import { z } from "zod";

/** Made on the device, so a song can be made away from a connection. */
export const GroupSongId = z.string().regex(/^[A-Za-z0-9_-]{8,40}$/, "8 to 40 letters, digits, - and _");

export const GROUP_SONG_LIMITS = { songs: 2000, chart: 65536, changes: 200, history_days: 30 } as const;

export const GroupSongFieldsSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    artist: z.string().trim().max(120).optional(),
    /** Written key: "G", "F#m", "Bb". */
    key: z
      .string()
      .trim()
      .regex(/^([A-G][#b]?m?)?$/, "A key like C, F#, Bb or Am")
      .optional(),
    tempo_bpm: z.number().int().min(20).max(400).optional(),
    capo: z.number().int().min(0).max(12).optional(),
    /** Seconds. */
    duration_s: z.number().int().min(0).max(3600).optional(),
    notes: z.string().max(2000).optional(),
    /** The running order of its sections and who does what. */
    arrangement: z.string().max(4000).optional(),
    /** The chord chart, in ChordPro. */
    chart: z.string().max(GROUP_SONG_LIMITS.chart).optional(),
    tags: z.array(z.string().trim().min(1).max(30)).max(12).optional(),
  })
  .strict();
export type GroupSongFields = z.infer<typeof GroupSongFieldsSchema>;
export const GROUP_SONG_FIELDS = Object.keys(GroupSongFieldsSchema.shape) as (keyof GroupSongFields)[];

export interface GroupSong extends GroupSongFields {
  id: string;
  /** Goes up by one with every change to the song. */
  version: number;
  updated_at: string;
  updated_by?: string;
}

/** A write: only the fields sent change; `null` clears one that may be empty. */
export const GroupSongPatchSchema = z
  .object({
    fields: z.record(z.string(), z.unknown()),
    /** The song's version the device last saw (absent for a new song). */
    base_version: z.number().int().nonnegative().optional(),
  })
  .strict();
export type GroupSongPatch = z.infer<typeof GroupSongPatchSchema>;

/** A field someone else changed after `base_version`, which this write has now replaced. */
export interface GroupSongOverwrite {
  field: string;
  /** What stood there: a text, a number, the tags, or null when it was empty. */
  previous: string | number | string[] | null;
  by?: string;
  at: string;
}

export type GroupSongChange = { kind: "song"; song: GroupSong } | { kind: "song_removed"; id: string };
