// The request context every service receives: the signed-in user, never raw env. Access
// to a gig is decided inside that gig's own object (docs/design/gig-centric.md §3).
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { createDb, type Db } from "./db/client.ts";
import type { Source } from "./db/schema.ts";
import { getAuth } from "./auth/auth.ts";
import { AppError } from "./errors.ts";
import { decryptSecret, deriveSecret, encryptSecret } from "./crypto.ts";
import { hashToken } from "./tokens.ts";
import type { MemberApp, UserCreatedHook } from "./module.ts";
import type { KeyedProvider, AiSettings } from "./assistant/models.ts";
import { googleApp, type GoogleApp } from "./connectors/google-app.ts";

export interface CtxUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

/** The Durable Object namespaces in the environment (no secrets or plain vars). */
export type ObjectBindings = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any object class
  [K in keyof Env as Env[K] extends DurableObjectNamespace<any> ? K : never]: Env[K];
};

/** Picks the Durable Object namespaces out of the environment. */
export function objectBindings(env: Env): ObjectBindings {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(env as unknown as Record<string, unknown>)) {
    if (v && typeof v === "object" && typeof (v as DurableObjectNamespace).idFromName === "function")
      out[k] = v;
  }
  return out as ObjectBindings;
}

/** What services get: never raw env, always scoped to the signed-in user. */
export interface UserCtx {
  db: Db;
  d1: D1Database;
  /** Durable Object namespaces (gig-centric storage); no secrets. */
  objects: ObjectBindings;
  user: CtxUser;
  source: Source;
  baseUrl: string;
  /** Encrypts / decrypts small secrets kept in D1 (the key itself stays out of services). */
  sealer: Sealer;
  /** The app's Google client for connectors (its secret stays out of services). */
  google: GoogleApp;
  /** What an API token may do; null for a signed-in session (everything). */
  scopes: readonly TokenScope[] | null;
  /** The in-app assistant's models and limits (docs/design/universal.md §10). */
  ai: {
    binding?: Ai;
    settings: AiSettings;
    cerebrasKey?: string;
    /** The makers' own keys (Anthropic, OpenAI, Google), never in settings. */
    keys: Partial<Record<KeyedProvider, string>>;
  };
  /** Owners' emails (ADMIN_EMAILS, lower case): they always have the assistant. */
  owners: readonly string[];
  /**
   * Rehearsing (docs/design/from-scratch.md §2 point 9): the whole app as one of a practice
   * copy's people. Set from the `x-practice-as` header ("<copy id> <person id>") once the copy
   * is the caller's own; every space call then acts as that person inside the copy and nothing
   * else answers (`practiceAllowed` in operations.ts, `actorOf` in spaces/service.ts).
   */
  practice?: PracticeMode;
}

export interface PracticeMode {
  /** The practice copy. */
  space: string;
  /** The space it copies. */
  of: string;
  /** The person played (a member, someone shared with, or a stand-in). */
  as: string;
}

/** The header's name; the app sends it on every call while rehearsing. */
export const PRACTICE_HEADER = "x-practice-as";

/** The rehearsal a request asks for, once the copy is the caller's own; a bad header is 404. */
async function practiceFromHeader(c: Context<AppEnv>, userId: string): Promise<PracticeMode | undefined> {
  const raw = c.req.header(PRACTICE_HEADER)?.trim();
  if (!raw) return undefined;
  const m = /^([A-Za-z0-9]{1,40}) ([A-Za-z0-9:_-]{1,60})$/.exec(raw);
  if (!m) throw new AppError("not_found", "That rehearsal isn't yours");
  const row = await c.env.DB.prepare(
    `select s.practice_of from spaces s join space_members m on m.space_id = s.id
     where s.id = ? and m.user_id = ? and m.role = 'owner' and s.practice_of is not null and s.deleted_at is null`,
  )
    .bind(m[1], userId)
    .first<{ practice_of: string }>();
  // Ended (or never the caller's): the app leaves the rehearsal on seeing `practice_gone`.
  if (!row) throw new AppError("not_found", "That rehearsal isn't yours", { practice_gone: true });
  return { space: m[1]!, of: row.practice_of, as: m[2]! };
}

/**
 * The account a change was made in, sent by the app with what it queued on the device (the
 * account switcher, chats-home.md 7). Signed in as someone else by then, the change is refused
 * (409, `account_changed`) and stays on the device for that account, never landing in another.
 */
export const ACCOUNT_HEADER = "x-account";

export type TokenScope = "read" | "write";

export interface Sealer {
  seal: (plaintext: string) => Promise<string>;
  unseal: (sealed: string) => Promise<string>;
  /** A secret value that's always the same for the same label (see deriveSecret). */
  derive: (label: string) => Promise<string>;
}

export function sealerFor(env: Env): Sealer {
  const secret = (env as { BETTER_AUTH_SECRET?: string }).BETTER_AUTH_SECRET;
  const need = () => {
    if (!secret) throw new Error("BETTER_AUTH_SECRET is missing");
    return secret;
  };
  return {
    seal: (text) => encryptSecret(need(), text),
    unseal: (sealed) => decryptSecret(need(), sealed),
    derive: (label) => deriveSecret(need(), label),
  };
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    userCtx: UserCtx;
    moduleIds: readonly string[];
    userCreated: readonly UserCreatedHook[];
    moduleSchemas: Record<string, unknown>;
    memberApps: readonly MemberApp[];
  };
};

