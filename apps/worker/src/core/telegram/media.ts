// The photos and videos of a page's media block (decision 2026-12-16 "Photos and videos on a
// page, kept in Drive"): the files live in the app's Google Drive connection (the one backups
// use; scope `drive.file`, so only files the app itself made), in a folder per group and page,
// never shared from there. A file goes from the phone straight to Drive through a one-file
// upload address made here; the page reads it back through the Worker, which passes the bytes
// on without keeping or logging them. Nothing here knows what a page is for.
import { getSetting } from "../settings.ts";
import { decryptSecret } from "../crypto.ts";
import { accessToken } from "../google.ts";
import { isFake, type TelegramClientEnv } from "./client.ts";

export const MEDIA_ROOT = "Gigspree media";

export type MediaEnv = TelegramClientEnv & {
  DB: D1Database;
  BETTER_AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};

export interface MediaFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  parents: string[];
  trashed: boolean;
}

/** The few Drive calls a media block needs; a fake stands in for tests. */
export interface MediaStore {
  /** The folder with that name inside `parent` (the top of the Drive when null), made if missing. */
  folder(name: string, parent: string | null): Promise<string>;
  /** A file the Worker itself holds, put in `folderId`: Drive's id for it. */
  put(o: { folderId: string; name: string; mime: string; bytes: Uint8Array }): Promise<string>;
  /** An address one file can be sent to from a browser at `origin`, landing in `folderId`. */
  startUpload(o: { folderId: string; name: string; mime: string; origin: string }): Promise<string>;
  stat(fileId: string): Promise<MediaFile | null>;
  /** To Drive's bin: it can be put back from there for 30 days. */
  trash(fileId: string): Promise<void>;
  /** The file's bytes, or the part asked for (`range` as the browser sent it). */
  read(fileId: string, range: string | null): Promise<Response>;
  /** A small picture of it, when Drive has one. */
  thumb(fileId: string): Promise<Response | null>;
}

export const mediaKind = (mime: string): "photo" | "video" | null =>
  /^image\/[a-z0-9.+-]+$/i.test(mime) ? "photo" : /^video\/[a-z0-9.+-]+$/i.test(mime) ? "video" : null;

/** A name safe for a Drive folder or file: no slashes or control characters, not empty, not long. */
export const mediaName = (raw: string, or: string): string =>
  raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || or;

// ---- TESTS ONLY: an in-memory Drive (TELEGRAM_FAKE=1), so nothing reaches Google.
export const fakeMedia = {
  /** Whether "Drive" is connected. */
  on: true,
  folders: new Map<string, { name: string; parent: string | null }>(),
  files: new Map<string, MediaFile & { bytes: Uint8Array }>(),
  /** Names "Drive" will not take when the Worker puts them itself. */
  refuse: new Set<string>(),
  /** Upload addresses handed out: where each would land. */
  uploads: new Map<string, { folderId: string; name: string; mime: string; origin: string }>(),
  n: 0,
  /** What a phone does with an upload address: the file is then in "Drive". */
  put(url: string, bytes: Uint8Array): string {
    const u = fakeMedia.uploads.get(url);
    if (!u) throw new Error("no such upload");
    const id = `fake-file-${++fakeMedia.n}`;
    fakeMedia.files.set(id, {
      id,
      name: u.name,
      mime: u.mime,
      size: bytes.length,
      parents: [u.folderId],
      trashed: false,
      bytes,
    });
    return id;
  },
};
const fakeStore: MediaStore = {
  folder: (name, parent) => {
    for (const [id, f] of fakeMedia.folders)
      if (f.name === name && f.parent === parent) return Promise.resolve(id);
    const id = `fake-folder-${++fakeMedia.n}`;
    fakeMedia.folders.set(id, { name, parent });
    return Promise.resolve(id);
  },
  put: (o) => {
    if (fakeMedia.refuse.has(o.name)) return Promise.reject(new Error("Drive upload failed (500)"));
    const id = `fake-file-${++fakeMedia.n}`;
    fakeMedia.files.set(id, {
      id,
      name: o.name,
      mime: o.mime,
      size: o.bytes.length,
      parents: [o.folderId],
      trashed: false,
      bytes: o.bytes,
    });
    return Promise.resolve(id);
  },
  startUpload: (o) => {
    const url = `https://www.googleapis.com/upload/fake/${++fakeMedia.n}`;
    fakeMedia.uploads.set(url, o);
    return Promise.resolve(url);
  },
  stat: (id) => {
    const f = fakeMedia.files.get(id);
    return Promise.resolve(
      f
        ? { id: f.id, name: f.name, mime: f.mime, size: f.size, parents: f.parents, trashed: f.trashed }
        : null,
    );
  },
  trash: (id) => {
    const f = fakeMedia.files.get(id);
    if (f) f.trashed = true;
    return Promise.resolve();
  },
  read: (id, range) => {
    const f = fakeMedia.files.get(id);
    if (!f || f.trashed) return Promise.resolve(new Response(null, { status: 404 }));
    const m = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
    if (!m) return Promise.resolve(new Response(f.bytes, { headers: { "content-type": f.mime } }));
    const from = Number(m[1]);
    const to = m[2] ? Math.min(Number(m[2]), f.size - 1) : f.size - 1;
    return Promise.resolve(
      new Response(f.bytes.slice(from, to + 1), {
        status: 206,
        headers: { "content-type": f.mime, "content-range": `bytes ${from}-${to}/${f.size}` },
      }),
    );
  },
  thumb: () => Promise.resolve(null),
};

