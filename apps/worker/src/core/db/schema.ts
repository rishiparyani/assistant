// Core tables owned by the app in D1 (identity and admin only; gigs live in Durable
// Objects, docs/design/gig-centric.md §4). Conventions: ULID text ids, snake_case, UTC
// ISO timestamps as text, indexes on every filtered column.
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema.ts";

export * from "./auth-schema.ts";

/** UTC ISO timestamp, defaulting to now (e.g. 2026-09-26T12:00:00.000Z). */
export const timestamp = (name: string) =>
  text(name)
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`);

export const SOURCES = ["web", "siri", "mcp", "system"] as const;
export type Source = (typeof SOURCES)[number];

/**
 * Admins added from the admin panel (the owner list in the ADMIN_EMAILS secret is always
 * admin too, so nobody can lock themselves out). Written rarely.
 */
export const admins = sqliteTable("admins", {
  email: text("email").primaryKey(),
  addedBy: text("added_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at"),
});

/**
 * People an owner switched the in-app assistant on for (chat-first step 4; it costs the
 * owner). Owners and admins always have it. Written rarely.
 */
export const assistantAccess = sqliteTable("assistant_access", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  grantedBy: text("granted_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at"),
});

/** What admins did in the admin panel. */
export const adminAudit = sqliteTable(
  "admin_audit",
  {
    id: text("id").primaryKey(),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    detailJson: text("detail_json"),
    createdAt: timestamp("created_at"),
  },
  (t) => [index("admin_audit_created_idx").on(t.createdAt)],
);

/** Small app-wide settings (e.g. the Telegram chat for alerts, alerts on/off). Written rarely. */
export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at"),
});

/**
 * One row per health check (design §10a): whether it's failing and when we last told the
 * owner. Written only when a check changes state, or for the daily reminder.
 */
export const alertState = sqliteTable("alert_state", {
  id: text("id").primaryKey(),
  firing: text("firing").notNull().default("no"),
  message: text("message"),
  since: text("since"),
  lastSentAt: text("last_sent_at"),
});

/**
 * Secrets people use to reach their own data without signing in: a private calendar feed
 * link (kind "calendar", one per person) and, from T09, API tokens for Siri Shortcuts.
 * Only a SHA-256 hash is used to look them up; calendar links are also kept sealed
 * (encrypted) so the settings page can show them again. Written only when created or revoked.
 */
export const accessTokens = sqliteTable(
  "access_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["calendar", "api"] }).notNull(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    sealed: text("sealed"),
    scopes: text("scopes").notNull().default(""),
    createdAt: timestamp("created_at"),
    lastUsedAt: text("last_used_at"),
    revokedAt: text("revoked_at"),
    /** The Idempotency-Key of the request that made it (a retry returns the same token). */
    requestKey: text("request_key"),
  },
  (t) => [
    uniqueIndex("access_tokens_hash_idx").on(t.tokenHash),
    index("access_tokens_user_idx").on(t.userId, t.kind),
    index("access_tokens_request_idx").on(t.requestKey),
  ],
);

/** What people did to their own account-level settings (tokens, feeds). */
export const userAudit = sqliteTable(
  "user_audit",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    source: text("source", { enum: SOURCES }).notNull(),
    action: text("action").notNull(),
    entityId: text("entity_id").notNull(),
    detailJson: text("detail_json"),
    /** The Idempotency-Key of the request (a repeat of it doesn't act again). */
    requestKey: text("request_key"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("user_audit_user_idx").on(t.userId, t.createdAt),
    index("user_audit_request_idx").on(t.userId, t.requestKey),
  ],
);

/**
 * Spaces (docs/design/universal.md): which spaces exist and who is in them, for listing
 * "my spaces". Everything inside a space (collections, records, rules) lives in its own
 * Durable Object, which also checks roles itself. Written only when a space is created or
 * its members change. One personal space per user (unique index).
 */
export const spaces = sqliteTable(
  "spaces",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["personal", "shared"] }).notNull(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
    deletedAt: text("deleted_at"),
    /** A practice copy of this space (decision 2026-10-16 "Rehearse a workflow"); null otherwise. */
    practiceOf: text("practice_of"),
  },
  (t) => [
    index("spaces_owner_idx").on(t.ownerUserId),
    uniqueIndex("spaces_personal_idx")
      .on(t.ownerUserId)
      .where(sql`kind = 'personal'`),
  ],
);

export const spaceMembers = sqliteTable(
  "space_members",
  {
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "editor", "viewer"] }).notNull(),
    addedAt: timestamp("added_at"),
  },
  (t) => [
    uniqueIndex("space_members_pk").on(t.spaceId, t.userId),
    index("space_members_user_idx").on(t.userId),
  ],
);

/**
 * Cards shared with a person (design §11), for their "Shared with me" list: which space holds
 * each share they joined. The share itself (link hash, access, hidden fields, who joined)
 * lives in the space's object, which checks every open and edit. Written on join and leave.
 */
export const sharedWith = sqliteTable(
  "shared_with",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    shareId: text("share_id").notNull(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at"),
  },
  (t) => [
    uniqueIndex("shared_with_pk").on(t.userId, t.shareId),
    index("shared_with_space_idx").on(t.spaceId),
  ],
);

/**
 * Group chats a person is in (chat-first step 7), for their list: the group's own object
 * holds the members and messages; this is only the index. Written when people join or leave.
 */
export const groupMembers = sqliteTable(
  "group_members",
  {
    groupId: text("group_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at"),
  },
  (t) => [
    uniqueIndex("group_members_pk").on(t.groupId, t.userId),
    index("group_members_user_idx").on(t.userId),
  ],
);

/**
 * Chats with one person (decision 2026-10-13 "Chats with people"): one per pair of people, so
 * starting a chat with someone again opens the same one. `pair` is the two user ids, sorted,
 * joined by a colon; the chat itself is a group object like any other.
 */
export const directChats = sqliteTable("direct_chats", {
  pair: text("pair").primaryKey(),
  groupId: text("group_id").notNull(),
  createdAt: timestamp("created_at"),
});

/**
 * Telegram groups people linked to their account (decision 2026-12-14 "Telegram groups for
 * outside assistants"): only the index of who linked which group. The messages live in the
 * group's own object. Written when a group is linked or taken off, never per message.
 */
export const telegramLinks = sqliteTable(
  "telegram_links",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    linkedAt: timestamp("linked_at"),
    deletedAt: text("deleted_at"),
    // The group object's count of link changes this row was written from; only a newer one
    // may change it (architecture rule 16: apply by sequence number).
    seq: integer("seq").notNull().default(0),
  },
  (t) => [
    uniqueIndex("telegram_links_chat_user_idx").on(t.chatId, t.userId),
    index("telegram_links_user_idx").on(t.userId),
  ],
);

/**
 * A code a person sends in a Telegram group to link it (ten minutes, one use). Only its hash
 * is kept. Written when someone asks to link a group.
 */
export const telegramLinkCodes = sqliteTable(
  "telegram_link_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
    // The first group the code was sent in: from then on it is good there only.
    chatId: text("chat_id"),
  },
  (t) => [
    index("telegram_link_codes_user_idx").on(t.userId),
    index("telegram_link_codes_expires_idx").on(t.expiresAt),
  ],
);

/**
 * A person in a linked Telegram group signing in to a phone app of this one (decision "A
 * member's own key"). They have no account here: Telegram says who they are. A code is asked
 * for from the bot and used once within ten minutes; only its hash is kept.
 */
export const telegramMemberCodes = sqliteTable(
  "telegram_member_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    tgId: text("tg_id").notNull(),
    name: text("name").notNull(),
    /** Which phone app the code is for (the module's id). */
    app: text("app").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    index("telegram_member_codes_tg_idx").on(t.tgId),
    index("telegram_member_codes_expires_idx").on(t.expiresAt),
  ],
);

/** The key a phone holds after the code: looked up by its hash, never kept as written. */
export const telegramMemberTokens = sqliteTable(
  "telegram_member_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    tgId: text("tg_id").notNull(),
    name: text("name").notNull(),
    app: text("app").notNull(),
    device: text("device").notNull(),
    createdAt: text("created_at").notNull(),
    /** The day it was last used (written at most once a day). */
    lastUsedDay: text("last_used_day"),
  },
  (t) => [index("telegram_member_tokens_tg_idx").on(t.tgId)],
);

/**
 * The groups a member asked to sign in from: Telegram gives a bot no list of a person's
 * groups. Written when they send the command there, once per person and group.
 */
export const telegramMemberGroups = sqliteTable(
  "telegram_member_groups",
  {
    tgId: text("tg_id").notNull(),
    chatId: text("chat_id").notNull(),
    addedAt: text("added_at").notNull(),
  },
  (t) => [
    uniqueIndex("telegram_member_groups_idx").on(t.tgId, t.chatId),
    index("telegram_member_groups_chat_idx").on(t.chatId),
  ],
);
