// The phone songbook app's sign-in and reading (decisions "A member's own key", "A list
// counts its changes"). Telegram is a stand-in; every person, title and word is made up.
import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { call, json, signUp } from "./http.ts";
import {
  fakeMembers,
  fakeMembersDown,
  fakeNext,
  fakeSent,
  forgetMembers,
} from "../src/core/telegram/client.ts";
import { forgetTries } from "../src/core/telegram/member-keys.ts";
import { groupLibraryName } from "../src/modules/music/objects/names.ts";
import type { LibraryObject } from "../src/modules/music/objects/library.ts";
import { type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const V1 = "/api/songbook/v1";
const db = (env as unknown as { DB: D1Database }).DB;
const libraries = (env as unknown as { LIBRARIES: DurableObjectNamespace<LibraryObject> }).LIBRARIES;
type Person = { id: number; first_name: string };
let people = 7000 + Math.floor(Math.random() * 100_000) * 10;
const person = (name: string): Person => ({ id: ++people, first_name: `Test ${name}` });
let msg = 2000;
const inGroup = (chat: Chat, who: Person, text: string) => hook(said(chat, ++msg, text, { from: who }));
const inPrivate = (who: Person, text: string) =>
  hook({
    message: {
      message_id: ++msg,
      date: 1_800_000_000 + msg,
      chat: { id: who.id, type: "private" },
      from: who,
      text,
    },
  });
/** The code in the last private message the bot sent this person, from its button. */
function codeFor(who: Person): string | null {
  const sent = fakeSent.filter((s) => s.chatId === String(who.id)).at(-1);
  const url = sent?.keyboard?.[0]?.[0] as { url?: string } | undefined;
  return url?.url ? new URL(url.url).searchParams.get("c") : null;
}
const linkPhone = (code: string, device = "Test phone") =>
  call(`${V1}/link`, { body: { code, device_name: device } });
const get = (path: string, token?: string) => call(`${V1}${path}`, token ? { bearer: token } : {});
type Band = { id: string; title: string; role: string };
type Snapshot = {
  band: Band;
  cursor: string;
  songs: { id: string; title: string }[];
  setlists: {
    id: string;
    heading: string;
    rev: number;
    gig: { title: string; starts_at?: string };
    rows: { id: string }[];
  }[];
};
type Changes = { cursor: string; more: boolean; changes: { kind: string; [k: string]: unknown }[] };

async function setUp(name: string) {
  const me = await signUp(`Test Book ${name}`);
  const { chat, group } = await link(me, newChat(`Test Book ${name}`));
  const anu = person("Anu");
  const biju = person("Biju");
  for (const p of [anu, biju]) {
    fakeMembers.add(`${chat.id}:${p.id}`);
    await inGroup(chat, p, "hello");
  }
  let n = 0;
  const key = () => `book-${name}-${++n}`;
  const post = async (title: string, blocks: unknown[]) =>
    (
      await json<{ page: { id: string } }>(
        await call(`/api/telegram/groups/${group.id}/pages`, {
          cookie: me.cookie,
          body: { title, blocks },
          idempotencyKey: key(),
        }),
      )
    ).page.id;
  const put = (id: string, title: string, blocks: unknown[]) =>
    call(`/api/telegram/groups/${group.id}/pages/${id}`, {
      method: "PUT",
      cookie: me.cookie,
      body: { title, blocks },
      idempotencyKey: key(),
    });
  /** Signs this person in from the group, the whole way; their key. */
  const signIn = async (who: Person) => {
    await inGroup(chat, who, "/songbook");
    const res = await linkPhone(codeFor(who)!);
    expect(res.status).toBe(200);
    return (await json<{ token: string }>(res)).token;
  };
  const songs = libraries.getByName(groupLibraryName(`tg:${chat.id}`));
  const as = (who: Person) => ({ group: `tg:${chat.id}`, id: String(who.id), name: who.first_name });
  return { me, chat, group, anu, biju, post, put, signIn, key, songs, as, band: String(chat.id) };
}
const list = (heading: string, rows: unknown[]) => ({ type: "list", heading, rows });
const ROWS = [
  { id: "a", title: "Welcome" },
  { id: "b", title: "Budget" },
];

describe("the phone songbook app: signing in", () => {
  beforeEach(() => forgetTries());

  it("sends the code privately, trades it once for a key, and keeps only hashes", async () => {
    const { chat, anu } = await setUp("Code");
    const before = fakeSent.length;
    await inGroup(chat, anu, "/songbook");
    const sent = fakeSent.slice(before);
    // To them alone; the group hears only that a message was sent, never the code.
    const code = codeFor(anu)!;
    expect(code).toMatch(/^[0-9A-Z]{10}$/);
    const said = sent.filter((s) => s.chatId === String(chat.id));
    expect(said).toHaveLength(1);
    expect(JSON.stringify(said)).not.toContain(code);
    expect(sent.filter((s) => s.chatId === String(anu.id))).toHaveLength(1);

    const res = await linkPhone(code, "  Test Anu's phone  ");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const got = await json<{ token: string; member: { id: string; name: string }; bands: Band[] }>(res);
    expect(got.member).toEqual({ id: String(anu.id), name: "Test Anu" });
    expect(got.bands).toEqual([{ id: String(chat.id), title: chat.title, role: "member" }]);
    expect(got.token.length).toBeGreaterThan(30);
    // Used: the same code again, by anyone, is refused.
    const again = await linkPhone(code);
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ error: "code_invalid" });
    // Neither the code nor the key is kept as written.
    const kept = JSON.stringify([
      (await db.prepare(`select * from telegram_member_codes`).all()).results,
      (await db.prepare(`select * from telegram_member_tokens`).all()).results,
    ]);
    expect(kept).not.toContain(code);
    expect(kept).not.toContain(got.token);
    expect(kept).toContain("Test Anu's phone");
  });

  it("gives one key when two phones send the same code at the same moment", async () => {
    const { chat, anu } = await setUp("Twice");
    await inGroup(chat, anu, "/songbook");
    const code = codeFor(anu)!;
    const both = await Promise.all([linkPhone(code), linkPhone(code)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it("refuses a code that is old, wrong, or of the wrong shape, and slows a phone that keeps trying", async () => {
    const { chat, anu } = await setUp("Old");
    await inGroup(chat, anu, "/songbook");
    const code = codeFor(anu)!;
    await db.prepare(`update telegram_member_codes set expires_at = '2000-01-01T00:00:00.000Z'`).run();
    expect((await linkPhone(code)).status).toBe(400);
    expect((await linkPhone("ZZZZZZZZZZ")).status).toBe(400);
    expect((await call(`${V1}/link`, { body: { code: "x" } })).status).toBe(400);
    expect((await call(`${V1}/link`, { body: "not json" as never })).status).toBe(400);
    forgetTries();
    const tries = [];
    for (let i = 0; i < 12; i++) tries.push((await linkPhone("YYYYYYYYYY")).status);
    expect(tries.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(tries.slice(10)).toEqual([429, 429]);
    // A right code is not let through while slowed either.
    await inGroup(chat, anu, "/songbook");
    expect((await linkPhone(codeFor(anu)!)).status).toBe(429);
  });

  it("still hands the key over when Telegram can't be asked about the groups just then", async () => {
    const { chat, anu, band } = await setUp("Down");
    await inGroup(chat, anu, "/songbook");
    const code = codeFor(anu)!;
    forgetMembers();
    fakeMembersDown.on = true;
    let got: { token: string; bands: Band[] };
    try {
      const res = await linkPhone(code);
      expect(res.status).toBe(200);
      got = await json(res);
      expect(got.bands).toEqual([]);
      // Reading can't be decided while Telegram is silent: try again, never "not found".
      expect((await get("/me", got.token)).status).toBe(503);
      expect((await get(`/bands/${band}/snapshot`, got.token)).status).toBe(503);
    } finally {
      fakeMembersDown.on = false;
    }
    expect((await json<{ bands: Band[] }>(await get("/me", got.token))).bands).toHaveLength(1);
  });

  it("says so in the group when it can't write to the person, and leaves no code behind", async () => {
    const { chat, anu } = await setUp("Shy");
    const before = fakeSent.length;
    fakeNext.refused = true;
    await inGroup(chat, anu, "/songbook");
    const sent = fakeSent.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.chatId).toBe(String(chat.id));
    expect(sent[0]!.text).toContain("press Start");
    const left = await db
      .prepare(`select count(*) as n from telegram_member_codes where tg_id = ?`)
      .bind(String(anu.id))
      .first<{ n: number }>();
    expect(left!.n).toBe(0);
  });

  it("answers nobody who is not in a linked group", async () => {
    const { chat } = await setUp("Stranger");
    const stranger = person("Stranger");
    const before = fakeSent.length;
    await inGroup(chat, stranger, "/songbook");
    // A group that was never linked.
    const loose = newChat("Test Book Loose");
    const anu = person("Anu");
    fakeMembers.add(`${loose.id}:${anu.id}`);
    await inGroup(loose, anu, "/songbook");
    // A command for another bot is not ours.
    await inGroup(chat, anu, "/songbook@some_other_bot");
    expect(fakeSent.slice(before)).toEqual([]);
    expect(codeFor(stranger)).toBeNull();
  });

  it("signs out one phone, or all of them from the bot, at once", async () => {
    const { anu, signIn } = await setUp("Out");
    const one = await signIn(anu);
    const two = await signIn(anu);
    expect((await get("/me", one)).status).toBe(200);
    expect((await call(`${V1}/token`, { method: "DELETE", bearer: one })).status).toBe(204);
    expect((await get("/me", one)).status).toBe(401);
    expect((await get("/me", two)).status).toBe(200);
    const before = fakeSent.length;
    await inPrivate(anu, "/songbook revoke");
    expect(fakeSent.slice(before)[0]!.text).toContain("1 phone");
    expect((await get("/me", two)).status).toBe(401);
    // Without a key, or with something that only looks like one: the same.
    expect((await get("/me")).status).toBe(401);
    expect((await get("/me", "gsm_" + "x".repeat(43))).status).toBe(401);
    expect(await (await get("/me", "nonsense")).json()).toMatchObject({ error: "unauthorized" });
  });

  it("lists only the groups the person asked from, each as that group sees them now", async () => {
    const a = await setUp("Bands A");
    const anu = a.anu;
    // Asked privately: signed in, with no group on the list yet.
    await inPrivate(anu, "/songbook");
    const first = await json<{ token: string; bands: Band[] }>(await linkPhone(codeFor(anu)!));
    expect(first.bands).toEqual([]);
    // In a second group too, as a guest there; listed only once asked from there.
    const other = await signUp("Test Book Bands B");
    const b = await link(other, newChat("Test Book Bands B"));
    fakeMembers.add(`${b.chat.id}:${anu.id}`);
    await inGroup(b.chat, anu, "hello");
    await call(`/api/telegram/groups/${b.group.id}/guests`, {
      method: "PUT",
      cookie: other.cookie,
      body: { people: ["Test Anu"] },
      idempotencyKey: "book-bands-guest",
    });
    await inGroup(a.chat, anu, "/songbook");
    let me = await json<{ bands: Band[] }>(await get("/me", first.token));
    expect(me.bands).toEqual([{ id: a.band, title: a.chat.title, role: "member" }]);
    await inGroup(b.chat, anu, "/songbook");
    me = await json<{ bands: Band[] }>(await get("/me", first.token));
    expect(me.bands.map((x) => [x.id, x.role]).sort()).toEqual(
      [
        [a.band, "member"],
        [String(b.chat.id), "guest"],
      ].sort(),
    );
    // Out of the first group: it is off the list, and nothing of it can be read.
    fakeMembers.delete(`${a.chat.id}:${anu.id}`);
    forgetMembers();
    me = await json<{ bands: Band[] }>(await get("/me", first.token));
    expect(me.bands.map((x) => x.id)).toEqual([String(b.chat.id)]);
    expect((await get(`/bands/${a.band}/snapshot`, first.token)).status).toBe(404);
  });

  it("shows the code on the page the button opens, and nothing a link could smuggle in", async () => {
    const page = await call("/api/songbook/link?c=ABCDE23456");
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await page.text();
    expect(html).toContain("gigbook://link?code=ABCDE23456");
    expect(html).toContain("ABCDE 23456");
    const bad = await (
      await call(`/api/songbook/link?c=${encodeURIComponent('"><script>alert(1)</script>')}`)
    ).text();
    expect(bad).not.toContain("alert(1)");
    expect(bad).toContain("isn't complete");
  });
});

describe("the phone songbook app: reading", () => {
  beforeEach(() => forgetTries());

  it("gives everything at once: the songs and every list with its page, newest night first", async () => {
    const { anu, biju, signIn, post, songs, as, band, chat } = await setUp("Snap");
    await post("Outing", [
      { type: "header", at: "2031-03-01T10:00:00+05:30", place: "Ground floor hall" },
      list("Running order", ROWS),
    ]);
    await post("Later outing", [
      { type: "header", at: "2031-04-01T10:00:00+05:30" },
      list("Running order", ROWS),
    ]);
    await songs.putGroupSong(as(biju), "book-snap-song", "testbook0001", {
      fields: { title: "Test Tune", key: "G" },
    });
    const token = await signIn(anu);
    const res = await get(`/bands/${band}/snapshot`, token);
    expect(res.status).toBe(200);
    const snap = await json<Snapshot>(res);
    expect(snap.band).toEqual({ id: band, title: chat.title, role: "member" });
    expect(snap.songs).toMatchObject([{ id: "testbook0001", title: "Test Tune", key: "G", version: 1 }]);
    expect(snap.setlists.map((s) => [s.gig.title, s.heading, s.rev, s.rows.length])).toEqual([
      ["Later outing", "Running order", 1, 2],
      ["Outing", "Running order", 1, 2],
    ]);
    expect(snap.setlists[1]!.gig).toMatchObject({
      starts_at: "2031-03-01T10:00:00+05:30",
      place: "Ground floor hall",
    });
    // Nothing since: an empty answer, the same number.
    const none = await json<Changes>(await get(`/bands/${band}/changes?since=${snap.cursor}`, token));
    expect(none).toEqual({ cursor: snap.cursor, changes: [], more: false });
  });

  it("tells what changed since: a song, a list, a list gone, and what the person now is to the group", async () => {
    const { me, group, anu, biju, signIn, post, put, songs, as, band, key } = await setUp("Since");
    const page = await post("Outing", [
      list("Running order", ROWS),
      list("To bring", [{ id: "x", title: "Mugs" }]),
    ]);
    await songs.putGroupSong(as(biju), "book-since-1", "testbook0011", { fields: { title: "Test One" } });
    await songs.putGroupSong(as(biju), "book-since-2", "testbook0012", { fields: { title: "Test Two" } });
    const token = await signIn(anu);
    const snap = await json<Snapshot>(await get(`/bands/${band}/snapshot`, token));
    await songs.putGroupSong(as(biju), "book-since-3", "testbook0011", { fields: { key: "Am" } });
    await songs.removeGroupSong(as(biju), "book-since-4", "testbook0012");
    expect((await put(page, "Outing", [list("Running order", [ROWS[1], ROWS[0]])])).status).toBe(200);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Anu"] },
      idempotencyKey: key(),
    });
    const got = await json<Changes>(await get(`/bands/${band}/changes?since=${snap.cursor}`, token));
    expect(got.more).toBe(false);
    expect(got.changes.map((c) => c.kind)).toEqual([
      "song",
      "song_removed",
      "setlist",
      "setlist_removed",
      "band",
    ]);
    expect(got.changes[0]).toMatchObject({ song: { id: "testbook0011", key: "Am", version: 2 } });
    expect(got.changes[2]).toMatchObject({ setlist: { heading: "Running order", rev: 2 } });
    expect(got.changes[3]!.id).toBe(snap.setlists.find((s) => s.heading === "To bring")!.id);
    expect(got.changes[4]).toMatchObject({ band: { id: band, role: "guest" } });
    // Asked again from the new number: nothing, and the old number still gives the same.
    expect(
      (await json<Changes>(await get(`/bands/${band}/changes?since=${got.cursor}`, token))).changes,
    ).toEqual([]);
    expect(
      (await json<Changes>(await get(`/bands/${band}/changes?since=${snap.cursor}`, token))).changes,
    ).toHaveLength(5);
  });

  it("hands many songs over in parts, the lists after the last part", async () => {
    const { anu, biju, signIn, post, put, songs, as, band } = await setUp("Many");
    const page = await post("Outing", [list("Running order", ROWS)]);
    const token = await signIn(anu);
    const snap = await json<Snapshot>(await get(`/bands/${band}/snapshot`, token));
    for (let i = 0; i < 203; i++)
      await songs.putGroupSong(as(biju), `book-many-${i}`, `testmany${String(i).padStart(4, "0")}`, {
        fields: { title: `Test ${i}` },
      });
    await put(page, "Outing", [list("Running order", [ROWS[1], ROWS[0]])]);
    const first = await json<Changes>(await get(`/bands/${band}/changes?since=${snap.cursor}`, token));
    expect(first.more).toBe(true);
    expect(first.changes).toHaveLength(200);
    expect(first.changes.every((c) => c.kind === "song")).toBe(true);
    const rest = await json<Changes>(await get(`/bands/${band}/changes?since=${first.cursor}`, token));
    expect(rest.more).toBe(false);
    expect(rest.changes.map((c) => c.kind)).toEqual(["song", "song", "song", "setlist"]);
  });

  it("is 'not found' for a group the person is nothing to, and 'read afresh' for a number it can't answer from", async () => {
    const { me, chat, group, anu, signIn, post, band } = await setUp("Not");
    await post("Outing", [list("Running order", ROWS)]);
    const token = await signIn(anu);
    const snap = await json<Snapshot>(await get(`/bands/${band}/snapshot`, token));
    // Another linked group they are not in; a group that isn't there; not a group at all.
    const other = await signUp("Test Book Not B");
    const b = await link(other, newChat("Test Book Not B"));
    for (const id of [String(b.chat.id), "-1009999999999", "abc", "1;drop"]) {
      const res = await get(`/bands/${encodeURIComponent(id)}/snapshot`, token);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: "not_found" });
      expect((await get(`/bands/${encodeURIComponent(id)}/changes?since=${snap.cursor}`, token)).status).toBe(
        404,
      );
    }
    // No key: 401 before anything is said about the group.
    expect((await get(`/bands/${band}/snapshot`)).status).toBe(401);
    for (const since of ["", "5", "1.2", "9999.0.m", "0.9999.m", "a.b.m", "1.1.x"]) {
      const res = await get(`/bands/${band}/changes?since=${since}`, token);
      expect(res.status).toBe(410);
      expect(await res.json()).toMatchObject({ error: "cursor_expired" });
    }
    // Unlinked: gone. Linked again: the number from before is refused, a fresh read is empty.
    await call(`/api/telegram/groups/${group.id}`, { method: "DELETE", cookie: me.cookie });
    expect((await get(`/bands/${band}/snapshot`, token)).status).toBe(404);
    expect((await json<{ bands: Band[] }>(await get("/me", token))).bands).toEqual([]);
    await link(me, chat);
    expect((await get(`/bands/${band}/changes?since=${snap.cursor}`, token)).status).toBe(410);
    const fresh = await json<Snapshot>(await get(`/bands/${band}/snapshot`, token));
    expect(fresh.setlists).toEqual([]);
    expect(fresh.songs).toEqual([]);
    // Any other address under here is "not found" in this app's own shape.
    expect(await (await get("/nothing", token)).json()).toMatchObject({ error: "not_found" });
  });
});