// One sign-in serves many readings: a page of small pictures is many requests at once.
let held: { for: string; token: string; until: number } | null = null;

/** The app's Drive, or null when it isn't connected. */
export async function openMedia(env: MediaEnv, f: typeof fetch = fetch): Promise<MediaStore | null> {
  if (isFake(env)) return fakeMedia.on ? fakeStore : null;
  const sealed = await getSetting(env.DB, "drive_refresh_token");
  if (!sealed || !env.BETTER_AUTH_SECRET || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  const bearer = async () => {
    if (held && held.for === sealed && held.until > Date.now()) return held.token;
    const token = await accessToken(
      {
        clientId: env.GOOGLE_CLIENT_ID!,
        clientSecret: env.GOOGLE_CLIENT_SECRET!,
        refreshToken: await decryptSecret(env.BETTER_AUTH_SECRET!, sealed),
      },
      f,
    );
    // Google's last an hour; held a little less.
    held = { for: sealed, token, until: Date.now() + 45 * 60_000 };
    return token;
  };
  const api = "https://www.googleapis.com/drive/v3/files";
  const auth = async () => ({ authorization: `Bearer ${await bearer()}` });
  const need = (res: Response, what: string) => {
    if (!res.ok) throw new Error(`Drive ${what} failed (${res.status})`);
    return res;
  };
  return {
    async folder(name, parent) {
      const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${name
        .replace(/\\/g, "\\\\")
        .replace(/'/g, "\\'")}' and '${parent ?? "root"}' in parents and trashed = false`;
      const found = (await need(
        await f(`${api}?${new URLSearchParams({ q, fields: "files(id)" })}`, { headers: await auth() }),
        "search",
      ).json()) as { files: { id: string }[] };
      if (found.files[0]) return found.files[0].id;
      const made = (await need(
        await f(`${api}?fields=id`, {
          method: "POST",
          headers: { ...(await auth()), "content-type": "application/json" },
          body: JSON.stringify({
            name,
            mimeType: "application/vnd.google-apps.folder",
            ...(parent ? { parents: [parent] } : {}),
          }),
        }),
        "create folder",
      ).json()) as { id: string };
      return made.id;
    },
    async put(o) {
      // One request: what the file is, then its bytes (Drive's "multipart" upload).
      const edge = `gs${crypto.randomUUID().replaceAll("-", "")}`;
      const about = JSON.stringify({ name: o.name, mimeType: o.mime, parents: [o.folderId] });
      const body = new Blob([
        `--${edge}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${about}\r\n--${edge}\r\ncontent-type: ${o.mime}\r\n\r\n`,
        o.bytes,
        `\r\n--${edge}--`,
      ]);
      const made = (await need(
        await f("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
          method: "POST",
          headers: { ...(await auth()), "content-type": `multipart/related; boundary=${edge}` },
          body,
        }),
        "upload",
      ).json()) as { id?: string };
      if (!made.id) throw new Error("Drive gave no file");
      return made.id;
    },
    async startUpload(o) {
      const res = need(
        await f("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
          method: "POST",
          headers: {
            ...(await auth()),
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-type": o.mime,
            // The address then answers a browser at this origin, and no other.
            origin: o.origin,
          },
          body: JSON.stringify({ name: o.name, mimeType: o.mime, parents: [o.folderId] }),
        }),
        "start upload",
      );
      const url = res.headers.get("location");
      if (!url || !url.startsWith("https://www.googleapis.com/"))
        throw new Error("Drive gave no upload address");
      return url;
    },
    async stat(fileId) {
      const res = await f(
        `${api}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,parents,trashed`,
        { headers: await auth() },
      );
      if (res.status === 404) return null;
      const v = (await need(res, "look").json()) as {
        id: string;
        name: string;
        mimeType: string;
        size?: string;
        parents?: string[];
        trashed?: boolean;
      };
      return {
        id: v.id,
        name: v.name,
        mime: v.mimeType,
        size: Number(v.size ?? 0),
        parents: v.parents ?? [],
        trashed: v.trashed === true,
      };
    },
    async trash(fileId) {
      const res = await f(`${api}/${encodeURIComponent(fileId)}`, {
        method: "PATCH",
        headers: { ...(await auth()), "content-type": "application/json" },
        body: JSON.stringify({ trashed: true }),
      });
      // Already gone from Drive is as good as binned.
      if (res.status !== 404) need(res, "bin");
    },
    async read(fileId, range) {
      return f(`${api}/${encodeURIComponent(fileId)}?alt=media`, {
        headers: { ...(await auth()), ...(range ? { range } : {}) },
      });
    },
    async thumb(fileId) {
      const res = await f(`${api}/${encodeURIComponent(fileId)}?fields=thumbnailLink`, {
        headers: await auth(),
      });
      if (!res.ok) return null;
      const link = ((await res.json()) as { thumbnailLink?: string }).thumbnailLink;
      if (!link || !link.startsWith("https://")) return null;
      // A larger one than Drive's default 220 px, for a sharp grid.
      const got = await f(link.replace(/=s\d+$/, "=s480"), { headers: await auth() });
      return got.ok ? got : null;
    },
  };
}