/** Requires a signed-in user (session cookie). Admin, token and feed management use this. */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const auth = getAuth({ env: c.env, userCreated: c.get("userCreated") });
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) throw new AppError("unauthenticated", "Sign in required");
  const { user } = session;
  const meant = c.req.header(ACCOUNT_HEADER)?.trim();
  if (meant && meant !== user.id)
    throw new AppError("conflict", "This was made in another account on this device", {
      account_changed: true,
    });
  const ctx = userCtxFor(c.env, c.get("moduleSchemas"), user, "web", null);
  const practice = await practiceFromHeader(c, user.id);
  c.set("userCtx", practice ? { ...ctx, practice } : ctx);
  await next();
});

/**
 * Requires a signed-in user or an API token (`Authorization: Bearer ast_…`, T09). Only
 * operation routes accept tokens; tokens act as the person who made them, with their scopes.
 */
export const requireCaller = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header("authorization");
  if (!header?.startsWith("Bearer ")) return requireUser(c, next);
  const token = header.slice(7).trim();
  const found = /^ast_[A-Za-z0-9_-]{20,100}$/.test(token) ? await apiTokenUser(c.env.DB, token) : null;
  if (!found) throw new AppError("unauthenticated", "This token isn't valid (revoked or mistyped)");
  c.set("userCtx", userCtxFor(c.env, c.get("moduleSchemas"), found.user, "siri", found.scopes));
  await next();
});

export function userCtxFor(
  env: Env,
  schemas: Record<string, unknown>,
  user: { id: string; name: string; email: string; image?: string | null },
  source: Source,
  scopes: readonly TokenScope[] | null,
): UserCtx {
  return {
    db: createDb(env.DB, schemas),
    d1: env.DB,
    objects: objectBindings(env),
    user: { id: user.id, name: user.name, email: user.email, image: user.image ?? null },
    source,
    baseUrl: env.BASE_URL,
    sealer: sealerFor(env),
    google: googleApp(env),
    scopes,
    ai: {
      binding: env.AI,
      settings: aiSettings(env),
      cerebrasKey: env.CEREBRAS_API_KEY?.trim() || undefined,
      keys: {
        anthropic: env.ANTHROPIC_API_KEY?.trim() || undefined,
        openai: env.OPENAI_API_KEY?.trim() || undefined,
        gemini: env.GEMINI_API_KEY?.trim() || undefined,
      },
    },
    owners: (env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  };
}

/** The assistant's settings from the Worker's vars (no secrets). */
export function aiSettings(env: Env): AiSettings {
  const vars = env as unknown as Record<string, string | undefined>;
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    paidGateway: vars.AI_PAID_GATEWAY?.trim() || null,
    capPaise: Math.round(num(vars.AI_MONTHLY_CAP_INR, 2000) * 100),
    personCapPaise: Math.round(num(vars.AI_PERSON_CAP_INR, 2000) * 100),
    usdInr: num(vars.USD_INR, 90),
    fake: vars.AI_FAKE === "1",
    everydayModel: vars.AI_EVERYDAY_MODEL?.trim() || null,
    setupModel: vars.AI_SETUP_MODEL?.trim() || null,
    pinned: vars.AI_PIN_MODEL === "1",
    fast: !!vars.CEREBRAS_API_KEY?.trim(),
    fastCallsPerDay: num(vars.AI_FAST_CALLS_PER_DAY, 60),
    fastCallsPerMinute: num(vars.AI_FAST_CALLS_PER_MINUTE, 4),
    anthropic: !!vars.ANTHROPIC_API_KEY?.trim(),
    openai: !!vars.OPENAI_API_KEY?.trim(),
    gemini: !!vars.GEMINI_API_KEY?.trim(),
    jev: vars.TYPESAFE_API_KEY?.trim() ? vars.JEV_MODEL?.trim() || "jev-latest" : null,
  };
}

const DAY_MS = 86400_000;

/** The person an API token belongs to, and its scopes; null if unknown or revoked. */
async function apiTokenUser(d1: D1Database, token: string) {
  const row = await d1
    .prepare(
      `select t.id, t.scopes, t.last_used_at, u.id as user_id, u.name, u.email, u.image
       from access_tokens t join "user" u on u.id = t.user_id
       where t.token_hash = ? and t.kind = 'api' and t.revoked_at is null`,
    )
    .bind(await hashToken(token))
    .first<{
      id: string;
      scopes: string;
      last_used_at: string | null;
      user_id: string;
      name: string;
      email: string;
      image: string | null;
    }>();
  if (!row) return null;
  // "Last used" in settings; written at most once a day per token.
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > DAY_MS)
    await d1
      .prepare(`update access_tokens set last_used_at = ? where id = ?`)
      .bind(new Date().toISOString(), row.id)
      .run();
  const scopes = row.scopes.split(" ").filter((x): x is TokenScope => x === "read" || x === "write");
  return { user: { id: row.user_id, name: row.name, email: row.email, image: row.image }, scopes };
}
