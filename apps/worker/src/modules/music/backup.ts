// The music module's part of nightly backups: everyone's song library.
import type { AdminCtx } from "../../core/module.ts";
import { groupLibraryName, libraryName } from "./objects/names.ts";

export interface MusicBackup {
  /** user id → song rows */
  songs: Record<string, Awaited<ReturnType<LibraryStub["exportAll"]>>>;
  /** a linked group's object name → its shared list as kept */
  groups?: Record<string, NonNullable<Awaited<ReturnType<LibraryStub["exportGroup"]>>>>;
}
type LibraryStub = ReturnType<AdminCtx["objects"]["LIBRARIES"]["getByName"]>;

export async function exportMusic(ctx: AdminCtx): Promise<MusicBackup> {
  const songs: MusicBackup["songs"] = {};
  const { results } = await ctx.d1.prepare(`select id from user`).all<{ id: string }>();
  for (const { id } of results) {
    const rows = await ctx.objects.LIBRARIES.getByName(libraryName(id)).exportAll();
    if (rows.length) songs[id] = rows;
  }
  // Shared lists of the groups that are linked to an account now.
  const groups: NonNullable<MusicBackup["groups"]> = {};
  const linked = await ctx.d1
    .prepare(`select distinct chat_id from telegram_links where deleted_at is null`)
    .all<{ chat_id: string }>();
  for (const { chat_id } of linked.results) {
    const group = `tg:${chat_id}`;
    const kept = await ctx.objects.LIBRARIES.getByName(groupLibraryName(group)).exportGroup();
    if (kept) groups[group] = kept;
  }
  return { songs, groups };
}

/** Restores libraries that are empty; existing songs are left alone. */
export async function importMusic(ctx: AdminCtx, data: unknown): Promise<number> {
  let restored = 0;
  for (const [userId, rows] of Object.entries((data as MusicBackup | null)?.songs ?? {}))
    restored += await ctx.objects.LIBRARIES.getByName(libraryName(userId)).importAll(rows);
  for (const [group, kept] of Object.entries((data as MusicBackup | null)?.groups ?? {}))
    restored += await ctx.objects.LIBRARIES.getByName(groupLibraryName(group)).importGroup(group, kept);
  return restored;
}
