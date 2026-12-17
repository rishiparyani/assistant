// The phone songbook app's addresses (decisions "A row knows its entry", "A member's own
// key"): /api/songbook/v1. The people here have no account: a key from the bot says which
// Telegram person is asking, and each group's own object says what they are to it, on every
// call. A group they are nothing to is "not found", never "not allowed".
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../core/context.ts";
import { toAppError } from "../../core/objects/errors.ts";
import {
  bearerOf,
  mayTry,
  memberGroups,
  memberOfToken,
  redeemMemberCode,
  revokeMemberToken,
  type Member,
} from "../../core/telegram/member-keys.ts";
import { telegramGroupOf, type ListSeen } from "../../core/telegram/telegram-object.ts";
import { ListEditSchema, type ListEdit } from "../../core/telegram/pages.ts";
import { GroupSongId, GroupSongPatchSchema } from "./group-songs.ts";
import { groupLibraryName } from "./objects/names.ts";
import { songbookLinkHtml } from "./songbook-link-html.ts";

/** Keys given for this app open nothing else (the module's id). */
export const SONGBOOK_APP = "music";

type Role = "member" | "guest";
type Band = { id: string; title: string; role: Role };
type Status = 400 | 401 | 403 | 404 | 409 | 410 | 422 | 429 | 500 | 503;
type C = Context<AppEnv, string>;

const fail = (c: C, status: Status, error: string, message: string) =>
  c.json({ error, message }, status, { "cache-control": "no-store" });
const ok = <T>(c: C, body: T) => c.json(body, 200, { "cache-control": "no-store" });
const none = (c: C) => fail(c, 404, "not_found", "Nothing here");

const BandId = /^-?\d{1,20}$/;
const LinkRequest = z.object({
  code: z.string().min(6).max(64),
  device_name: z.string().trim().min(1).max(60),
});

const EditsRequest = z.object({
  edits: z
    .array(ListEditSchema)
    .min(1)
    .max(50)
    .refine((all) => all.every((e) => e.kind !== "undo"), "undo is the page's own"),
  base_rev: z.number().int().nonnegative().optional(),
});
/** The device's own name for a write, so sending it again is safe. */
const keyOf = (c: C) => {
  const key = c.req.header("idempotency-key")?.trim() ?? "";
  return /^[\x21-\x7e]{8,100}$/.test(key) ? key : null;
};

async function who(c: C): Promise<{ member: Member; token: string } | null> {
  const token = bearerOf(c.req.header("authorization"));
  const member = await memberOfToken(c.env.DB, SONGBOOK_APP, token);
  return member && token ? { member, token } : null;
}

/** The groups this person asked from, each as that group sees them now. */
async function bandsOf(c: C, member: Member): Promise<Band[]> {
  const chats = await memberGroups(c.env.DB, member.id);
  const seen = await Promise.all(
    chats.map(async (id) => {
      const at = await telegramGroupOf(c.env, id).memberOf(member.id);
      return at ? { id, title: at.title || "Group", role: at.role } : null;
    }),
  );
  return seen.filter((b): b is Band => b !== null);
}

const setlist = (l: ListSeen) => ({
  id: l.id,
  heading: l.heading || "List",
  gig: {
    page: l.page.id,
    title: l.page.title || "Page",
    ...(l.page.at ? { starts_at: l.page.at } : {}),
    ...(l.page.place ? { place: l.page.place } : {}),
  },
  rev: l.rev,
  rows: l.rows,
  updated_at: l.updated_at,
  ...(l.updated_by ? { updated_by: l.updated_by.slice(0, 60) } : {}),
});

// The number to ask from next: the song list's count, the lists' count, and what the person
// was to the group then. Opaque to the phone.
const cursorOf = (songs: number, lists: number, role: Role) => `${songs}.${lists}.${role[0]}`;
function readCursor(raw: string | undefined): { songs: number; lists: number; role: string } | null {
  const m = /^(\d{1,15})\.(\d{1,15})\.([mg])$/.exec(raw ?? "");
  return m ? { songs: Number(m[1]), lists: Number(m[2]), role: m[3]! } : null;
}

export const songbookRoutes = new Hono<AppEnv>()
  // The page the bot's button opens: it hands the code to the app on this phone, or shows it
  // to type in. It asks nothing of the server and the code is not used up by looking.
  .get("/link", (c) => {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    return c.html(songbookLinkHtml(c.req.query("c") ?? "", nonce), 200, {
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
      "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
  })
  .post("/v1/link", async (c) => {
    // A few tries a minute from one address (member-keys.ts says what that is worth).
    if (!mayTry(c.req.header("cf-connecting-ip") ?? "unknown"))
      return fail(c, 429, "rate_limited", "Too many tries. Wait a minute.");
    const body = LinkRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return fail(c, 400, "validation_failed", "Send the code and this phone's name.");
    const got = await redeemMemberCode(c.env.DB, SONGBOOK_APP, body.data.code, body.data.device_name);
    if (!got)
      return fail(c, 400, "code_invalid", "That code isn't right or has run out. Ask the bot for a new one.");
    // The code is used up and the key made: the key is handed over whatever happens next.
    // Should the groups not answer just now, the list is empty and the phone asks again (/me).
    const bands = await bandsOf(c, got.member).catch(() => []);
    return ok(c, { token: got.token, member: got.member, bands });
  })
  .get("/v1/me", async (c) => {
    const me = await who(c);
    if (!me) return fail(c, 401, "unauthorized", "Sign in again.");
    return ok(c, { member: me.member, bands: await bandsOf(c, me.member) });
  })
  .delete("/v1/token", async (c) => {
    const me = await who(c);
    if (!me) return fail(c, 401, "unauthorized", "Sign in again.");
    await revokeMemberToken(c.env.DB, me.token);
    return c.body(null, 204);
  })
  .get("/v1/bands/:band/snapshot", async (c) => {
    const me = await who(c);
    if (!me) return fail(c, 401, "unauthorized", "Sign in again.");
    const band = c.req.param("band");
    if (!BandId.test(band)) return none(c);
    const seen = await telegramGroupOf(c.env, band).listsSeen(me.member.id, null);
    if (seen === null || seen === "expired") return none(c);
    const group = `tg:${band}`;
    const songs = await c.env.LIBRARIES.getByName(groupLibraryName(group)).groupSongs({
      group,
      id: me.member.id,
      name: me.member.name,
    });
    // Newest night first; lists on a page with no date after them.
    const lists = [...seen.lists].sort((a, b) => (b.page.at ?? "").localeCompare(a.page.at ?? ""));
    return ok(c, {
      band: { id: band, title: seen.title || "Group", role: seen.role },
      cursor: cursorOf(songs.cursor, seen.cursor, seen.role),
      songs: songs.songs,
      setlists: lists.map(setlist),
    });
  })
  .get("/v1/bands/:band/changes", async (c) => {
    const me = await who(c);
    if (!me) return fail(c, 401, "unauthorized", "Sign in again.");
    const band = c.req.param("band");
    if (!BandId.test(band)) return none(c);
    const expired = () => fail(c, 410, "cursor_expired", "Read everything again.");
    const since = readCursor(c.req.query("since"));
    if (!since) return expired();
    const seen = await telegramGroupOf(c.env, band).listsSeen(me.member.id, since.lists);
    if (seen === null) return none(c);
    if (seen === "expired") return expired();
    const group = `tg:${band}`;
    const songs = await c.env.LIBRARIES.getByName(groupLibraryName(group)).groupSongChanges(
      { group, id: me.member.id, name: me.member.name },
      since.songs,
    );
    if (songs === null) return expired();
    const changes: unknown[] = [...songs.changes];
    // More songs wait: the lists are told of once the songs are through.
    if (songs.more)
      return ok(c, {
        cursor: cursorOf(songs.cursor, since.lists, since.role === "g" ? "guest" : "member"),
        changes,
        more: true,
      });
    for (const l of seen.lists) changes.push({ kind: "setlist", setlist: setlist(l) });
    for (const id of seen.removed) changes.push({ kind: "setlist_removed", id });
    if (seen.role[0] !== since.role)
      changes.push({ kind: "band", band: { id: band, title: seen.title || "Group", role: seen.role } });
    return ok(c, { cursor: cursorOf(songs.cursor, seen.cursor, seen.role), changes, more: false });
  })
  // Changes to a list on one of the group's pages: the page's own kinds of change, by row id,
  // applied one after another to the list as it is now, the way a change on the page goes.
  .post("/v1/bands/:band/setlists/:setlist/edits", async (c) => {
    const me = await who(c);
    if (!me) return fail(c, 401, "unauthorized", "Sign in again.");
    const band = c.req.param("band");
    const key = keyOf(c);
    if (!BandId.test(band)) return none(c);
    const body = EditsRequest.safeParse(await c.req.json().catch(() => null));
    if (!key || !body.success)
      return fail(
        c,
        400,
        "validation_failed",
        key ? "Those changes can't be read." : "Send an Idempotency-Key.",
      );
    const done = await telegramGroupOf(c.env, band).editListSeen(
      { tgId: me.member.id, name: me.member.name },
      c.req.param("setlist"),
      key,
      body.data.edits as Exclude<ListEdit, { kind: "undo" }>[],
    );
    if (done === null) return none(c);
    if (done === "read_only") return fail(c, 403, "read_only", "You can read this, not change it.");
    if (done === "full") return fail(c, 429, "rate_limited", "That's enough changes for one day.");
    return ok(c, { setlist: setlist(done.list), applied: done.applied });
  })
  .put("/v1/bands/:band/songs/:song", async (c) => {
    const me = await who(c);
    if (!me) return fail(c, 401, "unauthorized", "Sign in again.");
    const band = c.req.param("band");
    const key = keyOf(c);
    if (!BandId.test(band)) return none(c);
    const song = GroupSongId.safeParse(c.req.param("song"));
    const body = GroupSongPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!key || !song.success || !body.success)
      return fail(c, 400, "validation_failed", key ? "That song can't be read." : "Send an Idempotency-Key.");
    const group = `tg:${band}`;
    return ok(
      c,
      await c.env.LIBRARIES.getByName(groupLibraryName(group)).putGroupSong(
        { group, id: me.member.id, name: me.member.name },
        key,
        song.data,
        body.data,
      ),
    );
  })
  .delete("/v1/bands/:band/songs/:song", async (c) => {
    const me = await who(c);
    if (!me) return fail(c, 401, "unauthorized", "Sign in again.");
    const band = c.req.param("band");
    const key = keyOf(c);
    if (!BandId.test(band)) return none(c);
    const song = GroupSongId.safeParse(c.req.param("song"));
    if (!key || !song.success)
      return fail(c, 400, "validation_failed", key ? "No such song." : "Send an Idempotency-Key.");
    const group = `tg:${band}`;
    await c.env.LIBRARIES.getByName(groupLibraryName(group)).removeGroupSong(
      { group, id: me.member.id, name: me.member.name },
      key,
      song.data,
    );
    return c.body(null, 204);
  })
  .all("/*", (c) => none(c));

// This app's own shape for an error (`{error, message}`), whatever went wrong.
songbookRoutes.onError((err, c) => {
  const known = toAppError(err);
  const reason = (known?.details as { reason?: string } | undefined)?.reason;
  if (reason === "idempotency_key_reused")
    return fail(c, 422, "idempotency_mismatch", "That key was used for a different change.");
  if (reason === "id_taken") return fail(c, 409, "id_taken", "That id was a song that has been removed.");
  if (reason === "limit_reached") return fail(c, 400, "limit_reached", known!.message);
  // A write made for a list that has since been let go: there is nothing to apply it to.
  if (reason === "list_restarted") return none(c);
  if (known?.code === "not_found") return none(c);
  if (known?.code === "forbidden") return fail(c, 403, "read_only", "You can read this, not change it.");
  if (known?.code === "validation_failed") return fail(c, 400, "validation_failed", known.message);
  const ref = Math.random().toString(36).slice(2, 8);
  // Telegram not answering (who is in a group can't be asked): try again, nothing is decided.
  if (/unreachable|busy|TelegramError/i.test(String((err as Error)?.message ?? err)))
    return fail(c, 503, "unavailable", "Telegram isn't answering. Try again.");
  console.error(`songbook: unhandled error ref=${ref} ${c.req.method} ${new URL(c.req.url).pathname}`);
  return fail(c, 500, "internal", `Something went wrong (ref ${ref})`);
});
