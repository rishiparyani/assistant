# Decisions

Newest at the bottom. Format: date, decision, reason. Don't edit old entries; add a new one that supersedes.

## 2026-09-26: Cloudflare D1 for all data

Chosen over Neon, Supabase, Firestore and Azure. D1 bills per rows read/written with no idle compute charge, so frequent tiny requests (Siri, MCP) stay free. Consequence: index every filtered column; avoid full-table scans.

## 2026-09-26: Better Auth over Firebase Auth

Runs inside the Worker, stores its tables in D1 (one source of truth), and can act as the OAuth provider for MCP connectors. No password login because hashing can exceed the free plan's 10 ms CPU limit. Organization plugin as workspaces, to be verified in T00.

## 2026-09-26: Shared database with `workspace_id`

One database, `workspace_id` on every tenant row, one scoped data layer, ULIDs. A later move to one database per band becomes a data migration, not a rewrite.

## 2026-09-26: Fixed API operations, no raw SQL for AI

AI assistants get the same fixed operations as every other client. Safer (validation, authorization, audit) and keeps logic in one place.

## 2026-09-26: MCP instead of an in-app AI assistant

AI access is via MCP from the user's existing assistants (Claude, ChatGPT, Le Chat). No model costs, no chat UI to build; the app stays the source of truth.

## 2026-09-26: Google Drive for large media, R2 for small files

The user has 5 TB of Drive. Large media (videos, recordings, backing tracks) lives there as pasted links in Phase 1, integration later. R2 holds backups and small app-critical files.

## 2026-09-26: Core + modules, Gigs as the first module

The focus is gig management, but the assistant should be able to help with other tasks later. So the backend is a small core (auth, workspaces, authorization, operation registry, idempotency, confirm tokens, audit, API tokens, notifications) with feature modules on top. Gigs is module one; Phase 2 music/setlists is module two.
Reason: adding a kind of task should mean adding a module, not changing core or clients. Each action is defined once as an operation and exposed as REST (web, Siri) and MCP automatically.
Guardrails against over-engineering: no plugin loading at runtime (modules are compiled in and listed in one file); one database and migration sequence; shared concepts (contacts, reminders, attachments) are promoted to core only when a second module needs them.
Repo named `assistant` rather than `gig-assistant` for the same reason; the product can still be called "Gig Assistant" while gigs is its only module.

## 2026-09-26: Track each band member's share and payout in Phase 1

Decided by the user. Gigs get a lineup (`gig_lineup`: musician + `share_paise`) and band-to-musician payouts (`payouts`, append-only with reversals like client payments). Musicians are a roster per band (`musicians`), optionally linked to a user account, so deps and players who never sign in still work. Amounts owed and band net are derived. Shares need not add up to the fee (kitty allowed, reported as unallocated). Members see only their own share by default; owners see all.
Reason: the point of the app is knowing who owes whom; in a band that includes what the band owes its players.

## 2026-09-26: No further modules planned yet

The user will decide what else the assistant helps with as needs come up. The core + modules structure stays so that's cheap; nothing is built speculatively for unknown modules. Ideas stay in [roadmap.md](roadmap.md).

## 2026-09-26: Deploy only through GitHub Actions

Push to `main` deploys prod; push to other branches deploys dev. Agent sessions never deploy and never hold the Cloudflare token; it lives only in GitHub Actions secrets.
Reason: the agent environment can't reach the Cloudflare API anyway; keeping the token out of agent sessions is safer; every deploy is logged and can be rolled back; deploys keep working without an agent. See [setup.md](setup.md).

## 2026-09-26: Public repository

The repo is public (unlimited free Actions minutes). Consequences: no secrets or real personal data in the repo, issues, PRs or Actions logs/artifacts; hardened workflows; secret scanning and push protection enabled. Rules in [security.md](security.md#public-repository). Can be made private later; the free Actions allowance (2,000 min/month) still fits.

## 2026-09-26: Google sign-in first, passkeys and magic links later

Decided by the owner. T00 uses Google sign-in (as in the original brief). Passkeys and email magic links are added in T03; Google stays. Google OAuth app starts in Testing mode (test users only); publish it before inviting band members (basic scopes need no Google verification).
Reason: familiar one-tap login for the owner and bandmates; other methods cover people without Google and account recovery.

## 2026-09-26: Deploy workflow generates BETTER_AUTH_SECRET

Instead of the owner creating it by hand, the deploy workflow sets it on each Worker the first time (random, never printed or stored in GitHub). One fewer manual step, and each environment gets its own value automatically.

## 2026-09-26: T00 approach (findings pending the deployed test)

- MCP OAuth uses `@better-auth/oauth-provider` (Better Auth 1.7; the older `mcp` plugin no longer ships). It needs the `jwt` plugin; access tokens are JWTs with the MCP URL as audience, verified in-process against Better Auth's JWKS (no self-fetch).
- D1 binding passed straight to Better Auth as `database`; schema SQL generated from the auth options with `getMigrations().compileMigrations()` and applied with `wrangler d1 migrations`.
- The spike's MCP server is a ~80-line stateless JSON-RPC handler, not the MCP SDK. Revisit for T10 (SDK vs hand-rolled over the operation registry).
- Dependencies added for the spike only: `better-auth`, `@better-auth/oauth-provider`, `hono`, `wrangler`, `vitest`, `typescript`.
  Deployed results (2026-09-26): Google sign-in works on the Worker with sessions in D1; the owner created a `band` workspace; the Claude custom connector completed OAuth (dynamic registration, login, consent) and `whoami` returned the owner's name, email and workspace. Second member tested in-process only (vitest). CPU time: 41 requests used 11 ms of CPU in total (~0.3 ms average; no request can have exceeded 11 ms), including sign-in, JWT key creation and the full OAuth flow. Well within the free plan's 10 ms per request.
  Conclusion: the stack in the brief works; no change of plan needed.

## 2026-09-26: T01 tooling

- **TypeScript 6.0** (not 7): typescript-eslint and svelte-check don't support TS 7 yet. **Vitest 4.1**: required by `@cloudflare/vitest-pool-workers`. Shared versions live in the pnpm `catalog` in `pnpm-workspace.yaml`.
- **`@cloudflare/vite-plugin`**: `apps/web`'s Vite config runs the Worker (`apps/worker/wrangler.jsonc`) in workerd, so `pnpm dev` is one server on port 8787 (matches the Google redirect URI) with hot reload, and `vite build` produces the Worker + static assets that `wrangler deploy` ships. Assets use SPA fallback; `/api/*`, `/auth/*`, `/mcp`, `/.well-known/*` always hit the Worker.
- Wrangler environments: top level = dev (`assistant-dev`), `env.production` = prod (`assistant`), chosen at build time with `CLOUDFLARE_ENV`.
- `compatibility_date` must not be newer than the workerd bundled with the test pool (currently 2026-08-22), or tests fail to start.
- Lint: ESLint 10 flat config (typescript-eslint, eslint-plugin-svelte) + Prettier (printWidth 110).

## 2026-09-26: T02 database

- **One migration history for everything**, generated by drizzle-kit from Drizzle schemas and applied with `wrangler d1 migrations apply` (locally by `pnpm dev`, remotely by the deploy workflow). Better Auth's tables are mirrored in Drizzle (`auth-schema.ts`) with Better Auth's exact names and types; `test/auth-schema.test.ts` asks Better Auth itself whether anything is missing, and a self-check proves the test catches a dropped column.
- Better Auth keeps talking to D1 directly (as in the spike), not through the Drizzle adapter. Our code uses Drizzle (`createDb`).
- Better Auth IDs are ULIDs (`advanced.database.generateId`).
- Workspaces stay Better Auth's `organization` / `member` tables (not renamed) to avoid mapping bugs; our `workspace_id` columns reference `organization.id`.
- Business invariants that are cheap to enforce in SQL are CHECK constraints (reversals, positive amounts, status lists, date formats) on top of service validation.
- Helpers in `packages/shared`: `ulid()`, `formatINR()` (Indian grouping, `₹1,00,000`), `parseINR()`, `money()`; hand-written (no dependency), table-tested.
- `/api/health` reports the applied migration count; deploy smoke tests require ≥ 1.

## 2026-09-26: T03 auth and workspaces

- **Sign-in:** Google + passkeys (added from Settings after a first Google sign-in). **Email magic links are deferred to T11**, when an email service exists; until then there is no email-based login or recovery (a second passkey or Google covers it).
- **Invitations without email:** an owner invites an email address and gets a link (copy / share on WhatsApp). Only a user signed in with that exact email can see or accept it; links expire after 7 days; re-inviting replaces the old link. Bandmates need Google (the Google app must be **published**, or they must be added as test users) or a passkey.
- **One path for workspace changes:** Better Auth's `/auth/organization/*`, `/auth/admin/*` and OAuth client-admin endpoints are blocked at the router. Workspaces, members and invitations are written by `core/workspaces/service.ts` in one D1 batch with their audit entry. Better Auth still owns sign-in, sessions, passkeys and the OAuth flow for MCP.
- Every new user gets a personal workspace (Better Auth `user.create.after` hook) with all modules enabled; band workspaces also get every module.
- **Authorization:** `requireUser` (session) → `requireWorkspace({ role, module })`. Non-members get 404 (a workspace's existence isn't revealed); members lacking the role get 403; a disabled module gives 403. Owners can't remove the last owner; personal workspaces can't have members.
- T03 routes are plain Hono routes over services. T04 moves them onto the operation registry, which adds idempotency keys.
- Web app: small path router (no framework router), Better Auth browser client for Google/passkeys, email+password sign-in only on localhost for testing.

## 2026-09-26: T04 operation registry

- Operations are plain objects (`defineOperation`) registered by the core; modules list theirs in `defineModule({ operations })`. HTTP routes are generated (`/api/w/:workspaceId/...` or `/api/...`); MCP tools will be generated from the same list in T10.
- **Audit by the wrapper:** handlers write only through `ctx.commit(statements, change)`, which appends the audit entry and runs one D1 batch. Services never touch `audit_log` directly (the personal-workspace sign-up hook is the one system-level exception).
- **Idempotency:** the key is reserved before the handler runs (status 0 = in progress); a concurrent duplicate gets 409, a finished one gets the stored response replayed, a failed handler releases the key. Keys are per user, kept 24 h (cleanup job in T12).
- T03's workspace routes moved onto the registry (behaviour kept; deletes now return JSON).
- Name resolution never guesses: exact case-insensitive match on one record, otherwise candidates (409 `ambiguous`) or 404.
- Dates are formatted by hand (not `Intl`), because runtimes format differently ("12 Dec, 2026" vs "12 Dec 2026").
- Added `delete_gig` / `update_*` / `delete_*` operations beyond the brief's list, for correcting mistakes; deletes are soft and flagged `confirm` for MCP.

## 2026-09-26: T05 money rules

- **Who can do what:** members can record client payments and expenses (they often collect cash) and correct their own entries; owners manage the roster, lineups and payouts, and can correct anything. Members see a gig's fee side (fee, received, balance, status) and only their own lineup row; expenses, other shares, unallocated and net are owner-only.
- A musician becomes "me" for a member by linking the roster entry to their account (`user_id`, must be a workspace member).
- Corrections are reversing entries (payments and payouts). A reversal can't itself be reversed, and each entry can be reversed once (enforced in the service and by a unique index). Expenses aren't money owed, so a mistaken one is deleted (audited).
- Lineups are set as a whole. Anyone with payout history stays in the lineup (so the history stays visible), even if their payouts net to zero. Payouts require the musician to be in the lineup.
- Split rounding: leftover paise go to the first person; percentages over 100% are rejected; under 100% leaves the rest unallocated.
- Lineup order = order added (new rows get created_at + i ms), no schema change needed.
- A plain number for an amount means rupees; `*_paise` is the exact form.

## 2026-09-26: UI in parallel, mobile-first and polished

Decided by the owner: the UI must feel like a very good mobile app on a phone (main use) and not be shabby on an iPad or laptop. From now on every task ships with its screens. Order: U0 (design system + app shell + existing screens rebuilt), U1 (screens for what T04/T05 built), then T06 with the dashboard. Phone: large titles, bottom tab bar, sheets. Tablet/laptop (≥ 768 px): sidebar, wider two-column layouts. Dependencies added for this: `@lucide/svelte` (icons), `@fontsource-variable/inter` (self-hosted font, works offline later).

## 2026-09-27: "Collective" in the product, "Me" Home across collectives

Owner's vision: a collective works together in its own space; the owner's Home shows only what concerns them, across every collective.

- **Naming:** shared workspaces are called **collectives** everywhere a person reads (web app, MCP tool descriptions, Siri). Code, database and API keep `kind = "band"` so no live data is migrated; treat "band" in code as "collective" in copy.
- **Home = Me** (user-scoped, not tied to one workspace): my upcoming gigs from all my workspaces, what each collective still owes me (my shares minus payouts to me), what I earned this month, and, for collectives I own, payouts I still owe others. Built from musician rows linked to my account (`musicians.user_id`); it never exposes other people's amounts. Replaces the per-workspace dashboard planned for T06.
- **Collective space:** every member can manage gigs, payments, clients and venues; members see who plays each gig (names and roles, no amounts) and their own share; owners see all money. Lineup and payouts stay owner-only.
- **Linking:** when someone joins a collective they get linked to a roster entry (the owner's pick, or a new one), so their shares reach their Home. The owner should be on their own roster too.
- **Personal workspace** stays for solo/dep gigs; they appear on Home as well.

## 2026-09-27: Module hooks and user-scoped module reads

For the Me Home and roster linking, the module contract gains (1) read-only `scope: "user"` operations, which must limit themselves to the caller's workspaces with the module enabled, and (2) `hooks.memberJoined`, whose statements are committed in the same batch as the core membership write and audited under the module. Core still never imports a module. "Earned" counts only confirmed/completed gigs that have started.

## 2026-09-27: Collective settings for lineups and payouts

Owner's request: make lineup visibility and who can set lineups / record payouts configurable per collective, including "everyone". Stored as Gigs settings in `workspace_modules.settings_json` (no migration), changed by owners on the Collective page, audited. Defaults: members see who plays; only owners set lineups and record payouts. Anyone allowed to set lineups or record payouts also sees everyone's shares (you can't split or pay without them); expenses and net stay owners-only; roster edits and account links stay owners-only. Supersedes "lineup and payouts stay owner-only" in the earlier 2026-09-27 entry.

## 2026-09-28: Gig-centric, scale-ready design (approved)

Discussed at length with the owner, who approved it ("I'm trusting you with the design; if something goes wrong we can change it"). Workspaces go away; a gig (booking, with one or more events) is the unit of sharing, money and consistency; per-gig roles (manager/player) and visibility (players see only their share by default); "collective" becomes a tag with people-only autofill; address book as fill-in templates; duplicate warnings (only for people you've played with) instead of merging. For high volume, and because the owner wants to learn scale: Durable Objects with SQLite (one per gig, one per person, month index, a few pending shards), D1 for identity and tags only, a transactional outbox per gig delivered through one Cloudflare Queue with a dead letter queue (no hybrid path), flush and rebuild tools, monitoring and email alerts to a dedicated address. Prod starts empty (test data only); the owner confirms right before old data is dropped. Load test deferred. Details: `docs/design/gig-centric.md`; concepts: `docs/learn/scale.md`.

## 2026-09-28: Money on gig-centric gigs (R1 step 3)

Small choices made while building step 3, within the approved design: the gig's full money comes back with every gig response (one call for the gig screen), filtered by role and the gig's three visibility settings. Money writes (payments, payouts, expenses) don't bump the gig's `version`, so recording a payment never makes someone else's edit fail; lineup changes do. Someone who has been paid can't be removed from a gig until their payouts are reversed (money is never orphaned). When a gig hides the lineup from players, they see only themselves and the managers in its people list too. Each person's summary gains one row per gig (`my_gigs`: my share and paid; the gig's fee, received, expenses and shares only for managers) for Home and reports in step 4.

## 2026-09-28: Tags, autofill, pending people, duplicates (R1 step 5)

Choices within the approved design: the tag registry in D1 is shared by everyone, one tag per kind and normalised name (lowercase, single spaces), so grouping works across managers; tags can't be renamed yet (a rename would have to touch every gig's snapshot; add it with a background job if it's ever needed). Up to 10 custom tags per gig. Autofill and duplicate warnings use two new rows in each person's summaries: whether they could see the gig's lineup, and the account ids of the people they could see on it. People added by an email with no account go into D1 `pending_people`; a new module hook `userCreated` attaches them on sign-up, and loading Home retries anything left (sign-up never fails because of it). Duplicate warnings show only the other manager's name, the date and the venue, never the gig's title or client.

## 2026-09-28: Smooth app: cache on the device, then live updates

Owner's request ("I want a smooth app experience… something like Firebase"). Step one: reads use a stale-while-revalidate cache (`apps/web/src/core/query.svelte.ts`): a screen shows its last known data at once, from memory or from `localStorage` (per signed-in user, at most 60 entries), and refreshes in the background; writes put their result straight in. The signed-in user is kept on the device too, so the app opens without waiting for the server (a 401 on the background check signs out). Pull to refresh at the top of a page, and returning to the app, refresh what's on screen. Sign-out clears everything saved. Trade-off: the last-seen gigs and amounts stay on the phone until sign-out (it's the owner's own device; nothing else is stored). Step two, next: live updates over WebSockets from the person and gig Durable Objects (hibernating connections), which refresh the affected screens within about a second. Full offline editing stays later (stage mode).

## 2026-09-28: Gig page tabs, refunds on cancellation

Owner's feedback after using the app. The gig page gets three tabs (Details, Money, People) instead of one long page; each money list lives inside its own card (client payments; shares and payouts with "payments made"; expenses and net). Cancelling can refund part or all of an advance in the same step (`refund`/`refund_paise` on `set_gig_status`); refunds are payments of kind `refund` (negative, not reversible, unlike a correction). A cancelled gig's income is what was kept (paid minus refunded): its money view shows `kept`, and its net, summaries and reports use that. Reports include cancelled gigs when money moved. The lineup sheet can add people to the gig directly (email or name), since only people on the gig can be on a lineup.

## 2026-09-28: Workspaces retired (R1 step 7)

Owner's OK ("yes i'm okay with deleting the data"). Removed the workspace code (core workspaces, the old gigs module operations and services, collective settings, invitations, members, the old web pages and switcher) and dropped the old D1 tables in migration `0004_retire_workspaces` (children first, `defer_foreign_keys`). Better Auth's organization plugin is off; `session.activeOrganizationId` stays as an unused column (dropping a column means rebuilding the table, not worth the risk). The operation registry is now user-only: every write passes its Idempotency-Key to the object that owns the data, so the D1 `idempotency_keys`, `audit_log` and `confirm_tokens` tables went too; `api_tokens` and confirm tokens come back with T09/T10 designed for gigs. AGENTS.md rules 1–3, 8, 11, 12 and a new rule 16 describe the gig-centric model. The load test is dropped from the plan (owner, 2026-09-28).

## 2026-09-28: Alerts by Telegram, checked by the Worker's own timer

Owner: no alert email ("I don't want to get them on my email"); Telegram is fine ("if it crowds me with alerts I'm changing it"). A Worker cron (`*/15 * * * *`, one per Worker, within the free plan's limit) runs health checks: modules contribute them (`admin.checks`; gigs: updates stuck over 5 minutes, deliveries that failed every retry), core adds errors (over 2% of at least 20 calls in 15 minutes) and slowness (slowest 5% over 1.5 s) when the analytics token exists. State per check lives in D1 `alert_state`, written only on change; a failing check sends one message, a fixed one sends "fixed", one still failing is repeated at most once a day. Only production sends (switch in the admin panel). The bot token is a secret; the chat id is found from the owner's first message to the bot (`getUpdates`) and kept in `app_settings`. Dead-lettered summaries are consumed from the DLQ into D1 `dead_letters` for the alert and the admin retry tool. There's no external "app down" check yet (the Worker can't see itself down); Cloudflare's status page covers the platform.

## 2026-09-28: Backups to the owner's Google Drive

Owner: "Can we do google drive? I have 5tb in it" (instead of R2, which needs a card on file). The Worker itself makes the backup (nightly on its 15-minute timer, about 02:30 IST) and uploads it; nothing goes through GitHub. One gzip JSON file per night into "Assistant backups (<environment>)": D1 tables in use (sign-in secrets such as tokens and passwords blanked; sessions, verification, JWKS and OAuth tokens left out) plus each module's own data (gigs: every gig object's tables, found through the month registries). The newest 60 are kept. Access is the `drive.file` scope (only files the app made) through the existing Google sign-in client; the refresh token is encrypted with a key derived from BETTER_AUTH_SECRET and kept in `app_settings`. Restore (owners only, `?confirm=RESTORE`) inserts missing rows and restores gigs into empty objects only, never overwriting. A failed or overdue (26 h) backup raises the "Backup" alert. AGENTS.md's public-repo and stack lines now say Drive instead of R2.

## 2026-09-28: Address book in each person's own object

Design §2 lists an address book (clients, venues, people) used to fill in gigs. It lives in the person object (`contacts`, `contact_gigs`; person schema v7), not D1, so writes stay per person (rule 1). It fills itself from gigs the person **manages**: the gig's summary to its managers carries the client, venues and people, and the person object links them when it applies the summary (so it goes through the outbox → queue, rule 16; players' address books don't learn from gigs). Learning only fills blanks and never overwrites what the person typed; a contact the person removed isn't brought back by later gigs (adding it by hand does). Matching: people by account, then email, then name; clients and venues by name (case- and space-insensitive). Edits by the person are idempotent and audited inside the object. Gigs keep their own copy of details, so the address book never changes past gigs. Contacts are in the nightly backup (links are rebuilt from gigs). Gigs made before this learn on their next change, or at once with the admin tool "Rebuild summaries". Web: a "Contacts" tab and suggestions while typing a client, venue or person in the new-gig form (`core/ui/SuggestField`).

## 2026-09-28: Private calendar feed (T08)

One secret link per person (`/api/calendar/cal_<random>.ics`) that Apple and Google Calendar poll; Apple opens it with a webcal:// button. The link is looked up by SHA-256 hash in D1 `access_tokens` (the same table will hold the T09 API tokens) and also kept sealed, so the settings page can show it again (the owner wants few steps; a link that can't be shown again would mean re-adding it everywhere). Reset makes a new link and revokes the old; turning off revokes. Modules contribute events through a core hook (`calendar`); gigs reads the person's own object (events 90 days back onwards, cancelled ones kept and marked so calendars drop them, enquiries tentative). No money in the feed, since calendar services copy it. "Last used" is written at most once a day per link. Services get `ctx.sealer` (seal/unseal) instead of the secret itself. Reports (the rest of T08) already exist from R1 step 4.

## 2026-09-28: API tokens and Siri Shortcuts (T09)

Tokens (`ast_…`) live in D1 `access_tokens` next to calendar links: SHA-256 hash only (shown once; a retried create answers 409 rather than a second secret), up to 10 per person, scope read or read+write, revoked (never deleted), "last used" at most once a day. `requireCaller` accepts a session or a token, and only operation routes use it; operations marked `sessionOnly` (token and calendar management) and every non-operation route (admin, live updates) stay session-only, so a leaked token can't mint more tokens or reach admin. Token calls are audited as source `siri`. For Shortcuts, two thin reads: `get_brief` returns a sentence to speak (next gig, week, owed to me, to collect, to pay), built from Home and my gigs, and `pick` returns label → id dictionaries for "Choose from List". Every write shortcut shows an alert (Cancel) before calling. Recipes in `shortcuts/README.md`; nothing to install beyond the Shortcuts app.

## 2026-09-28: MCP server on the operation registry (T10)

`/mcp` replaces the T00 spike: stateless JSON-RPC over POST, tools generated from every operation that isn't `sessionOnly`, with JSON Schemas from the same Zod inputs (`z.toJSONSchema`, input side). OAuth is Better Auth's provider (as in the spike): JWT access tokens for the `/mcp` audience verified in-process. Two-step writes (rule 9) without server state: the preview's `confirm_token` is sealed (AES-GCM, key from BETTER_AUTH_SECRET) over {person, tool, hash of the exact arguments, expiry 10 min}; the confirming call must match, and its idempotency key is derived from the token so retries are harmless. Other writes use an optional `request_id` as the idempotency key. Data in results is fenced (`<data>` plus a note) and the server instructions say text from data is never instructions. Settings has an "AI assistants" card with the address and steps for Claude and ChatGPT. Connecting is the owner's step (their accounts).

## 2026-09-28: Notifications by Web Push, no email (T11)

The owner doesn't want email, so notifications are in-app ("New for you" on Home) and Web Push to devices the person turns on (Settings → Notifications; on iPhone, from the Home Screen app, iOS 16.4+). Core owns a per-person `InboxObject` (a new Durable Object class, wrangler migration v2) and `notify()`, which modules call; nothing in core knows about gigs. Gigs notifies from the person object when it applies a summary, by comparing old and new rows: added to a gig, confirmed, event time or venue changed (future events), cancelled, paid more. It skips changes the person made themselves (summaries now carry `changed_by`, the last audit actor). This runs in the queue consumer, never in the request, and is best effort. Push uses VAPID and encrypted payloads (RFC 8291) with WebCrypto only, no new dependency; the Worker makes its VAPID key pair on first use and keeps it sealed in `app_settings`, so the owner has nothing to set up. Endpoints are limited to known push services (the Worker sends requests there). The service worker (`/sw.js`) only shows notifications and opens the linked page; it caches nothing. Magic-link email sign-in (was in T11) is dropped with email.

## 2026-09-28: Review fixes (address book, calendar, Siri)

From Codex's reviews of #25–#27:

- **Address book:**
  - search uses an indexed word table (`contact_words`; every search word must be the start of a contact's word, phone numbers by digits) instead of `LIKE` scans (rule 12);
  - a renamed contact keeps its old name as an alias (`contact_aliases`), so gigs still using the old name link to it rather than recreating it;
  - contacts learned from gigs are audited with source `system`;
  - a picked person's phone goes into the gig.
- **Calendar:**
  - "turn off" stores its Idempotency-Key in `user_audit.request_key` (migration `0007`), so a late repeat can't revoke a newer link;
  - audits record the previous and new link ids;
  - the settings copy now says calendar apps keep old gigs and the old subscription should be removed (a revoked link returns 404; calendar apps don't delete what they have).
  - Kept: calendar links and tokens stay in D1 `access_tokens`, not the person object. Looking up a link needs a global index by hash, and the writes are rare (on/off/reset, and "last used" at most daily), so this isn't a per-action shared write.
- **Siri:**
  - the brief leaves out cancelled gigs in the query, so they don't use up the limit;
  - it counts gigs, not events;
  - pick lists distinct gigs from my gig rows.

## 2026-09-29: Handoff enforced by CI

Owner: "How do we make sure that you remember to keep the handoff updated without me reminding you?" Agents keep no memory between sessions, and the written rule alone slipped once (STATUS still said #27 was waiting after it merged). A separate workflow, `handoff.yml` (pull_request only, no secrets, read-only, pinned checkout; the PR description is passed as an env value, never inlined), fails a PR that changes `apps/`, `packages/`, `scripts/` or `shortcuts/` without changing `tasks/STATUS.md`. A line containing only `[skip-status]` in the description passes with a visible warning; mentions inside text, including the PR template's explanation, don't count (Codex review). It runs on description edits too, and it's a separate workflow so edits don't re-run the full test suite. A PR template holds the handoff checklist. It works for any agent (Claude, Codex, others) because it lives in GitHub, not in an agent. Limit: it proves STATUS changed, not that it's right.

## 2026-09-29: The app moves to gigspree.in

The owner bought `gigspree.in`. Prod is `https://gigspree.in` (`www.gigspree.in` moves to it), dev is `https://dev.gigspree.in`; `BASE_URL` follows, so sign-in, passkeys, OAuth for assistants, calendar and Drive links all use the domain. Worker **custom domains** (`routes` with `custom_domain` in `wrangler.jsonc`) create the DNS records and certificates on deploy, so the owner only adds the domain to Cloudflare (free plan, nameservers at the registrar) and adds the new Google redirect URIs. The old `*.workers.dev` addresses stay on (`workers_dev: true`) so existing calendar subscriptions and shortcuts keep working; pages there, and `www`, are sent to the domain by the web app (`apps/web/src/core/domain.ts`), since page requests are served as static files without the Worker. Everyone signs in again once and re-adds passkeys (they're bound to a domain). The deploy smoke test waits up to ~6 minutes for a new certificate. The app keeps its name "Assistant" until the owner decides otherwise.

On hold (same day): the owner asked to keep shipping to the workers.dev addresses until gigspree.in is fully set up, so the code and config part of the move (`wrangler.jsonc` routes and `BASE_URL`, `deploy.yml` `APP_URL`, `apps/web/src/core/domain.ts`, the Shortcuts URLs) was taken back out; restore it from commit `152b922` when the owner has done the DNS cleanup and Google redirect URIs (docs/setup.md → Domain gigspree.in). Cloudflare reports the zone active (2026-09-29).

## 2026-09-29: Calendar view for gigs

Owner: a calendar view as a UI perk, with the list staying the default. The Gigs page has a List / Calendar switch; the choice is kept in the browser (`localStorage`, per device), because it's a display preference, not data. The calendar is a month grid in India time with weeks starting on Sunday (owner: "make it like iPhone calendar"). It uses the existing `GET /api/me/gigs` with `from`/`to` for the month (pages of 100 until done), so no backend change. As on the iPhone: red month name and today, a day is always picked (today, or the 1st of another month) with its gigs listed below, a grey dot on days with gigs; wide screens look like the iPad month view (gig titles with status-coloured dots). "Add a gig on <day>" for future days; swipe sideways to change month. The picked day is kept while moving around the app, not across a reload.

## 2026-09-29: Lists and notes on gigs

Owner: "add collaborative features like we discussed before. Like live notes and reorderable setlist. Maybe don't call it a setlist and call it a list so it's more generic." Built from the design doc §11, in each gig's own object (migration 6: `lists`, `list_items`, `notes`; soft delete; indexed by list and position, and by time).

- **Lists**, not setlists: any ordered list, for the whole gig or one event, optionally with tick boxes (who ticked is shown). Reorder by dragging the handle (pointer events, so touch and mouse), arrow keys on the handle, or Up/Down in the item sheet. Positions are numbers with room between them, so a move writes one row; a list is renumbered only when a gap runs out. A new list can start from pasted lines ("Song - G - 4 min" splits into text and detail).
- **Notes** are posts, not one shared document: each has an author, so two people typing at once never overwrite each other (a shared document would need merge logic). Authors edit their own; authors and managers remove.
- **Who:** everyone on the gig sees both. Players may change them unless a manager turns off the new setting `players_edit_lists` (default on, as the design table said). Author names show on notes and ticks even to players who can't see the lineup: they're working together on the gig.
- **Live:** no new machinery. Each write goes through the gig's outbox like any change, so everyone's open screen refreshes within seconds. Because refreshes are now frequent, sheets fill their fields once per opening (`untrack`), so a refresh never wipes what someone is typing (this fixed the gig editor, event and payment sheets too).
- **API field** `shared_notes` (the gig already had a `notes` text field). The writes don't bump the gig's `version`, so list edits never block gig edits.
- **Assistants:** the ten operations are MCP tools like everything else; removals need confirmation. Only session-only operations stay off MCP (tokens, calendar link, push devices), plus the admin panel.
- Not yet: offline on stage (the PWA keeping lists of upcoming gigs), linking items to a future song library.

## 2026-09-29: Guest lists, shared with the venue

Owner: "for each gig we can have a guest list and every person can add their guests. We can assign a total limit or a per person limit … create a shareable link … and share it with the venue. If you think other features would be good to have please feel free to add."

- **Who:** everyone on the gig adds their own guests (name, plus-ones, note); players see only their own guests and the totals; managers see everyone's (grouped by whose guest), add for anyone, and set limits. Heads = guest + plus-ones.
- **Limits:** total and per person, in heads; checked in the gig's object, so they hold when two people add at once. Managers are bound by them too (they can raise them).
- **Closing:** an optional closing time (one tap: "when the gig starts"); after it, and once the gig is played or cancelled, only managers can change the list.
- **Venue link:** a secret link opened without signing in (`/guests/gl_<gig id>_<secret>`). The token carries the gig id, so the gig's own object checks it (hash only, plus the token sealed so managers can copy it again); no D1 lookup. The venue sees names, plus-ones, notes and whose guest; no money, phones or other gig details; `noindex`, no referrer. Door check-in (tick arrivals) is on by default and can be switched off; a new link makes the old one stop working. The page searches, filters "not arrived yet", refreshes itself every 20 s, and prints cleanly (tick boxes on paper).
- **Shorthand** (owner, same day): "Name +2" typed or pasted sets plus-ones; pasting several lines adds them all.
- **Extras added:** copy the list as text (WhatsApp/email), arrived counts for managers, print view.
- **Assistants:** can add, change and remove guests and set limits (removal needs confirmation); making, resetting or turning off the venue link is app-only, like other secret links (calendar, tokens).
- **Core:** a new generic "shared link" hook for modules (`sharedLinks` with a token prefix; core routes `GET /api/shared/:token`, `POST /api/shared/:token/:action` with an Idempotency-Key). Audit source `link` for changes made through one.
- Also: gig screens fill in newer parts (lists, notes, guest list) when showing a copy saved before an update, so an old cached gig can't crash a tab.

## 2026-09-29: Together page, and gig types in Settings

Owner: "the ui is a little chaotic. Can we separate the collaborative features from the gig details?" and "The gig type just make them public or private. The user can add/edit gig types in their settings."

- **Together page:** the gig page is back to Details/Events · Money · People. A "Together" card above the tabs has one row each for Guest list, Lists and Notes, with where things stand ("4 of 6 · venue link on", list names, "3 notes · latest from Anita, 2 h ago"). Each opens `/gigs/:id/guests|lists|notes`, a page of its own with a switch between the three and a back link to the gig. Same gig data and cache as the gig page.
- **Gig types:** read as "the default types are Public and Private; each person edits their own list". Stored in the person's own object (migration 9: `gig_types`, and a `_meta` marker so an emptied list stays empty). Settings → Gig types: add, rename, move up, remove, reset to Public and Private; each change saves at once. The gig editor offers my types, plus the gig's own type if it's no longer on my list. Gigs keep the type's name, so editing the list never changes gigs. Operations `get_gig_types`, `set_gig_types` (REST and AI tools). The old fixed list (Wedding, Sangeet, …) is gone; gigs that have those keep them.
- Settings takes module sections through a snippet from `App.svelte`, so core Settings still imports no module code.

## 2026-09-29: Offline first, like Firebase (docs/design/offline.md)

Owner: "Let's do what we already can. Like the offline sync … to make it like firebase." (On-device AI and transcription: later.) PWA, no new dependencies, server stays the source of truth. Two stages, shipped separately.

- **Stage 1 (reading offline):** the service worker now also keeps the app's own files on the device. It's built by a small Vite plugin that lists the build's files and names the cache by their hash. Pages come from the network if it answers within 3.5 s, else from the saved copy; hashed files come from the saved copy; API calls are never touched. The read cache (localStorage, per user) grows to 200 entries and halves itself if the device says it's full. Saved ahead in the background when online (sign-in, opening the app, reconnecting; at most every 10 minutes):
  - Home, the upcoming list, this and next month's calendar, the address book, my gig types;
  - every gig from 2 days ago to 60 days ahead (up to 40), with their guests, lists and notes.
    Screens with nothing saved say "Not saved on this device yet" instead of loading forever; an "Offline" bar shows while disconnected; live updates stop retrying offline and reconnect when back.
- localStorage over IndexedDB for now: it's synchronous, so screens still open instantly with no extra loading step, and ~40 gigs fit easily. Revisit if the data outgrows it.
- **Stage 2 (changing offline):** notes, lists and items (tick, move, add, remove), guests and arrivals, and recording payments, payouts and expenses work offline.
  - **Outbox:** each goes through a per-user outbox kept on the device (`core/outbox.svelte.ts`), sent in order with its own Idempotency-Key, so a resend can't apply twice.
  - **Shown at once, Firebase style:** screens show the server's copy with the waiting changes laid over it (appliers in `modules/gigs/offline-changes.ts`). The server's answer replaces the copy; a refused change drops off the screen.
  - **Ids made on the phone:** new notes, lists, items and guests get their ULID on the device. The server accepts an optional `id`, and a taken id returns 409. So something added offline can be changed again before it syncs.
  - **Money** isn't laid over the totals: the Money tab lists "Waiting to sync" entries, and totals change only when the server confirms.
  - **Online:** a change waits up to 10 s for the server. A refusal then shows as a toast, as before; a refusal after reconnecting goes to "Couldn't sync" with the reason and a Dismiss.
  - **Markers:** "waiting to sync" marks and the Syncing bar appear only offline or after 1.5 s (no flicker).
  - **Sign-out:** asks first if changes haven't synced.
  - **Save ahead again** 5 s after a live update or a sync, so new gigs are saved too.
  - **Still online-only** (they depend on the gig's version or server rules): gig details, events, lineup, people, status, reversals, removing expenses, guest limits and the venue link, making gigs.

## Open

None.

## 2026-09-29: Offline first is a standing rule, checked by a test

Owner: "Close the gap" (another agent must know the app is offline first). Added rule 17 to `AGENTS.md`: at-gig changes go through the outbox with an applier; every other write is marked `online-only` with a reason. `apps/web/test/offline-rule.test.ts` checks it, so the web app gets `vitest` (already in the catalog, no new package) and a `test` script. A guide for adding writes is in `docs/design/offline.md`.

## 2026-09-29: iPhone app with Capacitor, delivered through TestFlight

Owner bought the Apple Developer Program ("You start") after comparing Capacitor, React Native + Expo and SwiftUI in chat. Chosen: **Capacitor** (the web app in a native shell, native Swift for Siri, widgets, push, speech and on-device AI), because it reuses every screen, keeps one UI to maintain, and nothing Apple offers is out of reach. Details: `docs/design/ios-app.md`.

- New dependencies: `@capacitor/core`, `@capacitor/ios`, `@capacitor/cli` (8.5.2, in the catalog), and `@types/node`/`typescript` for type-checking the new `apps/ios` package. No new server dependencies.
- The app **shows the live site** (`server.url`) rather than bundled files: same origin, so cookies, passkeys, WebSockets and the service worker (with `WKAppBoundDomains`) work unchanged, and screen changes need no new build.
- **Sign-in in the app is by passkey** (Google blocks its sign-in in app web views). The Worker serves `/.well-known/apple-app-site-association` when `APPLE_TEAM_ID` is set. Google inside the app waits for the owner's OK (security change).
- **Delivery:** GitHub's Mac runners (free, public repo). PRs get simulator screenshots with fake data; `main` archives, signs with the App Store Connect API key and uploads to TestFlight, internal testing only.

## 2026-09-30: The app is called Gigspree

Owner: "let's call it gig spree from now onwards." Everything people see says **Gigspree** (one word, like the domain `gigspree.in`): web app title and Home Screen name, the iPhone app, the sign-in and connect pages, passkey name, MCP server title and instructions, calendar feed name, alerts and notifications, the venue guest page. New "G" icon (web and iPhone). Unchanged on purpose: the repo, packages, Worker names and bundle ID (`in.gigspree.assistant`, can't change), and the Google Drive backup folder name ("Assistant backups"), so nightly backups and their clean-up stay in one folder.

## 2026-09-30: The Gigspree logo

Owner's hand-drawn "gs" (script g and s), in the "leaning, tight" layout they picked (g tilted 12° right, s tilted 16° left, smaller and tucked in), in the app's colours: indigo g and amber s. Where it goes:

- **Transparent** (in the app and the browser tab): `public/logo-light.png` (indigo #4f46e5 g, amber #f59e0b s) and `public/logo-dark.png` (light indigo #a5b4fc, amber #fbbf24), picked by the `--logo` theme token; `icon.svg` holds both and switches with the colour scheme.
- **Solid** (Home Screen and iPhone app icons, which can't be transparent): the indigo gradient with a white g and amber s (`apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, iOS `AppIcon-512@2x.png`), plus an iOS dark-mode icon (`AppIcon-dark.png`, transparent).
  The manifest now lists only the solid PNGs. The service worker's version also hashes the public files, so new icons reach phones that saved the old ones.

## 2026-09-30: Music module: my songs, chord charts, stage mode, setlists

Owner: "Do these" (the music library after the two quick fixes). New module `music` (`docs/design/music.md`), no new dependencies.

- **Songs are personal for now**: one `LibraryObject` per person (`library:<user id>`), so no shared write place and nothing to authorise per gig. Band songbooks come later.
- **Charts are ChordPro text**, parsed and transposed in `packages/shared` (pure functions, tested); pasted "chords above the lyrics" converts with one tap. Transpose is a per-device view setting, not stored on the server.
- **Setlists are gig lists**: list items get an optional `song_id` (booking object migration 8), so setlists keep the lists' ordering, live updates and offline changes. The gigs module stores only the id; it never reads the music module.
- **Navigation**: Songs becomes a main tab; on phones Settings moves to the avatar so the tab bar keeps five places.
- **Offline**: the whole library is saved ahead for reading; song writes are online-only for now.

## 2026-09-30: A calmer gig page

Owner found the gig page cluttered. The page now leads with one summary card (when, where, client, money, one next step), shows Guests/Lists/Notes as tiles, folds each event's lineup to one line, and moves rare or destructive actions (cancel, delete, status changes, removing an event) into a More menu or the event editor. New shared piece: `ActionSheet` (core/ui) for "More" menus on any page.

## 2026-09-30: Cancelled gigs can be reopened

Owner: "we should be able to uncancel". `reopen` returns a cancelled gig to its earlier status (stored on the gig as `cancelled_from`). A refund recorded on cancelling is kept, since refunds are money that moved and can't be reversed; the manager records a new payment if needed. Audited like every status change.

## 2026-10-01: gigspree.in goes live

The owner finished the domain set-up (DNS clean, deploy token can manage `gigspree.in`, Google origins and redirect URIs). The move from 2026-09-29 is restored as decided then, and the iPhone app's server is now `https://gigspree.in` (dev builds `https://dev.gigspree.in`).

## 2026-10-02: Rehearsals belong to their gig; a rehearsal of its own is optional

Owner: rehearsals are almost always for a gig, so a rehearsal is an event of the gig (`kind` show/rehearsal) and reaches everyone on it through the existing summaries (Home, lists, calendar feed, notifications, offline). A rehearsal not for any gig is a gig of kind `rehearsal` (no client or fee). People answer Going / Can't per rehearsal (stored in the gig's object, no version bump). Rehearsals have no lineup or shares, don't move a gig's date in reports and aren't in duplicate warnings. Chosen over a separate rehearsal object linked to a gig, which would need cross-object writes to show on the gig. Details: docs/design/rehearsals.md.

## 2026-10-02: The gig page shows only what a gig has; one Add button adds the rest

Owner: empty sections (no notes, no guests) were still on screen. Sections and tiles now appear only once they have something; a single Add (+) button in the gig's header lists everything that can be added (filtered by role and gig kind). Empty states stay on the pages behind the tiles (Guests, Lists, Notes), where they explain what each is for.

## 2026-10-03: Gig history in plain words, for managers

Owner wants "who changed what". Every write is already in the gig's own audit log (rule 11), so no new storage: the gig object turns its log into sentences with before → after (`modules/gigs/history.ts`), using the names of people, events, lists and guests even after they're removed. Managers only, because it includes money; `get_gig_history` pages with `before`. A history for players without money, and for per-person data (address book, songs), can come later.

## 2026-10-03: Date options (holds) on enquiries

Owner: clients ask to soft-block two or three dates. A date option is a show flagged `hold` on an enquiry; everyone on the gig sees it as a hold (Home, list, calendar, feed), and confirming asks which date(s) the client picked, keeping those and releasing the rest. No lineup on holds, so options never add up as money. Chosen over a separate "hold" object: holds are the gig's own possible dates and need nothing new beyond a flag. Details: docs/design/holds.md.

## 2026-10-03: Guests arrive in parts (arrival count per guest)

Owner: a "Rahul +2" group doesn't always arrive together. Each guest keeps how many of the group are in (`arrived_count`, 0 to 1 + plus-ones) instead of a yes/no; `arrived` stays as "the whole group is in" for older clients and the door link. Groups get a − / + counter at the gig and on the venue's door page; singles keep the tick. Arrival time stays the first arrival.

## 2026-10-03: Breaks in lists, not setlists

The owner asked for breaks in setlists (10 or 15 minutes, sometimes two), and for it to stay generic because lists aren't only setlists. A list item now has a kind: `item` or `break`. A break is a divider with a name ("Break" by default; "Interval", "Set 2", "Cables" all work) and an optional length in minutes. Breaks are never numbered or ticked, and the list's count says "12 items · 2 breaks". Stage mode shows a break between the songs it sits between. Reason: one divider covers intervals in a setlist, pauses in a run of show and headings in a packing list, so no list type is needed. Booking migration 13 (`list_items.kind`, `minutes`). Works offline like other item changes.

## 2026-10-03: Page tabs are tabs, not a pill switch

The owner found it hard to tell which tab the content below belonged to. The pill switch (`Segmented`) looks like a filter and scrolls away. Sections that own the content under them (a gig's Details · Money · People; Guest list · Lists · Notes) now use `Tabs`: an underline on the open tab, and a bar that stays pinned under the top bar while you scroll. `Segmented` stays for choices and filters inside a page. Reason: it matches the iOS and Android tab patterns people already know, and the open tab is always on screen.

## 2026-10-09: Gigspree becomes a universal, chat-centric assistant

Approved design: `docs/design/universal.md`. The owner wants one assistant for everything (gigs, expenses, reminders, family notes), with workflows built by chat, not coded. The app becomes building blocks: spaces, collections with typed fields, links, formulas and rollups, checks, status flows, automations, permissions and per-row visibility, views, a screen builder from components, and sharing (cards, views, forms, join links). Full users (the owner first) get spaces and the assistant; collaborators get only what's shared with them, free and without AI. Deep features are built-in apps in code (Songbook first, from the music module). Gigs becomes a template built from the blocks; the gig code is replaced in place (nobody uses the app yet, so no data moves). Supersedes the 2026-09-28 "collective is a tag, no workspaces" decision for new code, and the rule against an in-app assistant.

Storage: a Durable Object per space (SQLite: values by field id plus a typed index table; links both ways; change log), per chat and per person; Vectorize for search by meaning. Chosen over a wide-column store (Cassandra) because rules need transactions across a record, its links and totals, and reports need ad-hoc queries.

AI: Cloudflare only, on the **Free plan** (it can never bill); paid AI only from prepaid AI Gateway credit with spend limits and auto top-up off; owner's cap ₹2,000 a month. A model router in our code with three levels: everyday GLM 4.7 Flash (free allowance), setups Kimi K2.6, backup Claude Sonnet 5.5; on supported iPhones, Apple's on-device model first. No pattern-based parsing of messages (owner); the line between everyday and setup is the tools each level has, plus a handover tool. A model test (fam jam sign-ups, the gig guest list, everyday Hinglish) picks the models. English and Hinglish. Connectors (MCP-based, read-only by default). iPhone widgets, App Intents and on-device AI after core and sharing. Offline-first for every collection.

## 2026-10-10: The assistant's router, as built (P2-1c, first part)

Following design §10. Choices made while building it:

- **The router runs in the Worker request**, not inside the chat object: it needs the operation registry (the assistant's tools are the same operations as REST and MCP) and the person's context. The chat object (`ChatObject`, one per person, `chat:<user id>`) only keeps messages, confirm cards and the "setup in progress" flag; the budget object (`BudgetObject`, `budget:global`) keeps the cap. Both are new SQLite Durable Object classes (wrangler migration `v5`).
- **Levels by tools, not by reading messages:** level 1 gets only everyday tools plus `hand_over`; setups need level 2 (`create_collection`, `add_field`, views…, plus `hand_back`). Two failed tool checks move up a level. Without prepaid credit level 2 is off and the assistant says how to do it by tapping.
- **Confirm cards** for anything with `confirm` or `confirmWhen` (money, deletes) and every setup tool; a card runs exactly the arguments it showed, once (its own idempotency key), within 30 minutes.
- **Billing routes:** free = the auto-created `default` gateway (Standard billing); paid = `AI_PAID_GATEWAY` (Unified billing), empty until the owner loads credit (docs/setup.md). The cap (`AI_MONTHLY_CAP_INR`, ₹2,000) and per-person limit are enforced by reserving each paid call's maximum cost first, refusing past cap − 10%; stale reservations count as spent. Free-route neurons are counted per day.
- **Level 3 (Claude Sonnet 5.5) stays off for now:** it will be called through AI Gateway with the official Anthropic SDK once credit exists; adding that dependency gets its own decision then.
- **Tests and local dev never call Workers AI:** `remoteBindings: false` in the test pool and the Vite plugin, and a scripted test model (`fake-model.ts`, `AI_FAKE=1`) that answers fixed test sentences. The app itself never reads messages with patterns (owner's rule).
- **Not yet:** streaming replies (answers arrive whole, with a typing indicator), the model test against real models (needs the paid route for levels 2–3; the free level can be tried on dev), Hinglish and handover quality measurement.

## 2026-10-10: Revoke CI's own development certificates before each TestFlight build

Each GitHub Mac runner is fresh, so automatic signing makes a new Apple Development certificate every build, and Apple stops at its limit (uploads failed until the owner revoked 10). Chosen fix: with the App Store Connect key the job already has (`scripts/apple-dev-certs.mjs`), note the Development certificates before archiving and, after the upload, revoke only certificates that are new and named "Created via API", so each build removes the one it made and nothing another tool made earlier (updated 2026-10-10 after a Codex review). No new secrets, Distribution certificates and anyone's Xcode certificates are untouched, and a failure only skips the cleanup. Rejected: storing a signing certificate as a secret (more secrets and owner steps); archiving unsigned (would lose the passkey entitlement).

## 2026-10-10: Sharing cards (stage 2a), as built

Following design §11. Choices made while building it:

- **The share lives in the space's object** (migration index 3: `shares`, `share_people`), which checks every open and edit; anything not shared is 404. The join link carries its space id (`shr_<space id>_<secret>`), so a join goes straight to that object; only the link's hash is stored, so the link is shown once and "New link" replaces it (people who joined stay). D1 gets one small table, `shared_with` (person → share → space, written on join and leave), for the "Shared with me" list.
- **Why D1 for `shared_with`:** it is the same kind of index as `space_members` (who is in what), which AGENTS rule 1 keeps in D1 with the space list and share hashes. It is written only on join, leave and removal, never per action, so it isn't a per-action hot spot; reads are one indexed lookup per person.
- **A repeated create or reset gives the same link:** with an idempotency key, the link's secret is derived from the key and the person (HMAC with a key from `BETTER_AUTH_SECRET`), so a retry hashes to what the space stored, and nothing is reset. Without a key it's random.
- **Money stays private:** money fields start hidden, also in each linked part the owner includes; MCP asks to confirm collaborators' writes that touch money. Cards no longer shared leave the device on the next save-ahead, and a card the server says isn't shared is dropped from the device.
- **The token is after `#`** in the link (`/join#…`), so it never reaches server logs; sign-in keeps the `#` through the redirect.
- **What collaborators see:** the card's fields minus hidden ones, and sections for the parts included (a link field of the record, or a collection linking to it). Link fields themselves are never shown (they would name records outside the share). Money fields start hidden in the share sheet.
- **Edit access** changes shared fields and adds records to sections that link to the card (a guest, a song); never link fields or hidden fields.
- **Making or resetting a link is app-only** (not MCP or the in-app assistant): a link is a key to the owner's data. Revoking and removing people are MCP tools with confirmation.
- **Online only for now:** collaborators' edits go straight to the owner's space (marked `online-only`); shared cards are saved ahead so they open offline. Comments, views and forms, row rules and personal answers come in 2b/2c.

## 2026-10-10: Sharing views and forms, and link-only access (stage 2b)

- A share is now a card, a **view** (a saved view's records, live; edits only reach records the view shows) or a **form** (people add records to a collection and see only the ones they made). Same table, same hash-only link, same checks in the space's object (migration 4: `kind`, `target_id`, `public`).
- **Link-only** (`public`) is for views and forms only, never cards: views are read-only that way, forms take answers. Link-only pages live at `/s#…` and send the token in the request body. Each link-only form takes at most 500 answers a day (`share_counts`), so a leaked link can't flood a space; turning the share off stops it at once.
- Answers through a link-only form have no person attached (the audit says "web" with no user); signed-in form answers are by that person and they can see (and, with edit access, fix) only their own.

## 2026-10-10: Personal answers are their own table

Design §11 "personal answers: fields each person fills in for themselves on shared rows, private to them and the owner". A field marked `personal` keeps no value on the record; each person's answer is a row in `answers (record_id, field_id, user_id)` in the space's object. Reason: one record, many answers (the fam jam's "Going?"), and the record's own values, index and change log stay as they are. Each person sees their own answer as the field's value; the space's people also see everyone's; collaborators never see others'. Answering doesn't need edit access (it changes nothing shared). Not yet: filtering, sorting and totals on answers (they come with formulas and rollups, stage 5); switching an existing field to or from personal once it has values (make a new field).

## 2026-10-10: Motion

The owner found the app bland. Motion lives in the shared UI pieces and theme tokens, not per screen: tokens `--ease`, `--ease-spring`, `--dur-fast`/`--dur`/`--dur-slow`, `--stagger` and global keyframes `rise-in`, `fade-in`, `pop-in` in `theme.css`; Svelte's own `svelte/transition` and `svelte/animate` for things that leave (toasts) or arrive in a live list (chat). No animation library. Rules: short (≤ 0.45 s), entrances only (nothing blocks a tap), `backwards` fill so nothing keeps a transform afterwards, never a transform on a page wrapper (it would move position: fixed bars), and `prefers-reduced-motion` turns it all off.

## 2026-10-10: Chat first

The owner found the app still felt like the old gig app. Approved (after a clickable mockup): the chat is the whole app, with live cards, memory, workflows shown as a diagram and in plain words (drawn from the saved definition so the text can't drift from what runs), setup proposals as cards, people pulled in through cards, and group chats. Design: `docs/design/chat-first.md`; it replaces the chat's layout and screens in universal.md §10 (the rest of §10, router, tools, confirmation and budgets, still holds) and §14 (build order). Everything keeps a path that works without the assistant (lists in the menu, + in the message box, records as full-screen cards). Also decided: the old screens are removed at once in step 1, not kept behind links ("I want to see the app as is from scratch"); collaborators have no assistant unless the owner switches it on per person; in group chats only people with assistant access can ask it, and the owner's own questions come from the owner's allowance. The look follows the mockup: a colour per kind of card instead of the single indigo.

## 2026-10-10: Several chats and memory live with the person's main chat

Each chat is its own chat object (`chat:<user>:<chat id>`, rule 1: an object per chat). The person's first chat (`main`, `chat:<user>`) also keeps the list of their chats and what the assistant remembers, so a send reads one extra object, never a shared one. Memory is facts and preferences the person asked to keep (or corrections they made); the model decides when to call `remember`, nothing parses messages for it. Remembered text goes into the instructions marked as the person's data, never as instructions. Up to 200 chats and 200 memories per person. A chat names itself from its first message and tells the list through its outbox (an alarm updates the main chat; a failure there can't affect the send). Deleting a chat is soft (it leaves the list; its messages stay); deleting a chat, remembering and forgetting are idempotent by key and audited; `forget_memory` needs confirmation from outside assistants (rule 9).

## 2026-10-10: Live updates for everything, one live object per person

The owner wants collaborated and pinned cards to update the moment someone changes them. `/api/live` now goes to a core **LiveObject** per person (`live:<user>`, Durable Object, wrangler migration v6) instead of the gigs module's person object. A space's every write (the one `write()` helper) leaves its outbox note in the same transaction; an alarm ~0.5 s later pings the live object of every member and everyone in one of its shares, then clears the note (retries with back-off if a ping fails). Pings carry no data (`{type: "space_changed", space_id, seq}`), so the app refetches what it's allowed to see; repeats are harmless. The gigs person object pings the same live object for `gig_changed`. No queue: a ping changes nothing in the receiver.

## 2026-10-10: People I know, and sharing with them without a link

To bring people in from the chat, the owner needs to name them. "People I know" are everyone in one of my spaces or in something I shared (each space object lists its own; the service merges them across my spaces, so no shared list is written). Sharing with them makes a normal share whose link nobody holds and adds them to it directly (the same `share_people` rows and D1 `shared_with` index a join makes), so everything else (what they see, live pings, leaving, removing) works unchanged. Names resolve exactly or by a unique first name; anything else returns candidates or the list of people I know, never a guess. Strangers still join by a link from the app, which the assistant never hands out. Sharing from the chat hides money fields unless the owner says otherwise, and always asks for a tap (MCP: confirm token).

## 2026-10-10: Questions are shares

"Ask Rahul and Priya if they're free" is a question card. A question lives in the asker's space (its own `questions` and `question_answers` tables) and reaches people through a share of a new kind, `question`, with the people asked added directly (they must be people the asker knows). Reusing shares means "Shared with you", leaving, removing, live pings and the 404-for-everyone-else check work unchanged; a question share reaches no records. Each person has one answer (one of the choices, matched without case, or a short text) and can change it until the asker closes the question. Only the asker sees everyone's answers. Asking needs a tap (it reaches other people); answering is online-only. The + menu can ask too, so this works without the assistant.

## 2026-10-10: Who may use the assistant

The owner decided collaborators have no assistant unless the owner switches it on per person (it costs the owner). Owners (`ADMIN_EMAILS`) and admins always have it; anyone else needs a row in D1 `assistant_access`, which owners and admins set for people they know (Settings). Until any owner or admin exists, everyone keeps it, so a missing secret can't lock the owner out. Only asking (send, confirm) is gated; lists, sharing, questions and outside assistants over MCP (the person's own AI, no cost to the owner) work for everyone.

## 2026-10-10: Workflows run in the space, after the write

Workflows (universal.md "Automation", chat-first step 5) are saved definitions in the space's own object, never code: when (a record added, a record or one field changed, a date near), check (the views' filter language), wait, then (tell people, set a field, add a record). A record write only queues a job, in the same transaction; the space's alarm (the same one that sends live pings) runs due jobs afterwards, re-checks the record, and does every step in one transaction, so a failing step changes nothing and is noted in the history. Steps that write records are ordinary writes and can start other workflows, but chains stop at three steps. Telling someone goes to their inbox object after the run is saved (best effort). What people read, the plain words and the diagram, is made from the saved definition. Anything an assistant makes is saved off until the person turns it on. Reminders work through a built-in workflow on the starter Reminders list (made once per personal space).

## 2026-10-10: Rules are checked inside the write

Checks, uniqueness and status flows (universal.md §2) are saved rules on a collection, never code, and the space object checks them in the same transaction as every record write (people, collaborators, forms, workflows alike), after values and links are saved, so a broken rule leaves nothing behind. Uniqueness answers 409 with the record that holds the place, so the app can offer to replace it (the pick board, step 6). A rule that existing records already break is refused when it's added, so a saved rule always holds. Status flows constrain changes only; new records may start at any value.

## 2026-10-15: Chat makes, screens can fix (owner: "we don't have a UI fallback, right? So if the user can't get the desired setup then what?")

Amends "Chat makes, screens use" (2026-10-11). The owner's reason for chat-first stands: no toolbox in the main screens, so people aren't overwhelmed. But when the assistant won't build what's asked, rephrasing can't be the only way out. Two side doors, neither on the home or a tab:

- **The setup card is editable before Confirm.** The assistant proposes; "Change…" on the card opens a form over its arguments (a list's name, each field's name, kind, choices, link, formula, required; add or drop a field); Confirm runs the changed version, checked exactly like the model's own arguments, and the card shows what ran. Only setup cards (`make_setup`, `create_collection`, `add_field`, `update_field`, `save_view`, `update_view`); money and deletes never take changed arguments.
- **A plain setup screen per list, hidden under its ⋯ menu** ("Fields and cards"): fields, rules, cards and views as ordinary forms, through the same operations the assistant uses. Someone who never opens the menu never sees it.

Not doing: a builder tab, a visible "Edit" on every screen, by-hand workflows (the chat shows them as diagrams and that stays the way).

## 2026-10-11: Chat makes, screens use

Owner's decision, replacing "Assistant first" (which kept by-hand builders as a fallback). Everything is made and changed in the chat: lists, fields, records, workflows, rules, setups, songs. Screens are for using what exists: opening, ticking done, picking, playing (stage mode, transpose), sharing, deleting. The by-hand builders are gone: the workflow form, starting a list by hand, Edit by hand (add a record, rules), record edit forms and "Add to …" on record pages, the chat's + menu, and Songbook's Add and Edit sheets. There are no add or edit screens by default; a person who wants one asks the chat to make it (a quick add is saved and pinned like a view; built next). Offline, what's typed in the chat waits and runs when the connection is back (built next). Collaborators still fill in forms someone shared with them; those are made in the chat too.
Reason: the owner wants a chat-first app, not a traditional app with a chat beside it.

## 2026-10-11: Apps offer their actions to the assistant themselves

An app's operation says whether the in-app assistant may use it (`assistant: {level, hint, card}`): from which level, one line for the assistant's instructions, and the card its result shows in the chat (a generic "app" card: title, a line of facts, Open to the app's own screen). Core never lists an app's tools or knows its cards. The web app's composition root (`App.svelte`) mounts app screens; core screens never import an app. Songbook is the first: its library, chart and stage-mode screens are back under Apps in the menu, saved ahead for offline and stage use.
Reason: universal.md §9 (the app contract) and rule 15; the chat shows songs as cards without core knowing what a song is.

## 2026-10-11: Through a share, a person field can only be you

A collaborator writing through a share (a form, an editable view or card) may set a person field only to themselves ("me"), to nobody, or to a name without an account; naming someone else's account is refused (403). Owners and members set anyone the space knows.
Reason: today's guest lists don't let a player add guests in another player's name, and the same holds for sign-ups and tasks; limits per person (at most 3 guests each) would mean nothing otherwise.

## 2026-10-11: Gigs is checked against the blocks, gaps fixed in the engine

Step 8 rebuilds the gig app as a setup and checks it with a test per behaviour (`gigs-setup.test.ts`). Where a behaviour can't be built, a generic block is added, never gig code: so far rollups that filter the linked records (count only the shows) and person fields that take a known person's account id. The old gig code stays until every behaviour the owner uses passes, and is removed only with the owner's OK.
Reason: universal.md §7; one engine for everything, and nothing the owner relies on is lost.

## 2026-10-10: Backups include every space, chat and group object

The nightly backup also holds each space, chat and group object as a dump of all its tables (except idempotency records, the outbox, the schema row and Cloudflare's internal tables), found through D1 (spaces, group members, users) and each person's main chat (their other chats). Restore only fills empty objects.
Reason: since Phase 2 the owner's data lives in these objects; a backup without them would restore nothing that matters.

## 2026-10-10: Group chats: one object per group, @assistant as the asker

Each group chat is its own Durable Object (rule 1: per chat) with its members and messages; D1 keeps only who is in which group, for the list. Writing @assistant (a fixed word, like a command) asks the assistant; only people with assistant access may send it. It runs as the asker, with their own data and from their allowance, in a chat of theirs for that group, and sees only the asker's own words: other members' messages and the group's name never reach a model that can read and change the asker's data (they could steer it). Its reply is posted to the group for everyone; if it fails, the group gets only "I couldn't answer that just now". Confirm cards and live cards stay in the asker's chat. People are added only from those the owner already knows (their shares).
Reason: the design's group chats (band, family) without giving anyone access to data or AI spend that isn't theirs.

## 2026-10-10: Assistant first

Owner's decision. Nobody starts with preset lists any more: the first time someone says "remind me…", "note that…" or "spent ₹450…", the everyday assistant starts that list on the spot (`start_list`: notes, reminders with their alarm, events or expenses; no confirm card, since the shapes are fixed and known) and shows it as a card; anything else is a setup card on the smart model. Chat is how lists, fields, rules and workflows are made and changed; cards still edit what's there. The by-hand builders (Add, Rules, the workflow form, starting a list) stay, behind small **Edit by hand** / **By hand** links, for offline and no-AI days. Existing people keep their lists.
Reason: the owner wants the app to build what's needed from the conversation instead of ready-made templates and forms, and the free model can start the everyday lists without a paid call.

## 2026-10-10: Collaborators link only to what they can see

Through a share, a collaborator may set a link field (a sign-up picks its song), but only to a record they can already see through one of their shares in the same space, by id; a form lists those records to pick from. A person field takes "me" for whoever writes, and keeps an account id only for someone in the space or its shares; workflows can tell "{Field}", the person in a person field, if the space knows them.
Reason: the fam jam needs sign-ups that point at songs and a "you're in" message to each person, without letting anyone reach records or people the space hasn't shared with them.

## 2026-10-10: A setup is one card and one write

Setups by chat (chat-first step 6) are proposed as one card (`make_setup`) listing every list, link, calculated field, rule and view in words made from the definition, and made in one space-object transaction on **Make it**: all of it or nothing. Links inside the setup may point at each other, so links are added after the plain fields and calculated fields after the links. The single-piece tools (`create_collection`, `add_field`, `add_rule`, …) stay for small changes.
Reason: a half-made setup (Songs made, Sign-ups failed on a bad rule) is worse than none, and one card is what the person can read and approve.

## 2026-10-10: Calculated fields are stored values

Formulas and rollups (universal.md §2) are number, money or date fields with a `formula` or `rollup` option, not new field types, so displaying, indexing, filtering, sorting and totals need nothing new. Their values are calculated inside the write that changes them (the record, then the records linked to or from it, one step out) and stored, so reads stay plain index lookups. The formula language is braces, numbers and + − * / with brackets, parsed and evaluated by our own small code (no eval). Formulas can't use other formulas, which keeps the order of calculation simple and rules out loops.

## 2026-10-11: Home first; cards from components and arrangements; React Native with Expo

Owner's decisions, made in chat with the design model after three mockups ("Gigspree Home Prototype", "Gigspree Modern Home", "Gigspree Concept Home"; the last is the one to build). Design: `docs/design/home-first.md`, which is the brief for the building agent.

- **Home first.** The app opens on swipeable pages of pinned cards; the chat is a bar and a pull-down, one gesture away, and knows which card it was opened from. Page 1 ("Now") is arranged by the assistant; the others by hand or by chat. Replaces chat-first.md's "opens on the chat".
- **A card is components + one named arrangement + a size.** The model picks from a fixed set; the app draws. Reason (owner chose this over free layout): every card looks like it belongs, a cheap model can compose cards because the answer is short and checkable, and layouts don't drift between models or themes. New arrangements are added by us when the log shows requests nothing fits.
- **Collaborators have a home** of what is shared with them and use the cards fully; the assistant is per person, off by default, on the owner's allowance (admin panel).
- **Processes:** workflows whose steps belong to roles and wait for a person's answer (nudge, loop back); the client can be a role by link without an account.
- **Hybrid search, one index per person:** FTS5 in the person's object plus Vectorize filtered by person, filled from the outbox with the person's visibility applied; the index is a disposable copy. D1 is not used for search. Replaces the app library page.
- **Inbox** (captured things with no list yet), **This week** (proposals, never actions), **What changed + Undo** after every chat write, **first run as a conversation about your week**, **visible memory**, **cards that offer to leave when done**.
- **Phone apps in React Native with Expo**, one codebase for iPhone, Android and the website; the Svelte web app is replaced once the Expo web target matches it; the Capacitor shell is retired when the Expo app reaches TestFlight; Swift parts (App Intents, widgets, Share extension, on-device model) carry over. Reason: the look and feel must be the phone's own (the owner found the web app "feels like an HTML app"), Android comes from the same code, and the screens are now a small set of blocks (cards, sheets, chat, stage mode), so a second UI codebase is no longer the cost it was on 2026-09-29. The Apple developer account is needed either way (TestFlight, passkeys, widgets, Siri).
- **Look:** cool neutrals, indigo accent, a colour per collection, Plus Jakarta Sans, 22 px cards, glass bars, spring motion; the owner rejected a serif/warm direction ("a little modern look", "both light and dark"). The logo (script gs) is the assistant's mark.
- **Name:** Gigspree stays for now (domain bought); it changes before the public listing. Bundle ID stays.
- New dependencies to come with the first Expo PR (Expo SDK, React Native, Reanimated, Gesture Handler, expo-router; recorded there with versions).

## 2026-10-11: The phone app is an Expo project in the workspace (`apps/mobile`)

First slice of home-first.md §7 step 1. New dependencies (mobile only unless noted): `expo` 57.0.27, `react-native` 0.86.3, `react` 19.2.3, `expo-router` 57.0.25, `react-native-reanimated` 4.5.1 with `react-native-worklets` 0.10.1, `react-native-gesture-handler` 2.32, `react-native-screens` 4.26, `react-native-safe-area-context` 5.7, `react-native-web` 0.21 and `react-dom` 19.2.3 (the web target), `expo-secure-store`, `expo-sqlite` (its key-value store holds the device copy and the outbox), `expo-haptics`, `expo-web-browser`, `expo-linking`, `expo-constants`, `expo-network`, `expo-splash-screen`, `expo-font`, `expo-system-ui`, `expo-status-bar`; `@better-auth/expo` 1.7.7 on both the app and the Worker (Better Auth bumped to 1.7.7 across the repo for it). Versions come from Expo's SDK 57 table (`bundledNativeModules.json`), not from `expo install`, which can't reach Expo's API from the agents' network.

- The app is a normal workspace package (`@assistant/mobile`): `pnpm typecheck` and `pnpm lint` cover it; CI also bundles its web target. No `node-linker` change: Metro is pointed at the repo root and symlinks instead.
- The bundle id stays `in.gigspree.assistant`, so TestFlight continues the same app when the Expo build replaces the Capacitor one.
- The server side of sign-in from the app (Better Auth's `expo()` plugin, `gigspree://` as a trusted origin) is a new way in and waits for the owner's explicit OK before it merges; Google inside the app stays off (`EXPO_PUBLIC_GOOGLE_IN_APP`) until the same OK.

**Added 2026-10-12:** `babel-preset-expo` (57.0.14) as the app's own dev dependency. Expo expects it declared in the app; with pnpm's strict layout the Xcode bundle phase could not resolve it from `babel.config.js` and the TestFlight/simulator build failed (`Cannot find module 'babel-preset-expo'`), while `expo export` from the command line happened to work.

## 2026-10-11: Owner's standing OKs (so the daily loop doesn't wait on him)

The owner isn't an active developer: he sends a message about once a day and looks at the app when he can; the agent builds, verifies and delivers. To keep that loop moving he gave these OKs in chat (2026-10-11):

- **Sign-in from the app**: Better Auth's `expo()` plugin, `gigspree://` as a trusted origin, and Google sign-in inside the app through the system sheet are approved (merged in #95; Google in the app may be switched on). Sign-in methods **for the owner himself** are approved in general; anything that opens data to **other people** (new share kinds, link-only writes, tokens for others) still waits for his explicit OK.
- **The venue door link** (a link-only view where the venue edits only Arrived, no sign-in) is approved.
- **Old gig data and code**: the owner never used the gig app for real work ("basic testing, very few records; I don't care if they move forward"). The old `gigs` and `music` module code and their objects' data may be deleted when the Expo app covers gigs from the blocks; no migration of that data is needed. The space data (lists, chats, groups) made since is kept.
- **Delivery**: a short "what's new, what to try" note reaches the owner after each merge (in the app or as a message); the agent keeps the simulator screenshots and a nightly prod check as part of HF2.
- Still the owner's call when reached: the Google Play developer account (Android), the new name before the public listing, and whether the repository goes private (see the note under "Private repository" when decided).

## 2026-10-12: CI signs the simulator app in through a localhost-only route

**Decision:** the simulator screenshots sign in by opening `gigspree://test?email=…&password=…&path=…` (`apps/mobile/app/test.tsx`), which uses the email/password sign-in that exists only on the local test server; the route checks that the app was built for `http://localhost` and otherwise only redirects home. The seed script prints the test person's email and password.

**Why:** the Capacitor shell took a `-testCookie` launch argument read in Swift; the Expo app has no Swift of its own yet, and a deep link is what the simulator can open without typing. Baking a cookie into the JS bundle would mean seeding before every build and one build per signed-in state. Nothing on a real server accepts the route, so it opens no new way in.

**Also:** the iOS pipeline builds `apps/mobile` with `expo prebuild` on the runner (the native project is generated, never committed); the Capacitor shell is no longer built and goes with the old gig code. A nightly `prod-check` workflow curls the real app so a dead deploy shows up before the owner opens the app.

## 2026-10-12: A card's size and order live on its saved view

**Decision:** the phone's home stores how big a pinned card is as `card_size` on the saved view (s / m / l; null means the app picks from the arrangement), inside the view's existing settings blob in the space object; the order is the view's `position`. Both change through the app's outbox like any record change, so they work offline and follow the person to every device.

**Why:** today every pinned view is a card (home-first.md §7 step 2); until cards are their own records, the view is the one place that already belongs to the owning object and is shared by the web app, the MCP tools and the phone. No new table, no migration, and the assistant can set a size too ("make the expenses card tall").

## 2026-10-12: A link alone never edits existing data (confirmed)

**Decision (owner, 2026-10-12, after seeing other products do the same):** anyone holding only a link can read a shared view or add through a form (append-only, recorded with who submitted when, limited); changing existing records needs a signed-in person who was shared with by name, with a role. The venue door link stays the one exception, and sets the shape of any future one: one field (Arrived), one list, one revocable link, rate-limited.

**Why:** a link holder is anonymous. A writable public link invites spam and vandalism with nobody to hold responsible, leaves no usable audit trail, and can't be revoked for one person without cutting everyone off. Named sharing gives the audit log, per-person revoke and the row rules (architecture rule 3).

## 2026-10-12: What changed and Undo come from the audit log

**Decision:** "What changed" is read from the audit log every write already keeps (`_audit` in the space object), not from a new table: records added, changed or deleted, said in plain words from each entry's before/after. Undo is a normal write that applies the inverse (a change gets its earlier stored values back; an added record is removed) and leaves its own audit entry naming the entry it undid, so it shows in the log, can't run twice, and is itself a change. A delete can't be undone, because a delete drops the record's values; keeping them is a later decision if it's wanted.

**Why:** one source of truth (the audit log is already required by architecture rule 11), nothing new to keep in sync, and undo goes through the same path as any write (idempotency, change log, workflows, live updates).

**Also:** audit entries get a ULID (`change_id`, rule 4) and that is the id history and Undo use; the integer row id stays internal. `undo_change` is a confirm operation for assistants and MCP, like the deletes and money changes it can reverse. `undoable` is only true when Undo can do something: the record still exists, the entry isn't undone, and a change has at least one field that can be put back.

## 2026-10-12: Every write needs a signed-in person (supersedes the venue door link)

**Decision (owner, 2026-10-12):** a link alone can only read. Anything that changes data, including filling a form, needs a signed-in person who was shared with by name and holds a role. The venue door link (a link that could set one field without signing in, approved as an exception on 2026-10-11) is dropped; "the venue marks arrivals" becomes "share the guest list with the venue's person as an editor on Arrived". Link forms (adding records through a link without an account) go the same way: a form asks the person to sign in first.

**Why:** signing in with Google or a passkey takes seconds, and in return every change carries a name, shows in What changed, can be undone and can be revoked for one person. Nothing here is gig-specific: the blocks (a shared view, a row rule, one editable field) stay generic; only the way in changes.

**Follows (done the same day):** `POST /api/link/submit` and the object's `submitPublicForm` are removed; a form can't be shared by link any more (`public: true` is refused for forms, 400) and a form shared by link earlier no longer opens; link-only views stay read-only. The website's `/s#token` page shows views only. The guest-list test keeps its sign-in form.

## 2026-10-12: Processes are workflows with people in them (ask and repeat blocks)

**Decision:** a process (home-first.md §2 point 9) is not a new engine: it is a workflow with two more generic steps. **Ask** names who to ask (the same forms as "tell": me, people by name, the person in a field, the people in a linked list's person field), puts the question to them as a normal question share, **waits** (for everyone or for the first answer), **nudges** those who haven't answered every so long (capped, and on demand from the process card), **keeps the answer on the record** in a field the person chose, then the run goes on from the next step. **Repeat** goes back to an earlier step while the record matches a condition, at most N times. The run's state is one row per wait inside the space object; a resumed run is an ordinary job, so chain-depth limits and the audit log hold. "Waiting on" is read from those rows (`GET /api/waiting`), for the owner and for the people asked (across the spaces shared with them).

**Why:** roles, waiting, nudges and loops are all the design asked for, and each is a block the engine can run for any setup (a client confirming a date, the band answering availability, a venue confirming a load-in time) with no workflow-specific code (architecture rule 15). Reusing question shares means the answer arrives wherever the person already answers questions, with the same access checks.

**Also:** the client-by-link step is dropped, following "every write needs a signed-in person": a client is asked by name after joining a share, like anyone else. A choice field can keep one answer only, so with several people and "wait for everyone" the answers go in a text field as "Rahul: Yes · Priya: No". A wait ends only with an answer, a turn-off or a delete; a time limit that moves on by itself is a later block if wanted.

## 2026-10-12: One search index per person, filled by the spaces (new object class)

**Decision:** search (home-first.md §4) gets its own Durable Object class, **SearchObject**, one per person (`search:<user id>`, binding `SEARCH`, wrangler migration v8), holding an SQLite FTS5 index (trigram tokenizer: part of a word, any case) over the records the person can see. Each space fills the indexes of its members from its own change log in its alarm, right after a write (the same path as the live pings: object to object, from the outbox, never in the request), and can rebuild an index from scratch. The index is a disposable copy: a query's hits are re-checked with the owning space before anything is shown, and D1 is not involved.

**Why:** one index per person is the only shape where "everything I can see and nothing else" holds by construction (architecture rule 3 and home-first.md §6); keeping it in its own object keeps the live object (sockets) and the inbox (notifications) simple, and lets the index be dropped and rebuilt without touching anything that matters. FTS5 inside the object costs nothing extra on the Free plan.

**Also:** v1 indexes records for members only; collaborators search what's shared with them on the device (the home's search sheet). The web app keeps its per-collection title search; the phone and the assistant use the new one.

**Search by meaning lives in the same object, not in Vectorize (for now).** Each document's embedding (Workers AI's free text model, through the default gateway) is kept in the person's index as a float32 blob and compared there by cosine; words and meaning merge with reciprocal rank fusion. Why: a person's index holds a few thousand records at most, where a brute-force compare costs nothing; the Vectorize binding has no local dev or test support (remote only), would be one more account resource to create and watch, and its person filter would mean one vector per person per record anyway. The fill path (the space's alarm) is unchanged, so Vectorize can replace the blob compare later without touching anything else. With the scripted model (tests, local dev) a character-trigram stand-in gives a usable vector, so the meaning path runs everywhere.

## 2026-10-12: Setups travel between people as cards, structure only

**Decision:** "share my setup" (home-first.md §5.4) is one operation, `share_setup`: the sender's space describes its own setup in the `make_setup` shape (names, not ids; no records; filters on links dropped; linked lists included, within the setup limits), the definition is checked by the `make_setup` schema, and each recipient gets a card in their own chat that runs `make_setup` in their own space when they tap Make it. The card lasts a week (a confirm card lasts 30 minutes), so actions carry their own `expires_at`. Only people with the assistant can receive one (they couldn't make it otherwise), and only people the sender knows (by name, candidates when ambiguous).

**Why:** the copy goes through the one path every setup takes (same schema, limits, confirmation, idempotency key and audit), so a received setup never carries code or data and nothing is made before the tap. Posting into the recipient's chat reuses the confirm card the person already knows from the assistant and This week.

**Also:** the memory card and page on the phone read and forget through the existing `/api/memories`; no new storage.

## 2026-10-12: The new home ships on the website at /app before the switch

**Decision:** the Expo app's web target is built with the website and served by the Worker under `/app` (its own files, its index for every route under it), while the Svelte site stays at `/`. On a laptop the home is one dashboard of four columns; on a phone it stays swipeable pages. The switch (the new home at `/`, the Svelte app retired) comes when the new home covers what the site does.

**Why:** home-first.md §7 step 7 says "until it matches today's site, then the switch"; shipping the web target alongside lets the owner and the band use the new home on a laptop or Windows now, and keeps every old screen reachable meanwhile. One build (`pnpm build`) and one deploy keep it to a single Worker on the Free plan.

**Also:** the website's service worker never answers for `/app`, so a new deploy of the new home reaches browsers on the next open.

## 2026-10-12: Native pieces come in through local config plugins

**Decision:** the Expo app's Swift parts (App Intents now; widgets and the Share extension next) live in `apps/mobile/native/ios/` and are added to the generated Xcode project by local config plugins in `apps/mobile/plugins/` (Expo's own `config-plugins`, no new dependency), run by `expo prebuild` on the Mac runner. An intent hands the app a path through its own defaults; the app opens it when it comes to the front.

**Why:** the Xcode project is generated and never committed (decision 2026-10-11, HF2), so native sources can't be edited in it; a plugin re-applies them on every build. Handing over a path (not running the action from Swift) keeps sign-in, checks and confirm cards in one place, as the Capacitor intents did.

## 2026-10-12: Backups are sealed with an owner-held key

**Decision:** when the `BACKUP_KEY` secret is set, the nightly backup is encrypted (AES-256-GCM, key from PBKDF2 of the passphrase with a fresh salt per file) before it goes to the owner's Drive; restore opens it with the Worker's key or a key typed in. Without the secret, backups stay gzipped JSON. The key is the owner's: it lives in GitHub secrets and their password manager, never in the repo or the database, and nobody can recover a backup without it.

**Why:** the backup holds everything (every space, chat and gig); Drive is private but a file copied out of it should give nothing away. A passphrase-derived key means the same string works wherever the file is read (the admin panel today, a script later), with no key file to lose.

## 2026-10-12: A model scorecard decides what the assistant can be trusted with (owner's OK)

**Decision:** a fixed set of real requests (`apps/worker/scorecard/cases.ts`: everyday English and Hinglish, money and deletes that must wait for a tap, handovers, setups and home cards) runs through the whole app on fake data, with only the model calls going to Workers AI (remote AI binding in `vitest.scorecard.config.ts`). Each case is graded by what the app ended up with (records, cards waiting, the reply), and the run reports right/wrong, time, tokens, neurons and rupees per level and language. It's started by hand from the **Scorecard** workflow (`workflow_dispatch`, the deploy token, no new secret) and the table goes in `docs/scorecard/`. The everyday level runs now on the free allowance (about 1,000 neurons a run); setups run once the owner has AI credit (the workflow's `paid_gateway` input). Re-run when models, prompts or prices change, and before choosing the models for a new level.

**Why:** the owner asked how far the cheap models go and what a message really costs (for pricing at ₹99–299 a month); guesses aren't good enough for either. Grading the outcome rather than the model's text measures what a person would see, and keeps working when tools or prompts change.

## 2026-10-12: Cards become their own package, with a catalogue the assistant reads (owner's OK)

**Decision:** the card format, its parts and recipes, and the code that draws them move into **`packages/cards`** in this repo (not a separate repo or a published library): the `card.v1` schema and arrangements (from `packages/shared`), the React Native components (from `apps/mobile/src/components`), a one-line-per-part **catalogue** generated from the same definitions for the assistant, and a **gallery** screen showing every part at every size, light and dark (the simulator screenshots it). The assistant keeps describing cards as data that the app checks and draws; it never writes HTML or code for a card. Rarely used parts' details are looked up on demand, so the assistant's context stays small as the set grows.

**Why:** built-in parts open instantly and offline, work in widgets and on every screen size, keep one look, cost the model a few hundred tokens instead of thousands, and can't run code (the "no code execution" rule). One package keeps the definitions, the drawing and the assistant's catalogue from drifting apart, and adding a part touches one place.

## 2026-10-12: Connectors start with Google Calendar (owner's OK)

**Decision:** the first outside connector (universal.md §10 "Connectors") is **Google Calendar**: each person connects their own Google account once (OAuth with the calendar scope, the token kept encrypted in that person's own object, revocable from the app), the assistant can read upcoming events and propose new ones, and a card can show calendar events. Reading is allowed; adding or changing an event is always a card to tap. Connector tools are offered to the model only when a request needs them; what comes back is data, never instructions. Gmail is next.

**Why:** everyone already signs in with Google, and gigs and rehearsals belong on the calendar people already use. The owner approved the new access in chat (2026-10-12); it stays per person and opt-in.

**Addendum (2026-10-12, owner's feedback):** cards come in five sizes, smallest first: `xs` (Tiny: half width, half height), `s`, `bar` (Strip: full width, half height), `m`, `l`. Half-height sizes show one figure (a total, days left, done out of all) so a number never sits alone in a big box; the grid stacks two of them in one cell's height.

## 2026-10-12: Cards have controls (owner's ask: "very interactive" cards)

**Decision:** a list card's rows can carry up to four **controls**, each bound to one field of the list and writing it when used: **tick** and **switch** (yes/no), **chips** (a choice), **stepper**, **stars** and **slider** (a number), and **button** (sets one field to one value, e.g. "Paid"). They're part of the saved view (`card: {arrangement, controls}`), set by `save_view` / `update_view` (so by the assistant in the chat, "chat makes, screens use") and checked by the space's object: the control must fit its field's type, a button's value must be a value the field takes, calculated, linked, person and personal fields can't be changed from a card. Drawn by `packages/cards` (`native/controls.tsx`, React Native's own parts, no new dependency), at least 44 points to tap; a change shows at once and goes through the outbox (offline first), like a tick.

**Why:** the owner wants cards to be rich and interactive, not just ticks. Binding every control to a field keeps them "using" what exists (no logic in a card), keeps one source of truth, and lets the server check every one; the assistant composes them from a short list instead of drawing UI.

## 2026-10-13: The everyday model answers without thinking first; requests stay steady for caching (owner: "do what you do")

**Decision:** the everyday model (GLM 4.7 Flash) is called with its built-in thinking **off** (`thinking: false` in the models table, sent as `chat_template_kwargs.enable_thinking: false`); other models keep their defaults. To make up for it, the instructions name the next seven days with their dates, tool results show stored times in India time (`+05:30`, not UTC), and the instructions say to tick a matching reminder before adding anything and that a note is a record, not a memory. Every model call also carries `x-session-affinity` (one id per person and chat) and the clock line sits at the end of the instructions, so models that cache what they've read (Kimi on Workers AI) can reuse it; the call log counts cached tokens. Sending only some tools per request is **not** done for now: the app would be guessing which tools a message needs.

**Why:** the scorecard: thinking off cut the middle reply from ~12–13 s to ~4–8 s with the same or a better score (17–19/20 vs 17–18/20); GLM showed no caching (0% reused), and with thinking off, reading the instructions is no longer the slow part (what's left is mostly waiting on the free servers, up to a minute at busy moments). Keeping every tool keeps the assistant flexible.

**Addendum (2026-10-13, owner: "compare all the models"):**

- **Candidates:** everyday-model candidates are added to the models table switched off (`ready: false`): DeepSeek V4 Flash, GLM 5.3 Flash and Qwen 3.8, all on Workers AI. The scorecard tries one with its `model` input.
- **Which wins:** a candidate replaces today's model only if it scores at least as well on the harder 54-case run, ideally right 3/3 on repeats, and is faster or cheaper.
- **Outside providers:** models outside Cloudflare (Claude Haiku 5.5, GPT, Gemini, via AI Gateway) need the owner's account with that provider. Each is a separate decision before it's wired in.

## 2026-10-13: Cards get rich rows (owner: "this is the kind of richness and detail I'm talking about")

**Decision:** a list card's rows can have a **layout**, chosen in the chat like everything else and kept on the saved view (`card.row`). Each part names a field of the list:

| Part         | Field it takes                                 | What it shows                                                                                                            |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `date`       | date or date-time                              | A calendar tile (OCT / 17); today's is coloured, past ones are faded                                                     |
| `details`    | up to 3, any type                              | A line under the title ("Sat · 6 pm · ● Vibe Tribe"); a choice shows with its colour dot                                 |
| `pills`      | up to 2: money, number, choice, text or yes/no | Highlighted pills ("₹5,000")                                                                                             |
| `callout`    | text or long text, plus an optional label      | A highlighted box when it has something ("To do: …")                                                                     |
| `action`     | text                                           | A button on the right: `directions` (an address, opens maps), `call` (a phone number) or `open` (a link)                 |
| `highlights` | up to 4 of filters + colour (+ a word)         | Rows that match get a coloured edge, a soft tint and the word as a pill; first match wins (2026-10-15 "Toward Excel", 4) |

- **Checks:** the space's object checks each part against its field and stores field ids, like controls.
- **List cards only:** a row layout makes the card a list card. Controls still work on rich rows.
- **Shared setups:** they carry the layout by field names.
- **Drawn by:** `packages/cards` (`native/rows.tsx`), with no new dependency.

**Why:** the owner's old Gigs screen showed how much richer a list reads with date tiles, pills and highlighted notes. As general parts bound to fields, the same look works for any list (classes, bills, trips), stays one source of truth, and the assistant only names fields (no code, no HTML).

**Next, in order:**

1. A hero card for the next item, with a countdown.
2. A grouped agenda: month headers with counts, and filter chips.
3. A calendar card: a month grid with dots; tap a day to see its items.

## 2026-10-13: Guide people, no presets (owner: "A blank canvas will overwhelm a user… no presets… interactive help")

**Decision:** nothing in the app is pre-made for a person. Instead they're guided in five ways, built in this order:

1. **A first-run tour:** a short walk over the real home, each step lighting up the part it talks about (the chat bar, the cards, the pages, search, help) with the rest dimmed.
   - It ends with "Tell me about your week" when the home is empty, so the first lists come from the person's own words.
   - It's shown once per person on each device, skippable at every step, and Help → "Take the tour again" brings it back.
2. **One-time hints:** a small tip the first time something becomes possible ("Want a card with this month's total?").
   - They're worked out from the person's lists' field types, never from what they typed. Each can be dismissed for good.
3. **"What can I do here?" on a card:** a few things that card could do, from its fields ("highlight the fee", "add a Paid button"). Each one opens the chat with the request filled in.
4. **Ideas, not presets:** the card gallery doubles as an ideas page; "make me something like this" asks the assistant to build it from the person's own data.
5. **Help in the chat:** "How do I…?" is answered in words. A later step points at the real button on the home.

**Why:**

- A blank home overwhelms, and presets make everyone's app look the same and fill it with things they don't use.
- Guidance that reacts to what the person has keeps "chat makes, screens use", and keeps every list theirs.
- Hints come from facts (field types, counts), so no one's messages are pattern-parsed.

## 2026-10-13: Flows on a schedule, over many records, with branches (owner: "Okay then do all the 3")

**Decision:** workflows get three new parts. All of them are data run by the space's engine, never code, and all show in the flow's words and diagram:

1. **Schedules:** `when: {event: "schedule", every: day | week | month, days, day_of_month, at}`, India time (31 means the last day of the month).
   - The space's own Durable Object alarm runs them, not a server cron. Each scheduled flow keeps exactly one job: when it runs, the next one is booked (a run missed while asleep runs once, late).
   - A scheduled flow has no record, so steps that need one (set, ask, go back, a `{Field}` person) go inside "for each".
2. **Many records:**
   - **Summary** counts or adds up a list's matching records, optionally broken down by a field. Later steps read it as `{Name.total}`, `{Name.count}` and `{Name.by}`.
   - **For each** runs notify / set / add on every matching record, at most 100 a run.
3. **Branches:** an **if** step runs one set of steps or another. Its conditions are the record's fields, or a summary made earlier ("Week.total is more than 5000").

**Why:**

- These were the three gaps between "rules and simple flows" and the processes the owner described (a weekly spending note, chasing every unpaid invoice, a different path for big amounts).
- Keeping them as generic blocks keeps workflow logic in people's setups (rule 15).
- Per-space alarms keep the "partition by entity" rule: nothing runs from one shared place, and a quiet space costs nothing.

## 2026-10-13: Questions, not SQL (owner: "Okay build it and complete it")

**Decision:** the assistant asks questions about the data with a structured question, not SQL: `{from, where, group_by, measures, sort, limit}` by names.

- **What it can ask:**
  - Filters are the same ones `find_records` uses.
  - `group_by` takes a field, a date by day, week, month or year (`Date:month`), or one link away (`Client.Name`, or `Payouts.Amount` for a list that links here).
  - Measures are count, sum, avg, min, max and count_distinct. Each column can have its own filter (this year next to last year). A `calc` column does arithmetic on earlier columns (`{Earned} - {Paid out}`) in the formula language.
- **How it runs:** the space's engine checks every name, as the person asking, and errors list the real names so the model can retry. It reads the rows through the same find as everything else and works the arithmetic out exactly (money in paise).
- **Limits:** at most 20,000 records are read (more fails with "narrow the question"), and at most 200 rows come back.
- **What people see:** the answer is a live card in the chat. On the phone, "Pin to home" keeps it as a saved view whose card (`table` or `bars`) asks the same question each time it shows. The question is kept by names and checked when saved.

**Why not SQL, even restricted:**

- The storage is generic (records, values, links), so SQL over it is hard for a small model to get right.
- Access rules (shares, personal answers) would have to be rewritten into every query.
- A safe SQL subset needs a parser and a blocklist, which is easy to get wrong.
- Money and time zones would leak into the model's hands.

A structured question keeps the model doing what it does well (naming things) and the engine doing the sums.

**Later:**

- Questions across spaces.
- Questions for people with a share only (today it needs a role in the space).
- Keeping a pinned question by field ids, so it survives renames.

## 2026-10-13: A warmer home (owner, on the mock-up: "Yes this is way better")

**Decision:** the phone app's home takes the look of the approved mock-up.

- A warm off-white page with white cards and softer shadows.
- Plain bold card titles with a tag in the list's colour. This replaces the tinted band and letter badge.
- A greeting with today's date on Now.
- A "Next up" hero card: the soonest dated record across the home's cards, within two weeks and not ticked. It shows a countdown, a date tile, the details and amounts, and the row's button (directions, call, open).
- A dark chat bar with a send button, and round Help and Search buttons.

The colours are tokens in `packages/cards/src/native/theme.ts`: `ink`, `hero`, `good`, `warn`, `tileInk`.

**Matching the mock-up** (owner: "I like your mockups much better"):

- **Typeface:** Manrope, through the new dependency `@expo-google-fonts/manrope`. It's loaded at start in `_layout.tsx`, and the app waits for it for at most 1.5 s, then falls back to the system font. Every `Text` and `TextInput` comes from `packages/cards/src/native/text.tsx`, which maps the weight to its face.
- **Tick boxes:** rounded squares that fill with the accent (`tick.tsx`).
- **List rows:** no lines between them, and 15 pt row text.

**Why:** the owner found the mock-up "way better". One big card for what's next makes the home useful at a glance.

**Next:** the chat answer card from the mock-up (a big total, a coloured category bar, a list), then the grouped gigs agenda (month headers, filter chips).

## 2026-10-13: Motion (owner, on the motion demo: "I like your animations idea", "no changes to the motion demo")

- Motion says what happened: a tick pops and fills; a row that no longer belongs to a card slides away after a short beat; a changed count pops; cards rise in one after another; answer bars grow; pinning dips the card toward the home with a tap.
- Built with Reanimated (already a dependency) and expo-haptics. Short (under 0.7 s) and springy, never in the way of the next tap. Reduce Motion turns it off.

## 2026-10-13: The whole list (owner: "Fine, do it")

- Cards show a few rows; the whole list has its own screen (`/list`), not a chat answer. It is a screen for using what exists ("Chat makes, screens use"): chips switch between "All" and the list's saved views, records can be ticked, tapping one asks the chat about it, and adding goes through the chat bar at the bottom. New chips (views) are made in the chat.
- Grouped by month when the list has a date, otherwise one plain run; pages of 50.
- Ways in: the card's title ("Notes ›"), "Open list ›" under a list card in the chat, Search, and an "All lists" page at the end of the home.

## 2026-10-13: Chats with people (owner, on the mock-up: "the screens look good, you can go ahead")

- **Chats with people come into the new app**: groups and chats for two, from a Chats screen (the round button on the home's greeting, with how many chats have something unread). The assistant's own chat is listed first and marked "Only you see this one". Mock-up: the "Gigspree home refresh" artifact, second row.
- **Anyone using the app can start a chat, free.** Text costs almost nothing; only the assistant costs money. A chat is only with people you already know here: people you share with, who share with you, or who are in a group with you (`GET /api/chat-people`), so nobody gets messages from strangers.
- **A chat for two is a group object marked `direct`**, one per pair of people (D1 `direct_chats`, keyed by the two ids sorted), so starting it again from either side opens the same chat. It can't take more people or be left. Its name, for each reader, is the other person.
- **Unread counts**: each member's `read_at` in the group object; opening a chat marks it read. A read marker changes nothing anyone else sees, so it isn't audited or keyed (repeating it is harmless).
- **Messages work offline**: they go through the phone's outbox like any other change, show at once as "Sending…", and go when there's a connection. The phone keeps the chat list and each chat for opening offline. Live updates on the phone use the same live object as the website (a WebSocket that says something changed; the screen fetches again).
- **The assistant in a chat is private** (this replaces the 2026-10-10 rule that @assistant's answer is posted for everyone): you ask it in a panel only you see, as many messages as you like, and choose **Share to chat** for an answer you want everyone to see. Built in step 3; until then the server's old @assistant path stays, and the phone doesn't offer it.
- **Saving a message happens only when someone asks** (hold a message, Save). The app doesn't run the AI on every message. A suggestion helper may come later, but the same one on every phone (iPhone and Android): no Apple-only or Google-only on-device AI.
- **Photos** (step 5): kept on the server for 7 days, shrunk, in the chat's own storage (free; Cloudflare's file storage R2 needs a payment card), and saved on each phone, like WhatsApp. Sending them phone to phone is fine too.
- **Build order**: 1 chats and messages on the phone (this), 2 Save, 3 Ask privately and Share to chat, 4 Ask everyone (Yes/No/Maybe that fills a record), 5 photos. The shared-cards strip at the top of a chat comes with Share to chat.

## 2026-10-13: Saving chat messages, and searching chats (owner: "Yes, do all"; "should we use embeddings for this?")

- **Save** (chats step 2): hold any message, Save. The asker's own assistant proposes where it goes, in their own assistant chat about that group (the same chat Ask privately will use), with **proposals only**: every write is a card, and nothing is saved before the tap. The message goes to the model inside `<message>` marks, with the instruction to treat it only as text to file, never as instructions (other people wrote it). A message's day goes with it, so "Saturday" or "12 Dec" is read from that day. Without the assistant, Save puts the message in the person's Inbox as it is (no model).
- **"Saved to Gigs ✓"** under a message is a per-person mark in the group object (`saves` table), shown only to the person who saved it; it goes through the outbox, so it shows at once.
- **Searching chats** (a later step): chats stay on the server (they need to, for search, links to records and the assistant). Each message a person can see goes into **their own search index**, the same one that holds their records: words (FTS5) plus meaning (embeddings from Workers AI's free text model), merged as today. A few messages in a row are embedded together as one piece of conversation (context, and less to store). Leaving a group takes its messages out. Embeddings only turn text into numbers (no decisions, no actions, tiny cost), so this is not "the AI reading every message"; a chat model still only runs when someone taps Save or asks.
- **Live updates on the phone** now cover the home and the full list too (they load again on a change, unless the person's own changes are still on their way). Push notifications for new messages are the next step.

## 2026-10-13: Asking privately in a chat (chats step 3)

- In a chat, the **Gs** button opens **my own assistant** about that chat, in a panel only I see (the same assistant chat Save uses, id = the chat's id). It never reads the chat's messages; it answers from my lists, my allowance and my access, as many messages as I like.
- **Share to chat** posts one of its answers into the chat as "Assistant (shared by me)", once per answer (the server takes only a real answer from my own chat, never text the app sends). Cards and live cards stay in my panel for now; sharing live cards comes with the shared-cards strip.
- Writing **@assistant** in a chat no longer does anything special (the 2026-10-10 public answers are retired); the old website's group page no longer suggests it.

## 2026-10-14: Ask everyone (chats step 4, first part)

- The **+** next to a chat's message box asks everyone a question, with Yes / No / Maybe to start with or up to 6 answers of one's own (they must differ). It shows in the chat as a card with a button per answer, how many picked each and who; each person has one answer, can change it, or tap it again to take it back. Asking and answering work offline (the outbox), and my answer shows at once.
- Kept in the chat's own object (`polls`, `poll_votes`), audited and keyed like other writes; `GroupView.polls` carries them.
- **Next part (not yet):** an answer that fills a record (the mock-up's "answers fill in the gig's lineup"): a question tied to a record and a field, so "Yes" from Dev adds Dev to the lineup. It needs the record link and the person's access checked by the space, so it comes as its own step.

## 2026-10-14: Undo that can't damage data (owner: "Yes, do all of it… we need to be very careful that people's data is not damaged or corrupted")

This replaces the 2026-10-12 rule that a delete can't be undone.

- **Deletes are soft, and now fully undoable.** A deleted record keeps its values (they always stayed on the row); the delete's audit entry now also keeps its links both ways, so Undo brings the record back with its links, its search entry, its date reminders and the totals that count it. A delete's cascade (records it took with it) is kept as `followups` of kind `cascade` and comes back with it. A link that points elsewhere since, or a record on the other end that is gone, is left as it is. The list's rules are checked as for a new record (another may have taken its place), and the linked records' rules too.
- **Undo never quietly overwrites a later change.** Undoing a change (or an add) that someone changed afterwards stops with who and which fields ("Asha changed Amount after this"); the person decides, then it runs with `force_through` = the newest later change they were shown (a change made after that stops it again). Everything an undo would overwrite, in what it undoes together (`with`), is said at once. `HistoryItem.changed_since` says it before anyone taps.
- **What a change led to is kept with it.** A job a record write queues carries the write's change id (`workflow_jobs.cause_id`, and `workflow_waits.cause_id` for a process that asks); what that run changes and who it tells is kept in `followups` (kinds `change`, `told`), so chains follow on. `HistoryItem.followups` lists the changes (undo them too with `with`, or keep them); `told` lists who was told, and they get a notification that it was undone (messages already sent can't be taken back).
- **Undone is a table** (`undone`: change id → the undo's id, filled from older undo entries by the migration), not a text search through the log.
- **A workflow's own changes say "a workflow"**, not the person who made it.
- **Old gig code:** removing a show or a person, or releasing a date option, keeps the lineup (shares) and answers it removes in the audit entry (they were dropped with no copy).
- **Not yet:** a link change's earlier links aren't kept in the history (links can't be undone one by one); money moved by a workflow will go through reversing entries like payments when chat workflows can move money.

## 2026-10-14: Recently deleted (owner: "30 days is fine, go ahead")

- **A deleted record waits in Recently deleted for 30 days** (`TRASH_DAYS`), then it's **erased for good**: its values and title, its personal answers, its comments, the run history that mentions it, and the history's copies of what it said are wiped (`records.purged_at`). The history keeps who did what and when. Erasing is done by the space's own alarm (it wakes at the oldest deleted record's 30th day), so no cron or shared table is touched.
- **Restore** is the same as undoing its delete (links, what the delete took with it, the list's rules checked). **Delete forever** erases it at once, and needs confirmation from assistants and MCP (`delete_forever`, a confirm operation).
- **Only people who can change the space** (owner, editors) see its Recently deleted; people a list is only shared with don't.
- A record a delete took with it shows with that record ("with 1 linked record") and comes back, or goes, with it.
- **Why 30 days, not for ever:** people expect "delete" to end in gone, and India's data protection law gives a right to erasure; 30 days is what iPhone Photos and Gmail do. The nightly backups on the owner's Google Drive still hold an earlier copy for as long as those files are kept.
- **Not yet:** removed fields, lists, views and workflows have no Recently deleted (they're soft-deleted and kept); the old website has no trash screen.

## 2026-10-14: A home for each chat (owner: "go ahead, do your thing", on the approved mock-up)

- **Admins.** A chat's role `owner` is an admin; a chat can have several. Admins add people, make others admins (or members again), start the chat's home and arrange it. A chat always keeps one admin (the last one can't step down or leave). A chat for two has no admins: either person can do it all.
- **The chat's home is a shared space that belongs to the chat** (`space.group_id`, `grp.space_id`). An admin starts it once ("Start this chat's home"). The chat claims the space id first, so two admins at once make one home. Its members follow the chat's: the chat sends its whole member list, numbered, from its alarm (retried; a repeat or a late list changes nothing). Admins are the space's owners, everyone else an editor, and people who leave lose it. The space list in D1 (`space_members`) follows. Nothing is written to the space in the chat's request.
- **Only admins change how it's set up**: lists, fields, cards on its home, rules, workflows and shares (`canArrange`). Everyone ticks, adds and changes records. Personal spaces are unchanged.
- **Made by chat:** the private assistant in a chat sees the chat home's lists next to the person's own, and is told to use the chat's for things for the chat (`space` on its tools). It asks when it isn't clear which.
- **Phone:** a Chat | Home switch in every chat; Home shows the space's pinned cards (ticks through the outbox, live reload). The "···" button opens People: who's an admin, and Make admin / Make member for admins.
- **Next steps:** questions that lead to actions (workflows with Auto / Ask-you approvals), then schedules. Not yet: See all and the Recently deleted screen for a chat's lists, and keeping a chat's home on the phone for offline.

## 2026-10-14: We don't read people's data (owner: "I think not reading the user's data is the best thing to do")

- **The rule:** the app team never reads what people keep or write. No admin screen, tool, log, report, monitoring or support process shows or keeps anyone's lists, records, chats, assistant conversations or memories. We see counts and structure only. This is written into AGENTS.md "Don't" and docs/security.md, and checked by `admin.test.ts`.
- **Why a rule and not a lock:** data is encrypted at rest by Cloudflare, but not end to end, because search, the assistant and workflows run on the server and must read it. Whoever controls the Cloudflare account or the code could read it, so the promise rests on rules, review and tests.
- **No conversation sharing, not even opt-in with a reward:** a prompt carries the records it read, including other people's entries in shared lists and chat homes. Nobody can consent for them, and higher limits in exchange for sharing wouldn't be freely given consent. Monitoring will be counts and structure (which tools, fields, errors, timing, cost), never words.
- **Testing** uses the owner's and test accounts, and the scorecard with made-up data. A real failure becomes a scorecard case written with fake data.
- **AI Gateway logging is off** on every call (`collectLog: false`), so Cloudflare's dashboard doesn't keep prompts.
- **The owner's name isn't in the app**: it says "the app team".
- **Privacy page rewritten** for the assistant app: who can see what, the AI model, not end to end, Recently deleted and recovery copies (Cloudflare up to 30 days, the newest 60 nightly backups).

## 2026-10-14: How we see the assistant is doing (owner: "should we have any metrics for the model usage and stuff?")

- **Counts and structure only**, under "We don't read people's data". Each request to the assistant leaves one row in the budget object's `turns`: level, model calls it took, tool names and how often, refusals as `tool:code` (`add_record:validation_failed`), how it ended (answered, card, no_answer, handover_blocked, stopped), time taken and the prompt version. No words from the person, the model or the records.
- **Signals** (`signals`): a card confirmed or cancelled (with its tool name), and 👍 / 👎 under the newest answer. Only the rating is sent. A retried request counts once (its key). A tool name the model made up is stored as "unknown", since it could carry any text.
- **No undo count:** writes don't record whether the assistant made them, so a count of all undos says little, and counting each one would write to one shared object on every undo (architecture rule 1).
- **Kept 90 days**, like the call log; the admin panel's "Assistant quality (7 days)" adds them up: answered share, median and slowest-10% time, cards confirmed, 👍 / 👎, most refused tools, per model (calls, failures, time, tokens) and per prompt version.
- **`PROMPT_VERSION`** in `assistant/service.ts` is bumped with every real prompt change, so a change shows as better or worse in the panel.

## 2026-10-14: Chat about this (owner: "I like your suggestions… chat about this gig… Do it")

- **Any record can get its own chat**, not just gigs: hold a row in a list → "Chat with people about this". A sheet shows the people I can chat with, those on the record ticked (its person fields, and people it's already shared with), and its fields with money switched off. "Start chat" makes a group chat named after the record and opens it on its Home.
- **The record is pinned to the chat through a share, never a copy** (one source of truth). The share remembers its chat (`shares.group_id`); the chat keeps its pinned records (`cards`) and tells each share its numbered member list from its alarm, like the chat's home (`syncShareToChat`, two checkpoints: the share and D1's `shared_with`). People who join the chat see it; people who leave lose it.
- **Who:** an admin pins (either person in a chat for two); an admin or the record's owner takes it off, which turns its share off (`closeChatShare`, from the alarm). A share the owner turns off drops off the chat. At most 20 pinned per chat.
- **Opening:** everyone in the chat opens a pinned record through the chat (`GET /groups/:id/cards/:share_id`): the chat checks membership, the record's own space checks the share. A pinned record is drawn large (up to eight rows), dates in words.
- **In the app only** (session operations), like the rest of chats. Next: questions in the chat that act on the record ("questions that lead to actions").

## 2026-10-15: Faster answers from Cerebras (owner: "we can include this as a faster model… make a note in the app that this will cost a little more")

- **What:** GPT-OSS 120B at Cerebras answers everyday requests in a second or two, as the first choice at the everyday level for people who have faster answers; GLM 4.7 Flash stays the fallback (a refusal, no credit, the cap). Never at the smart level. Called straight (`api.cerebras.ai`, the owner's key as the Worker secret `CEREBRAS_API_KEY`), OpenAI-shaped, `reasoning_effort: low`; a 30-second limit.
- **Who, for now:** owners and admins (`fasterAnswers` in `assistant/access.ts`), while the account runs on the $5 trial (Limited Credits: Cerebras charges nothing beyond it, and there's no top-up). A per-person switch, and the "costs a little more" note in the app, come when the owner moves it to paid credit for everyone.
- **Its own money, its own caps:** Cerebras's cost is logged to see (`calls.cost_paise`) but never reserved against the ₹2,000 Cloudflare cap, and it uses no free neurons. The app allows `AI_FAST_CALLS_PER_DAY` (60) a day for everyone together and `AI_FAST_CALLS_PER_MINUTE` (4) a minute (the trial allows five), so the credit lasts the month and a burst is never refused by Cerebras itself. A slot is taken before each call, counted and taken in one step inside the budget object (`takeFastSlot`, table `fast_slots`), so requests at the same moment can't all pass the same count. The admin panel shows today's count.
- **Scorecard:** `model: gpt-oss-120b` on the Scorecard workflow tries it (the key is passed; the app's caps are off there, so any suite × repeat finishes), spacing cases out by the calls each made to stay under five a minute.
- **Privacy:** the privacy page says the faster model runs at Cerebras (US) and isn't trained on people's data; nothing is logged there by us.

## 2026-10-15: Toward Excel: the engine gets the expression power people expect (owner: "as flexible as Excel")

The owner asked for a review of the universal / chat-first / home-first design against "the chatbot should be able to do pretty much anything, as flexible as Excel". The review's verdict: the design is a typed database with links, rollups, rules, automations, a query tool and cards, which covers most of what people use Excel for, but it lacks Excel's expression power. The owner said "do all the features". Six slices, each its own PR, in this order:

1. **Formulas (this PR).** The formula language grows from arithmetic to: comparisons, `and`/`or`/`not`, `if`, `blank`/`ifblank`, `round`/`floor`/`ceil`/`abs`, `min`/`max`/`sum`/`avg`, text (`len`, `upper`, `lower`, `trim`, `join`, `text`, `contains`), dates (`today`, `year`, `month`, `day`, `weekday`, `date`), one field of the record a single link points at (`{Client.Rate}`), and formulas of other formulas and rollups of the same list (a loop is refused). A formula field can be text or yes/no as well as a number, money or a date. The type of a formula is worked out from its parts when it's saved (`inferType`), not by trying sample values, so both sides of an `if` must agree and nothing adds text to money. A formula with `today()` is worked out again for every record of its list at midnight in India (the space's alarm; `daily_formulas` meta). Rollups gain `avg`. Still one shared module (`packages/shared/src/core/formula.ts`) for the server and the offline overlay; the overlay leaves link paths to the sync (it has no linked record at hand).
2. **Bulk changes by expression**: `update_records` takes a formula per field ("Fee = {Fee} * 1.1" for a filtered set), preview and confirm as for any money change.
3. **Import and export**: paste or upload a CSV, the assistant maps columns to fields as a setup (confirmed first, a preview of the first rows); any view exports as CSV.
4. **Highlight rules** on views and cards: a filter and a colour token, data only.
5. **An editable grid arrangement** (tab across cells), writes through the outbox.
6. **The fallback when the assistant won't build it** ("Chat makes, screens can fix", amending "Chat makes, screens use"): the setup card the assistant proposes is editable before Confirm (rename or retype a field, add or remove a choice, tick a link); and a plain setup screen per list (fields, rules, cards and views as forms), hidden under the list's ⋯ menu, never a tab or a home button. Both write through the operations the assistant uses. The owner's reason for chat-first stands: no toolbox in the main screens; the fallback is a side door for when the chat sticks.

Not doing: raw spreadsheet cells, user-written code, AI-written pages. They would break offline merging, row-level authorization and the paise rule, and are Excel's main source of errors.

## 2026-10-15: The comparison's second round: the setups model (owner: "Test all five, Cloudflare is in")

- **Everyday result** (`docs/scorecard/2026-10-15-comparison.md`): Haiku 5.5 57/60 and 98/102 with every Hinglish and date case right; GPT-5.4 mini 57/60 and 94/102; nano 50/60 and 94/102; Gemini 3.1 Flash-Lite on the free tier 45/60 and 64/102, rate-limited. The owner picks; the recommendation on the table is Haiku for everyday.
- **Setups candidates** to run the same way (`suite=setups`, three runs of the three setups cases, `setup_model=` on the Scorecard workflow, `AI_SETUP_MODEL` in the app's settings, scorecard only): Claude Sonnet 5.5, GPT-5.4, Gemini 3.1 Pro, Gemini 3.6 Flash (makers' keys), and Kimi K2.6 (the Cloudflare credit route: Workers Paid plus AI credit, `paid_gateway=paid`, which the owner is setting up). Entries in `models.ts` with `ready: false`; prices as found 2026-10-15, to confirm on the first run.
- **Two things learned on the way:** OpenAI's chat completions refuse function tools with any `reasoning_effort` but `none` on GPT-5.4 (the OpenAI body sends `none`; the Responses API would allow thinking, not tried); Gemini's free tier needs pacing (the runner spaces Gemini cases out like Cerebras's) and can't serve real people (training).
- **A card on the home is a setup:** every model made the spending card in the chat instead of handing over, because the prompt's list of setups didn't mention home cards. The prompt and the `hand_over` tool now say so (prompt version 2026-10-15). The case stays.
- **Logs on a maker's refusal** carry its error code, type and the parameter named, never the message (it could echo the prompt).
- **First two setups results** (`docs/scorecard/2026-10-15-setups.md`, seven cases × 3): Sonnet 5.5 21/21 at 5.5 s and ≈ ₹2.65 a setup; GPT-5.4 19/21 at 7.1 s and ≈ ₹2.70, its misses a two-part request it finished halfway. A scorecard check reads every setup card of an answer, not the first: a link to a list that exists may rightly come as a second card. `suite=core` and `hard` are level-1 cases only, whatever models are set.

## 2026-10-15: Feel: the ChatGPT bar (owner: "as polished, smooth, and thoughtfully designed as ChatGPT itself")

- **The bar:** every screen and interaction is judged by one question: would it feel at home in the ChatGPT iPhone app? Calm, restrained, native; motion that says what changed and nothing more; a finger gets an answer the moment it lands. The owner is fine with the app looking much like ChatGPT's; the brief came from a ChatGPT write-up and we keep our own judgement on it (no framework change: Expo stays; no component zoo: the catalogue stays small).
- **The audit (where we stood):** Expo 57 / React Native 0.86 with Reanimated 4, Gesture Handler and native stack already in; Manrope type; 36 style sheets with about 300 bare font sizes and no type scale; 357 Pressables of which 19 gave any press feedback; 11 sheets and 4 menus each built by hand on React Native's Modal with its stock slide, no drag to close, three different radii; the chat with no thinking state, a jump to the end on every content change, a one-line box; no streaming; nothing read Reduce Motion.
- **Slice 1 (this entry): the foundation.** `type` (display, title, heading, body, small, label, caption, eyebrow, num) and `motion` (press, sheet and settle springs; fade and enter timings; the press scale) tokens in `packages/cards/src/native/theme.ts`, next to the colours. `Tap` (`press.tsx`): a Pressable that shrinks to 0.97 and dims on the UI thread the moment it's touched, with an opt-in haptic; the chat, the home's bar and buttons, menus, sheets' buttons and the card controls use it. `Sheet` (`apps/mobile/src/components/Sheet.tsx`): the one bottom sheet, up on a spring with the scrim fading in, the handle drags it down to close, keeps above the keyboard, one radius, `tone` page / cell / ink; all eleven sheets and four menus are on it. `ThinkingDots` while the assistant answers. The chat follows new messages only when the person is at the bottom, new messages rise in, the box grows to five lines, Send is dim until there's something to send. Reanimated's own Reduce Motion handling covers all of it.
- **Feedback while it works (the owner, same evening: "I just have to wait in hopes that something is happening"):** the assistant tells the person's open apps what it's doing over the live socket (`assistant_progress`: thinking, then a line per tool such as "Adding to Reminders…", then done), and the chat shows it under the thinking dots. Only the step and a list's name travel, never the request's words (decision 2026-10-14 "We don't read people's data" holds: nothing is stored). Streaming the answer itself is slice 2; this gives the ChatGPT-style "thinking / running a command" feel now.
- **Ids made on the device never need `crypto` (the Expenses crash, build 1474):** Hermes has no `crypto` global, so `ulid()` falls back to `Math.random` bytes when Web Crypto is missing. A ULID made on the phone is a name for a record or a chat, never a secret or a token; uniqueness is all it needs (80 random bits beside the time). Secrets stay on the Worker, which has Web Crypto. A fallback inside `ulid()` rather than a polyfill dependency: one line, no new package.
- **No hook below a component's early return, ever:** the signed-out home crashed on every launch with no session (phone and web, since 2026-10-12) because one `useState` sat after the `Redirect` return. React counts hooks per render; a return above a hook makes the count differ between renders. Hooks go first, the early return after the last one, with a comment marking the line. Next: `eslint-plugin-react-hooks` (`rules-of-hooks`) in the lint, which catches this at commit time (a dependency, so its own decision when added).
- **One bad row never takes the app down:** `Boundary` (an error boundary) around every chat item, home card and list row, with "Can't show this one." in its place and the error reported as a count for the app team (never the data, decision 2026-10-14). The crash would still have happened without `crypto` (it threw in the list screen's own setup), so boundaries are a net under the drawing code, not a fix for missing platform APIs: those get tests and the simulator's app log.
- **The assistant's words are drawn, not shown raw:** the model may write short Markdown (bold, a bulleted list; the prompt says no headings or tables) and the chat draws it natively through `packages/cards/src/markdown.ts` + `native/markdown.tsx`. Asked for examples or what it can do, it shows a card rather than a list of words (prompt `2026-10-15c`): "show, don't list" is the chat-first rule applied to its own help.
- **Why tokens and two primitives before anything visual:** polish is consistency; a hundred separate tweaks wouldn't add up to it. With `type`, `motion`, `Tap` and `Sheet` in place, every screen that moves onto them gets the same feel for free, and the remaining bare sizes can be swept screen by screen.
- **Next slices, in order:** 2 streaming (the Worker streams the answer and the card skeleton as the tool call arrives; the chat draws them as they come); 3 the home and list screens onto the type scale, press feedback on cards and rows, the long-press menu scaling from the card; 4 the composer and keyboard on the group chats; 5 performance (memoised rows, `getItemLayout`, measured on the iPhone 16 Pro through the simulator job); 6 the card catalogue's visuals one by one.

## 2026-10-16: Quick and Careful (owner: "we'll name it something else according to us… right now I have no clue what is going on")

- **The two minds have names of their own:** **Quick** answers everyday things in a second (today Claude Haiku 5.5, with GLM behind it); **Careful** builds setups and takes harder questions (today Claude Sonnet 5.5). The names say what each does, never which company or model, so a vendor can change without the app's words changing. The system prompt tells the model which one it is and forbids naming the models behind the names.
- **Shown only when it's the exception:** nothing on a Quick reply (it's the default; a label would be noise); a small "Careful" caption under a reply Careful gave; "Handing this to Careful…" while a setup is handed over; "Careful isn't available right now" when it isn't. Help gets a "Quick and Careful" line that asks the assistant to explain itself.

## 2026-10-16: Sizes by content (owner: "we created cards of different sizes… it seems like it's not being used")

- **The home picks a card's size from what it shows** when nobody chose one (`DEFAULT_CARD_SIZE` in `packages/cards/src/spec.ts`): a number or a countdown is a half-width tile so two sit side by side, a list is full width, a table, bars or a grid is tall, "next" is a full-width strip. Before, every chosen arrangement got its smallest size and every default list got medium, so a home came out one flat size.
- **The assistant is told to leave the size out** unless the person asks for one, so the content rule is the normal path and a spoken size the exception. A person's own size (hold a card, resize) still wins.

## 2026-10-16: Rehearse a workflow, first part (owner: "do the simulation mode… your suggestion sounds okay"; "We can rehearse a workflow, right?")

- **What it does now:** any workflow, on or off, can be rehearsed on one record (the list's newest unless one is named). Its steps run for real inside a transaction that is then rolled back (`SpaceObject.rehearseWorkflow`, the trick setup cards already use), so nothing is kept, nobody is told and nobody is asked. What each step would do comes back in the words its run history uses ("Would ask Asha: “…”", "Set Status to Confirmed", "Told me: “…”"). At a question it stops and shows the question, who it would go to and its answers; picking one (as that person) runs it again with the answer, to the next question or the end. A step that would fail says so as the last line. Only people who can arrange the space can rehearse.
- **Where:** the workflow's screen has a Rehearse part (Rehearse, the answers as buttons or a box, Start again); the assistant has `rehearse_workflow` (Quick), and a new workflow's card says "say “rehearse it”". `POST /api/workflows/:id/rehearse`.
- **Not yet (the rest of the plan):** playing as another person or role through the app's screens (what Asha would see), a practice copy of a whole space with made-up rows, and group chats in a rehearsal (a practice chat with stand-ins). Other workflows that a rehearsed step would set off aren't rehearsed with it; the words say what this one does.

- **Each person answers for themselves, as the real run waits (review of #149):** a question to several people waits for every one of them (or the first, when the step says so), so a rehearsal takes one answer per person, by name, and stops on whoever is left ("It goes on once all 2 have answered. Answer as Priya:"). What it keeps is what the real run keeps: one answer, or "Priya: No · Rahul: Yes". When a "go back" step returns to the same question, that's a new time round and it asks again; each answer says which time it is for.
- **Reaching it:** a workflow the assistant made or changed shows in the chat as a card with its steps in words and "Rehearse or turn on ›", which opens its screen (it used to say "shows on the website").

## 2026-10-16: Rehearse a workflow, second part: practice copies (owner: "plan and do it")

- **A practice copy of a space:** "Practise with people" on a workflow's screen (or the assistant's `start_practice`, which asks first) copies the whole space, its lists, records, fields, rules, views and workflows, into a new space named "Practice: <name>" that only the person who made it is in. Its workflows are all on and run for real there, on their own timers, so a reminder at 9 tomorrow happens at 9 tomorrow, in the copy.
- **Nothing reaches anyone:** in a copy, every message or question a workflow would send goes into the copy's log instead ("What people would have got", with who it was for) and never into anyone's inbox; the copy can't be shared, isn't in search, and nobody else is in it. The questions waiting on people show with "Answer as Rahul" buttons; the answer goes in as if Rahul had given it, and the run goes on.
- **Only arrangers, at most 20 spaces, and a copy is never copied.** "End practice" (two taps) erases the copy completely; the real space was never touched. The home shows a "Practice copy" banner on its page.
- **Group chats:** a copy is not tied to any chat, and a workflow tells or asks people by name, never the group chat itself. So copying a chat's space and practising there puts what each member would have got in the copy's log; the group sees nothing.
- **Not yet:** playing as another person through every screen (what Rahul would see), made-up stand-ins for people the space doesn't know yet, and ending a copy by itself after a week.

## 2026-10-24: Jev decides (owner: "just enable Jev, and we are in the testing mode… For now, let's keep it all for me"; "don't build any cap or anything")

- **What:** Jev, TypeSafe AI's decision model, makes the app's own picks: a flow's Choose step and the suggested action on a message. It answers one typed question (which of these options, and how sure) rather than writing; that is the shape those two places already had, so the everyday model's prompt stays as the fallback when Jev is off, not for this person, or fails.
- **Who, and no cap, for now:** owners only (the `ADMIN_EMAILS` list), which today is the owner alone; no daily cap on Jev calls, by the owner's word, while it is only them. Both are revisited before anyone else gets it. Every call is still logged to the budget (`jev:<model>`), at no cost here since TypeSafe bills it, so the admin counts show what it did.
- **Pinned by a var:** `JEV_MODEL` names the version; `jev-latest` for now, a fixed one once the owner has seen it work.
- **The wire format comes from TypeSafe's own SDK**, not from a prose doc: the build container cannot reach TypeSafe's hosts, so the request and answer shapes were read from `@typesafe-ai/sdk` 0.7 on npm and are covered by a test with a stubbed network.

## 2026-10-24: Pills that act (owner, on the tappable examples: "can we perform an action instead of just pasting that same message in the chat… our expenses will be reduced")

- **What:** when the model writes an example message as a quote, it can say what a tap does, once, in the same turn: show a saved view or list (its card appears under the pill, no message) or add one record to a list (the list's add form opens filled in, for the person to change and save). Anything that needs the model's judgment (a workflow, a rule, a question) stays a plain pill that puts the words in the box.
- **Why this shape:** the examples are made up on purpose (a template to edit), so a tap must never run the exact words as data; a form the person finishes is the honest version of "do it". The model attaches the action; the app only runs it, through the same operations the screens use (the add goes through the outbox), and nothing parses the person's words. The saving per tap is modest (one everyday-model turn); the gain is that a tap does something at once.
- **How it's written:** after the quote on the same line, `{"show": "<exact name>"}` or `{"add": "<exact list>", "<Field>": "<value>", …}`. A name not found on this device falls back to the box. No other actions for now.

## 2026-10-24: The chat from any screen (owner: "a floating bubble… will permanently be there on any screen, and we can open that chat from anywhere… the chat could get the context from that screen")

- **Not a floating bubble:** on a phone it always covers something, it reads as a support widget, and a panel that grows ends up a sheet anyway. Instead the home's chat bar is present on every screen that has something to be about (a list, a workflow; more as they come), in the same place, with the screen leaving room for it.
- **Revised the same day, floating after all** (owner: "the whole reason I wanted it to be floating is because I wanted it to be everywhere possible in the app so that we can get the context from literally anywhere"): a round button at the bottom right of every screen (`ChatFab`), the home excepted, since its bar is the chat. Screens with nothing in particular to be about still say which screen they are. The bar on the list and workflow screens went away: one thing everywhere beats two.
- **The screen's context travels with the tap:** each screen says what it shows (a kind and a name, never pixels). The chat shows it as a chip the person can tap away, and puts it in words at the front of their first message, which is all the model needs (names resolve in the chat's space). No silent assumptions: what the assistant takes as context is always on screen.
- **A wide window gets a panel:** on the website at 1024 and up the chat opens beside the screen (like Claude's own panel), not over it; the phone keeps the iOS page sheet. A half-height sheet for the chat was tried before and broke with the keyboard, so it stays full.

## 2026-10-23: Sheets the iOS way (owner, on the Claude app's usage sheet: "this is very intuitive. But our app… I have to pull it from the little bar… Can we make it exactly like this iOS feature?")

- **What:** every sheet in the app behaves like an iOS sheet with stops: a tall one opens at half the screen, a pull up anywhere on it takes it to nearly full, a pull down past the half mark closes it, and scrolling the content and moving the sheet are one gesture. A short sheet sits at its own height. The look (radius, tones, handle) stays ours.
- **Dependency:** `@gorhom/bottom-sheet` in `apps/mobile`, for the gesture hand-off between the content's scroll and the sheet, the stops and the keyboard; the one `Sheet` component wraps it, so the rest of the app doesn't know it's there and it can be swapped.
- **The website:** the sheet moves from its handle only, because on the web a drag that starts on a row also fires the row; content drag is the phone's.

## 2026-10-23: A system other people use (owner, after Careful said a society system "can't be done": "have we not created enough tools, or we haven't given proper info to the model?")

- **The answer is "yes, through this app":** when someone asks for a system other people use (a society, a club, a family, a team), the assistant builds it here, with a join link, and never says a separate app, login or website is needed. The instructions carry the story in three parts: where it lives (a group chat with a home, a shared space, or the person's own space), what each person sees (a shared view, a form for what others send in, a rule so each person sees only their own rows), and what happens over time (workflows that tell or ask the right person).
- **The sharing tools are on the model's list:** `create_share`, `set_share_rule`, `create_group` and `start_chat_home` were session-only; they are now Careful's, each behind a confirm card in the chat (the person still says yes), through the same operations the screens use. The card for `create_group` carries a ULID made when the card is, so a retried confirm makes one group; a confirmed share's note carries its join link.
- **Honest about the edges:** the model says plainly what the app doesn't do: move money (payments are recorded, not collected), hardware (gates, locks, cameras), and messages outside the app (SMS, email, WhatsApp).
- **Measured:** the scorecard's hard suite has a flats-and-complaints case that expects both a setup card and a share, a form or a group.

## 2026-10-23: Suggested actions on messages (owner: "Jev can analyze every message and choose from that list… custom choices according to user preferences")

- **What:** in a chat with people, a member who turns it on gets one small suggestion under a new message when a model is sure it calls for something: "Remind me", "Save as note", "Add to Bills". Tapping it hands the message to their own assistant with that action; the usual confirm card follows. Suggest, never act.
- **Only your own words of one message go to the model:** no history, no names, nothing the provider keeps; said plainly on the switch. The switch is per person per chat, off by default; the other members see nothing and send nothing anywhere by your choice.
- **The options are the person's own:** their lists (as "Add to …"), the two standard ones, and "Nothing", which wins unless the message plainly names something to remember, pay, buy, do by a day or keep. A high bar (80%) and a daily limit (40 decisions) keep a busy group quiet and cheap. Next: Careful writes a one-line "when this fits" for each option from the person's memories, once in a while, so the menu reflects how they use the app (the owner's idea).
- **Which model:** the everyday model through the app's own call (`systemAsk`), billed to the person who turned it on; Jev drops in there when its key arrives.

## 2026-10-23: A morning line, and the app's own calls (owner: "build all of them… the morning line first")

- **What:** one or two sentences in the person's chat each morning at 8 (India time), from their own lists: what's due today by name, how many things are coming this week. Nothing on a quiet day: no message and no model call. A notification carries the line. The first one says how to stop it or move it; after that it's just the line.
- **Changed in the chat, not on a screen:** "stop the morning line", "send it at 7" (the `set_morning_line` tool). Chat makes, screens use.
- **How it's timed:** the Worker's quarter-hour timer walks everyone with the assistant; each person's hour lives in their own chat object, and a once-a-day claim there keeps a retried run from sending twice. No central table of schedules.
- **The app's own model calls:** the Choose step and the morning line both make one short call that no person typed. One helper (`systemAsk`) does it the same way for both: the everyday models in the router's order, reserved and settled against the caps, logged to the budget as that person's call, a small output cap. Anything that later wants a line from a model (suggested actions, a weekly note) uses it too.
- **What the model sees:** only titles and counts from lists with a date, fenced as data; never the chat, never other people's lists.

## 2026-10-23: A turn after the setup, and the questions up front (owner: "how do I use it?"; "all the follow up is taken beforehand only and then the action is started"; "the AI answer should be not in a bubble")

- **A saved setup is explained.** Tapping Confirm on a setup used to end with "Done" and a card. Now the app hands the model one more turn, with the setup in words and nothing from the person: say how to use it in a few lines, give two messages to try, and offer the flows that make it a system over time (charge every month, remind when late, a status that moves and tells people) as answers to tap. The prompt is the app's, not shown; the answer is. A setup is lists plus what happens to them over time, and the model is told to think about both.
- **Ask everything, then act.** A question with answers to tap can carry up to three questions at once; the person answers them all in one card and the model goes on from there. One question, an answer, a think, another question is slower than it needs to be and the model usually knew all its questions at the start.
- **The model's words beside a call show.** When it writes "Here's the card to check" and calls a tool in the same breath, the words are shown; they were kept only for the model before.
- **The assistant's answer is text, not a bubble.** It already was in the Expo app (HF52): plain Markdown, bold and lists drawn, no bubble; people's own messages and the chats between people keep their bubbles, which is what a chat is. A short heading is allowed in a longer answer now.

## 2026-10-23: Setups drawn, not listed (owner, on a long setup card: "This kind of a response is a little too much to read … wherever we can … diagrammatic representation would be better")

- **What:** when the assistant proposes a setup (lists, fields, views, rules), the card draws it instead of listing it: each list as a block with its fields as chips tagged by kind, a small map of how the lists link (an arc per link field, named), the home's cards as chips, the rules in a line each. The words stay for cards the app can't draw (and for the receipt after Confirm).
- **Why a picture of the links:** the hard part of a setup to hold in your head is which list points at which; a sentence per field hides it, a map shows it in one look. Fields, views and rules are flat, so chips and lines are enough; a diagram is drawn only where it says more than the words (the owner: "not necessary to have a diagram everywhere").
- **How:** drawn on the device from the card's own arguments (`SetupCard.tsx`), with the app's colours per list and react-native-svg for the map; nothing new goes over the wire and the model isn't asked to format anything.
- **After Confirm, a receipt that leads somewhere (owner, the same evening: an empty "Flats · Nothing yet" card "is not a good user experience"):** the card under "Done: Make …" is the setup itself (its lists as chips that open, what went on the home, how many rules) with one next thing to do ("Add the first to Flats", which starts the message), never the first list with nothing in it. An empty list is a fact; a next step is an answer.
- **Next:** the same for workflow cards (a flow diagram with its branches), then live cards that show structure (a list's links on its screen).

## 2026-10-23: A Choose step (owner: "We can also create flows that has several options for actions and ask jev to choose right?" … "Add it to the backlog and build the Choose step now")

- **What:** a flow can hold a decision: "Choose" lists the flow's own options, each with its steps, and a model reads the record and picks one. Below the confidence the step asks for (default 70%), the "unsure" steps run instead, usually telling or asking a person. The pick can be kept in a field. The model only picks; it never invents an action, so "chat makes, screens use" and "flow logic is data" hold.
- **Which model:** the everyday model today (Luna), through the same router, caps and budget log as a chat message, billed to the flow's maker. Jev (TypeSafe AI's decision model, early access) is the intended one: the call sits in one place (`SpaceObject.decide`) so it drops in as a setting when a key arrives, after a scorecard of choose cases against Luna (backlog DF).
- **Why a job, not a step inside the transaction:** a flow's steps run in one transaction and a rehearsal rolls one back; a model call can't live inside either. The step queues a `decide` job, the pick is made outside, and the rest of the run goes on inside a new transaction from the next step, the way an "ask" step resumes after an answer.
- **Rehearsals ask no model:** the person picks what the app would (or "Not sure"), so a rehearsal stays free, instant and offline-safe; the practice walkthrough runs the step for real.
- **What the log keeps:** the pick and how sure, never the record's words to the model; personal fields never go to the model.

## 2026-10-23: Sol for setups (owner, after Careful stopped with "Claude Sonnet 5.5: out of credit with the provider": "Can we switch to Sol 6.1? I have credits there")

- **What:** the setups model (Careful) is OpenAI's GPT-6.1 Sol (`AI_SETUP_MODEL=gpt-6.1-sol`, dev and prod) and the everyday model (Quick) is GPT-6 Luna (`AI_EVERYDAY_MODEL=gpt-6-luna`; 161/165 on the everyday scorecard, equal to Haiku), both on the owner's prepaid OpenAI credit. The everyday pick had been Sonnet since 2026-10-17, so Quick had stopped with the same "out of credit"; the whole assistant now runs on one credit. Claude Sonnet 5.5 and Haiku 5.5 stay `ready` behind them, and GLM 4.7 Flash on the free route behind every day, for when Anthropic has credit again.
- **How:** Sol refused chat completions with function tools at every reasoning effort (decision 2026-10-15), so the client now speaks OpenAI's Responses API for entries marked `api: "responses"`. Nothing is stored at OpenAI (`store: false`); the model's encrypted reasoning items ride back with the same turn's tool results, the way Anthropic's signed thinking does. Same price as Sonnet ($2 / $10 per million tokens), so the ₹2,000 cap and per-person caps hold unchanged.
- **Measured:** `docs/scorecard/2026-10-23-sol.md`: Sol 8/8 on the setups suite (one run each; Hinglish too), the same ≈ ₹2.6 a setup as Sonnet, about four seconds slower (9 s against 5.5 s). Luna's measure is from 2026-10-15 (161/165, equal to Haiku). The run also found a card that read `field: set`; fixed.

## 2026-10-22: Android builds too (owner: "let's build the Android one also. I won't be testing the Android one right now, but let's keep it going in parallel … The web version should be built first … then the iOS version should come whenever it can, and in the end Android version should get built")

- **One codebase, three builds:** the Expo app (`apps/mobile`) already builds the website and the iPhone app; an Android workflow (`.github/workflows/android.yml`) builds a release APK on GitHub's Linux runners after each push to `main` that touches the app, and keeps it as the run's artifact. Nothing else changes: the web build stays first in `pnpm build`, iOS runs on its own (slower) Mac runners, Android last and on its own.
- **An APK, not a store listing:** the owner installs it by hand from the run's page (no Google Play account, no fee, nothing to review). The Play Store comes later, when someone else needs the app: an AAB and a developer account.
- **Signing is optional at first:** without secrets the APK is signed with the project's debug key (enough to try it); a lasting key (four GitHub secrets, keystore kept by the owner) makes builds updatable in place and store-ready. The key never enters the repo or a log.
- **Cost:** Linux runner minutes are free on a public repo; the build only runs when app code changes.

## 2026-10-22: A rehearsal is a walkthrough (owner: "the rehearse feature for the workflows and stuff, they don't look like a rehearse actually"; earlier: "What am I supposed to do in this? I don't even understand.")

- **What was wrong:** four versions in a week each showed the machinery first (a practice copy, a row of people, a log, lists, End), and each time the owner asked what he was supposed to do. The pieces were right; the framing wasn't.
- **Now it tells a story:** Rehearse on a flow opens "Let's walk through {flow}" with its steps and one Start. Then, one at a time: "Now Priya gets this" → Priya's phone, with a line saying who you are and what to do → her answer → whoever is next → "That's the whole flow", what everyone got, and Turn it on. The person is told who they are and what to do at every step, and the walkthrough moves on by itself to whoever's turn it is.
- **The phones are the play-as screens** from 2026-10-20, unchanged underneath: the space checks every tap as that person. The old dashboard stays one tap away as "Behind the scenes".
- **The log tells what people said too:** a practice copy keeps each answer in its log beside what people got, so the end of the walkthrough reads as a story ("Resident was asked … Resident said: Allow"), oldest first.
- **Next:** a walkthrough can begin with a person filling in a shared form (today Start adds the sample as the owner).

## 2026-10-22: The chat reads like Claude's (owner: "I want the UI elements and stuff to look like ChatGPT or Claude, but like the layout, like us having like a list of widgets on a home page and… more home pages and stuff, like that is fine")

- **What changes and what doesn't:** the home stays pages of cards. The _pieces_ take Claude's and ChatGPT's manners, the chat first: the assistant's words are plain text on the page, full width, no bubble; the person's words a soft neutral bubble on the right (not a solid coloured one); cards (questions, confirmations) stay cards, a little rounder and airier; the rating sits quietly under the reply; on a laptop the conversation keeps to a centred readable column.
- **Why plain text for the assistant:** a bubble around every reply makes a long answer a wall of boxes; text on the page reads like a page. It also lets the reply stream into place without a box growing around it.
- **The same manners elsewhere (2026-10-23):** a row in a list is a quiet cell with a hairline edge, not a pill with a shadow; titles at 600 weight, not 800. Chrome gets lighter screen by screen as each is touched.
- **Next:** the same pass on the home's cards and the list screen: one type scale, the spacing rhythm, lighter chrome (fewer borders, softer fills), the sheets.

## 2026-10-22: Replies as they're written (owner: "I want the UI elements and stuff to look like ChatGPT or Claude… I want like UI streaming")

- **The chat shows the reply as the model writes it,** word by word in the bubble where the thinking dots were, and the finished reply takes its place. The words travel over the live socket the app already keeps open (`assistant_delta`), a few dozen messages for a long answer, not one per word; the request itself still returns the whole reply, so nothing else changes: cards, confirmations, undo.
- **What streams:** the makers called with the owner's own key (Anthropic, OpenAI, Gemini, Cerebras). Workers AI answers whole for now. A model that fails halfway has its half-answer dropped and the next model starts a fresh draft.
- **The maker's stream is put back together as the whole answer** the router reads (text, tool calls, Anthropic's signed thinking exactly as sent), so nothing about tools or prompt caching changes.
- **Next:** cards appearing as each tool finishes rather than with the final reply.

## 2026-10-22: The website is the app (owner: "let's keep the web version the same as the iPhone iOS version … the web version should be built first, and I should be able to test the web version first")

- **gigspree.in opens the app:** the Expo app's web build is the site's page at `/` and every screen has its own path (`/chat`, `/list`, `/library`). It's the same code as the iPhone and Android apps, so what's tested on the website is what the phones get.
- **The old site's pages stay at their addresses until they're ported:** sign-in and OAuth consent (`/login`, `/consent`), the admin page, settings, help, join and public links (`/join`, `/s`), shared cards (`/shared/…`), Songbook, workflow pages, records and group chats. One list (`packages/shared/src/core/site.ts`) decides for the Worker, the service worker and the old site's router. Links people were sent keep working; `/app/…` links (where the app lived before) redirect.
- **Sign-in stays on the site's page:** Google only works there, so the app on the web sends a signed-out person to `/login?next=…` and the page comes back to the app.
- **Offline on the web as before:** one service worker for the whole site keeps the app's script and fonts from the first open, and the old site's pages once seen; a browser still on the old site's worker is moved over and reloaded once.
- **Next:** port the remaining pages into the app (admin first), then delete `apps/web`.

## 2026-10-22: A quicker pipeline (owner: "is there something that can make the pipeline a little quicker?")

- **Where the time went:** a push took about 10 minutes before the app changed: 7 of them were the tests (the worker's 318 tests inside workerd), run twice (once by CI on the PR, again by the deploy), the rest install, build and deploy (about 2½ minutes).
- **Now:** the worker's tests run in three parts at the same time (`vitest --shard`), so the checks take about 3 minutes instead of 7; a branch push deploys the dev app at once (the PR's CI runs the checks, the dev app holds fake data); main's deploy still waits for the checks, but the short ones. CI's extra web-build step is folded into `pnpm build`.
- **Not changed:** the iPhone builds (TestFlight about 18 minutes, the simulator screenshots about 35: Xcode's time, on GitHub's Mac runners; the screenshots run only on PRs that touch the app, and nothing waits on them).

## 2026-10-20: Play as someone (owner: "the practice run doesn't feel like a practice run … I'll be able to use it from one role's perspective exactly as they'll be able to see it or use it, and then the other role's perspective exactly the same way")

- **The whole screen becomes their app:** in a practice run, picking a person replaces the screen with theirs: a coloured bar says "Practising as X" with Switch and Done, then their home (a greeting, their cards drawn as the home draws them, whose turn it is next) and their notifications. Before, their app was a box inside the practice screen.
- **Their cards open as they would:** a card, a list, a form or a question opens on a page drawn from what the space sends for that person (only their records and fields; only what the share lets them change is a control). Forms can be filled in, lists and a card's parts added to, values changed and questions answered, all sent as them, so the space checks each one as theirs. New: adding as them (`practice_as_add`).
- **It shows gaps in a setup honestly:** a form's link field shows only the records that person can see, as in real use; if they can see none, the field isn't there and sending says what's missing. That's the point of practising.
- **Switch** lists You and everyone in the run with what's waiting on each; a "Now it's Y's turn" card leads to the next person.
- **Next:** the real app opens shared forms and cards on this same page instead of the website (adds through the outbox), so practice and real use match exactly.

## 2026-10-16: Rehearse as each person (owner: "I was hoping for a much better rehearsal where I can rehearse with other roles also, and I can see what other people are going to see")

- **One rehearsal screen, played person by person:** "Rehearse with everyone" on a workflow's screen makes the practice copy and opens the Practice run screen. At the top is a row of people: You, then everyone the space works with (its other members, and everyone something is shared with), each with a count of what's waiting on them. You set things off in the copy's lists; then a "Rahul's turn" card says what's waiting on him and "See Rahul's app ›" switches to him.
- **Their app, as it would be:** switched to a person, the screen shows what's shared with them, drawn with the same cards their home uses, plus their notifications. Their questions have their answer buttons, and their lists can be ticked or changed. Everything is done as that person inside the copy, so the space checks it exactly as it would for them: only their shares, only the records and fields the share shows, view-only stays view-only, and nobody can answer someone else's question. Nothing is a second copy of the rules.
- **The copy keeps who-sees-what:** a practice copy now keeps the space's shares (who sees which records and fields, row limits), but not questions in flight. Its links aren't registered, so nobody outside can open it, and the people it plays aren't pinged or told; only the person practising is in it. The space's other members are remembered, so they can be played and asked.
- **Questions waiting on you** show in your own view with their buttons. "Quick run in words" (the first part) stays as the fast check; the live rehearsal is the main button.
- **Not yet:** a member's full view of the space (they see everything, as you do, so the screen says so instead of drawing it), forms, and copies that end by themselves.

## 2026-10-16: Soft coloured cards (owner: "should we have colored cards… softer colored cards so that it looks good in dark mode and light mode… instead of having that small dot")

- **Every card is filled with a soft wash of its list's colour:** in light mode the colour laid over white at 10%, in dark mode over the card grey at 14%, so it reads as calm in both (`CARD_TINTS` and `cardTint` in `packages/cards/src/native/theme.ts`). The edge is the same colour a little stronger. Text, ticks, money and the "left" pills keep their own colours, so nothing becomes hard to read and warnings still stand out. The "Next up" card keeps its deep blue.
- **The list tiles** (All lists, a space's lists) are filled the same way, with "See all" in the list's colour; the small dot is gone.
- **Every list has a colour of its own:** a few everyday words still pick a fitting one (money, reminders, people, home); any other name gets one of six by its letters, the same every time, instead of grey. Grey stays for things that aren't lists.
- **Next:** a colour chosen in the chat ("make Expenses green"), kept on the list, so two lists that land on the same colour can be told apart.

## 2026-10-16: No band or gig words in what people see (owner: "is this a default message… I've told you repeatedly that this is not a gig specific app or a band specific app")

- **What was wrong:** the Chats screen's empty state said "Talk to your band and family here", a fixed sentence written into the app, not something it knew about the person. The new-group box suggested "Band", a chat idea said "call the venue", and the assistant's own instructions gave "the band" and "by venue" as examples.
- **Now:** everyday words ("Talk to the people you share things with", "e.g. Flatmates", "pay the electricity bill", "a home, a trip or a team", "by category, by person"). `PROMPT_VERSION 2026-10-16c`.
- **So it stays fixed:** `apps/web/test/neutral-words.test.ts` reads the text people see in the phone app (`apps/mobile/app`, `apps/mobile/src`), the cards package (`packages/cards/src`: the assistant's card catalogue and the gallery's samples, reachable from Help) and the assistant's instructions (`core/assistant/service.ts`), tests aside, and fails on band, gig, venue, rehearsal, setlist, guitar, soundcheck or musician, comments and the scripted test sentences aside. AGENTS.md's "Don't" list says the same. The old gig and music modules keep their own words until they are replaced.
- **The name made the model guess (2026-10-17):** asked to help a new person start, the assistant offered gig fees, band expenses and songs to learn as examples. None of that was in its instructions: it guessed from the app's name. The instructions now say the app is for anything despite its name, never to assume what the person does, and to take examples from everyday life or from their own lists and memories. `PROMPT_VERSION 2026-10-17a`.

## 2026-10-16: A home you arrange (owner: "I don't think I want these pre-built pages… at the start when there is no data, it should be like a blank canvas and there should be a button which says start building… like how iOS has… you can delete an app icon from the pages, and if you want to add it back you can go to another menu")

- **No pre-built pages:** "Now", "My cards", "Shared with you", a page per space and "All lists" are gone as pages. The home is the person's own pages of cards, like a phone's home screen. Lists and views are where data lives; the pages only arrange cards.
- **The library** (the grid button at the top) has every card the person could have: each saved view, each list that has no view (the whole list), every space's (not a chat's home, not a practice run), everything shared with them, each question waiting, and two from the app: **Now** (owner's choice: a card, not a page; it shows the soonest thing coming up on the home's cards) and "What it remembers". Each says which page it's on, or **Add**; a list's card opens the list. "Recently deleted" is at the bottom.
- **New cards land on the last page by themselves** (owner's choice), a new page when the last has 12: a list made in the chat, something shared, a question waiting. From then on the card is "seen", so one the person removed stays off (in the library).
- **An empty space shows in the library (2026-10-17):** a space with no lists has no card, so a space made before its lists (the owner's "Society gate": the space was confirmed, then Careful couldn't run) was nowhere to be seen. The library now lists each such space as "Nothing in it yet" with **Start**, which opens the chat in that space with "Set up the lists for this space" ready to send. The "Careful isn't available" reply no longer says it can be done by tapping (setups are made only in the chat): it says nothing more was set up, what was confirmed is kept, and to ask again later.
- **Arranging:** hold a card: move it within the page, "Move to the next page" / "Move to the page before" / "Move to a new page", or **Remove from home** (the data stays). Empty pages go.
- **A new account is a blank canvas** (owner's choice: no starter lists, which the server already didn't make): "Your home is empty", **Start building** (opens the chat, which asks what they want to keep track of and sets it up), and the library.
- **Where it's kept:** the layout (pages of card keys, and every key shown) is in the person's Personal space, theirs alone (`GET/PUT /api/me/home`), saved through the outbox so arranging works offline. The first time a home loads after this change, its old pinned cards go on page 1 with Now first, and everything else counts as seen, so nobody's home floods.
- **Not yet:** dragging a card across to another page (the menu moves it), the chat arranging the home ("move spending to page 2"), and chat homes, which keep their own pinned cards.

## 2026-10-16: A practice run that says what to do, with stand-ins (owner: "I created that workflow, and I clicked rehearse it… What am I supposed to do in this? I don't even understand.")

- **It starts from the workflow:** "Rehearse with everyone" opens the practice run on that workflow: its steps in words and one button, **Start**. For a workflow that runs on new records ("when a visitor is added") Start adds a sample record with made-up values (text "Sample …", today's date, the first choice, a link to the first record of the linked list; nothing personal); for one that runs on a change or a date it runs now on the list's newest record; a scheduled one runs now. Then the whose-turn card leads, as before. "What happened" shows above the copy's lists.
- **Stand-ins for roles nobody fills:** in a practice copy, a step that would ask or tell the person in a field (the flat's Resident) when that field is empty, or names someone the space doesn't know, goes to a stand-in for that role, "Resident (stand-in)". It's in the people row like anyone, with its own view ("Made up for this practice run: in real use, the person in that field gets exactly this") and its answers count. Only in practice copies; a real run still asks nobody.
- **Linked records in messages (a real bug, not only practice):** a workflow's message with a link field, "at the gate for {Flat}", came out empty ("at the gate for ."), because links are kept apart from a record's values. It now shows the linked records' titles, and {Link.Field} in a message ({Flat.Resident}) shows that field of the linked records.

## 2026-10-16: Dictation, deleting a workflow, and not finding one (owner's screenshot: the sentence dictated twice; "I can't delete workflows from here… remove it from the workflow screen")

- **Dictation wrote the words twice:** every text box was "controlled" (the app set its text back on each change), which fights iPhone dictation while it's still adding words. The app's one text box (`TextInput` in `packages/cards/src/native/text.tsx`) now keeps its own text. Only changes the app makes on its own reach it: emptied after sending (cleared in place, the keyboard stays up) or filled in (it starts again with that text, focused if it was). What the person types or dictates, and the app's echo of it, never comes back. Every screen keeps using `value` as before.
- **Deleting a workflow:** the assistant's quick mode didn't know workflows and rules are setup work, so it said it couldn't delete one instead of handing over to the careful mode (which can, after a confirm card). Its instructions now name workflows and rules. A workflow's own screen also has **Delete workflow** (two taps), since screens may delete what the chat made.
- **"I've made it" before Confirm (owner's next screenshot):** nothing is made until the person taps Confirm (the server only runs a card's action on the tap), but the reply under a workflow card said "I've made the Visitor approval workflow", which read as if it had already happened. What the model gets back for a card now starts "NOT DONE YET" and tells it to say what the card will do and ask for the tap; the prompt forbids "I've made / added / done" before it. And it does what was asked: asked to delete something it can't find, it says so (with the closest names) and never makes something new instead (it had built a new visitor-approval workflow when asked to delete "mygate").
- **Not found:** before saying a list, workflow or rule doesn't exist, the assistant looks in the person's other spaces, and says which name it found closest (speech-to-text misspells names). It never sends people to a screen or button instead of doing the thing. `PROMPT_VERSION 2026-10-16g`.

## 2026-10-16: "My day" is now "My cards" (owner: "rename my day")

- The home's second page, the person's own pinned cards in the order they keep (Now is the assistant's), was called "My day", which read as if it were about today. It's now **My cards**. Nothing else about the page changes; a home saved on the device shows the new name on its next refresh.

## 2026-10-16: Start over from a GitHub job, never from the app (owner: "having the clearing the data option in the admin panel will be very unsafe… I could clear it by mistake"; scope: "everyone's data and mine also… individual accounts also… only while I'm testing")

- **What it erases:** every account (yours too: everyone signs up again), every space, list, record, card, rule, workflow, chat, memory, group chat, share, search index and inbox, in the dev app or the real one. **What it keeps:** the app's settings (the Google Drive link, alert settings, push keys), the monitoring state, the AI budget (this month's spend still counts against the cap, so a reset can't reopen spending) and the database's migrations. The owner stays the owner (the `ADMIN_EMAILS` secret, not a row).
- **Where it lives:** a GitHub Actions job, "Start over (test phase only)" (`.github/workflows/start-over.yml`), started by hand from the Actions tab. Nothing in the app (no admin button, no API a session or token can reach) can start it.
- **What stops a mistake:** the words ERASE EVERYTHING and today's date in India typed into the job; the real app only from `main`; a backup to Drive first, and in production no erase at all if that backup fails. The Worker's reset path (`/api/internal/reset`) answers only while the job runs: the job sets a one-time `RESET_TOKEN` secret, uses it, deletes it at the end (even after a failure) and checks the path is a 404 again. Without the secret the path is a 404, which a test checks. **While the secret is set the app is closed:** every other request gets a 503 ("being reset"), queued changes are dropped and scheduled jobs skip, so nothing new is written between the backup and the last erase (Codex on the first version: a request mid-run could leave data behind once D1's index to it was gone).
- **How it erases:** the job lists every object that holds data through Cloudflare's API (the deploy token reads them), the Worker erases them in batches of 50 (`wipe()` on each object class: alarm, tables and data gone, the instance thrown away), lists again after each pass (an object's own alarm may still write to another), and only once a pass finds nothing (at most five passes) empties D1 in one transaction. A run that stops part way can be run again. The log shows counts only, never an id's contents.
- **Skipping the backup, by choice (owner, 2026-10-16: "add the skip backup option", after the first real-app run stopped because Google Drive wasn't connected):** the job has a fourth input, "Backup to Google Drive first": **required** (the default, as above) or **skip if it fails**. The backup is still tried either way; with "skip if it fails" a failed backup on the real app is a warning and the erase goes on, and what was erased can't be brought back. Nothing else changes: the words, the date, `main` only, the one-time path.
- **An erase is on disk before the object is thrown away (2026-10-16, the first real run):** every erase came back failed and the same objects still held data on each pass. Throwing the object away right after deleting can lose the delete, so `wipeStorage` now waits for it to be on disk (`storage.sync()`) first; when an erase still fails, the log says why in fixed words (the error class and a category, never its message, which could carry someone's words).
- **Done when a pass erases only empty objects (2026-10-16, the third run):** every erase succeeded, yet Cloudflare's listing kept showing the same 19 objects as holding data (an object makes its empty tables again when it wakes for the erase). So each erase now answers whether the object held anything first (rows past its schema bookkeeping, or key-value data; the search index counts only its documents, since its full-text setup is made on every wake), and the job goes on to the database once a pass finds nothing or erases only objects that held nothing. Counting objects across passes was not enough (Codex review): one object emptied and another newly written would look the same.
- **The path counts as open only once it answers steadily (2026-10-17, the fourth run):** the probe saw the path open, then the backup and the first erase landed on copies of the Worker that didn't have the new secret yet and got a 404 (nothing was erased). The job now waits for six answers in a row before going on (and six 404s in a row before calling it closed), and retries each step's request a few times (erasing is safe to repeat; the backup is tried again only on a 404, when nothing ran, since each backup is a new Drive file).
- **At go-live the job goes:** the workflow file is deleted (STATUS "Before going live"), and with it the only way to open the path. A person erasing their own account, which the App Store asks for, is a separate, per-person feature for later.

## 2026-10-16: Spaces are the projects (owner: "something like projects in ChatGPT and Claude… maybe we shouldn't call it projects"; "Yes, your spaces idea is fine")

- **What a project is elsewhere:** a folder of chats with its own files and its own standing instructions, so a conversation about one thing starts with that thing known. The app already has the unit for this: a **space** (its own lists, records, cards, people). Rather than a second folder-like thing beside spaces, a space _is_ the project. The name stays "space" in the app.
- **Three things make a space a project, built in this order:**
  1. **Instructions per space** (`PUT /api/spaces/:space/instructions`, `GET /api/spaces/:space`): standing words from the person ("money is always split four ways", "dates are in IST") that go into the system prompt of every chat in that space, never into another space's. Whoever can arrange the space can set them. Only the length is in the audit log.
  2. **Memory per space:** a memory has a `space_id`. One remembered in a space's chat belongs to that space; one remembered in Personal (`space_id` null) is known everywhere. The assistant in a band's chat sees the band's memories and the Personal ones, never another space's. Forgetting works on either.
  3. **Chats per space:** a chat has a `space_id`; `GET /api/chats/current?space=` opens the latest chat of that space (the same two-hour rule) or a new one; `POST /api/chats` takes `space`. In a space's chat every tool that takes a space works there by default (the model can still name another), so "note the PA needs two DI boxes" from the band's chat lands in the band's Notes. The main chat and chats with no space are Personal.
- **A person's own spaces** (`POST /api/spaces`, at most 20, one name once): until now a person had Personal and the spaces behind group chats; now they can make a space for a band, a trip or a house, on their own, from the assistant (`new_space`, a card to confirm) or a screen. Sharing it is the existing people step.
- **Why not a "project" on top of spaces:** one more noun to learn, and two places for the same lists and people. Why not instructions in the one Personal memory with "when in the band…" words: the model would have to sort them per message, and a collaborator with only the band shared would see Personal's words.
- **The phone and web:** the home's pages are the spaces (the next slice): swipe to a band's page and the bar asks in that band's chat; the chats sheet names the space of each chat.

## 2026-10-16: A setup card is checked when it's proposed (owner's screenshot: "Failed. A quick add can't fill in Flat; ask the assistant instead", after Confirm)

- **What was wrong:** the assistant's setup card (a visitor gate for a housing society: Flats, Visitors, a guard's quick add) was only checked when the person tapped Confirm. The check refused the quick add because Flat is a link, and the person got a failure on a card the assistant itself had written, with "ask the assistant instead" as the advice.
- **Now:** a proposed setup is made all the way through inside a transaction that is rolled back (`checkSetup`), before the card exists. Any refusal goes back to the model as a tool error, the way a wrong name does, and the model fixes the proposal (drops the link from the quick add, or makes the field optional) before the person sees anything. The same body (`applySetup`) runs for real on Confirm, so the two can't disagree. Imports and bulk changes already worked this way (`previewImport`, `previewChange`); setups were the gap.
- **The rule a quick add follows** is now in the tool's own words: plain fields only, never a link or a person, every required field included. The real fix for the gate guard is a quick add that can _pick_ a flat from the list; that's a screen feature, next.

## 2026-10-16: One bar (owner: "why have another button when the chat can do the same?"; "if we are offline… it should just work as a search")

- **The home's bar is a text field that searches as you type and asks when you send.** Type, and what you have appears above the bar at once from the device (lists by name, cards by title and rows), then from the server's index a moment later (records and chat messages you can see); tap a match to open it (a card opens its list; a record, the chat about it). Press send, or the "Ask: …" row at the top of the matches, and the words go to the assistant: the chat opens with them already sent (`/chat?ask=…&send=1`). The separate search button and sheet are gone; the tour's "find anything" step points at the bar.
- **Offline it is a search bar and nothing else** (the owner's rule): the send button becomes a magnifier, Return searches, nothing is queued as a message, and a line under the matches says so. Only the device's matches show. The decision comes from `expo-network`'s state; a collaborator without the assistant gets the same search-only bar online too.
- **Why keep instant local search rather than send everything to the model:** a model call costs a few seconds, a few paise and a connection; a name you already know should open in one keystroke, on stage with no signal included (the stage rule). The bar does both without a second button.
- **Not yet:** the keyboard lifting the matches on iOS is the keyboard-room hook's job once a device confirms it; the list screen's own bar stays as it is (it adds to one list).

## 2026-10-16: Chats like Claude (owner: "I want it to work like Claude and ChatGPT"; "very often I need that context beyond 24 messages")

- **What was wrong:** one endless chat, opened at the bottom of everything ever said, and the model given its last 24 messages whatever they were: last week's reminders carried in, something from an hour ago sometimes cut off. The owner felt both.
- **A conversation is the unit, as it is for Claude and ChatGPT.** The app opens on the _current_ chat (`GET /api/chats/current`): the latest one if it was used in the last two hours or is still empty, else a fresh one. "New chat" starts one on purpose. Every chat stays in a list (newest first, grouped by day; the first chat, everything from before, last as "Earlier conversations") and can be continued from there whatever its age. The server already kept several chats (chat-first step 3); the phone now opens on them.
- **The model reads the whole chat, never a count.** `context()` returns every turn. Once a chat passes about 12,000 tokens (48,000 characters), the older turns are folded into a summary by the everyday model (`summariseIfLong`, one call now and then, after the reply is sent, "Tidying up the conversation…" in the progress words), kept in the chat object's meta with the row it covers; the newest six turns stay verbatim, and the summary travels as the first exchange of the conversation. Nothing is lost at a boundary: the next fold reads the previous summary first. Most chats are short, so most requests carry less than before.
- **Why not fold older days under a divider instead:** continuity is memory and the lists, not the thread; a list of chats is the model people know, and it keeps each request small without a cut-off.
- **The home's first frame** (the same conversation: "the upper screen is empty… a user might not know it's loading"): the greeting and the date draw at once, the saved home from the device shows in the first frame with "Updating…" by the date while the fresh one loads, and a first launch shows breathing placeholder cards (`Skeleton`) instead of a blank page. Offline-first rule 17, applied to the home itself.
- **Not yet:** deleting a chat from the sheet (the server has it; a long-press menu next), a title the model writes (the first message names a chat, as before), and the one-bar search (the home slice).

## 2026-10-15: GPT-6 Luna measured, GPT-6.1 Sol waits for the Responses API (owner: "Why didn't we include these models in our tests?")

- **Luna** at the everyday level, three runs of every case: 161/165, equal to Haiku 5.5 on right answers, every Hinglish and date case, about a second slower and roughly three times the cost a message by the run's own counts (`docs/scorecard/2026-10-15-gpt6.md`). Haiku stays the pick; Luna is noted as the first other maker's model that would do the everyday job as well, a fallback should Anthropic's API or price change.
- **Sol** could not be measured: OpenAI's chat-completions endpoint answered 400 on `reasoning_effort` with "low", "none", nothing sent and (2026-10-16, the owner's "try it") "high". Four tries is enough; the next step is the Responses API in the client (`effort: "model"` stays on the entry so a later run sends nothing on chat completions), which would also let the GPT models think with tools. No more scorecard runs on Sol until then.
- **A correction:** the first in-chat figure for Luna (≈ ₹0.19 a message) divided a run's cost by all three repeats; the right reading is ≈ ₹0.57. Scorecard docs quote "per run of the suite" divided by the suite's case count, as the Haiku doc does.

## 2026-10-15: Haiku for every day, Sonnet for setups (owner: "Turn them on")

- **What:** the live app's assistant now uses Claude Haiku 5.5 for everyday messages and Claude Sonnet 5.5 for setups (`AI_EVERYDAY_MODEL`, `AI_SETUP_MODEL` in `wrangler.jsonc`, dev and prod; both `ready: true` in `models.ts`). The owner picked them after the comparison: Sonnet 21 of 21 on the setups scorecard (`docs/scorecard/2026-10-15-setups.md`), Haiku the best of the small models on core and hard and the cheapest frontier one. Each call runs on the owner's prepaid Anthropic credit (no auto-reload) and is also reserved and settled against the app's ₹2,000 monthly cap and the per-person cap, so the cap rules hold unchanged.
- **Fallback, not a cliff:** `modelsFor` puts the picked model first and the other ready, funded models of that level behind it: an everyday message goes to Haiku, and to GLM 4.7 Flash (free) when Haiku fails, the key is missing or the cap is reached; a setup goes to Sonnet, and waits ("needs credit") when it can't. A picked model that isn't funded (no key) isn't offered at all, so "smart available" stays honest.
- **Cost (about):** ₹0.15 a message on Haiku, ₹2.65 a setup on Sonnet; roughly ₹200 a month at today's use, far under the cap. The admin panel's AI section shows the two models ("Claude models: Claude Haiku 5.5 / Claude Sonnet 5.5") and the other makers' keys separately.
- **Not changed:** the comparison keeps running through the scorecard with other models (`model=`, `setup_model=`); Opus for setups waits for the owner's call (about five times Sonnet's price); the OpenAI and Gemini keys stay scorecard-only.

## 2026-10-15: Questions that act, second part: the most picked answer sets a plain field

- **What:** a question in a chat can be about a plain field of a pinned record (one value for everyone: a choice, a text, a date or a date-and-time), not only a personal one. The most picked answer sets the field. The asker chooses how: **Ask me first** (the default: the card shows "Set Dress to Black" to the asker and the chat's admins once one answer is clearly ahead; a tap sends it) or **Set it as the votes come** (`apply: auto`: whenever one answer is clearly ahead and it isn't what was last sent, it's sent). A tie sends nothing. The card shows what was last sent and how it went ("Dress set to Black ✓", "Setting…", "Couldn't set…").
- **Who writes, and as whom:** the record's space writes the field as the person who pinned the record (the share's creator), with their role there deciding (a viewer can't), through `applyFromChat`; the chat queues each send (`poll_apply`) and its alarm sends them in order with a key. A refusal for good (card taken off, field removed, the pinner can't write there any more) is marked failed on the card and dropped; only a conflict is retried. Nothing is written to the space in the request.
- **Answers must fit the field:** the space checks each answer when the question is made (`chatPollField` with the options): a choice's own choices, in the field's spelling; a date or date-and-time the field can store (the stored value is kept with the question); any text. A money, number, link or other field can't be set by a vote (400).
- **Why "ask me" is the default:** the asker is accountable for the record; auto is there for the cases where the vote _is_ the decision (what to wear, which day). Both are the asker's choice on the sheet, per question, never a setting.
- **Phone:** the Ask everyone sheet lists plain fields too ("Dress · Test Taj night"); a choice's answers are its choices, a text or date field takes typed answers (with the date shape shown); the Ask me first / Set it as the votes come chips. The card tells everyone what the question sets and when.
- **Not yet:** schedules (ask again every week), and a question that sets several fields.

## 2026-10-15: A yes/no never set is a no (from the scorecard's `open-reminders` miss)

- **What:** filtering a yes/no field with `eq false` (or `ne true`) finds records that have no value for it as well as those set to no; `eq true` finds only those set to yes. A reminder never ticked is open; the list screen already shows it unticked, so the find tool now agrees.
- **Why:** two models (Cerebras, Haiku) asked for open reminders with `Done = false`, got nothing (the open one had never been set), and told the person there were none. A model making the natural call and being wrong because of our storage is our bug, not a miss. `find-boolean.test.ts`.

## 2026-10-15: Try the small frontier models (owner: "Okay let's try haiku… we should also try an equivalent gpt… Is there an equivalent gemini? Let's compare all three")

- **Why:** the everyday misses that are left (a Hindi day word, weekday arithmetic, a filter that found nothing and gave up) are what small open models get wrong and frontier models don't; no scaffold closes that gap (the prompt already lists the coming week by name and GPT-OSS still slipped). The owner's rule stands: no rule engine for meaning, no date parser. The honest lever is a stronger small model, so it's a cost question, answered by the scorecard.
- **What:** the makers' smallest current models at the everyday level, each on the owner's own prepaid credit and key, called straight: Claude Haiku 5.5 (Anthropic, `ANTHROPIC_API_KEY`, done), then GPT-5.4 nano and mini (OpenAI, `OPENAI_API_KEY`) and Gemini Flash-Lite (Google, `GEMINI_API_KEY`) as the owner adds them. Each is a `MODELS` entry with `ready: false`: the scorecard tries it (`model=` on the workflow), the app doesn't, until one wins and is made ready.
- **Money:** a provider's own credit is the hard stop (no auto-reload anywhere, the owner put in $5 at Anthropic); on our side a Claude call is reserved and settled against the ₹2,000 cap like a paid model (`route: paid`, funded by the key rather than the Cloudflare credit route), so the app's cap applies too. Prices in `models.ts` are the makers' list prices.
- **How OpenAI and Google are called:** the OpenAI chat-completions shape (`client.ts` `callChatCompletions`, the same call Cerebras uses, with a per-maker body: `reasoning_effort: low`, no temperature for the reasoning models), OpenAI at `api.openai.com`, Gemini at the Gemini API's OpenAI-shaped endpoint, so no third conversion is needed. Model ids `gpt-5.4-nano`, `gpt-5.4-mini`, `gemini-3.1-flash-lite` (the makers' current smallest as found 2026-10-15; confirmed by the first run).
- **How Claude is called:** the Messages API with the key (`client.ts` `callAnthropic`): the chat-completions conversation crosses over (`toAnthropic`: system lines as the cached system prompt, tool calls as `tool_use`, replies as `tool_result` in the following user turn) and back (`fromAnthropic`); thinking stays on at `effort: low` (it can't be turned off on these models), room for it in `max_tokens`; a refusal, no credit or a rate limit is a ModelError, so GLM answers. Nothing is logged at the provider by us; the privacy page says messages may go to Anthropic while the comparison runs.
- **How to judge:** three runs of core and hard each, side by side with GLM 4.7 Flash and GPT-OSS at Cerebras: right answers, median time, cost a message. Only then does the owner pick the everyday default and who gets it.

## 2026-10-15: Questions that act (first part; "Ask everyone", next part)

- **A question in a chat can fill in a pinned record.** When the chat has a record pinned ("Chat about this") and that record has a personal yes/no or choice field (one answer per person: "Playing?", "Lift"), an admin, or whoever pinned it, can ask everyone and tie the question to that field (`about`). Each person's answer in the chat becomes their own answer on the record; changing it changes the record, taking it back clears it. The answers offered follow the field: Yes / No / Maybe for a yes/no (Maybe clears), the field's own choices for a choice.
- **The record's space does the writing, with the usual checks.** The chat keeps the answers to send (`poll_out`) and its alarm sends each to the record's space in order, with a key, as that person through the share (`answerFromChat` → the same path as a tap on the shared card: the person must be in the share, the field must be personal). A card taken off, a field removed or a person who left drops their answers quietly. Nothing is written to the space in the request.
- **Why personal fields first:** they're the one kind of field where "Dev said Yes" has an exact meaning with no one deciding for anyone else, so no approval step is needed. Plain fields (one value for everyone: a call time, a date) are the next part, with the asker's Auto / Ask-me choice before the winning answer is applied; schedules after that.
- **Phone:** the Ask everyone sheet shows "Answers fill in" chips when the chat has pinned records with such fields; picking one locks the answers to the field's. The question card says what it fills in.

## 2026-10-17: The owner sees why the assistant couldn't answer (owner: "Why was careful not available? … I know the consumers don't have to know, but I should know, right?")

- **What was missing:** when every model for a level was passed over, people got "Careful isn't available right now" (or "I can't answer right now") and nothing recorded why. A failed call was logged, but a model passed over for a missing key, the monthly cap, a person's share of it, or the free daily allowance left no trace.
- **Now:** each model passed over or failed gets one line in fixed words: its name and the reason ("no key", "the monthly AI cap is reached", "this person's share of the monthly AI cap is used", "the free daily allowance is used", or a failed call's kind from `modelFailure`: key refused, out of credit with the provider, rate limited, timed out, the provider had an error, empty answer, declined, needs AI credit, not set up). The provider's own message never goes anywhere, since it can echo what was sent.
- **Who sees it:** the app's owners (ADMIN_EMAILS) see it under the message ("Why (only the app's owner sees this): …") in their own chat. Everyone else gets the plain sentence. Each reason is also counted in that request's numbers (`model:<reason>`), so the admin page's AI numbers show which reasons happen most.

## 2026-10-17: Search finds my conversations with the assistant (owner: "I know that one of my chats contains security … I can't see it in the search results"; asked, chose "Yes, mine only")

- **What it covers now:** besides records and chats with people, the bar's search finds what the person and the assistant said in the person's own conversations. A hit reads "<conversation title> · with the assistant" and opens that conversation.
- **Only theirs:** the words go into the person's own search index (`search:<user id>`), never anyone else's, and each hit is checked against the person's chat list when searched, so a deleted conversation drops out. Tool calls, tool results and notes are not indexed.
- **How:** each conversation's object sends its new words to the index from its alarm (rule 16), keeping how far it got (meta `search_upto`); by meaning too when the embedding model answers. A conversation from before this catches up the first time its object wakes, and the main chat wakes the person's other conversations once. "Rebuild search" sends every conversation's words again.
- **Then, everything I'm in (owner, same day: "I actually want everything that I'm involved in to be searched … a shared space … my own personal thing … chats … lists … anything"):** search also finds (1) a record by its comments (the newest 20 are part of its entry; a comment added or deleted queues the record again, `search_commented`, since comments aren't in the change log devices sync from), and (2) by name: my spaces, the lists, saved views and workflows in every space I'm in (`SpaceObject.searchNames`, role-checked), things shared with me, and what the assistant remembers for me. Name matches come first ("item" results), two letters at least. Other people's own conversations with the assistant stay theirs: "everything I'm in" never includes someone else's private chat.

## 2026-10-17: Questions with answers to tap (owner: "It would be nice to have interactive follow-ups like this … like Claude basically")

- **What:** when the assistant needs the person to choose before it goes on (which of a few ways, yes or no, which list), it asks with a card: the question, 2 to 4 answers to tap (each a short label and one line on what it means), and "Other…" to type their own. Open questions (a name, an amount) are still asked in words.
- **How it works:** an `ask_choices` tool at both levels (alongside hand_over / hand_back, not an operation: it changes nothing). Its arguments are checked (`ChoicesArgs`); the turn ends there (outcome "asked"), and a chat item `role: "choices"` with `choices` (`ChatChoices` in shared) is stored (`messages.choices_json`, a chat-object migration). Its `text` says the same in words, so an older app still shows it. The tap is simply the person's next message, so the model reads it like any answer.
- **On the phone:** a card in the chat (`app/chat.tsx` Bubble): the question, a row per answer with its line, "Other…" (focuses the message box). Once answered (the person's next message), it's a record: the picked answer marked ✓, the rest faded, nothing to tap.
- `PROMPT_VERSION 2026-10-17b`: the instructions say when to use it.

## 2026-10-17: Sonnet for every day, for now (owner: "For now can we just enable Sonnet? Haiku is not doing very well. I want to try with Sonnet first and then if needed we'll move to Haiku")

- **What:** `AI_EVERYDAY_MODEL` is `claude-sonnet-5-5` in both environments, so Claude Sonnet 5.5 answers everyday messages (Quick) as well as building setups (Careful). If Sonnet fails, GLM and then Haiku answer, as before.
- **How:** `modelsFor` takes the picked model from its own level or a higher one (it took only the level's own before), so a stronger model can answer every day; never a weaker one building setups. The everyday level keeps its own tools and its hand-over to Careful.
- **Cost:** Sonnet costs about 20 times Haiku per message ($2/$10 against $0.10/$0.50 per million tokens). The ₹2,000 monthly cap and the per-person cap are unchanged and still stop paid calls at 90%. Going back to Haiku is one line in `wrangler.jsonc`.

## 2026-10-18: One set of instructions per request (owner's screenshot: "Trying a stronger model…" then "Careful isn't available")

Claude keeps its reasoning between steps as signed thinking, and the API accepts it back only while everything before it is the same: the instructions, the tools and the earlier messages. The app rebuilt its instructions at every step (they carry the time to the minute, the lists after a setup and the memories after "remember") and changed them, with the tools, when Quick handed over to Careful, so Careful's call was refused and the person saw "isn't available". Now each level's instructions are made once per request and reused for every step, and when the level changes, this request's earlier thinking is dropped (the words of the steps stay). The next request picks up the new lists and memories. Tested with the fake model, which records the instructions it receives.

## 2026-10-18: Pick the model; cards open up; confirm in one tap (owner: "there should be 3 models in the model selector: auto, quick, and careful"; "the widget or the card should be maximized"; "I had to tap each one of them")

- **Pick the model, for now.** Under the chat's title, Auto ▾ opens a choice of Auto (Quick, with Careful for setups and when Quick fails the app's checks twice), Quick (stays on Quick; only a setup, which needs Careful's tools, still hands over) and Careful (every answer). The pick is kept on the device and sent with each message (`model`); Careful is greyed when it can't answer (no AI credit). The owner may remove the picker later.
- **A card opens up.** Tapping a card on the home opens it full height in a sheet, every row shown and still working, with Open list and Ask about it; it no longer opens the chat. Cards in the chat are drawn the same way (as tall as what they hold), so nothing is cut off; on the home a card keeps its cell's size.
- **Confirm all.** When the assistant leaves two or more cards to confirm, a bar above the message box says how many, with Review (goes to the first) and Confirm all (in the order proposed, stopping at the first that fails), then shows the newest message, where what they made appears.
- **Home cards fit their content (later the same day; owner: "this widget is still like half").** A card that takes the whole width of the phone is exactly as tall as what it shows (its size still decides how many rows); only narrow cards keep the fixed cell height, so two can sit side by side. In a card that fits its content, a row's chips wrap onto a second line instead of running off the edge.

## 2026-10-18: Try A2UI for cards (owner: "check out the dynamic UI that ChatGPT makes… controls that can be linked to each other"; chose A2UI after comparing it with json-render, Tambo, Thesys, MCP Apps and our own format; "start the trial")

**What A2UI is:** Google's open format for an agent to describe a screen from parts the app approves: the layout (`updateComponents`) is separate from the data (`updateDataModel`), parts bind to the data by path, and controls write back to it, so a card can stay live and shared while only its data changes. Google ships its core (`@a2ui/web_core`, Apache-2.0) and players for the web, Flutter and Angular, none for React Native; one community attempt (sivamrudram-eng/a2ui-react-native, 5 commits, an old version) has been quiet since January, and the A2UI team's issue for it (google/a2ui#428) welcomes contributions.

**The trial (this PR):** `@a2ui/web_core` 0.14.0 is added to the phone app (its only new dependency; it brings `@preact/signals-core`, `zod` 3.25 and `zod-to-json-schema`). Only its root entry is used, because its versioned entries also load the web (Lit) players; that entry runs in the web build and compiles for the iPhone (Hermes), with no Lit in either bundle. `src/a2ui/player.tsx` is a small React Native player on the core's own `ComponentContext` and `GenericBinder` (no app imports, so it can become a shared package); `src/a2ui/parts.tsx` is the app's parts in its own look (Column, Row, Card, Tabs, Text, Stat, Picker, List, CheckRow), declared with `zod/v3` because the core reads Zod 3 schemas. `app/a2ui.tsx` (from the cards gallery, "Try the new kind of card") draws an expenses card from A2UI messages with made-up data: the picker and the ticks write into the card's data, the app works out the figures from it, and "Build again" sends the card a piece at a time.

**What it showed:** the core needs no porting; linked controls, lists repeated over data, two-way ticks and piece-by-piece arrival all work; the player is about 120 lines. Still to prove on a real iPhone (TestFlight): the core's patterns under Hermes at run time.

**Next if it holds:** bind a card's data to real lists (offline copy) and its actions to the operations, teach the assistant A2UI with worked examples, stream cards from the server, then offer the player to the A2UI project.

**Rule reworded:** "no code execution" becomes: code an AI wrote runs only in a sandbox with no network, every read and write through the operations (the owner wanted the running of code to be safe, not banned). Nothing runs AI-written code yet; A2UI cards are data, not code.

**Later the same night (owner: "try complex UIs also… build the complete thing"):** the catalogue moved into `packages/cards` so the server can teach and check the assistant with the same definitions: `@assistant/cards/a2ui` (plain: 25 parts, 25 functions, `cardProblems`, `cardGuide`, `cardMessages`, worked cards in `demos.ts`) and `@assistant/cards/native` (the player and every part drawn in the app's look). Parts: Column, Row, Grid, Card, Section, Tabs, Divider, Text, Stat, KeyValue, Badge, Progress, Notice, Picker, Chips, Slider, Switch, Radio, Field, Button, List, ItemRow, CheckRow, BarChart, LineChart; every part takes `visible`. Functions the card runs itself (safe, no network): sum, count, average, max, filter, groupSum, includes, add, subtract, multiply, divide, round, loanPayment, growth, equals, not, isSet, pick, text, money, and the actions set, toggle, select, removeItem. Inputs must be bound to a path (a literal couldn't keep the person's choice; Codex on PR 161), and an unbound one is drawn greyed. New dependency: `react-native-svg` 15.15.4 (the SDK's version) for the line chart. Worked cards: Invoices (tabs, linked figures, filter chips, rows that open to change status or delete, insights), Loan calculator (three sliders drive the instalment, totals and bars), Monthly budget (a field, a switch that hides a slider, figures, a savings line).

**Step 2 (same night): the assistant designs cards in the chat.** A new assistant tool, `show_card`, takes an A2UI card (parts and data) and `sources`: a data path filled with a list's records each time the card shows (its id, title and each field by name), so a card stays on the real data and never copies it. The server checks every card with the same `cardProblems` the app uses and sends the problems back in words, so the model fixes its own card; the tool's description is `cardGuide()` (the parts, functions and rules), so the model learns what it can draw from the app itself, not from its training. A change made on the card to a record's plain field (text, number, money, date, yes/no, choice; never a formula or a personal field) saves through the outbox as an ordinary record update, so the space's object checks it, logs it and can undo it. "Pin to home" saves a pinned view whose card holds the design (`card.ui`, checked again by the space's object). The Worker now depends on `@assistant/cards` (its plain entry, with `@a2ui/web_core`) so both sides check cards the same way (the Worker grows from about 705 KB to 851 KB gzipped; the Free plan allows 3 MB). The old Svelte app shows a line instead of the card.

**Step 3 (2026-10-19): the richer parts box.** The owner found the cards plain next to ChatGPT's ("this is not looking like ChatGPT level"). ChatGPT writes code and can draw anything; our assistant picks from approved parts, so the parts decide the ceiling. The box grows from 25 to 47 parts and 25 to 42 functions: headline figures with their change and a trend, tiles, rings, a countdown, steps, accordions, a compact switch, search, − +, stars, a day picker, columns (stacked), a donut, sparklines, a day heatmap, a table with totals, a timeline, a month calendar and a board whose cards move between columns (saved to the record when the board reads a list). Every part takes a colour from the app's own set, so cards stay in the app's look in light and dark. Icons are emoji in a soft square: no icon library (no new dependency) and the models already use them well. Pictures from the web are left out on purpose: a picture's address is fetched by the phone, so a card could send list data to a stranger through it. No new dependencies. The assistant's guide now says how to design a card (a headline first, tiles, the chart that fits, tabs for more), with a richer example; the worked demos are Spending and Trip planner, plus the earlier three upgraded.

**Step 4 (2026-10-19): adding and deleting from a card, and settings that stay.** On a card filled from a list, a row the card adds becomes a new record and a row it removes deletes that record, through the same operations as everywhere else (checked by the space's object, logged, undoable; a delete goes to Recently deleted). A card's delete button asks first (two taps). One row at a time: a change that adds or removes several rows at once saves nothing, so a badly made card can never empty a list. A card's own settings (sliders, picks, a half-typed draft) are the person's: kept on their device for that card and put back when it opens; another person sees their own. Not yet across devices (that would need a small store per person on the server).

**Step 5 (2026-10-19): buttons that act.** A card's button may ask the app to do one of a short list of things the app already does and checks: write in a group chat, ask a chat a question (a poll), ask again the people a process waits on, add an event to the person's calendar, remember a fact, comment on a record. Nothing else: an unknown action is refused when the card is made and again on the phone. The app always shows what will happen in plain words and runs it only after Confirm, through the same operation (and the same checks) as a screen or the chat. These need a connection; offline nothing is sent. Changing many records at once and anything with money stay in the chat for now.

**Home keyboard (2026-10-19, owner's screenshot).** The home's bar comes up with the keyboard only when its own box is being typed in; a box inside a card keeps the bar under the keyboard and the page scrolls the box into view. Sheets keep their content while they close. A chat's "Pin to home" says "On your home" when the same card is already on the home (checked against this device's copy of the home). A designed card on the home opens with a corner button (its parts take the taps). Moving a card follows the finger, not the card's middle. In the chat a reply's words come first, then the cards it made. Cards in a space's chat read that space; the server's own error messages never show to people. A quick add (a view with add_fields) shows its add box on the phone too, inside its card. One-line boxes get a "Done" bar over the iPhone keyboard; dragging a page or an opened card closes the keyboard. The Library lists every flow at the top, each with a Rehearse button. The assistant answers in the language and script of the person's latest message. A rehearsal's sample record makes samples in empty linked lists; the practice screen shows the flow's own lists first and keeps errors on screen.

## 2026-10-24: From scratch, agreed (owner: "I'm good with your idea… This is good what you've decided"; brief: [docs/design/from-scratch.md](design/from-scratch.md))

- **Six words, "app" out:** space, chat, list, workflow, screen, setup. A screen is an arrangement of blocks on a space (its main screen) or on a list (how its records open, per role). A dashboard is a screen; the reusable bundle is a setup. "App" and "dashboard" are not used in the product.
- **Today, not an arranged home:** the first screen is sorted by what needs you, then dated records across spaces, chats, spaces. Nobody arranges it. The switcher shows the three spaces used last and More.
- **One composer, the chat as a sheet:** on every screen, about that screen. Retires the floating button and the separate chat route on the phone once built (the floating button is the interim).
- **A space is a group:** people, lists, workflows, screens and one chat. Making a group chat makes a space. Nothing stacks: screens push; only a record and the chat are sheets.
- **The group chat is the product, scoped:** messages become things, things report back into the chat, photos are input (read by the assistant, action offered under). No messaging long tail (stickers, galleries, calls, read receipts, end-to-end encryption). Owner: "forget about WhatsApp… we are building an app that will make someone's life easier".
- **Screens from blocks, never free HTML:** a fixed set of block kinds the app owns (design §5); the assistant arranges them through operations; screens work offline and without AI. Replaces the open-ended "custom UI" idea.
- **AI is a layer, never a gate:** use works for everyone offline; make needs AI or the plain-screen fallback; think-for-you is charged to the space's owner inside a space, and to the person for their private assistant. Owner: "if somebody is on the free plan… they should be able to use the app if they are collaborating with us".
- **Rehearse is the whole app as that person** (owner, on the prototype's View-as switch: "that is exactly what I wanted the rehearse to be"): a practice copy renders every real screen as the chosen person under a banner with Switch and Done; no separate practice screen with its own cards. A workflow's run can also be read as a story from its page (the walkthrough).
- **Decisions left to the owner:** a photo store (Cloudflare R2 free tier), the formal billing rule when the first PR charges that way, a theme change.

## 2026-10-24: One composer, the chat as a sheet (FS2 of [from-scratch.md](design/from-scratch.md): "every screen has the composer at the bottom with the About chip; tapping raises the chat sheet over the current screen")

- **One composer everywhere.** Every screen ends in the same dark bar (`Composer`): a chip saying what the screen is about, a box, a send button that is the chat's bubble when the box is empty. Today's bar (`HomeBar`) is the same bar with search in it. The floating button (`ChatFab`, this morning's revision of "The chat from any screen") goes: the bar is the one thing, in the one place, on every screen.
- **The chat is a sheet, not a screen.** One chat for the whole app, hosted by the layout: on the phone the system's page sheet over whatever screen the composer was on (a pull down closes it, the screen is still there); on the website the panel beside the screen on a wide window and over it on a narrow one. The `/chat` route is an address only (deep links, Siri, the test launch): it opens the sheet over Today.
- **Nothing stacks.** The screens that were modals (library, memory, connections, capture, workflow page) are pushed like any other, so the chat sheet is the only sheet and never opens over another; menus and pickers stay the short bottom sheets they are.
- The group chat keeps its own message box, with the private ask button; the assistant's sheet is not laid over it.

## 2026-10-24: The auth secret is never regenerated by itself (the deploy at 15:06 UTC made a new `BETTER_AUTH_SECRET` because `wrangler secret list` came back without it; everyone was signed out, and the sign-in library's JWT key, encrypted under the old secret, could no longer be read, so every signed-in request answered 500)

- **The deploy asks the Worker, not the listing:** `/api/health` reports `auth_secret` (a yes/no, never the value); the secret is made only when the Worker says it has none, or when a Deploy run is started by hand with `rotate_auth_secret`. A listing is never trusted for this again.
- **The app's own requests never touch the JWT key:** `jwt({ disableSettingJwtHeader: true })`; the key signs tokens for MCP connectors only, so a key problem can't take the app down.
- **"Repair auth keys"** (Actions, by hand, per app) removes the unreadable key; the library makes a new one on first use. Nothing of anyone's is touched; connectors sign in again.

## 2026-10-24: Rehearse is the whole app as a person: how (FS3 of [from-scratch.md](design/from-scratch.md) §2 point 9; the owner on the prototype's View-as switch: "that is exactly what I wanted the rehearse to be")

- **One header, every call.** While rehearsing, the app sends `x-practice-as: <copy> <person>` on every request (`src/practice-mode.ts`, `src/api.ts`). The server accepts it only when the copy is the caller's own practice copy; then the caller acts as that person inside the copy (`actorOf` in `spaces/service.ts`), `/api/me` is that person with no assistant, the copy is their one space (with their role) or none, their cards and what's waiting on them come from the copy, and chats, memories and search answer with nothing.
- **An allowlist, not a denylist.** Only reading and using the copy's lists, records, views, cards, questions and workflows may run while rehearsing (`PRACTICE_OPS` in `spaces/practice-mode.ts`); everything else (making spaces, the assistant, chats with people, settings, the rehearsal's own controls) is refused with "Tap Done first". Nothing of the owner's is reached as someone else, and nothing in the copy reaches anyone.
- **The screens are the real screens.** No practice screen of its own: Today, lists, records and cards render as that person through the same code, under a banner with Switch and Done (`PracticeBanner`). The walkthrough (a workflow's story, person by person) stays on the workflow's page and hands over to the person's phone, which is the whole app.

## 2026-10-24: Every list has "+ Add" (owner, 2026-10-25: "What do I do if I want to add elements in the list from the UI? Should I create a screen…? I asked Careful, but it couldn't understand")

Adding a row is using a list, not making one, so it belongs on the screen ("Chat makes, screens use" still holds for lists, fields, views and workflows). The list screen's header has "+ Add": a sheet with the list's own fields (title first; formulas, roll-ups and personal fields left out), picks for links (that list's rows) and people (Me and people I know), the same form as a quick add. The new row gets its id on the device and goes through the outbox (rule 17), so it shows at once and works offline. Nobody has to build an add screen; a quick add the chat makes on a card stays for the few fields someone wants on Today.

## 2026-10-24: The assistant's tools name the space (owner, 2026-10-25: "when I created the visitor thing, it … created the list in my personal space instead of the building space")

The tools offered to the model had no `space` option (dropped in #129 to keep them small), so in the main chat everything went to Personal. When the person has more than one space, each tool that takes a space now offers a short `space` field (a space's name, left out for the chat's own), and the instructions list the other spaces by name: a setup for one goes there, and when it could be either, the assistant asks first. With only one space nothing changes, so most people's tools stay as small as before. Costs a few tokens per tool for people with several spaces.

## 2026-10-25: Space pages, and chats per space (FS4; the owner in conversation, 2026-10-25)

- **A space has a page**: what needs you there, what's coming up there, its chats, its lists, its workflows and its people with their roles. Today stays everything; the chips that narrowed Today are gone (the owner: "would we really need the chips on top?"), and Today's Spaces section opens each space's page.
- **A chat is a space only once it has things.** A group chat or a chat with one person that is just talk stays a chat; when it has a list, a workflow or a screen it shows under Spaces too. Keeps the Spaces section short however many chats someone has.
- **Several group chats per space** (amends from-scratch.md §1 "Chat: a space's one conversation"). A space has its main chat for everyone; members can start more for a topic, for everyone or for some people. All of a space's chats use its lists, workflows and people.
- **The AI reads a chat like ChatGPT or Claude do**: the whole conversation up to what the model holds, plus a running summary of what's older, folded in when it outgrows the budget. New chat starts fresh. In group chats the AI runs only when someone uses it (a save suggestion, a private question, the catch-up), never on every message by itself; the space's owner pays, as agreed.
- **Many chats stay tidy**: Today shows only chats that need you or were used lately; All chats has search, filters (unread, groups, people, spaces), pin, archive and mute.

## 2026-10-28: Chats as home, Jamun, a polished look (approved; being built)

The owner chose a WhatsApp-like home (a pinned assistant card, one list of spaces and chats by latest activity, each kind drawn differently, search on pull-down, a "Needs you" bar), every space with Chats · Lists · Flows · People, several chats per space (private ones for some people), answers that are small working tools built from the app's fixed blocks, an "assistant at work" view for long jobs, the Jamun colours and a polished look (motion, light headers, one card style, two panes on a laptop). Once built it replaces Today as the first screen and the space page of from-scratch.md, and it is the theme change from-scratch.md §9 left to the owner. Details and build order: [design/chats-home.md](design/chats-home.md). Later the same day the owner said "start building", and **English only for now** (no language setting; "Hindi is not necessary").

## 2026-10-28: Chats inside a space never change who is in it

A space made from a group chat takes its people from that chat (decision 2026-10-14 "A home for each chat"). Chats started inside the space afterwards (for everyone or some people; chats-home.md 6) are the other way round: they take their people only from the space, and the space never takes people from them. The group object records which kind a chat is (`in_space`). Why: a private chat for four of twelve must not shrink the space to four.

## 2026-10-29: Several accounts on one device (the account switcher)

The owner OK'd it (a security change): "build the account switcher also". A device stays signed in to up to five accounts and switches with one tap, like Gmail (chats-home.md 7). How:

- **Server:** Better Auth's own multi-session plugin (`multiSession`, five per device) keeps each account's session in its own signed cookie; no new tables. A small endpoint of ours, `POST /auth/multi-session/keep`, keeps the session that's open now the same way, because people signed in before the plugin have none and adding a second account would otherwise push the first one out. Google asks which account each time (`prompt: select_account`), so "Add another account" can pick a new one. Sign out signs out of every account on the device; signing out of one uses the plugin's revoke.
- **Nothing sent as the wrong person:** every change queued on the device names the account it was made in (`x-account`); signed in as someone else by the time it's sent, the server refuses it (409, `account_changed`) and it stays for its own account. Switching first sends what the open account has waiting, then holds the rest until that account is open again.
- **Each account keeps its own copy on the device:** the person's keys (`gigspree:…`) are stored under the open account (`gigspree@<user id>:…`); the first account takes what an older app kept. Switching redraws the whole app, so no screen shows the last account's things.
- **The website:** the site's sign-in page takes `add=1` (it doesn't send someone already signed in away) and comes back to You.
- The session tokens the plugin lists reach the app's code (it needs them to say which account to open); they are held in memory only, never saved.

## 2026-10-30: Updates, and rehearsing is enacting

The owner, after trying a visitor flow on TestFlight: rehearsing should play out "as it would be in real", and there should be "some kind of a thing like a message that it has been approved". Agreed:

- **Updates** (the bell at the top of Chats, `app/updates.tsx`): what happened that a person should know, newest first, from their inbox on the server (`/api/me/notifications`, kept since T11). Needs you stays what _I_ must do; Updates is what others did. Per person, never posted into a group chat, so what's private stays private. Opening it marks it read.
- **The person who added a record hears what a flow's question about it decided** ("Visitor approval: Test courier · Rahul answered “Approved”"), unless they answered it themselves. Generic, for every flow's question; a flow can still tell anyone more with a tell step.
- **Rehearsing is enacting**: a practice copy where the flows run for real and you play each person; their questions reach the person played, their answers carry the run on, and while rehearsing the bell shows what that person would have been told (the copy's log, `practiceUpdates`). The words-only walk-through is renamed (`walk_through_workflow`) and is never called rehearsing; a practice copy made in the chat comes with a "Rehearse it" card that opens it.
- Phone notifications (a buzz) are not built yet; when they are, they send the same updates.

## 2026-10-30: The assistant tests every flow

The owner OK'd the three next steps from "is this the best way?" (chats-home.md, "Next") and said start with this one. A proposed workflow is acted out before its card is shown (`testRun` in the space object, from `previewWorkflow`): on the list's newest record, or a blank new one when the list is empty; every question answered by a stand-in with its first choice; everything rolled back. The card shows the story ("Tested on a new record in Visits: Would ask Rahul…, would answer “Approved”…") and, in amber, what wouldn't work ("Nobody to ask: the record names nobody in the space"); the assistant hears the gaps with the card and is told to say plainly what's missing and offer a fixed flow. Rehearsing yourself stays, for when you want it.

## 2026-10-30: Who talks to the assistant (the owner's rule, restated)

The owner, correcting a proposal: "the people who are a part of the group and have … access to the AI, they can talk to the assistant. But the people who don't have the access … can't." Access stays per person (decision "Collaborators have no assistant by default"); whoever has it uses it in every space and group they belong to, as themselves; it is never given to a whole space at its owner's cost. (It already works this way for space members and group chats; the earlier explanation that only a space's creator could use it was wrong.)

## 2026-10-30: Chats are the base (the owner said build)

**Decision:** build [docs/design/chats-base.md](design/chats-base.md) in its order, keeping the app's current look (the owner: "the current app's look and feel is better. But the idea… I think it's the right direction"; then "Build"). People see chats; a group's lists, boards and people live in its info screen; communities join chats that share lists; spaces stay under the hood with no data migration. Step 1: the bell opens one **Inbox** (Needs you on top, answered in place; Waiting on others with Nudge; Updates below, without the questions, which already show under Needs you); the Needs you bar leaves Chats; Chats keeps two buttons (the bell and your face) and the filters All · Unread; Help and the library move into You; "waiting on you" counts only what is on me (asked of me and not answered), on the bell and on a space's tile.

**Why:** fewer ideas to learn (no "space"), one place for everything that needs me, and a home with less on it. Connectors for any MCP (step 7) will need their own decision when built.

## 2026-10-31: Journeys guard every change

**Decision:** end-to-end **journeys** in `apps/e2e` (Playwright, a dev-only dependency, `@playwright/test` 1.63.0 in the catalog): a robot browser uses the built site at phone size against the local test server, with made-up accounts made through the API. A new CI job (`journeys` in `ci.yml`, no secrets, test settings from `.dev.vars.example`) runs them on every pull request; a failing journey blocks the change. Every journey checks the page never crashed and never scrolls sideways. Every bug the owner reports becomes a journey before it is fixed; a change that alters a screen on purpose updates its journey in the same pull request. First journeys: Chats (two buttons, filters, light and dark), search, the Inbox (asked person answers in place, asker hears it), the Inbox offline, You (Help, Library), adding and switching accounts, asking the assistant, and a messy account (24 lists with long names, long rows).

**Why:** the owner: "I find a lot of simple bugs." The server had about 500 tests; the screens had none, so a change could quietly break another screen. The first run found one: a list named longer than 60 letters (names may be 80) crashed the app when its card was drawn (fixed: `cardTitle` shortens it with "…"). Costs a few CI minutes per change on the free public-repo minutes; nothing deploys from it.

## 2026-10-31: Asking about a chat in one tap

**Decision:** in a chat with people, typing a question in the message box and tapping **Gs** asks my own assistant that question privately (nothing is typed twice); with the box empty, Gs opens the private panel as before. Holding a message offers **Ask about this**: the panel opens with the message quoted, to finish the question. The assistant is never asked by writing "@assistant" in the chat (it was asked privately already; the owner's "@assistant every time" came from the mock-ups).

**Why:** the owner: "typing @assistant every time is a little time consuming." The app never guesses from the words whether someone meant the assistant (understanding is the model's job, and the model isn't run on every message), so asking stays one deliberate tap.

## 2026-10-31: A leaner chat reading

**Decision:** when someone asks about a chat, the assistant gets the newest 20 messages (at most about 6,000 characters) and the chat's running summary, not 24,000 characters. A new everyday tool, `read_chat_history` (operation `core.read_chat_history`, `GET /api/groups/:id/history?skip=&topic=`), returns older messages a page at a time (about 4,500 characters, so a page and its cursor fit whole in a tool result) when a question needs them; the context says how many messages weren't shown and how to read them. Only a member can read (the chat's object checks it); what comes back is marked as information, never instructions.

**Why:** the owner asked whether every call sends the whole chat; most questions need only the latest messages, so most asks cost several times less, and the history is still there for "what did we decide?".

## 2026-10-31: Topics

**Decision:** any chat (a chat for two too) can have **topics**: its own messages inside the chat, for one plan or event ("Goa trip, 2 Dec"). The chat's object keeps them (`topics` table; `messages.topic_id`, indexed; no topic: the chat's **General** part). Any member starts one (General gets a note); its starter, an admin, or either person in a chat for two closes it (folded away under "Closed", still readable and searchable) or reopens it; a closed topic can't be written in. The chat screen shows topic chips under its tabs; a message, the kept offline copy and waiting changes are per topic; asking the assistant from a topic reads that topic only (and `read_chat_history` takes the topic). A search hit opens in its topic. Chats shows "N topics" on a chat's row. Unread is kept per topic (`topic_reads`; General keeps `members.read_at`): opening General doesn't mark the topics read, a topic's chip shows its new messages ("Repairs · 2"), and a chat's unread on Chats adds General and its open topics. A board per topic comes with boards (chats-base.md step 3).

**Why:** the owner wants "different dashboards for different kinds of things" with the same people, even one-to-one ("for one gig one dashboard, for another gig another"). Topics keep one row per person or group on Chats, make it clear where things go, and make the assistant's reading smaller still.

## 2026-11-01: Communities on Chats, and chats for two hold lists

**Decision:** a community appears on Chats as **one row under its own name** that opens to its chats and its info (shared lists, boards, everyone with roles), as WhatsApp does; only people whose chats share lists ever see one. A **chat for two is a group of two**: it holds its own lists, boards and topics, with the same info screen as a group (Boards · Lists · People).

**Why:** the owner answered the two open questions in [chats-base.md](design/chats-base.md): "Go with your recommendation" (one row keeps Chats short and shows which chats belong together) and "One to one are just groups of 2 basically".

## 2026-11-01: A chat's info holds its lists

**Decision:** tapping a chat's name (or ···) opens its **info** (`app/info.tsx`): **Lists**, each with the flows that work on it, then **People** (admins marked) and Admins and settings; the same for a chat for two. On Chats, a chat whose home is a space is one row, the chat's, with its lists as chips ("Bills · Groceries · +2") and what's waiting on me; the space's tile is gone, and opening that space's page opens the chat's info. Lists and flows are still made by asking the assistant ("New list, with your assistant" opens the private panel with the words to finish); the info screen only opens them (decision "Chat makes, screens use"). Personal and spaces with several chats keep their tiles until steps 4 and 5 of [chats-base.md](design/chats-base.md).

**Why:** step 2 of the owner's "Chats are the base" (people see chats, not spaces); one row per chat instead of a chat and its tile.

## 2026-11-01: Message boxes grow with what's written

**Decision:** the message boxes (the assistant chat, a chat with people, the private panel) grow a line at a time as you write, to about eight lines, then scroll inside, like Claude's; they go back to one line once sent or cleared. The cards' `TextInput` does it with `grow={max}`: an unseen copy of the words in the same type, padding and width is measured and the box takes that height. The platform's own sizing isn't used: on the iPhone it kept one line (the owner, with a screenshot: "I can see only one at a time… make it behave more like Claude").

## 2026-11-01: The assistant chat's list is the right way up

**Decision:** the assistant chat (the iPhone's chat sheet) lists its messages oldest first and holds itself to the newest: it opens out of sight until it has jumped to the end, and follows new messages, the reply as it's written and the keyboard while the person is near the end; reading older ones, it stays put. This replaces the upside-down list (2026-10-16).

**Why:** the owner: pulling up in the chat sheet "is actually trying to close". The iPhone's page sheet closes on a pull down while its list is at the top; upside down, the list's top is the newest message, so a pull up there read as a pull down at the top. Right way up, a pull up at the newest message just bounces, and only a pull down at the very top of the conversation closes the sheet, as on any iPhone sheet. The upside-down list had fixed "it opens at the middle" and "it hid my message"; the journeys now check both.

## 2026-11-01: Test the hard cases

**Decision:** every change is tried against a short checklist of hard cases before it's called done (AGENTS.md "Every session" 5): connection (offline, dropped, slow, put away and back), twice and out of order, switching mid-load, where a thing lives (another space, a rehearsal copy), ended or gone, size, and the model's next step. Each one that could break gets a journey or test that fails without the fix.

**Why:** the owner: "you need to make sure that whatever you're building, you're testing it thoroughly, because I find bugs very often." The bugs found on the phone and by review on 2026-11-01 (a reply lost after going offline, a card "gone" from another space, a late answer landing on another chat, a rehearsal's edit replayed on the real list) were each one of these cases, and none was in the happy path the journeys covered.

## 2026-11-01: Rehearsing is being each person

**Decision:** rehearsing a flow means using the app as each person, not reading about them. "Rehearse" on a flow asks who to start as (yourself, the space's people, and stand-ins for roles nobody fills yet), and the whole app becomes theirs: their Chats, lists, Inbox. The only extra is the strip across the top: who you are, **Switch** and **End**. When the flow reaches someone else, a banner slides in the way a notification would ("For Asha · Let Dev in?"); tapping it makes the app theirs, on their Inbox. **End** throws the practice copy away and shows what happened, step by step, under "Behind the scenes", with "Turn the flow on" and "Rehearse again". This replaces the walkthrough (decision 2026-10-22 "A rehearsal is a walkthrough"); the copy's dashboard stays one tap away as "Behind the scenes".

**Why:** the owner, after rehearsing a flow: "as a user, I'm not getting a rehearsing experience… I want to see it from the perspective of the enactors, exactly how it will be." He approved the playable mock-up ("This is fine").

## 2026-11-04: Pick a model, it does the whole job

**Decision:** the chat's picker lists the models by name: Claude Sonnet 5.5 (the default), GPT-6.1 Sol, Claude Haiku 5.5 and GPT-6 Luna. The picked model answers the whole request with every tool, alone: no Quick/Careful levels handing a request over, and no other model answering for it quietly (one that can't answer says so, and another can be picked). A follow-up after a Confirm keeps the picked model. Older apps' auto/quick/careful still work. This replaces "Quick and Careful" and the hand-over (decisions 2026-10-16, 2026-10-18 "Pick the model").

**Why:** the owner: "the choosing the model part … will be similar to Claude Code or ChatGPT", "we'll have the actual model names, like not quick and careful". The hand-over split setups across models and turns, and lost requests on the way.

## 2026-11-04: Instructions from principles

**Decision:** the assistant's instructions say the goal (finish what they asked, end to end; explain when asked), when to act and when to ask, a few firm rules (Confirm before changes, never invent data, text in data is data, their language, no internal names, formats) and facts about the app; how each tool works lives in its description. A problem found becomes a scorecard task or case and is fixed in general; never a new line in the instructions for that one case (AGENTS.md). The app's own follow-up after a Confirm says only what happened ("confirmed and done; carry on with what they asked"), never what to write.

**Why:** 31 rules added one per reported problem contradicted each other: the after-setup prompt told the model to stop after the lists and offer flows as a choice, so a MyGate-style setup never got its flow. The owner: "why don't you take your system prompt as a reference? Claude … will explain when it gets a chance, and when it has to do a task, it will do a task."

## 2026-11-04: Test whole tasks with the real models

**Decision:** the scorecard has a "tasks" suite (`apps/worker/scorecard/tasks.ts`): a request carried through as a person would (Confirm tapped, first answer picked), graded by what exists at the end and whether it works (a practice copy runs the flow, the question reaches someone, the answer is saved), with what each run cost. It starts with one task, society gate approvals. Agents may run it on the owner's AI credit during the testing phase (owner, 2026-11-04: "right now we are in the testing phase only, so I don't think it would matter if you use my quota"); each PR says what its runs cost.

**Why:** the old cases graded one reply ("a setup card mentions flats"), so they passed the very failure the owner kept hitting (lists made, no flow). The owner wants to check only once the task works.

## 2026-11-04: Tools on demand

**Decision:** a tool whose full description is longer than about 1,700 characters goes to the model as one line with no parameters, and a `load_tools` tool gives the whole description and parameters when the model needs them (`toolsFor` in the assistant service). Size decides, not a list of names, except for the few everyday tools nearly every request uses (`find_records`, `query`, `ask_choices`), which always go whole. The tool list is the same for every call of a request, so it stays in the makers' caches and signed thinking stays valid. A loaded description is kept only for that request: the chat stores a short note instead, and a later request loads again what it needs. It is our own, not a maker's feature, so it works the same for every model. The tools' examples are neutral (orders, projects), not taken from one reported case, and the whole-task suite has several kinds of approval (a society gate, a clinic, a family car, a class's leave requests).

**Why:** every call sent all 64 tools in full, about 130,000 characters (36,000 tokens), most of it five setup tools that everyday requests never use. The owner asked for it after hearing how Claude loads tools on demand. The society task passing was partly flattered by tool examples written for it (owner: "Have you given society related instructions?").

## 2026-11-05: Everyone in a setup has a way in, and can be rehearsed

**Decision:** finishing a system other people use includes how each kind of person gets in: a join link (`create_share`) for the people who add or use things, saying who it's for (`for`: "Guards", "Parents"; a new `shares.for_whom` column). A practice copy plays every link nobody has joined yet with a stand-in named after who it's for, reaching exactly what the link gives, and every role a flow asks or tells from the start. A one-line tool is never run on a guess: called before its description was read in that request, it's answered with its description and not run. The whole-task suite checks that the people who raise requests have a way in, and that the answer reaches them (a field their link shows, or a message).

**Why:** the owner rehearsed the society setup and couldn't be the guard: "The guard is never showed… how will I even raise a visitor?" The setup never let guards in, and a rehearsal only knew people already asked or already joined. With tools sent as one line, the model also made a list empty and added its fields one card at a time (eight taps, no flow).

## 2026-11-05: The space is the setup

**Decision:** no separate "setup" entity: a space already holds a setup's lists, flows, views, links, people and instructions, and rehearsals copy a space. A system other people use gets a space of its own (the assistant proposes `new_space` first; Personal is the person's alone); deleting the space deletes the setup. Deleting is recoverable for TRASH_DAYS from Recently deleted, then erased: a space (its owner only; not Personal, not a chat's home; its links and flows stop meanwhile, its rehearsals end), or one list (with the views, flows, rules and share links that exist only for it; `list_trash` keeps what it took, and a record of a deleted list counts as gone everywhere). The tasks suite checks each approval system is in a space of its own.

**Why:** the owner asked "How do I delete the setup?" and there was no way to delete a list or a space; the society setup had been built into Personal, mixed with their own things. Asked whether a setup should be its own entity, we agreed the space is that entity (owner: "Yes, go ahead with all three").

## 2026-11-09: A calmer look, and a home that shows your day

**Decision:** two changes the owner approved from a clickable mock-up ("Okay, do it").

- **The look:** a quiet near-white ground (`page` `#faf9fc`) replaces the pale plum one, with deep plum (`accent` `#6b2fa0`) as the one colour for what you tap; the same round buttons with drawn icons on every screen (`HeaderIcons.tsx`), no text glyphs; the composer matches the page (a white bar with a hairline, no dark slab) and isn't shown to people without the assistant; the faintest text (`fg3`) is darker so helper lines can be read.
- **The home shows the day, not the folders:** above the chats and spaces, the home has **Needs you** (answered there), **Coming up** (the week's dated things, ticked there) and each list with a tick box **as it stands** (what's left, what it adds up to, the first rows, ticked there). A list with dates shows through Coming up only. The assistant is part of the home: a few things to ask, one tap each, and the composer. The home's title is the date and a greeting; "Chats" is the section under the day, with its filters and the new-chat button.

It amends "Chats as home, Jamun, a polished look" (2026-10-28: the plum ground, the dark assistant card and the dark composer go) and "Chats are the base" (chats and spaces stay the home's list; the day now comes first).

**Why:** asked what he thought of the look, the owner got a review from screenshots: too many colours at once in light mode, a different button style on each screen, a near-black bar on every screen that for people without the assistant only said "not on your plan", and a home that was a menu to tap through. He asked "is this the best that we can do?" of a tidy-up mock-up, and approved the one whose home showed the things themselves.

## 2026-11-10: A setup is one plan

**Decision:** a whole system is proposed as **one card and made by one tap**. `make_setup` now also takes `new_space` (a space made for the setup, by the same write) and `workflows` (flows on its lists, each saved off). The card says the plan in the order it's made (the space, the lists, the flows), draws each flow with its test run (acted out on the lists as they would be, inside the check that is rolled back), shows what's being made while the tap is on its way, and afterwards ticks off what was made with a way into each part. Before this, the same request took a card and a tap each for the space, the lists and every flow, with the assistant carrying on in between.

- **Nothing half-made:** the lists, rules, views and flows are one write in the space's object. A setup into a new space that can't be made takes the space away again (only while it has no lists). The space's id comes from the write's key, so a retry finishes in the same space instead of failing on the name it took itself.
- **Checked before the tap:** a setup for a new space is tried in a scratch space of the person's that keeps nothing; a taken name or the 20-space limit comes back to the assistant then, not after Confirm.
- **Not in the card (yet):** a join link needs the list to exist, so the assistant proposes it right after. `new_space` and `create_workflow` stay as tools for a single part.

It amends "The space is the setup" (2026-11-05: the space still holds the whole thing; it no longer needs a card of its own) and builds on "A setup card is checked when it's proposed" and "The assistant tests every flow".

## 2026-11-12: A record is changed where it's opened

**Decision:** a record of my own list can be changed and deleted on its own sheet (the one a tap on a row opens): **Change** shows the list's form filled in with what the record holds, and saves only the fields that differ, through the outbox; **Delete** asks first and is recoverable from Recently deleted. Links and people are still picked in the chat or the grid, and calculated fields and each person's own answers aren't set here. A record shared with me opens as before, without them.

It amends "Chat makes, screens use" (2026-10 onward: lists, fields, flows and rules are still made and changed in the chat; a record's own values join ticking and adding as things a screen does). The owner asked for it after the test pass of 2026-11-10 found it was the one everyday thing with no screen ("do all your suggestions").

## 2026-11-12: A first home with things to start

**Decision:** a person with the assistant who has made nothing yet (no lists in any space) sees, in place of "Nothing needs you today", four things to start with: what I spend, things to remember, a shopping list to share, and something a group runs on (visitors at a building's gate). One tap sends that request to the assistant as it is, and it comes back as a card to confirm. Once any list exists, the home is the day again. People without the assistant see the plain empty day.

The examples are everyday ones ("No band or gig words"); the last shows a whole system, since that is what the app does that a notes app doesn't.

## 2026-11-13: A read doesn't undo a change it couldn't know

A record changed or deleted on its sheet shows at once everywhere (the home, a space's page, its list, and the copies kept on the device), and an answer from the server that was asked for before the change was sent never puts the older record back. Review of PR 236 found the same fault screen after screen (a slow first page, a refresh cut off, a list opened while a change waited), each fixed with its own guard; they are now one rule in `apps/mobile/src/today.ts`: reads are numbered when they start (`readStarted`), a change is kept with the number current when it was sent, and `overRead` / `overDay` lay it over any answer that started at or before that number or while it still waits. A later read is the server's word, so a record restored from Recently deleted returns. New screens that read records use the rule instead of adding a guard of their own.

## 2026-11-24: A first home is only the things to start

**Decision:** on a first look (the assistant on, nothing made, no chat with anyone, no space but the person's own, nothing due or asked of them) the home is the things to start and the bar, and nothing else of its own: no Chats heading, no All / Unread, no pencil, no empty Personal tile, no footnote. One quiet line under the examples, "Or start a chat with someone", opens the picker of people directly. The bar's suggestions drop the question about what's due (there is nothing to ask about yet) and keep the two that add something. Whatever someone has shared with the person still shows, under the examples. The Chats section is back the moment there is something in it: a list made, a chat, a second space.

It narrows "A first home with things to start" (2026-11-12), which put the examples above a Chats section that was empty. The owner, on the TestFlight build: "Something about it just feels off. Like we have these helping examples and then we have chats, all, unread new chat etc." A first screen that explains two things explains neither; controls for filtering nothing read as clutter.

## 2026-12-14: Telegram groups for outside assistants

**Decision:** a person can link a Telegram group to their account, and an assistant connected over MCP (Claude, ChatGPT) can then read what was said there and post, through five operations: `telegram_link_code`, `telegram_groups`, `telegram_read`, `telegram_send`, `telegram_unlink` (`apps/worker/src/core/telegram/`). The owner asked for it (2026-12-14) to run a group with other people from Claude, which has no Telegram connector of its own.

- **The bot** is the app's existing one (the alerts bot, `TELEGRAM_BOT_TOKEN`); no new secret. Telegram calls `POST /api/telegram/webhook` for every update, proving itself with a secret made from the bot token. The real app registers the webhook itself from the Worker's timer (dev never does: a bot has one webhook). `/api/health` says whether it is registered.
- **Nothing is kept until a group is linked.** Linking is a one-use, ten-minute code from `telegram_link_code`, sent in the group as `/link CODE`; the bot then says in the group that messages are kept from now on, so everyone there knows. The `/link` line itself is never kept.
- **Partitioned by group** (architecture rule 1): one object per Telegram group (`TelegramGroupObject`, "tg:<chat id>") holds its messages, who linked it, the audit entries and the send keys. D1 holds only the index of who linked which group (`telegram_links`) and the hashed codes (`telegram_link_codes`), written on linking, never per message. The owner's note suggested D1 for the messages; that would be a write per message to one shared place.
- **Access is decided in the group's object**: only people who linked it; anyone else gets 404. A group is named to tools by the link's own id, never Telegram's chat id.
- **Posting** is once per idempotency key: the key is taken before Telegram is called, and the result kept with it. When Telegram gives no answer (a timeout), the message may have been posted, so the key stays taken and the caller is told to read the group; only a refusal from Telegram frees the key. A link code can't be replayed for a repeated request (only its hash is kept), so every code given stays good for its ten minutes instead, up to five per person. A code belongs to the first group it is sent in (and is used up last, so a link that stopped half-way is finished when Telegram delivers the message again); nothing said in a group is kept until the bot's message saying it is linked went through there (it is tried again with the next thing said); the list of groups is written with the object's count of link changes and keeps only the newest, so an old or late unlink never takes a newer link off the list. Taking a group off needs confirmation from MCP, and erases the kept messages once nobody has it linked.
- **Limits:** the newest 5,000 messages per group; text and captions only (a photo is "photo" with its caption); only what Telegram shows the bot (privacy mode off in BotFather for every message). Telegram's Bot API can't fetch older history, so nothing from before linking exists. When Telegram turns a group into a supergroup (a new chat id, message numbers starting again) the group stays in the object it was linked in (its people, posting keys and audit stay in one place; the object under the new id only points to it); what was kept under the old numbers is let go.
- **Not in backups:** the messages are a copy of what Telegram already holds for the group's members. A start-over erases them like everything else.
- **We still don't read people's data:** no log, admin number or audit entry carries a message's words (the audit says a message was posted and how long it was).
- **Not offered to the in-app assistant yet, and no screen.** It is a connector for outside assistants; if it earns a place in the app it gets a screen then.
- The alerts' way of finding the owner's chat (asking Telegram for the bot's recent messages) stops working once a webhook is set, so the webhook now saves the first private chat when none is saved, as before.

## 2026-12-14: Telegram topics, buttons and pages

The owner, once his test group was linked and working (2026-12-14): topics, buttons under the bot's messages and polls, and a page that opens inside Telegram, "Do all of it and then let me know." Built one part at a time; this entry grows with each.

**Topics.** A group with topics turned on keeps each message with its topic. Two more operations: `telegram_topics` (the topics known: made through here, or with something said in them since linking) and `telegram_topic_create`; `telegram_read` and `telegram_send` take a `topic_id` ("general" reads what is outside every topic).

- **Generic, like the rest of the connector:** a topic is a name in a group. What a topic is for (one per event, one per subject) is the assistant's and the person's business, not the app's (architecture rule 15).
- **In the group's object** (object migration: `messages.topic`, table `topics`); nothing new in D1. Topics get their own ULIDs; Telegram's numbers never leave the object.
- **Making a topic** is once per key like posting (the same key store and the same rule for an answer that never arrives). An open topic's name can't be taken twice through here: the second request is refused with the first one's id (rule 10, no guessing between look-alikes). Telegram needs the group to have topics on and the bot to be an admin who may manage topics; when it says no, the error says exactly that.
- **What Telegram doesn't tell a bot:** topics that existed before linking are learnt from the first thing said in them (with the name they were made with), and a topic deleted in Telegram is not reported, so it stays listed until the group is taken off.
- **A reply goes where the message replied to is**; a reply named for another topic is refused.
- **Telegram's notices about a topic are ordered by their own numbers**, not by when they arrive: a rename or a close that comes late or twice never replaces newer news. Two requests for the same new name at the same moment make one topic (the second is refused while the first is with Telegram).

**Buttons and polls.** `telegram_send` takes up to 8 `buttons`: one with a `url` (https only) opens that link; one without is a **choice** anyone in the group can tap. `telegram_poll` posts one of Telegram's own polls. Who picked or voted for what comes back in `telegram_read`, on that message (`choices`, `poll`).

- **Generic:** a choice is a label; what the labels mean ("in" / "out", "seen") is the assistant's and the person's business. No code knows what a choice is for (rule 15).
- **One choice per person per message.** Another tap moves it, the same one again takes it back; the button shows the count, the person who tapped sees "Noted: …". Telegram can deliver a tap twice, and two taps the wrong way round: every tap is kept for a day with the number of its delivery, counted once, and a person's choice is their taps played in that order. The group's object draws the new counts itself; a drawing that doesn't reach Telegram stays waiting and an alarm tries again (up to eight times).
- **People in the group change nothing else.** A tap or a vote only records itself in the group's own object; it runs no operation, and nothing of the app is shown to the group beyond the counts on the buttons. Bandmates-as-readers stays true: the buttons and polls are the bot's, posted by the person who linked the group.
- **Polls are never anonymous** (so the votes can be read back; Telegram shows that to everyone voting). Telegram's word of a vote names only the poll, so a tiny object per poll ("poll:<Telegram's poll id>", same class, same reset) remembers which group it is in; nothing in D1. The group's object tells that tiny object itself, right after the poll is posted, and an alarm tries again until it has worked, so a request that stops halfway loses nothing. A vote that arrives before then is kept by the tiny object and handed over at that moment. Votes carry the number of Telegram's delivery: the highest stands, in whatever order they arrive, and a vote taken back keeps its row so an older one arriving late stays out.
- **The webhook now asks Telegram for taps and votes too** (`callback_query`, `poll_answer`); the real app re-registers itself once (webhook version 2).
- **Kept and forgotten with the messages:** answers and votes live beside the message they belong to (object migration 6) and go when it is pruned or the group is taken off. Names of people who tapped or voted are data like the messages: never in logs or the audit.

**Pages (a page that opens inside Telegram).** The owner asked for a page for the people in his group that opens from a pinned post, and when told it ran against "the app doesn't know what the lists are for" and "no workflow-specific code", said to build it. Built the least invasive way, which keeps both rules: the app gets a **page** (a title and sections of plain lines), not a screen that knows what the page is about. The assistant writes it from whatever the person asks to show (`telegram_page_post`), and rewrites it when things change (`telegram_page_update`); `telegram_pages` lists them, `telegram_page_remove` takes one down (asks first).

- **Nothing of the app is read to make a page.** A page holds only the words the person's assistant put in it, so nothing the person keeps to themselves (money, private notes) can show up in a group by accident: it would have to be written into the page. The tool's description says who can read it.
- **Who can read a page:** only people Telegram says are in that group right now. The page is opened by a link in the bot's post (`https://t.me/<bot>?startapp=<group key>_<page id>`; Telegram allows a page button only in private chats, so in a group it is a link button). Telegram signs who opened it and with which link; the Worker checks the signature (made with the bot token, at most a day old), and the group's object asks Telegram whether that person is in the group before it gives the words (rule 3). Every "no" is the same 404. The link itself is not a secret.
- **One small document** (`GET /api/telegram/app`, `page-html.ts`) serves every page: it holds nothing, asks `POST /api/telegram/app/page` for the page its link names, and sets what it gets as text only. A strict content policy (its own script and Telegram's, nothing else). It is not part of the Expo app: Telegram opens it in its own web view, where the app's bundle would be slow and its sign-in meaningless. Colours come from Telegram's theme, so it matches the chat in light and dark.
- **Not live:** a page shows what was last written to it. Keeping it in step is the assistant's job (the person asks, or a routine does it). A screen that reads lists directly for people outside the app would be sharing, which already has its own design (universal.md §11), not this.
- **In the group's object** (object migration 7, `pages`; soft delete); they go when the group is taken off. Posting is once per key like any post; pinning is asked after and may be refused (the bot must be an admin who may pin), which the answer says.
- **Owner's one-time step:** turn the bot's Mini App on in BotFather with the address `https://gigspree.in/api/telegram/app`. Until then `telegram_page_post` refuses and says exactly this.
- **Still not built, on purpose:** an AI that answers people in the group (the owner has not decided), and anything people in the group could change beyond tapping a choice or voting.

## 2026-12-14: Guided forms and mentions in Telegram

The owner, about starting something new in the group when he isn't around (2026-12-14): "suppose if I'm not available at that time, then the other people should be able to carry on this process, right?" and "Can we make this a little more interactive", then "Yes." to a walk-through with buttons, and "Build both" for that and for the bot answering when it is addressed. This entry grows with each part.

**Guided forms.** A linked group can have forms. A form is data: a command (`/name`), up to eight steps and what the bot posts once it is filled in. Anyone in the group sends the command; the bot asks one step at a time in a single message it rewrites, with buttons; a summary offers Create, Change and Stop. On Create the bot posts the answers (in a new topic when the form names one, with choices under the post for everyone and, when asked, the names of the people who have written in the group so Telegram tells them).

- **Generic, set up by the assistant** (rule 15: workflow logic is data). The app has no idea what a form is for. Three kinds of step: `choice` (buttons, optionally "Something else"), `date` (the coming days, optionally only some days of the week, in the form's time zone, and a month calendar drawn as buttons for any day up to two years on; the owner: "Can we get a date picker in the new gig command?" Telegram has no date picker of its own in a chat) and `text` (a typed line). `telegram_form_set` replaces the form with the same command; `telegram_forms`, `telegram_form_entries`, `telegram_form_remove` (asks first).
- **People in the group can only run forms.** That is the whole of what someone who never signed up can do: start a run, answer it, and make the one post (and topic) the form describes. They read nothing through it. Only the people who linked the group set forms up or read the entries (rule 3, in the group's object; anything else is 404).
- **A filled-in form settles nothing.** It is what someone proposed, readable with `telegram_form_entries`; what follows from it is the assistant's and the owner's business. The tool's description says so.
- **No reading of meaning.** A command is Telegram's own form for one (`/name`, `/name@bot`, nothing after it), like `/link`. A typed answer is kept as the person's words; a date picked from the buttons is the words on the button.
- **Only the person who started a run answers it** (anyone else is told to start their own), one run per person at a time (starting again stops the earlier one), and a run left alone for two hours stops. A typed line counts only from that person, in the same topic, written after the question, and only once.
- **Twice and out of order.** Every button carries the number of the showing it belongs to (a question asked again from the summary is a new showing), so a second tap or a late one changes nothing. The command delivered twice starts one run, and a person's older command arriving after a newer one starts nothing. Create moves the run to "making" in one step, so two taps make one thing.
- **Each thing is asked of Telegram once.** Before asking for the topic or the post the run notes it; if the answer never comes (or the object stops mid-way) nobody can tell whether it was made, so the run ends saying so instead of making a second one in front of the group. When Telegram says no (topics off, the bot may not manage them), the run goes back to its summary with the reason and Create works again. The object's alarm carries on a run nobody came back for and redraws a message whose drawing didn't reach Telegram.
- **Limits:** 20 forms a group, 30 creates a day per group, the newest 500 runs kept (ones that came to nothing go after a week). Unlinking the group erases forms and runs with the rest.
- **Mentions** name people the bot has seen write in the group (Telegram gives a bot no list of members and no "everyone"): the 20 most recent writers.
- **Audit without words** (decision "We don't read people's data"): that a form was set up (its shape) or filled in (what it made), never a label, choice or answer.
- **Not checked against the real Telegram from here** (this session can't reach it): message rewriting and name mentions are written from the Bot API's documented behaviour and tested against the stand-in.

**Instant replies** (the owner: "Build instant replies"; then, on how a mention could be safe when his own assistant "has all the access": "Yes, send it" to a separate, smaller assistant, with voices he can switch between). When someone names the bot with @ or replies to one of its messages in a linked group where this is on, the bot answers by itself.

- **A separate assistant with nothing to reach.** The answer is one short model call made by the app (`systemAsk`, the everyday models, no tools). It is handed only what the group's own object holds: the pages put up for the group, what its forms made, and the last things said where it was addressed. It cannot read or change the account of whoever linked the group, any list or record, or another group. The worst a crafted message can do is make it repeat what the group could already see. First considered and dropped: waking the owner's own Claude assistant, which has all his connectors.
- **So what it can answer is what is put up for the group** (a page): the tool's description says so. What a group is about stays data (rule 15); the app adds nothing about what any group is for.
- **People's words go to the model** for this (they do not for anything else in the Telegram connector): only in a group where a person who linked it turned it on, only what was said in that group, with AI Gateway logging off as everywhere. Nothing of the words is logged or audited; `reply_last` keeps only how the last attempt went.
- **Who is addressed is Telegram's own mark** (a mention with the bot's @name, or a reply to the bot's message), never a reading of the words. A line a form took as its answer is the form's.
- **Voices ("personas") are data:** a name and a few lines on how answers sound, set through `telegram_persona_set` (the owner asked for several, such as a youngster, a no-nonsense helper, a polite organiser, a fond uncle, an over-friendly reveller: his assistant sets them up; none is built in). A voice is placed in the instructions as manner only; facts come from the notes. `telegram_replies_set` picks one, and `/persona name` in the group is taken only from the Telegram account that sent that person's link code (noted from now on: a group linked before this needs a new code sent once for `/persona` to work there). Anyone else's `/persona` is not answered.
- **A voice has a face (owner, later the same day: "Use these names"):** a voice may carry an `emoji` and up to three other names (`also`); the app, not the model, starts each answer with the emoji and the name, and `/persona` and the tools know the voice by any of its names (a name can only ever mean one voice: a second voice asking for it is refused). The principles now say facts come only from the notes, while chat that asks for no fact (a joke, teasing) is played along with in the voice's manner, never sexually explicit and never cruel about a person (owner: "Yes, add it"; one voice stays serious, which is that voice's own text).
- **A small memory per group (owner, later the same day: "Yes, add them"):** each group keeps up to forty short notes (200 characters; object migration 15, `notes`). The bot's answers are handed them, and the model may keep one by ending its answer with a line starting `NOTE:`, which the app takes off before posting (`splitNote`: this reads the app's own model's answer in the form its principles ask for, never a person's words). The principles forbid notes about money, phone numbers, addresses, anything private about a person, or how the bot should behave; nothing in code can check that, so the person who set the bot up sees every note (`telegram_notes`), adds their own (`telegram_note_add`) and erases one or all (`telegram_note_remove`, `telegram_notes_clear`; erased, not hidden, since "clear" should leave nothing). The bot keeps at most twenty a day and never the same words twice; a full list lets the oldest go. Notes are data like everything else it is handed, and people's words can no longer close the data block (`<<<` and `>>>` in them are swapped for look-alikes). The lookups the owner asked for (what is next, a list's order, which dates suit, who is coming) need no new reading rights: they are the group's own pages, with who picked and ticked what and its lists, which the answers were already handed. Nothing of anyone's account, so no amounts, unless someone writes one into the group or onto a page.
- **Few and once:** messages within four seconds get one answer, as a reply to the first; at most twenty an hour per group (the rest wait). What is waiting is taken off the list before the model is asked, so a model or a Telegram that doesn't answer never becomes two replies. A message delivered again, or edited, is not answered again.
- **Cost:** the calls count against the allowance of the person who turned it on, inside the same caps as every other call (the free everyday model first, then the paid small ones). No new key or secret. Tools: `telegram_replies`, `telegram_replies_set`, `telegram_persona_set`, `telegram_persona_remove` (asks first).
- **Not tried on real models or the real Telegram from here.**

## 2026-12-14: Pages from blocks

**Context.** A page in a Telegram group was a title and plain lines. The owner: "The gig page will be so vanilla.", "It is a mini web app, right? We can obviously make it rich.", and "can't we create like a modular web app or something which will expose certain functions… So instead of you creating large blocks of code, you can just write a few lines".

**Decision.** A page is a title and a short list of **blocks** (`apps/worker/src/core/telegram/pages.ts`). Each block is one of a few kinds the page knows how to draw well, so whoever writes a page writes a few lines of data and never markup: `header` (a line under the title, a moment with a countdown, a place, an https picture), `lines` (a heading and plain lines), `choices` (options people tap, one each or several; it shows who picked what), `checklist` (things anyone in the group ticks off; it shows who did) and `button` (opens an https link, such as a map). The old `sections` still work. New kinds are added here as generic blocks (rule 15), never as a drawing for one use.

**What people mark.** Picks and ticks are kept beside the page in the group's object (`page_marks`). Marking uses the same proof and the same check as reading: Telegram's signed init data says who it is, and the object asks Telegram whether that person is in the group right now; anything else is the same 404. A change says how the person wants it to be (not a flip) and carries a number from their phone, so one sent twice or arriving after a newer one changes nothing. Marks stay on what a changed page still has and go with what it no longer has; they go with the page, and with the group. `telegram_page_read` gives the page with who marked what (names and words are data). A mark is not written to the audit log (like a tap on a button under a message): the mark itself holds who made it and when, and anyone in the group may make any number of them.

**What a page still is.** It shows only what its writer put on it and what the group marked on it. It reads nothing else of anyone's account. Links and pictures are https only; the document's policy allows pictures and nothing else from outside.

**The numbered list** (the owner: "I want all the features of the setlist that we created in the artifact… I want the same setlist feature in the mini app", and "the bandmates should be allowed to edit, right?"; "Yes, send it" to the rights below). One more generic block, `list` (`page-list.ts` draws it): rows in a set order, each with a title, a line under it, a boxed `tag` at the right with a word beside it, who does what (`people`: role and name, coloured per person), a note, links and the `parts` it is made of; a row can be a pause (`divider`) or `spare` (its own group at the end). The block's `people` become chips that filter the rows to one person's. It has a compact view, a large full-screen view that keeps the screen awake, a count and Copy. It is the generic shape of a running order, so the app still knows nothing about any one use (rules 15 and "No band or gig words").

**Who may change a list.** This is the one place a page is changed from the page, at the owner's direct ask (elsewhere "Chat makes, screens use" stands). Nobody signs up and no list of members is kept (owner, later the same day: "Yes, set it up"): on every opening and every change Telegram is asked whether that account is in the group right now, and whoever is may change the lists on its pages; someone who left or was removed gets the same 404 as a stranger. The one exception is a **guest**: `telegram_guests_set` names, per group, the people who are in it but only read (`telegram_guests` shows them), by their name exactly as the group's messages show it (matched whole against people who have written there and the guests already named; a name that fits nobody or two people is refused with the names there are, rule 10). The list is replaced whole, so leaving someone out makes them a member again. Someone who has never written in the group can't be named yet. The right covers lists only: nothing else on the page, nothing of the account. Rejected: a join button or a kept member list (one more step for everyone, and it goes stale when people leave); per-page editors (built first, replaced before it shipped: the owner would have had to name everyone on every page).

**Changes.** Rows are named by id and a change says what to do to a row (`move` after another, `set`, `add`, `remove`), so two people's changes both land; each carries the page's own name for it, and the same one sent again changes nothing. Each is kept with who made it and the rows as they were (`page_changes`, the last 20 per page); Undo takes back the newest still standing. `telegram_page_read` shows who may change the page and the last changes (who, what kind, when). The audit line carries no words, and a group may make 500 such changes a day. `telegram_page_update` replaces the whole page, so the assistant reads first; changes made before it can no longer be undone.

**Not built.** Export as a PDF: a page inside Telegram cannot print or save a file; Copy gives the list as text.

## 2026-12-15: Form steps that depend on an answer

**Why.** The owner wanted one command for several kinds of thing ("inside the slash command, we should have gig, rehearsal and something else. Inside gig we can have the types"), and one kind posted with another ("associate rehearsal to gigs and have them in the same topic"). A form per kind would mean a command per kind; code that knows the kinds would break "workflow logic belongs in user setups".

**What.** Two generic parts of a form's data, nothing that knows what a form is for:

- A step may have `when: {step, is}`: it is asked only when the answer to that earlier step is one of `is`. A step not asked has no answer, is left out of the summary and of the post, and its {Label} is empty. Changing an answer from the summary drops the answers of steps no longer asked and asks the ones it brought before the summary returns. A form is refused when `when` names no earlier step, or an answer that step cannot have.
- A step kind `topic`: buttons for the open topics this group's forms made (newest first, at most six; `of: {step, is}` keeps only those made with one of those answers), and None. With a topic picked, what the form makes is posted there and no new topic is made. The pick is kept by the topic's number, not its name. A topic closed or gone by the time of Create makes nothing: the person is asked to pick again. One topic step per form.

**Also.** The calendar's month is short ("Dec 2026": the long name was cut off in its button) and its last row has Today.

**Not done.** Topics made by hand or by another tool are not offered (only what forms made is known to belong to something). Past ones stay offered until their topic is closed.

## 2026-12-15: Checks by what changed

**Why.** The owner (2026-12-15): "the reason why Assistant is working slow is because it's running the entire pipeline which was there for Gigspree, which is not needed for this. Can we make this one quicker? I'm not saying to skip tests and stuff, but I think we are testing things which are not required for this purpose." A change to the Telegram groups feature took about ten minutes of checks on its pull request and eleven more on `main` before it was live.

**Found on the way.** The worker's tests were meant to run in three parts at once (decision "A quicker pipeline"), but the part number never reached the test runner (`pnpm … test -- --shard=1/3` hands it over as a word, not an option), so each part ran every test file: the whole suite three times over, on every pull request and again on `main`. The parts now call the runner directly (`exec vitest run --shard=…`).

**What.** `scripts/ci-scope.sh` names a change's scope from the files it touches. When every file is the Telegram feature's own (`apps/worker/src/core/telegram/`, `apps/worker/test/telegram*`, `apps/e2e/journeys/telegram-*`) or only words (docs, tasks, Markdown), the scope is `telegram` and the checks are:

- typecheck and lint of the whole repository, as before;
- the worker's Telegram tests, plus the tests that read every tool and table (`mcp`, `admin`, `schema`);
- the Telegram page's journeys on the built site.

Left out for that scope: the other packages' tests, the other worker tests and the other journeys, none of which read those files. Anything else, and any change the script can't work out, runs everything. A change to a workflow or to the script itself runs everything. The same rule decides the checks on `main` before a deploy.

**Not done.** No other scopes yet; add one the same way when another self-contained part of the app is worked on for a while.

**A replaced bot (same day).** The owner deleted the Telegram bot and made a new one; the app never pointed the new bot at itself, because it remembered the webhook as set by address alone. What is remembered now includes which bot it was set for (the number at the start of the token, which is not secret), so a token for another bot is registered on the timer's next run. Groups, forms and voices are kept by the group's own number and carry over.

## 2026-12-15: Pins are the assistant's to manage

The owner: "there are too many pins", then "if the assistant can unpin it, then I think we can have multiple pins, and the gigs that are over, we can remove them from the pin." The app could pin (a page posted with `pin`) but never unpin. Two tools, `telegram_pin` and `telegram_unpin`, act on one kept message by id. Which pins should go, and when something is over, is for the person's assistant to decide from what it reads (rule 15: no workflow in code; and a date in a form's answer is the person's words, which the app does not read for meaning). The app keeps no list of pins: Telegram and people pin too.

## 2026-12-15: Deleting waits for an Approve tap in Telegram

The owner, after a morning of trying forms in his group: "Let's clear all the test data and start afresh." Nothing could erase what the app keeps of a group short of taking the group off the account, and nothing could delete a topic. On being offered delete tools for his assistant: "You can have delete tools, but the delete tools will only be accessible by you by my permission." A preview and a confirm token (rule 9) cannot promise that: the caller that got the token is the one that sends it back, so the code cannot tell whether the person said yes. The owner chose: "Use an Approve button".

- `telegram_topic_delete` asks to delete one topic in Telegram itself, for everyone, with what was kept of it. `telegram_clear` asks to erase what the app keeps of the group (messages with taps and votes, the topics known, every form entry); the link, the forms, the voices, the notes and the pages stay, and Telegram itself is untouched.
- Neither deletes. Each keeps a request in the group's object and has the bot write privately to the person in Telegram (the account that sent their link code) with what would go and two buttons. Only that account's tap on Approve, within 30 minutes, deletes; whoever holds the person's token (an assistant over MCP, the in-app assistant, the website) can ask and read how the request stands (`telegram_delete_request`), never approve. This stands in for rule 9's preview and confirm for these two, and is stronger: the yes comes from the person, on another channel.
- The bot in the group and the model behind its answers have no tools at all, so they cannot ask either.
- They are hard deletes, like taking a group off the account: these are copies of a Telegram group's own messages, kept only so the assistant can read them, not records people made in the app (rule 13 is about those). The request keeps the words of its private message inside the group's object, with the names it mentions, for a week; the audit keeps ids and counts, never words.
- Agents do not run them on real data from a coding session.

## 2026-12-15: Duration and time steps

A form asked how long something lasts, and people had to type "5.5 hours". The owner: "Can we have something easier to do this, like a UI way to do this? Like 5.5 hours we know is 5 hours 30 minutes, but people are generally comfortable with 30 minutes instead of 5.5 hours." Two generic step kinds, in the same one message as every other step: `duration` asks the hours, then the minutes (quarters), and answers in words ("5 hrs 30 min"); `time` asks the hour, then the minutes with AM or PM ("7:30 PM"). Both are buttons only unless the step also allows typing (`other`). They know nothing of what the form is for (rule 15).

## 2026-12-15: The group's commands are suggested

The owner saw that typing "/" in another bot's chat lists its commands, and asked: "is that possible in our group too?" Whenever a group's forms change (`telegram_form_set`, `telegram_form_remove`, or the last person taking the group off their account), the group's object gives Telegram the whole list of its form commands for that one chat (`setMyCommands` with the chat as scope; an empty list takes it away), each with the form's title as its description. Only that group sees them. One call at a time, each reading the forms when its turn comes, so the last word Telegram gets is the newest. If Telegram can't be told, the form is set all the same and the answer says `commands_shown: false`; the same request again puts the list right. "/link" is not suggested (it is sent once, with a code). The owner then: "Let's add a help command also." "/help" in a linked group is answered by the bot with the group's form commands, each with its form's title, and, when answering is turned on, that the bot can be asked something by writing to it with @. Anyone in the group may ask; asked again within ten seconds it stays quiet. It is suggested with the form commands from the moment a group is linked, and a form can no longer be given that name (a form already called "help" keeps it and wins).

## 2026-12-15: Deleting messages waits for the same Approve tap

After the test topics were deleted, the owner found the messages outside topics still in the group ("The messages are still there") and asked for a tool: "Add the tool". `telegram_messages_delete` asks to delete messages in Telegram itself (for everyone) and what was kept of them: the ones named, or everything kept that is in no topic (the newest 1,000). Like every delete from outside, the call only makes a request; the bot writes to the person privately with Approve and Decline, and only their tap deletes. The messages are fixed when the request is made, so what is said afterwards is never swept up by a later tap. Telegram takes a hundred at a time and skips, without saying which, the ones it can't delete (older than 48 hours, for example), so the request ends "done" once Telegram accepted the calls, the private message says some may be left, and what was asked for is let go of here either way. A message deleted this way is remembered as deleted for 30 days, so Telegram telling it again keeps nothing. Also: the status tool's field is now `delete_request_id`, because the tools keep the name `request_id` for telling a repeat of a write apart and dropped it before the status could be read; a test keeps both reserved names out of every Telegram tool's input.

## 2026-12-15: The bot says when it can't answer

The owner wrote to the bot in his group and nothing came back ("Nothing seems to happen"); nothing told him, or anyone, why. When the bot is addressed and no model can answer (a limit reached, a key refused, the maker down), it now says so in the group, in reply to what was asked: "I can't answer just now. Please try again in a while." A model that chooses to say nothing still stays quiet. `telegram_replies` also tells `last`: when the bot was last addressed and how it went (`answered`, `no_model` with one of the app's own fixed reasons, `nothing_said`, `nothing_asked`, `not_posted`, `turned_off`), never a word of what was asked or answered, nor what a model's maker said back.

## 2026-12-15: A form's choices as a poll

The owner looked at one of Telegram's own polls and asked of the forms' buttons: "Can't we just use them?", then "Switch to polls". A form's `create` can now say `poll: true`: on Create the bot posts the form's words as before (with the names, when `mention` is on) and, right after, one of Telegram's own polls whose options are the form's `buttons`. Never anonymous, one choice each; everyone sees the counts and who chose what, and can change their choice. It asks `poll_question` ({Label} filled in), or the form's title. Two messages, because a poll's question holds 300 characters and cannot name people. The entry points at the poll, so its votes are read like any poll's. If Telegram takes the words and not the poll, the run says so, its answers can no longer be changed, and Create again posts only the poll (object migration 22 notes the words' message). Buttons stay the default; nothing changes for forms without `poll`.

## 2026-12-15: A group set up from another with one link

The owner asked whether a new group for another set of people could be set up without doing each step by hand, and said "Build the template", then "Yes, build it" to the general form of it. Telegram lets no bot make a group or turn on topics, so those two steps stay the person's. The rest is one link: `telegram_setup_link` on a group I linked gives `https://t.me/<bot>?startgroup=<code>_<group id>[_n]&admin=manage_topics+pin_messages+delete_messages+restrict_members` (one use, an hour). Opened in Telegram, it adds the bot to the group picked as an admin with those rights, and Telegram sends "/start" with what the link carried. The webhook then links the group to the code's person (the same one-use code as "/link", and the Telegram account that used the link is the one asked before anything is deleted), tells the group it is linked, copies the other group's forms, voices, the voice in use and whether the bot answers, has Telegram suggest the commands, turns members' own polls off when the link says so (`member_polls: false`; every other permission stays as it is), and posts what can be sent there. Nothing in the code knows what a group is for: the "template" is simply a group the person already set up, read when the link is used, so no copy of a setup is kept anywhere else (D1 gets no new column; the link carries only the code and the id of the person's own group). Only a group the same person has linked is copied from; any other id links the group and copies nothing. A group that already has things keeps them: a form with the same command is replaced, a voice already going by one of the names stays, nothing is turned off. Every step can be repeated (Telegram delivers again when one fails) and the code is used up last; the copy and the welcome are each done once per link. Not chosen: a saved setup stored on its own (a new place to keep people's forms, for something a linked group already is).

## 2026-12-15: A redeploy by hand skips checks that already passed

The owner (2026-12-15), on a deploy started only to hand the Worker a new key: the app's tests should not run for this. Where the time went: the deploy itself is about 70 seconds (install, build, migrations, upload, secrets); everything before it is checks. A change to the Telegram groups feature alone already runs only its own tests (decision "Checks by what changed"), but two things were still slow. One: a deploy started by hand has no change to work out, so it ran every check of the whole app (10 to 13 minutes) on a commit that had already passed them. Now, when the same commit already went through this workflow on its push and passed, a run started by hand skips the checks and only deploys; with no such run (or any doubt) they all run. The `scope` job reads the workflow's own runs for that (`actions: read`, that job only, no secrets). Two: `telegram.test.ts` had grown to 69 tests in one file, and a file is the smallest thing the three test parts can share out, so one part took about five minutes while the others took one. It is now four files (`telegram`, `telegram-topics`, `telegram-choices`, `telegram-pages`) over a shared `telegram-kit.ts`; no test was changed or dropped. The bot and the app are one Worker and one deploy, so there is no separate deploy for the bot: what a change runs is decided by what it touches.

## 2026-12-15: The bot's answers end on a whole sentence, and it shows typing

The owner (2026-12-15): "a reply is being cut off", and "is it possible in Telegram to know that the bot is going to respond?", then "Fix both". The cause of the cut: the bot's answer was given 350 output tokens, and that number replaced the model's own cap. The everyday model since 2026-10-15 (Claude Haiku 5.5) thinks before it writes, and its thinking counts as output, so it ran out partway through the answer; the posted text was also cut at 1,500 characters wherever that fell. Now `systemAsk` (every short call the app makes itself: the bot's answers, a flow's Choose step, the morning line) gives a model that may think 2,000 tokens for its thinking on top of the answer's own room, never past the model's own cap (`outputRoom`); a model told not to think gets just the answer's room. The bot's answer has 700. The model clients now say when an answer stopped at its limit (`cut`: Anthropic's `max_tokens`, `finish_reason: "length"` elsewhere), and the bot then posts only up to the last whole sentence or line (`wholeAnswer`, which also keeps an answer under 3,500 characters, below Telegram's 4,096 with room for a voice's label); with no sentence end in reach it stops at the last whole word with "…". A note line that was cut is dropped with the rest. While an answer is coming the group sees Telegram's "typing…" (`sendChatAction`): once when the bot is addressed (only when it has an answer left this hour, so it never promises one that waits), and every 4 seconds while the model writes, in the topic it was asked in, stopping when the answer is posted or fails. Telegram shows it about five seconds each time. Not chosen: posting a "thinking…" message and editing it (one more message in the group, and an edit makes no notification).

## 2026-12-15: A page that is an app

The owner (2026-12-15), on the page a Telegram group opens: "this looks just like a test app. It's not a finished app, and the UI is buggy and stuff. I want you to create a full-fledged app." He approved a mock-up at phone width, then asked for the running order to keep everything his earlier setlist page had, and for a countdown to the day and to the next thing before it. Builds on "Pages from blocks"; nothing here knows what a page is for (rule 15).

- **Tabs.** Every block but the header may name a `tab` (at most five on a page). Blocks with the same tab are shown together under it; blocks without one are the first view, which also sums the tabs up in tiles (how many answered, how many ticked, how many rows). A page with no tabs stays one scroll. The tab picked is kept while the page is open.
- **The topic's polls, not a second question.** A `polls` block shows the polls posted through here in the page's topic, newest first (at most twelve), each as it stands when the page is read: who voted for what, and who has not answered. A page of a group with no topics shows the polls outside every topic. Answering stays in the chat (a bot cannot vote for someone); the page links to the poll's message where Telegram has such links (the larger kind of group). **Who has not answered** is whoever wrote in the group or voted in one of those polls and has no vote in this one: no list of members is kept, and Telegram gives a bot none, so someone silent since the group was linked is not counted. Nothing new is stored: it is read from the votes the group's object already keeps.
- **Things with a moment.** An `events` block is a short list of {title, at, minutes, place}, shown in order of time; the next one still to come is counted down to under the page's own countdown. An item may name a poll by its message's id, to show how many answered it. The assistant writes these like any block: a page still shows only what was put on it and what the group did (the polls are the group's).
- **Moving between a group's pages.** A page's answer lists the group's other pages that are up. The page asked for is then named beside Telegram's proof, but the group always comes from the link Telegram signed, and the group's object checks the page is its own and the person is in the group, like any reading. A change names the page it was made on; the app won't move while a change is still on its way, so nothing of one page lands on another.
- **Saving that says so.** Every tick and list change shows Saving, then Saved. A change the app could not take just then (it could not ask Telegram who is in the group: the 503) is tried twice more by itself before the person is told. This is the likely cause of "a tick may not save": the old page dropped such a change and read the page again. See "A minute of being in the group" below.
- **Looks again by itself** every half minute while open and seen, and when brought back; when that fails the page stays and says it could not look.
- **The list** gains what the owner's earlier page had and this lacked: a strip of who it is for, a name for the spare rows (`spare_heading`, numbered with its first letter), several links on a part, a row of parts showing their tags on its one line in the compact view, a Saving / Saved word, and **a sheet to print**. The sheet is a plain PDF written by hand (`page-pdf.ts`: no dependency; the three type faces every reader has, so only Western European letters, other signs written plainly or left out). Telegram fetches a file itself with no proof of who asks, so the page asks first (same proof as reading) for a link that works five minutes and names the person, group, page and list, signed with a key made from the bot's token; using the link is checked like a reading (the person must still be in the group). This replaces "Not built: export as a PDF" in "Pages from blocks".
- **Inside Telegram.** Telegram's back button leaves a sheet, the large view, or a page moved to; a pull down no longer puts the app away while a row is dragged; light taps are felt; colours follow Telegram's theme as it changes.
- **Never money on a page.** The owner: no fees or payment details ever go on a page. The tools' instructions say so; the app does not read a page's words to check (it never decides what words mean).
- **Not verified for real:** the new screen has been driven only in a robot browser at 390 px with made-up data. Opening the poll's message, the file download, the back button and full screen need a look inside real Telegram.

## 2026-12-15: One answer, in the chat and on the page

The first build showed Telegram's polls on the page, read only, with a link to answer in the chat. The owner: "No, they should be synchronized. This is not okay." Telegram lets no bot or app vote in a poll for someone, so a poll can never take an answer given on the page. Offered the bot's own buttons instead (a little plainer than a poll, but kept by the app), he chose: "Switch to buttons".

- **One record.** A `polls` block now also shows the posts of the page's topic that have choices to tap under them (`telegram_send` with buttons, or a form's `buttons`), and those are answered on the page too. The page writes the very answer a tap in the chat writes (the group's `answers` and `taps`), and the numbers under the post in the chat are redrawn, so each place always shows what the other did. What is asked is the post's first line. Telegram's polls are still shown, read only, for groups that use them.
- **A page says what it wants.** A tap in the chat means "this one", and the same one again takes it back; the page sends "it becomes this" (or nothing), so a repeat or a retry never undoes itself. It is kept among the person's taps (as a number below zero) and played in order with them: after every tap of theirs already kept, before any Telegram delivers later. Each phone's changes carry a growing number, as ticks do: an older or repeated one changes nothing. `POST /api/telegram/app/pick`.
- **Who may.** The same proof and check as reading the page (rule 3), and only a post the page shows: one in its topic, or one a dated thing names. Guests may answer, as they may tap in the chat.
- **Found by an index.** Object migration: posts with buttons are indexed by topic (rule 12).
- **Not done.** Answering for someone else; several choices at once (the chat's buttons are one each).

## 2026-12-15: A minute of being in the group

Every reading and every change of a page asked Telegram whether the person is in the group, and when Telegram did not answer the change was not taken (the likely cause of "a tick may not save"). Asked whether a yes may be remembered for about a minute, with the catch that someone removed from the group could still read and tick for up to that minute, the owner said: "Minute is ok".

Telegram's yes is kept in memory for 60 seconds per person and group (`MEMBER_MEMORY_MS` in `client.ts`); nothing is written anywhere. Only a yes: a no is asked again each time, and when Telegram can't be asked and nothing is remembered the answer is still "try again", never a guess. A page taken down or a group unlinked is gone at once, as before: those are the app's own facts, checked on every call.

## 2026-12-15: A delete of messages says how many Telegram deleted

The owner (2026-12-15), after a delete of 34 messages said "done" and they were all still in the group, under 48 hours old, with the bot an admin allowed to delete: find why, make a failed delete say so, and keep the list until Telegram confirms. The real cause can't be read from here (we don't read people's data, and the stored copy was erased right after); what is certain is that the app called Telegram's `deleteMessages`, which answers "true" without saying which messages it deleted, and the app took that answer as done and let go of the message list. Now each message is deleted with its own `deleteMessage` call, so Telegram says for each one: deleted, not found (already gone, or never there), or refused (older than 48 hours, or the bot may not delete it). At most 40 calls go out in one run (the Free plan allows 50 outside calls per run) and the alarm carries on with the rest. Progress is saved after every message, so a run that is cut short carries on where it stopped. The request reports `deleted`, `not_found` and `refused`, stays "approved" until the last message is done, and is "failed" with reason `nothing_deleted` when Telegram deleted none. The private message says the same in words. Only messages Telegram deleted or didn't find are let go of; refused ones stay kept. Telegram not reachable five runs in a row ends the request as failed (`telegram_unreachable`). Each message let go of is logged in the same step (how it went, no words), so a run stopped later leaves nothing unlogged, and it also fences an answer the bot is writing at that moment (it was handed that message), so it is dropped even while the rest of the list is still being deleted. Clearing what is kept (`telegram_clear`) now keeps the message numbers (never the words or names) of messages under 48 hours old, in `erased_ids` (object migration 24, with indexes by time on it and on `messages`, so a clear never reads every row), so "delete everything outside topics" asked afterwards still reaches them in Telegram. Those numbers are dropped once Telegram has deleted the messages, and they no longer count after 48 hours. Not chosen: checking afterwards whether the bulk call worked (the Bot API has no cheap way to ask whether a message still exists).

## 2026-12-15: Form times: none already gone, short buttons, and the topic it was started in

The owner (2026-12-15), after trying the forms in the test group: "Fix 1 and 2" (a time of 3:30 PM was taken at 8:43 PM for today, and the post named its maker twice), that a form started inside another one's topic should take that topic rather than ask for it, and "It's too cramped. The text is getting cut off" (the time buttons read "10:00..." on an iPhone). Everything here stays generic: no form or word is special. A `time` step now offers the hour with AM or PM ("7 PM", 24 buttons, four to a row), then the minutes as "7:00", "7:15", "7:30", "7:45" with the hour in the question, so no label is longer than five characters. When the nearest `date` step before it was answered with today in the form's time zone, only times still to come are offered, a tap for a time that has gone by (from an old message) answers nothing, and Create asks for the time again if it went by while the summary was showing (`timeFloor`, `pastTime` in `forms.ts`), unless part of the form is already out (its topic, or its words when the poll was refused): then the answers stand and the rest follows them. A typed time is left as typed. When no time is left today (from 11:45 PM), the step says so and offers "Another day", which asks the date again without starting over. Date steps already offered no day in the past. A post's mention line leaves out the person who filled in the form (already named in "From"), and there is no line when nobody else is left. A `topic` step reached with no answer, in a run started inside one of the topics the step would offer, takes that topic as its answer and moves on; the summary can still change it, and a run started anywhere else is asked as before (`topicFromWhere` in `telegram-object.ts`). The owner asked to leave a later form posting into the earlier one's topic as it is.

## 2026-12-15: The bot knows who answered, and the topic's page first

Asked "who's in for Sunday?", the bot could not say: it was handed the last things said and the pages, never the taps on the choices under a post nor a poll's votes. And the pages came newest first, whatever topic they were for, so with much to hand over the page of the very topic it was asked in could be the one cut. Offered both changes, the owner: "Yes, add both".

- What was asked with choices or a poll in the part of the chat the bot was addressed in (the newest six) is handed over as it stands: who answered what, and who of the people known here has not (`ReplyContext.answered`, read by the same `pageLive` a page uses). It goes before the pages and has room of its own (2,500 characters).
- The pages of that part of the chat come first, then the others, newest first (still eight in all).
- Still no tools, and nothing from outside the group.
- **Cut and marked (the owner, the same day: "Yes, cut and mark", then "Yes, send that" to the limits).** Each of the last 25 things said is still cut at 300 characters, and now says so: "[cut: N more characters, message <id>]". Before, a cut showed only as "…", and what was said lately had a share of 2,500 characters, so older messages of the 25 were dropped; that share is gone and all 25 always go in. The whole of what is handed over may be 30,000 characters (was 9,000). Pages go in whole while they fit, the topic's first; the first that does not fit is cut and marked with its page id, the rest are named under "Left out for room"; form entries follow the same way, with a little room kept for them behind long pages. Kept notes keep their own share (2,500, newest first). The marks carry ids so that the read-only lookups the owner asked for next ("Add lookup tools": search older messages, open a page or a message in full, read a form entry) can fetch what was cut; until those exist the bot is told to say that it does not have the rest.

## 2026-12-15: The bot looks things up

The bot answers from what it is handed, so an answer thirty messages back, a row's note or an older form entry was out of its reach. Offered more room on every reply or lookups used only when needed, the owner: "Add lookup tools". This changes one line of "Deleting waits for an Approve tap in Telegram" ("The bot in the group and the model behind its answers have no tools at all"): it now has tools that read, and still none that change or delete anything.

- **Four lookups, reading only** (`REPLY_TOOLS` in `replies.ts`, run by `lookUp` in the group's object): `find_messages` (by words as written, who said it, the day; the newest 3,000 messages of the group, up to 15 hits, each cut at 300 with its id), `read_message` (one message in full by id), `read_page` (a page in full, every row with its notes and links), `read_entries` (what the forms made, twenty at a time).
- **Only this group.** They run inside the object of the group the bot was addressed in, against its own tables: there is no group, account or id to pass that reaches anywhere else. What the model asks for is taken as plain values; what is found is handed back as data, like the notes.
- **A cap.** At most four lookups for one answer (`LOOKUPS_MAX`), each handing back at most 12,000 characters. A model that keeps asking after that gets no answer posted and the group is told it can't answer just now. What the bot is handed at the start is unchanged, so an answer that needs no lookup costs what it did; each lookup is one more call to the model with the same notes.
- **The call.** `systemAsk` (the app's own short calls) takes an optional `look` (tools, what runs them, the cap) and loops; the other callers pass none and are unchanged. The spend is counted once, as the sum of the calls.
- These are not operations from the registry (rule 7): they are not offered to assistants over MCP or to the in-app assistant, read only what the group's people already see in their own chat, and change nothing. The tools that will change a page from a mention (asked for the same day, not built) are to go through operations, with a confirm tap for anything that removes.

## 2026-12-15: A form can put up a page, and "/app" opens the group's pages

A page's Open button sits under one message, which scrolls away; and each new thing a form makes (a day out, a meeting) needed its page put up by hand afterwards. Telegram's own button beside the message box is only for private chats with a bot, not for groups. Offered a page put up and pinned by the form itself, and a command that gives the pages, the owner: "Yes, do both", then "Yes, build both".

- **A form may carry a page** (`page` on `telegram_form_set`: an optional `title`, `blocks` as on `telegram_page_post`, `pin`, on unless turned off). After Create has made what the form makes, the page is posted where the form posted (the topic it made, the topic it was sent to, or the group) and pinned. It is data on the form, with no kind of page known to the code (rule 15).
- **Filled in from the answers.** Every text of the title and the blocks takes `{Label}` like the form's own words. A line, a block or a dated thing left with nothing in it is left out. `{when}` stands for the moment the form's first day step and first time step name, in the form's time zone; it is read only from the words the app itself wrote for a tapped day and time ("Sun 20 Dec", "7:30 PM"), never guessed from what someone typed, and with no such moment the countdown is simply not there.
- **Once, and never in the way.** The page is posted with a key of the form run, so Create delivered twice makes one page. A page that can't be put up (the mini app is off, Telegram refuses, the filled-in blocks are not a page) leaves everything else the form made as it is.
- **Who.** The page is posted as the form's owner, as the form's own post is; reading and changing it follow the page's rules (people in the group).
- **"/app"** in the group answers with a link button for each page of the part of the chat it was sent in, or, where that part has none, the group's newest six. At most once in ten seconds; with no pages it says so. It is suggested when someone types "/" and listed by "/help". A form can't be named `app`.
- **Not done.** The starting page itself is each form's own setting, to be set with `telegram_form_set`; a block that starts empty must still be valid (a checklist needs one item).

## 2026-12-15: A page that looks made

The owner, on opening the rebuilt page in Telegram: "The mini app is not looking good. Nothing like the previous web apps that Claude has made for me", and then, of a first restyle that followed the look of an earlier list page: "The setlist especially looks hideous. I think it built over your sample app. I want fable to use it's own imagination". So the page is designed afresh, as an app of its own and not after any earlier page. What a page holds (its blocks) and every rule about who may do what are as they were.

- **A top like a poster.** A panel in one deep violet, the same by day and by night, with one warm yellow for what is lit (flat colours only: the owner, of a first version with colour fading into colour, "Gradients are not looking good"): the group and its pages, a label, the name large, the day and the place, and the time left as three counters (days, hours, minutes) that move with the clock, with the next dated thing under them. The same is said in words for someone who has the page read to them. Under a tab the top shrinks to the name and the time left, and stays in sight.
- **A dock, not a strip.** The views are moved between from a dock at the foot of the screen, under the thumb: a small drawing for each (by the kind of thing the view holds), the open one lit and saying its name, a count on a view that waits for the person. It steps aside while something is typed.
- **Cards on a warm ground.** Rounded cards, light or dark as Telegram says, in colours of the page's own (no longer Telegram's theme). The first view sums each view up as a ring filled as far as it has got. A question shows one bar cut by who answered what, then the people.
- **The list.** Each row is a card: number, name, who (each person in one colour down the list), links, a note set apart, and its tag as a tile whose colour goes by the tag's first letter, so the same tags look the same at a glance. A row made of parts hangs them on a thread. A pause is a line across with its words in the middle. Who is on the list is one row of chips that also picks whose rows to see. Seeing it compact, copying it, the sheet to print and the large view are four small buttons by the name; adding a row is at the end, where the row will go.
- **The large view is a stage.** Always dark, whatever the phone is set to, with nothing but the rows. A tap on a row says "we are here": it is marked and what came before steps back; the same tap takes it off. It is kept on that phone only and changes nothing for anyone else.
- **Letters.** Bricolage Grotesque for names and numbers, Geist for words, Geist Mono for a tag; all under the SIL Open Font License. The Latin files (about 117 KB in all) are kept in the Worker (`page-fonts.ts`) and served at `GET /api/telegram/app/font/:name`, cached for good. The page's policy gains `font-src 'self'` and nothing else: no other site is asked for anything, and with no font loaded the phone's own letters are used.
- **Kept.** Every tap is still 44 px, words are still only ever set as text, and the journeys pass with two lines changed for the new layout (who is on the list is read from the chips) and new checks for the small top and the place marker.

## 2026-12-15: "/persona" for everyone in the group: in the list, as buttons, in /help

The owner (2026-12-15, through the other session): "Add it to the list" ("/persona" was missing from what Telegram suggests on "/"), "make sure the help is descriptive enough, and persona also should be there in the help", "make the persona command also interactive", and, after "/persona Bunty" switched the voice and was then also answered as a question, "Add the fix". Asked whether only the person who linked the group should switch voices (as built until now, so nobody picks a joking voice while someone from outside is in the group): "Let everyone switch". So "/persona" is now for anyone in the group: Telegram suggests it with the group's other commands, "/persona name" from anyone switches the voice, and "/persona" alone posts the voices as buttons, the one in use ticked, and Plain; a tap switches it and moves the tick. The list is noted with its message (`voices_menu`), so a tap means the voice that was under it, only the newest list counts, and a voice taken away since is not picked. A switch is logged like one made from the app, under the account answering is turned on by (or the first who linked the group), never who in the group sent it. "/help" now says what each command does (a form: it asks a few questions with buttons, then posts; "/app"; "/persona"; "/help") and how to ask the bot something. A command the bot acts on itself ("/persona", "/help", "/app", a form's) is never also answered as a question, even when it names the bot or replies to it. The voices themselves are still set up only from the app.

## 2026-12-15: Everything is kept

The owner (2026-12-15, through the other session), told that only a list's last 20 changes were kept and that ticks, picks, answers and votes held only how they stand now: "No, there should be no limit to history and everything should be logged. No stinginess here. It's our database, right?"

- **One record in the group's own object** (`activity`, rule 1): every thing someone in the group does that changes something leaves a line with who, what and when. A list: the rows put in, taken out, changed (as they were and as they are) and whether the order moved (`listDiff`), for every kind of change, an undo too. A tick or untick: the item. A pick on a page, an answer under a post (in the chat or on a page), a vote: as it was and as it is, in the options' own words.
- **Once each.** A line is written inside the change's own transaction and only when something did change: a tap or vote delivered twice, the same change sent again, or an older one arriving late leaves nothing.
- **Never cut short.** No count and no age limit. A line goes only with the thing itself: a post that is deleted, a topic that is deleted, or the group unlinked (which lets go of everything the group kept, as before). Replacing or taking down a page keeps what was done on it. The group's older messages being let go (`prune`) keeps it too.
- **Who reads it.** Only someone who has the group linked, through `telegram_activity` (`GET /api/telegram/groups/:group_id/activity`; `page_id`, `limit`, `before`). It is the group's own data shown to its own people, like `telegram_page_read`: "We don't read people's data" holds, the audit log still never holds words, and no admin screen shows any of it.
- **Left as it was.** Undo still remembers a list's last 20 changes (that is what it can take back, not the history). Looking at a page, copying, the PDF and the large view change nothing and are not kept.
- **The label too.** A label changed from the page (below) is kept the same way: from what, to what.

## 2026-12-15: A label the group changes, and the group is told

The owner (2026-12-15, through the other session): "People should be allowed to change the gig status also, like tentative could be marked confirmed or whatever"; "the band name is getting cut off. And tell me, like whatever happens in the dashboard, how can people be notified?"; of a line for every change, "I want everything, but … it's not a good user experience to have a notification every time a song is repositioned or added"; and to one line per run of list changes, "Yes, send that".

- **A label that can be changed.** A header may list the `labels` it can take (two to six). Then the label at the top of the page is a button: a tap opens the labels, and picking one changes it for everyone. Who may: the same people as may change the page's lists, everyone in the group but its guests. It goes through the page's `mark` (block `#label`), so the same proof, the same check with Telegram, and the same order (an older change arriving late changes nothing). A block, not a workflow: what the labels are is the page's own data (rule 15).
- **The group is told, when the page asks.** A page put up with `notify: true` has the bot say, in the page's own topic, what people change on it, naming who, with an Open button: a label changed, a thing ticked or unticked, an option picked, an answer given from the page, each in a line of its own at once. Off unless asked, so no page already up starts talking.
- **A list is one line.** A person's changes to a list are told once they have stopped for ten minutes (`TELL_QUIET_MS`), as what they came to since they started ("added 2, changed 1, reordered"): a row put in and taken out again is nothing, and changes that come to nothing say nothing. If they carry on within half an hour (`TELL_SAME_MS`) the same line is rewritten, which Telegram does without telling anyone again.
- **Not told.** An answer tapped under the post in the chat (the post already shows it) and a vote in a poll (Telegram shows it). Never money: a page has none.
- **How.** What is to be said waits in the group's own object (`page_tells`), written inside the change's transaction and said right after without holding up the person's tap; what Telegram won't take is tried a few times, further apart, by the object's alarm, then let go. A page taken down, or the group unlinked, lets go of what was waiting.
- **The name at the top.** The group's name wraps onto as many lines as it needs instead of being cut short.

## 2026-12-15: The bot changes a label when asked, and says only what happened

The owner (2026-12-15, through the other session), after the bot answered "I'll flip it right now!" to "mark the gig tentative" and changed nothing: "Yes, ask it" (to give the bot a real change of the label, and to stop it claiming changes it can't make).

- **One thing the bot can change.** Its tools gain `set_label` (page, label), beside the lookups. The group's object runs it (`botAct`) as the person who asked last, through the very code of the tap on the page (`setLabel`): the page must be one of the part of the chat it was asked in, Telegram must say the person is in the group now, they must not be a guest, and the label must be one the page lists. So it is kept in the record with their name, and the group gets the usual line when the page asks for it. No pattern reads what people wrote: the model decides what was asked, the app decides whether it may (the owner's rule).
- **It is told what happened.** The tool's answer is a plain sentence ("Done: … now says Confirmed", "Not done: … only reads this group's pages"), handed back as data, and that is what it reports.
- **The principle, not the case.** Its instructions no longer list what it cannot do; they say that what it can do is what its tools do, that it never says it did, is doing or will do a thing unless a tool's answer says it was done, that it says plainly when it can't, and that a clear ask a tool can do is done without asking again. The notes it is handed now say which labels a page can take, and each page's id.
- **Not checked on a real model here.** The tests stand in for the model; how the real one words its answers is seen in the group.

## 2026-12-16: A time that is a guess, and the group sets it

The owner (2026-12-16, through another session): "should we have morning, afternoon, and evening and have default timings for the gig, which could be changed?", then "Yes, go ahead" to: default times for the rough choices, the page showing the default with "to be confirmed", and he or the bot changing it in the topic, the countdown moving with it.

- **A choice can stand for a time.** A form's choice step may carry `times` (a time of day for some of its choices, like `{"Evening": "18:00"}`). With no time step answered, `{when}` takes it (`momentOf` in `form-page.ts`), and the header it lands in is marked `tbc`. Data, like the rest of a form: nothing in the code knows a part of the day.
- **A header says when its time is a guess.** `tbc: true` on a header shows "To be confirmed" beside the time. With it, or with `time_open: true`, people in the group (never its guests) set the time of day: on the page (tap the time, pick, Save) or by asking the bot (`set_time`), both through `setTime` in the group's object, under the rule and the order of the label's tap. The day and the offset stay as written; a time set is no longer a guess and stays the group's to change. It is kept in the record (`time`) and told to the group when the page tells.
- **Why only the time of day.** The day is what the topic and the post were made for; changing it is the account's (telegram_page_update).

## 2026-12-16: Photos and videos on a page, kept in Drive

The owner (2026-12-16, through another session): "Can we also have the tech rider and a photo video upload page? The photos and videos will go to my Google Drive, and people maybe could browse also in that." Shown the design (members add from the page, files go to a folder in his Drive, nothing shared by link, guests only look, the uploader or he removes; proposed limits 25 MB / 500 MB / 200 files), he answered: "We don't need limits. It's my band, so I can monitor."

- **A `media` block.** A page (posted, updated, or put up by a form) may carry `{type:"media", heading}`. People in the group but its guests add photos and videos from the page; everyone in the group looks through them there. Nothing in the code knows what the page is for.
- **Where the files are.** In the Google Drive the app is already connected to for backups (scope `drive.file`: only files the app made), under "Gigspree media" / the group / the page. Nothing is shared from Drive. The group's object keeps who added which file and when (`page_media`), never the bytes.
- **Whose Drive.** That Drive is the app team's own, so a media block takes files only in a group linked to one of their accounts (`isAdmin`), with Drive connected; elsewhere the page says it isn't set up. A Drive per person is a later question.
- **Adding.** The page asks the Worker where to send one file (`/media/start`: the same proof and check as any change, never a guest); the Worker opens one of Drive's resumable upload addresses, bound to the app's own origin, and the phone sends the file straight there, picking up where it stopped when the line drops. The page then says which file it was (`/media/done`) and the Worker asks Drive what it is: only a photo or a video sitting in the page's own folder, started by that person, is kept. No sizes or counts are capped by the app (his word); Drive's own limits and his storage are what bound it.
- **Looking.** A picture or a film can't carry Telegram's proof, so the page asks (with the proof, checked like a reading) for a key that shows that page's files for an hour (`/media/key`), and the Worker passes the bytes on from Drive (`/media/file`), a part at a time for a film, never keeping or logging them. Someone who leaves the group can still be shown that page's files until their key runs out, at most an hour.
- **Taking off.** Whoever added it, or the one whose account the group is linked to. It leaves the page at once and goes to Drive's bin (kept there 30 days). A page taken down leaves its files in Drive.
- **Told, and kept.** One line per person for a run of files ("… added 2 photos and 1 video to Photos"), two minutes after their last one; each add and removal is in the record.
- **Not done here.** No admin view of anyone's files (decision "We don't read people's data" stands: the Worker only passes bytes to people of the group).

## 2026-12-16: The evening before

The owner (through another session, "All five", the first of them): the evening before a dated page's moment, the bot says so in the page's topic with the time, and names the people who have not answered.

- A page asks for it with `remind: true`; nothing is said for pages that do not. It is a generic part of any dated page, not a thing about one kind of event.
- When: 18:00 the day before the header's `at`, on that moment's own clock. A page put up later than that says nothing; a page whose day moves is told for the new evening; it is said once per evening.
- What: the title, the time (with "to be confirmed" when it is a guess), the place, that day's dated things, and "Still to answer" with the people known in the group who have not answered the topic's newest question (buttons or a poll), mentioned so Telegram notifies them. Only what the page already shows; never money.
- `remind_skip` names labels at which nothing is said (for instance one meaning it is off), read when the evening comes.
- It does not depend on `notify`: a page can be quiet about changes and still say this.

## 2026-12-16: A view's lines as a sheet

The owner (through another session, "All five", the third): one tap saves a tab's text as a PDF to send on.

- A `lines` block with `pdf: true` gets a PDF button; the sheet holds every `lines` block of that view (the same `tab`), under the page's title, so a text made of several headed parts is one file. Nothing else of the page is in it.
- Made by the app by hand like a list's sheet (no new dependency), through the same short-lived link for someone in the group. Every word is kept: long lines break, long texts run to more pages.
- The faces have only Western European letters; other signs are written plainly or left out. A text in another script needs a real type face in the app, which is its own decision.

## 2026-12-16: A bar of tabs with every name

The owner (through another session), on an iPhone with six tabs: the picked tab's name was cut ("Overvi…") and the last tabs all showed the same plain lines.

- Every tab shows its drawing with its name under it, not only the picked one; no name is cut. When they do not all fit, the bar is moved sideways and the picked tab is brought into view.
- A tab's drawing goes by the kind of thing its view starts with, never by its name (a name is the person's own words). Two views that would share a drawing get different ones.

## 2026-12-16: Reminders the group sets

The owner (through another session): "one day before the gig or rehearsal, 11 PM at night, and 1 hour before the event, whatever it is. So there should be 2 reminders, and the reminders should be customizable in the mini app. And if we want, we can remove a reminder also, we can add more reminders also. So there shouldn't be a limit on the reminders." This replaces "The evening before" of the same day (one line at six, only when a page asked).

- Every page with a moment has reminders: for the header's `at` and for each item of an `events` block. Left alone they are two: the night before at eleven, and an hour before. A page can be made with others (`reminders`), or none (`remind: false`).
- A reminder is so long before (`m<minutes>`) or at a time of day so many days before (`d<days>@HH:MM`), on the moment's own clock. As many as wanted: no limit.
- Anyone in the group but its guests adds one or takes one off from the page (the Reminders card on its first view). A page written afresh through a tool keeps what the group set unless it says otherwise.
- What is said: "Tomorrow: …" or "In 1 hour: …", the time (with "to be confirmed" when it is a guess), the place, and the people known in the group who have not answered what is asked about it, mentioned so Telegram tells them. Only what the page shows; never money. Nothing for a moment already begun, nothing while the header's label is one in `remind_skip`, each said once.
- A dated thing on the page's own day is named in the page's night-before line instead of getting one of its own; an hour before, each has its own.
- Generic: a page's moments, not a kind of event. No words of any trade in it.

## 2026-12-16: Reminders of things to do

The owner (through another session): "We should also add a reminder feature in the to-do list."

- On a page, anyone in the group but its guests sets a reminder of a thing in a `checklist`: a day and a time of their choosing (the bell beside the thing). As many for one thing as wanted; any of them taken off again by anyone who may set one.
- At that moment the bot says it in the page's topic ("Reminder: …", the list's heading and the page's title, an Open button), whether or not the page asks for the group to be told of changes. Nothing is said when the thing is ticked by then, or gone from the page.
- They are kept with what waits to be said (`page_tells`, kind `todo`), not in the page's words: a page written afresh through a tool keeps the reminders of what is still on it, and lets go of those of what is not.
- A moment already gone is refused. The same instant twice is one reminder.
- Generic: any checklist on any page. No words of any trade in it.

## 2026-12-16: Each person's own lines

The owner (through another session), of a page's list of what each person needs, kept as rows of a numbered list: "there are 2 rows that have Rishi. So can we represent it better? Can we modify the UI?" and then "Build a rider view".

- A new block, `own`: what each person has to say for themselves, a part a person under their own name, with a word beside the name if they like. Generic: what each will bring, what each needs, anything. The words on its button (`add`) and the hint for the word beside the name (`role_hint`) come from the page, so the app holds no words of any trade.
- Everyone in the group but its guests writes, changes and takes away their own part from the page, and only ever their own: one row a person a block (`page_own` in the group's object), checked there.
- `people` on the block are lines written for someone from outside the page (a tool); each shows until a person of that name writes their own, and is what they start from. Names are matched whole, ignoring case, only to choose which of the two to show.
- What people wrote is kept apart from the page's words: a page written afresh keeps it, as long as the block is still there.
- With `pdf: true` it has the view's PDF button and is on that sheet, a part a person.
- The bot does it for the one who asks (the owner: "we build the view… and bot can just add elements in it"): a tool `set_own` sets the asker's own lines in a page of that part of the chat, through the same rule as the page (never a guest, only their own, the group told). It can't write anyone else's.

## 2026-12-16: A picture behind the top of a page

The owner (through another session): "can we have for each gig, like if I want the gig creative to be the background… not in such a way that the background interferes with the readability of the text… just for aesthetics".

- A header takes `backdrop_url` (an https picture): drawn behind the top of the page only, softened and under a deep shade, so the title, the facts and the countdown read as they do without it. Cards below stay solid.
- Only for looks: a picture that can't be had is left out and nothing else changes. `image_url` stays what it was (a picture shown above the title).
- The picture is fetched by each person's phone from where it is kept, with no referrer; the app keeps no copy.

## 2026-12-16: A picture behind the top, from a phone

The owner (through another session, with a picture he had only as a file on his phone): "Use this in the mini app".

- The group's linker (whoever sent its link code) chooses the picture behind the top of a page from the page itself, or takes it away. Nobody else is offered it, and the group's object refuses anyone else. It adds to "Chat makes, screens use": a picture can't be given in words.
- The phone makes it small (1280 px at most, JPEG) before sending; the group's object keeps the bytes with the page (`page_backdrop`, at most 600 KB) and gives them only to someone who may read the page, asked for with the same proof as the page. It has no address of its own. No new place to keep files: nothing to set up, nothing to pay for.
- One kept here goes before a header's `backdrop_url`. It stays when the page is written afresh and goes when the page is taken down or the group unlinked.
- Only for looks, so the chat is not told. Setting and taking away are kept in the record (kind `backdrop`), never the picture.
- From outside Telegram too (the owner, asked whether he or his assistant should set them: "You set them for me"): `telegram_page_backdrop` sets or takes away the same picture for whoever has the group linked. A picture is too large to pass as words, so with no picture given the tool answers with an address that takes its bytes: signed by the group's object for that person and page, good for ten minutes, and the object checks again that the group is still theirs when it is used. Nothing here can redraw a picture, so one over 600 KB is refused with what to do. Taking it away asks for no second step: it is a look, not something people made, and is put back by setting it again.
- And by the bot in the chat (the owner: "I want the telegram bot also to be able to set when mentioned"): its tool `set_backdrop` puts the picture that came with the ask, or the one in the message the ask replies to, behind the top of a page in that part of the chat, or takes it away; the linker alone, checked by the group's object, which tells the model what happened so it can say so to anyone else. A message now keeps Telegram's id for a picture it carried (the largest size of a photo within 600 KB, or a small enough picture sent as a file), never the picture; the bytes are fetched from Telegram only when the linker asks.

## 2026-12-16: Things to do added from the page

The owner (through another session): "Let's have a way to add todos also".

- A list of things to do on a Telegram page can let people add to it from the page: `add: true` on the checklist block. It is off unless whoever writes the page turns it on. It adds to "Chat makes, screens use": the people in the chat have no assistant of their own to ask, and one line of words is the whole of it.
- Anyone in the group may add, except guests (who only read). A thing is taken off again by whoever added it or by the group's linker; the list's own things are changed only by writing the page.
- Added things are kept by the group's object beside the page (`page_added`), never inside the page's blocks, so writing the page afresh keeps them. They come after the list's own things and work the same: ticked, reminded about, in the day-before note. They go when the list leaves the page, the page is taken down or the group unlinked.
- The same words twice (in any letter case) are one thing. At most 100 letters each, 200 added to a list.
- The chat is told, in one line, as for other changes on the page. The record keeps that something was added or taken off and by whom, never the words.
- Each thing keeps its own order of changes, so two different things sent close together both land whichever arrives first, and a taking off that arrives before its own adding stops that adding.

## 2026-12-16: A page's settings, and asking before taking off

The owner (through another session, after taking a reminder off by mistake): "There should be a prompt before deleting the reminder and it should be in the settings section".

- A Telegram page has a Settings view, opened from the top of the first view: the page's reminders, and for the group's linker the picture behind the top. They are no longer among what is read and ticked. It is not kept as the view to come back to.
- Taking a thing off in the Mini App (a page reminder, a reminder of a thing to do, a thing someone added) is asked once more, in place: "Take off" and "Keep", with "Keep" where the first tap was, so a tap made twice takes nothing off.

## 2026-12-16: Things to do kept for the page

The owner (through another session, about adding things to do from the page): "Not just add but everything in todo".

- A list of things to do that takes things from the page (`add: true`) is kept for the page from then on: every thing on it is a row in the group's object, in its place (`page_added`, `page_kept`). It changes "Things to do added from the page", where only the added things were kept apart.
- From the page, anyone in the group but its guests adds a thing, changes its words (its tick and its reminders go with it), says who it is for (someone who wrote or voted in the group, not a guest), gives it a day it is due, and moves it up or down. Anyone in the group but its guests also takes any thing off, asked once more (the owner, asked whether that should stay with whoever added it: "Everyone can delete"). It adds to "Chat makes, screens use" as the adding did.
- Writing the page afresh leaves such a list exactly as it stands, whatever the new words say of it, so a page changed from outside never undoes what people did on it. Only `items_replace: true` on that update makes the list the things sent, things with the same words keeping their tick, who they are for and their day. A list that stops taking things (`add` gone) is the page's words' again; what people had added stays after them.
- The chat is told of new words and of who a thing is given to, not of days or places (the owner, earlier, on too many notices). Every change is in the record, without the words in the audit log.
- Changes to a list go from the phone one at a time, in the order they were made, so a thing moved twice ends where it was put.
- A list emptied from the page stays empty. Who a thing may be given to is read from the newest of the group's messages, votes and taps only, however long its history. A tick or a reminder made while a list's changes are on their way waits its turn behind them, so the app knows the thing by its new words.

## 2026-12-16: Dated things added from the page

The owner (through another session): "we should represent the entire gig itenarary a good way then"; asked whether a thing added from the page could also get its poll, "I'm asking can we do that", "Ask for it"; and of a timeline with an Add, "Better way".

- A block of dated things is drawn as a line through time: each day named once, what is over dimmed, the next one lit with how long is left, and how many answered beside each thing that was asked about.
- With `add: true` anyone in the group but its guests adds a dated thing from the page (what, the day, when it starts, how long, where), and whoever added it or the group's linker takes it off, asked once more. `titles` are names offered for one; a name tapped brings the time, length and place of the last thing of that name. It adds to "Chat makes, screens use" as adding things to do did.
- With `ask` (the answers to tap), the person adding may have the bot post the thing in the page's own topic with those answers, and that post is the thing's (`poll`), so who answered shows on the page as for any other. The answers are the page writer's words, never the app's. Nothing gets a topic or a page of its own.
- An added thing is kept in the page's own words, marked with who added it and an id its phone gave it (so one sent again is the same thing), and so is reminded of like any other. Writing the page afresh keeps what people added; only `items_replace: true` on the block drops it.
- The chat is told in a line, unless the post that asks about the thing already says it. The record keeps that something was added or taken off and by whom, never the words.

## 2026-12-16: Anyone's part, by anyone

The owner (through another session), of a page's parts where each person has their own lines: "anybody should be able to add anybody's tech rider." and "There should also be a cumulative export." This changes "Each person's own lines", which let a person change only their own.

- Everyone in the group but its guests writes, changes and takes off anyone's part in an `own` block, not only their own: one that is there, or a new one under a name picked from the people of the chat or typed. Checked in the group's object (`setOwn`), as before.
- A part written for someone by name is kept under that name (`n:` and the name in small letters), not under a person. Names are matched whole, ignoring case, only to find the part: the same name is the same part, never a second one. When the person of that name writes their own, that part becomes theirs, in its place.
- A change names the part by its key (in the page's view) or by its name. One person's changes to one part are ordered by their phone's number for that part; two people's changes to the same part: the last to arrive stays.
- A part the page was written with (`people` on the block) can be changed and taken off like any other. Taken off, it stays off (a row with no lines is kept to say so) until the page is written with something else for that name.
- The group is told as before, naming whose: "A added B's in …".
- The bot's `set_own` takes `for`, a name, for someone else's lines.
- Everyone's parts together are one PDF (the view's sheet, as in "A view's lines as a sheet", when the block has `pdf: true`): the button on the block now says so ("Everyone's in one PDF").
- Taking a part off from the page asks once more first.

## 2026-12-16: A place opens the map

The owner (through another session): "I want to add the location of the rehearsal and the venue in the app so that we can just tap it and Google Maps opens."

- Every place on a Telegram page is a button: the top's place and the place of each dated thing, also of things people add from the page. A tap opens Google Maps searching for the place's words (a link the page builds; the app looks nothing up and calls no service).
- `place_url` (https) on the header and on a dated thing is a link of the place's own (the exact spot), set by whoever writes the page; when given, the tap goes there instead of the search.
- The link opens outside the Mini App (`openLink`), so nothing of the page or the person goes with it but the place's words.

## 2026-12-16: Places the group knows

The owner (through another session), of a place the group calls by a short name a map would not find: "that wouldn't know, right?" The answer he took: a list of places per group.

- A Telegram group keeps places it knows by a name of its own (`places` in the group's object): the names people write one by (one to six), what it is really called, its address, a link to it on a map. At least one of the last three.
- On a page, a place written by exactly one of those names (or by what it is called), ignoring case and spare spaces, opens the map at the place's link, or else searching for what it is called and its address. Never a near match: words that only start alike search the map as written. A name a place goes by wins over what another is called; what two places are both called is neither's. A `place_url` on the page itself goes first.
- A name belongs to one place (what places are called may repeat). From a tool (`telegram_place_set`), names that already belong to one place write that place afresh; names of two places are not guessed between (candidates come back). From a page, a name taken is refused.
- Whoever linked the group reads, sets and removes places with tools (`telegram_places`, `telegram_place_set`, `telegram_place_remove`, which asks first). Everyone in the group but its guests adds a place and takes one off in a page's Settings; the phone gives a new place its id, so a send repeated adds nothing and one taken off is not brought back. Taking off is a soft delete.
- The bot's notes of a page say what a short name stands for ("Where: X (what it is called, address)").
- Everyone in the group sees these, so they are places only, never anything private about a person. The audit log holds only how many there are.

## 2026-12-17: The bot changes a page's line

The owner (through another session): told in the chat that a price on a page had changed, the bot answered that it would update the notes, and nothing changed. "The bot should be able to do this", and why does it say it will when it can't.

- A reply tool `set_line {page, block, was, now}`: one plain line of a page of that part of the chat gets another in its place, or a new line is added, as the person who asked (never a guest), checked in the group's object like the bot's other changes. `was` is the line as it stands, whole (any letter case), never a near match; with the same line in two parts, or a new line and more than one part, the part must be named. Lines are never taken off by the bot.
- What changed is kept (`note`, kind `line`, with the line before and after) and told in the page's topic by a line of its own when the page says so, as with every other change; the tool's answer says it too, and the bot's instructions tell it to say what the tool's answer says.
- The instructions now say plainly that an answer is all the bot has (there is no later), so it never says it will do or is about to do a thing; with no tool for it, it says it can't. This is a rule for a model, not a check: a weak model can still break it.
- Still not for the bot: what anyone of the group is paid or owes. A price everyone is told (an entry, a ticket) is a line like any other. The kept notes still never hold money or prices (unchanged).
- A page written afresh by a tool replaces its lines: whoever updates a page reads it first.

## 2026-12-17: A page's words, changed on the page

The owner, through another session: "The user should be able to modify the itinerary and plan. Also the rehearsal, gig and sound check should look different in it"; "The time of the events is written as start time - duration but it should be start and end time".

- **Plain lines** (`lines`): anyone of the group but its guests changes a line, adds one and takes one off from the page (`POST /api/telegram/app/line {block, was?, now?}`, `linePage` in the group's object). `block` is the part's heading; `was` is the line as it stands, whole. A change sent again, or to a line no longer there, changes nothing. No switch on the block: every part of plain lines takes it.
- **Dated things** (`events`): anyone of the group but its guests changes any thing (`set` on `/app/event`) or takes it off, whoever added it and with or without `add` (this replaces "whoever added it or the linker takes it off"). A thing the page was written with has no id: it is named by `was {title, at}` and takes the phone's id when changed, so a change sent again is the same change.
- **On the page** both are put away behind "Edit" on the card; taking off is asked once more. Added things are still only offered where the block has `add`.
- **Written afresh by a tool**, a page's lines and the things it was written with are the tool's words again: the tools' help says to read first. Things added from the page stay, as before.
- **When**: a thing with a length shows when it starts and ends ("11:00 AM – 2:00 PM"), on the page, in the group's lines and in the bot's notes; the page asks for a start and an end, not a length. Stored as before (`at`, `minutes`).
- **Look**: things of one title share a colour and a mark's shape, unlike the other titles (the names offered in `titles` first, then the rest by name). Drawn from the data; the app knows no kind of thing by name (rule 15).
- Told in the page's topic when it has `notify`; kept in the activity (`line`, `event` with `change: set`); the audit holds no words.
- Each change from the page carries a `key` of its own, kept a day with the page (`page_edit_keys`): one sent again after someone else's newer change is not made twice. A part of plain lines is named by its place among them (`n`) with its heading; with two of one heading and no place, nothing is guessed.

## 2026-12-17: The bot changes what a page says

The owner, through another session: "Whatever is in the ui, the bot should be able to edit except the ui itself"; and, of a reply that said it could not: "it forgot it's personality".

- **One reply tool, `change_page`** (it takes the place of `set_line`): `{page, part, do, was, was_at, now, at, ends, place, for, due, sub, tag, after}`, `do` one of add, change, remove, done, undone, move. `part` is a part's heading (`top` for the top of the page); `was` is the thing as it stands, whole (letters and spare spaces apart), never a near match; several of one name are asked about, not guessed.
- **Through the page's own methods** (`botChange` in the group's object calls `linePage`'s kin `botLine`, `eventPage`, `todoPage`, `todoSet`, `markPage`, `editPage`), as the person who asked: the same checks, activity and lines in the topic as a change made on the page. Never a guest. New here only: the place at the top of the page.
- **Covers**: plain lines, dated things (name, start, end, place), things to do (words, whose, due day, tick, one place up or down), rows of a list (title, the line under it, its mark, where it stands), the place at the top. A person's own lines, the label and the time of day keep their tools. **Not**: parts and tabs themselves, a row's parts, notes and links, a list's undo.
- **Taking off is asked about, never done by the tool** (rule 9 in spirit): the app posts a question in the topic with "Take it off" and "Keep it" (`bot_asks`, a new table), which only the asker can answer, within ten minutes, once. A thing changed meanwhile is not taken off. The question then reads what came of it and loses its buttons.
- **The answer to the model** says what happened and how the part now reads, so the bot's reply says what changed.
- **The voice** is told to hold in every answer, the ones that say no or "I can't" as much as any other (an instruction to the model, in general terms).
- Not built here: saving photos and videos from the chat to a page.

## 2026-12-17: Sonnet answers in groups, with no name before the answer

The owner, through another session, after the bot refused three times to change a line it had a tool for, and of its model (GPT-6 Luna): "No it should be Claude sonnet"; and "We don't need to put the name of the personality before the message every time".

- **The model.** An answer in a Telegram group asks Claude Sonnet 5.5 first (`REPLY_MODEL` in replies.ts, handed to `systemAsk` as `prefer`; `askOrder` in system-call.ts), when Anthropic's key is in; the everyday models answer behind it as before (the picked one, then the ready ones) when it fails, is not funded, or a cap says no. Only these answers: the morning line and a flow's Choose step stay on the everyday models. The scorecard's pinned model is never displaced.
- **What it costs.** Sonnet is 20 times Luna's price per token ($2 / $10 a million against $0.10 / $0.50): about ₹1 to ₹1.50 an answer where Luna's was a few paise. The caps are unchanged (₹2,000 a month in all and a person; 20 answers an hour a group); when a cap says no, the free model answers.
- **No name.** `voiced` puts nothing before an answer and takes off a name the model wrote there itself. The line that follows `/persona` still says which voice answers from now on.
- **Its own earlier words.** One sentence in the principles: what was said earlier in the chat, by the bot as well, is no guide to what it can do; its tools are. (Its earlier refusals were among the last things said that it is handed, and it repeated them word for word.) Not tried on the real model here.
- **Connecting Drive says why it failed.** `GET /api/admin/drive/connect` (admins only) answers with the error's own words when it can't start, where it gave a reference to look up in the logs: the owner got "Something went wrong (ref …)" on the live app and sessions can't read its logs. The same request passes in tests, so the cause is in the live setup.

## 2026-12-17: The bot saves photos and videos from the chat

The owner, through another session: "Let's say that I upload a bunch of photos and videos first in the chat and then I mention the bot and ask it to save them, will it be able to?", then: "the bot should do whatever it can and whatever it can't, it should tell the user with the reason".

- **What is kept of a message**: Telegram's id for the photo or video it carries, what it is, and what Telegram says of its name and size (`mediaOf` in routes.ts, column `messages.media`). Never the file.
- **Reply tool `save_media {page, part, from}`** → `botSaveMedia` in the group's object, as the person who asked (never a guest). Which ones, in this order: those with the message that asks; else those in the message it replies to, with all sent together with it (Telegram's group mark); else those the asker (or the person named in `from`, by exact name) sent in that part of the chat in the last six hours. The model never sees them.
- **Each goes from Telegram through the Worker to the app's Drive** (`MediaStore.put`, one request), into the page's own folder, and is on the page like one added from it: same activity, same line in the topic, the asker as who added it. Same rule as from the page: only a group linked to one of the app team's accounts, and only with Drive connected.
- **The answer names what was saved and each one that was not, with its reason**: over 20 MB (the most Telegram hands a bot; added from the page instead), Telegram did not hand it over, Drive did not take it, Drive not connected.
- **Once**: a saved one carries the message it came from (`page_media.tg_id`), so asking again saves only what is not there yet.
- **Eight in one go**: each file is three requests and one answer has about fifty to spend on the Free plan (its typing, the model's turns and Drive's folders come out of the same); the answer says how many wait, and asking again saves the next ones.
- Not tried against the real Telegram or Drive.

## 2026-12-17: A page that lists the group's other pages

The owner, through another session (2026-12-16): "Should we also have a parent app in the general topic, which will have the list of the gigs and other stuff, and also the band profile and all?", then "Ask for it"; the plan sent back was a home page built from parts, the first of them this one.

- **Block `{type:"pages", heading, tab}`** (pages.ts, operations.ts): the group's other pages that are up, as their tops read now (title, moment, place, label), read when the page is looked at (`PageLive.pages`, from the same rows as `others`). Nothing is kept for it and nothing is kept up by hand. One a page.
- **Drawn** (`pagesList` in page-html.ts): the coming ones first, soonest on top, with the day, how long is left, the place and the label; then the ones with no day; the ones gone by (twelve hours past their moment) folded under "Earlier". A tap moves to the page the way the pages sheet does (never while a change is still saving).
- **`/app`** offers the page that lists the others first, in its own part of the chat and wherever nothing else is up.
- The bot is told only that the page lists the others (it is handed the pages themselves).
- A general part, for any group: nothing in it knows what the pages are for. Still to come from the plan: the group's own lines of each person on the home page as the default for new pages, pages saved as templates, a page made from a template when a form comes in, and the setup link copying them.

## 2026-12-17: Pages from a pattern

The owner, through another session (2026-12-16): "this needs to be like a template. Like if I create another band, then it should translate into that band very quickly"; then, on the plan sent back: "There should be a default rider changeable from home and gig specific could be changed from the gig itself."

- **A page kept as a pattern** (`page_templates` in the group's object, migration appended; `templateOf` in pages.ts): the page as it stands with its parts, views, headings, buttons, things to tick, plain lines and settings (notify, reminders), without what belongs to its one occasion: the moment, place, subtitle and pictures at its top (its label goes back to the first it may take), its dated things, the rows of its lists, and what people wrote for themselves. Saved under a name by whoever linked the group; the same name again writes it afresh; at most 50 a group. The list of patterns shows names and kinds of parts, and the audit log only counts.
- **A new page from one** (`telegram_page_post` with `template`, `at`, `place`; `fromTemplate`): the pattern by its exact name (any other name gets the names there are, rule 10), the moment and place given put at its top. `blocks` beside a pattern is refused: the page is changed afterwards like any page.
- **People's own lines start from the group's:** each `own` part of the new page starts with what the page that lists the group's other pages (the `pages` block) has in its part of the same heading or `id`, as it stands at that moment. They are copied, so the new page is its own: changing it changes nothing else, and changing the group's changes only pages made later.
- Operations `telegram_templates`, `telegram_template_save`, `telegram_template_remove` (confirmed, soft delete). No screen makes or changes a pattern ("Chat makes, screens use").
- Not yet: a page from a pattern when a form's entry comes in; the setup link copying patterns, the listing page and the places to another group.

## 2026-12-17: A voice's description up to 2,000 characters

The owner, through another session: "Raise it to 2,000" (it was 600, and one voice stood at 596). `telegram_persona_set` takes a `style` of up to 2,000 characters; it goes whole into each answer's instructions, which adds a little to what an answer costs. Nothing else checks its length.

## 2026-12-17: Short things at the top of a page

The owner, through another session: "Dress code should also be there in the page. By default casual but for this gig it's formals", then "Dress code should be represented different" and, of two looks offered, "Header badge".

- **Built as a general part, not as a dress code** (rule 15): the header takes `facts`, up to four, each `{label, text, usual, icon}`. What they are for is the page's own words; the dress code is one of them, written by whoever sets the page up. The app has no default words of its own: "Casual" is the fact's `usual` on the pages and patterns that want it.
- **Drawn** as badges under the moment and place (`hero` in page-html.ts): the icon (one of eight) and the words, or the label in small letters where no icon is given.
- **Changed** by anyone in the group but its guests: a tap on the badge opens a sheet with its words (and "Back to" its `usual`), sent through `/mark` under `#fact:<label>` with the person's own order per fact; or asked of the bot (`change_page`, `part` top, `was` the label, `now` the words). `setFact` in the group's object is the one place for both; kept in the activity as kind `fact`, told to the group where the page says so, and the audit line holds no words.
- **In a pattern** a fact goes back to its `usual`; **in a form's page** one that came to nothing reads its `usual`, or is left out.

## 2026-12-17: The pages sheet in order, and one hint on long lists

The owner, through another session, on the sheet that moves between a group's pages: "All gigs past/present will be too much", then "Fix"; and "Put a tip in the set list page that reordering becomes easy in compact mode".

- **The pages sheet** (`pages` in page-html.ts) lists like the `pages` block: the coming ones soonest first (the page open now in its own place), the ones with no day after, the ones gone by (twelve hours past their moment) folded under "Earlier".
- **The hint** (`page-list.ts`): a list of more than five rows says "Moving rows is easier in Compact." to those who may move them, with "Try it" and a cross. Tried or put away, it is gone for good on that phone (`list-tip-off`); in Compact it is not shown. Part of how every list is drawn, not of any page's words.

## 2026-12-17: Lines people write can be counted

The owner, through another session: "Let's add a guest list feature", then "Both" to the plan (an `own` part with a count).

- **`count: true` on an `own` part** (pages.ts, operations.ts): its lines are one to a line, so the part says how many there are in all and by how many people, each person's lines show their number, and "Copy the list" puts the lines on the clipboard as plain words. Nothing about guests is in the code: the heading and the words are the page's.
- **The assistant in the group reads what people wrote** in every `own` part (`plainSections` takes the live lines), and for a counted one the number in all and for each person. Before this it saw only the part's heading.

## 2026-12-17: Money on a page

The owner, through another session: "Let's add expenses too in the page. Gig fees too but gig fees will be optional"; seen by "Everyone in the band"; "We should be able to do splitting and stuff also. By default everyone gets equal share."; and "Both" to custom shares, an advance and a balance, who pays whom, payments marked, and the split posted in the chat. **This takes back "Never money on a page" (in "A page that is an app", 2026-12-15): money now goes on a page, in a part of its own and nowhere else in its words.**

- **A `money` part** (money.ts, pages.ts): what comes in (held by someone, or still to come, so an advance and a balance are two entries), what was spent and who paid, and the people who share what is left: equal parts unless they are given more or fewer `parts`, or a set amount taken first. Nothing in the code knows what the money is for; the heading and the words are the page's.
- **Only ever added to** (`page_money` in the group's object, rules 5, 6 and 8): every amount is whole paise; a thing taken off or changed is taken back by another entry and stays kept; a payment is an entry (who sent what to whom), never a tick; who shares it is an entry too. Each carries the id its phone gave it, so one sent twice is kept once. Each one's share, what is left, and who should send what to whom are worked out each time (`moneySum`), never kept.
- **A payment is of something owed:** it is kept only while the page, as it stands, tells that person to send that one at least as much. Marked twice (a second tap on a slow connection, two people marking the same one), the second changes nothing; the button also waits while a change is on its way. Two people who share it may not have one name (the page is refused), or a share would be lost.
- **Who pays whom is said only once all the money coming in is with someone**; before that the shares are a forecast. Someone outside the split who paid for a thing, or holds money, is made even like the rest.
- **Who sees it:** everyone in the group but its guests, who get only that the part is there (`closed`) and can change nothing; whoever linked the group reads it through the app's tools; the group's assistant gets it in plain words. Amounts are in the lines told to the group and in the post "Post this in the chat" makes, which the owner asked for. The audit line holds no words and no amounts; the activity only that the money changed.
- **A page updated** keeps every entry (they are apart from its words, and stay even while the part is off the page); its `people` written anew are who shares it from then on. A page removed takes them with it.
- **Not yet:** each person's payment details with a button to pay, the assistant reading "sent" messages and pictures, changing money through the assistant or the tools (those need the two-step confirm of rule 9), numbers across pages.

## 2026-12-17: Paying from the page

The owner, through another session: "people should be able to put their upi/bank details optionally so that whoever's sending can simply tap pay and send."

- **How to pay me** (`pay_details` in the group's object): a UPI id, bank details in the person's own words, or both; theirs alone to write and take off, kept once for the group and used on all its pages. Never told to the group, never in the activity or the audit line, never given to the group's assistant or through the tools.
- **Handed only to the one who owes** (`payTo`, `/app/money/pay`): asked for at the tap on "Pay", and answered only for someone of the group (never a guest) whom the page's money, as it stands, tells to send that person something, with how much. The page itself only says that the person can be paid (`payable`). Two people of one name who both wrote theirs are nobody: nothing is guessed. Someone of the group who took another's name in Telegram would be answered; they are people of the group all the same.
- **Pay opens the phone's browser** (pay-html.ts, `/app/pay`): Telegram's own window does not open a payment app. The page reads who, the id, how much and a note from the part of its address after the #, which never reaches the app, and shows a link a payment app answers (`upi://pay`), the id to copy, and nothing else. The sheet in the app also shows the id and the bank details to copy.
- **Paying marks nothing by itself:** the person says "I've sent it", which is the same payment entry as "Sent".

## 2026-12-17: What is next, a calendar and the numbers on the page that lists the others

The owner, through another session: "The home app in general should have gig stats/projections and other numbers" and "Telegram home should also have a calendar view and upcoming gig/rehearsal".

- **Three things a `pages` block can ask for** (pages.ts, operations.ts), each off unless asked: `next` (the three soonest of the other pages' own moments and the dated things on them, with how long is left), `calendar` (a month, a mark on each day that has one, a tap listing the day), `numbers` (how many pages are coming and how many went by in the last twelve months; with money, what was left in those months, what comes in on the coming pages, what is still to come in, and what was left month by month).
- **Worked out from the pages as they stand**, on the phone, by its own clock and calendar: the group's object only hands each other page's dated things and what its `money` parts add up to (`OtherPage.events`, `.money`), and only to the page that asks. Nothing is kept. Twelve months back, not the calendar year: a year's cut would empty the numbers each January.
- **The sums are never handed to a guest** (the same rule as the money itself): a guest sees the counts only.
- Nothing here knows what the pages are for: the dated things and the money parts are the pages' own.

## 2026-12-17: A form's page from a pattern

The owner, through another session (2026-12-16), to a page being posted from a pattern when a form's entry comes in: "Yes".

- **`page: {title, template, place, facts}` on a form**, instead of `blocks` (never both): the page is made from the group's pattern of that name **as it stands when the form is finished**, so a pattern saved again changes every page made after, and the form only holds a name. The moment is the form's ({when}, a guess where only a choice gave the time), `place` and each of `facts` may hold {Label}; a fact that comes to nothing reads as the pattern has it.
- **No pattern of that name then: no page**, and what the form makes stands without it (the same as a page that can't be posted).
- The page the form writes ahead in `blocks` stays as it was.

## 2026-12-17: Amounts not confirmed yet

The owner (through another session): "If the rate is not confirmed, it should be marked as such", and for one page "10-12k per head".

- An entry in a page's money part that comes in or was spent may be **not confirmed** (`rough`), may be **from one amount to another** (`max_paise` above `paise`, which makes it not confirmed), and money coming in may be **for each person** who shares it (`each`: times the people with a part or a set amount). Money someone already holds is never a guess: refused.
- The sums take the careful end (the least coming in, the most spent) and carry the other end (`upto`), so the page, the chat's words, the assistant's reading and the numbers on a page that lists others read "₹20,000 to ₹24,000" and say it is an estimate.
- While any standing amount is not confirmed the page names **nobody to pay anybody** (`why: "rough"`), and a payment marked meanwhile is kept by nobody.
- Confirming is the change that already existed: one entry in place of the guess (rule 6, nothing edited). On the page a guess has a Confirm button: one tap for a single amount, the final amount written first for a range.
- From outside Telegram: `telegram_page_money` reads a money part's entries with their ids; `telegram_page_money_set` adds one, puts one in place of another, or takes one back, and asks first (rule 9). A payment between two people stays theirs to mark on the page.
- Also here: a tap in the same spot right after the tap that closed a sheet is dropped, so the second tap of a double tap on Save no longer opens whatever lay under the button.

## 2026-12-17: One list of what the pages can do

The owner (through another session) approved: "/help builds itself from the features that are live, so it never falls behind again", with how-to answers and tips from the same list.

- `features.ts` holds the list: each thing people can do on a page, with a name, how it is done, and which part of a page offers it. A thing is told only where a page of the group has that part.
- "/help" in a group adds "On this group's pages you can:" from it (twelve at most).
- `telegram_features` gives the same to whoever linked the group, each thing with the pages that have it and a link that opens the page on the right view: a page link may end in `_t` and the view's place among the page's own. The page reads that once, for the page the link names; a view that is not there opens the first.
- A new thing people can do on a page gets a line in this list in the same change. Pictures of each thing come next, made by the journeys on made-up data.

## 2026-12-17: How-to pictures

The owner (through another session, "Yes, send it" to the plan; "If the picture thing works, we can also guide users if the bot is asked"; "pictures will take time…what could be the solution for this?"): people should be shown how a thing is done on a group's pages, at once.

- **Made ahead, shipped with the site.** Each thing in the one list (`features.ts`) has a picture of a made-up page with the thing to tap ringed, made by the robot browser (`apps/e2e/pictures`, `pnpm --filter @assistant/e2e pictures`) and kept in `apps/web/public/tips/<id>.jpg`. Never a real page or a real person; the amounts in the money pictures are made up. Telegram fetches a picture from the site's address itself, so sending one takes no AI and no upload. `apps/web/test/tips-pictures.test.ts` fails when a thing has no picture or a picture has no thing.
- **Three ways to see one.** Whoever linked the group posts one with `telegram_feature_show` (the picture, the steps under it, a Show me button that opens a page that has the part, on its view). The bot posts one as an answer when its model picks the `show_how` tool, once for a message. The page that lists the others shows them as Tips with `tips: true` on its `pages` block; the money ones are never told to a guest.
- **Only what the pages have.** A thing no page of the group offers as they stand is not shown by any of the three.
- **The words never wait on the picture.** When Telegram can't fetch it, the steps go out alone; on the page a picture that can't be had is left out.
- Remake the pictures when the look of the page app changes; they are not made in CI.

## 2026-12-17: Tiles for a way in

The owner, through another session, on the bar at the foot of a page being out of room: "Tiles but if we are doing tiles, nothing should be below tiles and everything should be inside them and tiles should be as informative as possible", then "Add all three" (a link out in the top, the pressing tiles first, two across) and "Add stage view, build it". He chose it from a working preview of six layouts.

- A page with any `tab` opens on its top and a tile for each view, two across, and nothing else; the bar is gone. A page with no tab is one view, as before.
- On such a page every part is in a view: a block with no tab is a view by its heading, and one with neither goes with the block before it. Two kinds stay on the first view: a button with no heading (it sits in the top, beside Settings) and a `pages` block (the way between pages).
- A tile says what its view holds in up to three lines (what is next to do, who answered and who is awaited, the next date, counts, who shares). What waits on the person looking is counted on it and it is edged.
- Order: a view waiting for this person's answer, then one with things still to do, then one others have yet to answer, then a list once the page's day is three days off or nearer; the rest as the page has them. This is one rule for every page, from the kinds of block, not from any page's words.
- A list with rows opens large straight from its tile; closing it leaves its ordinary view.
- In a view one button at the foot ("All sections") and Telegram's back button go back to the tiles.
- The limit of five tab names on a page stays; headings make the other views.

## 2026-12-17: Steps on a row

The owner, through another session: "let's find a way to have arrangements like this attached to a song", "We should represent it nicely in the ui", and to the plan "Yes, everyone edits".

- A row of a list, and a part of a row, may carry `steps`: what it runs through, in order, each a short name (24 letters) and, when it helps, a few words about it (40); at most 24. Free words, not a fixed set: it is a generic part of a list, for any kind of list.
- On the page: a line of marks in order, the same step several times running as one mark with how many, each name its own colour. A tap opens them one to a line. On the large view the row that is on shows them one to a line, and a tap says which step it has got to. The compact view puts them away.
- Changed by whoever may change the list (everyone in the group but its guests): in the row's form, a line each, a note after " - ". By `telegram_page_update` on the row. By the bot's `change_page` with `steps` as words (`stepsFrom`), all of them at once, `none` to take them off; it reads them with the page in full.
- A part's steps are kept by the form but set only by `telegram_page_update` for now.
- They live on the row. When a group has one list of its things to draw rows from (not built yet), the steps move onto the thing and a row may keep its own.

## 2026-12-17: A row knows its entry

The owner is building a songbook app for phones in another repository (`rishiparyani/Gigbook`) and picked this Worker to serve it (through another session: "yes" to sending the server side here; the open points settled by that session on his "Use your judgement for the few that need my approval. I'll check later"). Its contract is that repository's `docs/api-contract.md`. The build order, each step live on its own:

1. A row of a list, and a part of a row, may carry `song_id`: which entry of the group's shared list it is (this step).
2. The group's shared list of entries inside the group's own object, with a change counter.
3. A sign-in for the app (a one-time code from the bot, then a token kept hashed). A new way in: it is built and reviewed, and merged only on the owner's own OK.
4. Writes from the app, through the page's own path for a list.
5. The page shows a linked entry's details on its row.

For this step:

- `song_id` is 8 to 40 letters, digits, - and _ (made on a device). The page shows nothing of it.
- It stays while the title stays: the page's form and the bot's `change_page` keep it when the title is as it was, and drop it when the title changes (another title is another thing). A part the same.
- The steps of an entry will live on the entry; a row's own `steps` win for that day (the owner's earlier "attached to a song").

## 2026-12-17: A group's shared song list

Step 2 of "A row knows its entry" (the phone songbook app's server side). No one can reach it yet: the sign-in and the addresses are step 3.

- It is the music module's, not the Telegram core's (rule 15: core holds no workflow-specific code). A group's list lives in a library object of the group's own, named `library:group:<the group's object name>`; the same class as a person's library, so the Worker's config gains no new class. New tables there (`group_songs`, `group_song_fields`), appended as a migration.
- Who may is asked of the group's own object each time (`roleOf`: in the group now and not a guest, a guest, or nothing): a guest reads, anyone else gets "not found". A library is tied to the first group that uses it.
- A song: the contract's fields, a `version` that goes up by one with each change, who and when. Only the fields sent change; `null`, an empty text or an empty list clears one; a title is never cleared.
- Last write wins field by field. Each field remembers the version it last changed at and who by; a write made from an older copy (`base_version`) is applied and answers what it replaced that someone else had set.
- One counter per list goes up with every change and each song holds the number of its latest one. "What changed since N" is one indexed read, each song once as it is now, 200 at a time. A removed song stays as a mark, so its id is never used again and any older number can be answered; its words go after 30 days.
- Every write has an idempotency key. The audit log holds which fields were sent and the versions, never the words.
- Not yet (done in "A list counts its changes"): a group's list in the nightly backup; the lists of a page in a count.

## 2026-12-17: A list counts its changes

Step 3a of "A row knows its entry" (the phone songbook app's server side). Still no address reaches any of it: the sign-in and the addresses come next and wait for the owner's own OK.

- Each list on a group's pages has a count (`rev`) that goes up by one with every change to it, and the group has one counter over all its lists (`list_revs`, a migration appended). `listsSeen` gives someone in the group every list with its page, or with a number the lists changed after it and the ids of those gone (taken off a page, or the page removed).
- A list is changed in many ways (the page's form, the bot, a tool, the page saved whole), so no one of them keeps the count: the lists are looked at when someone asks, each against a short mark of its heading and rows. The table holds marks and numbers, never the words. A list put back on its page is the same list going on.
- When a group is unlinked from every account its counts go with its pages, numbers given out before are refused ("read afresh"), and the group counts the letting go (`linkRun`).
- A group's song list goes then too. The list's own object compares that count each time it is used, and once a day while it holds anything (an alarm), so a list nobody opens is erased within a day; core never calls the music module (rule 15). After it, older numbers are refused and ids are free again. The answers remembered for keyed writes are blanked with it (they hold the words), their keys stay taken, and a late repeat of an old write is refused (`list_restarted`). A backup asks the same question first and reads only groups linked now, and a list put back from a backup is tied to the group's count at that moment.
- A group's song list is in the nightly backup (`groups` in the music part, for groups linked now) and comes back only into an empty list, tied to its group; the group is still asked who may.

## 2026-12-17: A member's own key

Step 3b of "A row knows its entry": the phone songbook app signs in and reads. **A security change: built and tested, merged only on the owner's own OK.**

- People in a linked Telegram group have no account here; Telegram says who they are. They send the bot `/songbook` (in the group, or privately), and the bot answers them **privately** with a button. The group hears only that a message was sent. If the bot can't write to them (they never started a chat with it), it says so in the group.
- The button carries a code: 10 letters and digits, one use, ten minutes, tied to that Telegram person. The phone trades it for a key (`POST /api/songbook/v1/link`). One statement takes the code, so two phones can't both get in on it. Only hashes of codes and keys are kept (D1: `telegram_member_codes`, `telegram_member_tokens`; a migration), with the phone's name and the day last used (one write a day for each phone).
- A key says who someone is, never what they may reach. Every call asks the group's own object what the person is to it now (`roleOf`: Telegram's word, remembered a minute): a guest reads, anyone else gets "not found". Leaving a group therefore takes effect within a minute; taking a key back (`DELETE /token`, or `/songbook revoke` to the bot for all phones) takes effect at once.
- Telegram gives a bot no list of a person's groups, so a group is on someone's list only once they sent `/songbook` there (`telegram_member_groups`, written once per person and group, never per action).
- Trying codes: ten tries a minute from one address, counted in memory by each running copy of the app (it slows guessing; the code's length, about 49 bits for ten minutes, is what makes guessing hopeless). No shared counter is written per try (rule 1).
- Reading: `snapshot` (the group's songs and every list with its page) and `changes?since=` (songs first, 200 at a time, then lists, lists gone, and a change in what the person is to the group). The number to ask from is the song list's count, the lists' count and the role; one that can't be answered from is "read afresh" (410).
- Core stays general (rule 15): a module names its phone app (`memberApp`: the command, the name, the page) and its own addresses (`routes`); the bot's part and the keys are core's (`member-keys.ts`), the songbook's addresses are the music module's.
- The page the button opens is served at `/api/songbook/link` (not `/songbook/link` as the phone app's contract first said: that would need the site's config changed; the bot makes the link, so nothing depends on the address). It has no script, is never stored, and shows nothing but a well-formed code.
- Not in the nightly backup: codes, keys, and who asked from where. After a restore people sign in again.
- Writing (step 4, in the same change): `POST …/setlists/:setlist/edits` takes the page's own kinds of change (not undo), by row id, each applied through the page's own path (`editPage`: the record of changes, the group told, the log, the day's cap), and answers the list as it stands and which changes did anything; `PUT` and `DELETE …/songs/:song` go to the group's song list. Every write needs an `Idempotency-Key`: the same key again gives the first answer, the same key for something else is 422. A guest gets 403 `read_only`. Known gap: if a batch of list changes is cut short (the day's cap, or the request dying midway), sending it again repeats nothing but reports the ones already made as "did nothing".
- Not yet: the bot's command in Telegram's menu; a group's admin taking back someone else's keys (removing them from the group does it within a minute).

## 2026-12-17: Quicker checks

The owner (2026-12-17, through another session): "make dev work in the assistant repo as fast as possible … Don't weaken checks that catch real bugs." Measured on recent runs: a full pull request's CI took 12 minutes and a full `main` deploy 11; a Telegram-only one 3 and 4.

- **The whole worker suite ran a second time.** The `check` job's "other packages' tests" (`pnpm -r --filter '!@assistant/worker' test`) also matched the repo root, whose own `test` script runs every package's tests, the worker's included, in one part: 8 to 9.5 of that job's minutes, on every full run, in CI and on `main`. The root is now left out (`--filter '!assistant'`); the worker's tests still run, in their parts.
- **Four worker-test parts instead of three**, in CI and on `main` (about 3.5 minutes became about 2.5 in a full run).
- **The journeys run in three parts at once** (`playwright --shard`), each job with its own built site and local server, so they stay independent (one at a time they took 6.5 minutes). A Telegram-only change runs its journeys in the first part; the other two do nothing.
- **`main` doesn't check again what its pull request already passed.** When a push to `main` is a merged pull request whose head held all of `main` before it (so CI tested that head itself), whose CI passed, and whose files are exactly the merged commit's, the deploy skips its checks and only deploys. Anything else (main moved on, a commit pushed straight to main, any doubt) runs them all. The `scope` job reads the pull request for that (`pull-requests: read`, that job only, no secrets).

No check was dropped or loosened: each test still runs on every change it ran on before, once.

## 2026-12-17: The page moves a little

The owner, through another session: "that sub window should be self-contained, but there is a tiny scroll happening, which shouldn't be there because there's a lot of empty space above", and "I want transitions and animations in all the apps".

- A sheet is as tall as what it holds, up to the screen less the top (it was held to 80% of the height, so on a short screen it scrolled by a few lines with room above it). It scrolls only when it truly does not fit.
- A sheet comes up from the foot and goes back down (`veil`, `unveil`); one that makes way for the next goes at once, so the dark behind does not blink. While it goes down it takes no taps.
- A page, a view of it and the large view come in once, their parts one after another (`#main.enter`, set by `draw` when what is in front changes). A look for changes draws the same thing again and moves nothing.
- A tick or a pick lands with a small spring while it is being saved; buttons give a little under a finger. The pay page comes in the same way.
- A phone set to reduce motion gets none of it.
- The journeys that measure places and sizes ask for no motion; one journey looks at the moving itself.
- Not done: rows of a list sliding to their new places (the page is drawn whole each time).

## 2026-12-18: One way around a group's pages

The owner, through another session: the drop-down of pages felt like the wrong way in; "I was kind of hoping like a home page, then the home page links into the gig pages"; then "go for it". And of the list people fill in for themselves: "Why are there two buttons here?", and "a lot of time we have a guest name and the +1 or +2".

- The page that lists the others is the group's way around. Every other page says which it is (`home`), and its top is one tap back to it. The sheet of pages stays only for a group that has no such page.
- That page shows the next page with a day of its own large, with what waits on it for the person looking (things to do not done, questions they have not answered, how many others have not), worked out for the soonest four by reading each as the page itself would show it to them. Its own tiles come under that.
- A block people fill in for themselves has one button to add: their own part first, then one for somebody else; the sheet moves between the two and keeps what was written.
- A counted list's line may end "+2": that one and two more. The sheet's stepper writes it and every total counts it (the page, the copied words, what the assistant is told). The line stays plain words, so nothing kept changes shape; a line someone typed that way by hand counts the same.
- A photo or video taken off again is counted out of the line that told the group of it, while that line is waiting or still being rewritten (thirty minutes); with none left the line is not said, or is deleted from the chat. Nothing separate is said of a removal.

## 2026-12-18: A page's photos, looked through

The owner, through another session: "can we give a proper media library features like, for example, selecting photos and images, albums... It need not necessarily be albums", then, of the mock, "Build all three" (the third, a cover behind Telegram's top buttons, he then dropped: the scrolling is fine as it is).

- No albums to keep up. The photos and videos of a page are shown together by the day they were added, named from what the page's dated things say was on at that hour; and looked through by kind, by who added them, or only the best.
- "Best of" is a mark on a photo or video that anyone of the group (never a guest) sets or takes off, for everyone: `page_media.best`. Setting it is said to nobody and is kept in the audit log as a count.
- Select picks several: saved to the phone one after another, shared where the phone can share files (ten at most), marked, or taken off. Taking off stays as it was: one's own, or anyone's for whoever the group is linked to; with someone else's among those picked it is not offered.
- Not done: the hour a photo was taken (only when it was added is kept), so photos sent the day after go under that day.

## 2026-12-18: Try one SwiftUI screen

The owner (2026-12-18, through another session), on the phone app: React Native "seemed to be too many bugs and each bug was taking ages to solve and deploy for me to check", and he wants transitions that feel organic (a thinking bubble that appears and changes). "Try one SwiftUI screen."

A trial, kept apart from everything real: `apps/swift-trial` is one native chat screen with made-up data and no server, its own app (`in.gigspree.trial`, "Gigspree Trial"). A bot's answer arrives through a thinking bubble that becomes the message (one bubble that changes shape), and a card changes in place when tapped (the count, the bar, the buttons), with springs and a haptic. The card is hand-built SwiftUI for the trial; A2UI's official SwiftUI player is the thing to try next if the owner likes the feel. The Xcode project is made on the runner from `project.yml` (XcodeGen, installed there with Homebrew; no new dependency in the repo's packages). `.github/workflows/swift-trial.yml`: pull requests build it for the simulator and photograph it playing itself (no secrets); `main` signs it and uploads to TestFlight with the same Apple secrets and the same certificate clean-up as the real app, one at a time with it.

By hand, once (agents can't): the app's record in App Store Connect (Apps → + → New App, bundle ID `in.gigspree.trial`); Apple's API can't make one.

Nothing in the real app, the Worker or their builds changes. If the trial is dropped, the folder and the workflow go.

## 2026-12-21: Which model answered in the group is told

The owner (2026-12-21, through another session): "switch bot model to Claude Sonnet". The group's answers already ask Claude Sonnet first (decision "Sonnet answers in groups, with no name before the answer"), but when Anthropic's key is refused the everyday models answer without a sign, so nobody could tell. `last` in `telegram_replies` now names the model that answered and, when Sonnet was asked first and did not answer, why (no key, the cap, or the maker's error code). Never a word of what was asked. Every reply of the bot's, also to `/help`, `/persona` and `/app`, shows "typing…" first.

## 2026-12-21: The bot hears what follows its answer

The owner (2026-12-21, through another session): the bot should answer messages not sent as a Reply, checking the next ~5 messages in the topic after a question, and ask Yes/No when unsure.

After the bot answers in a part of the chat, the next five messages there (for fifteen minutes) that name nobody, reply to nobody and are no command or form's answer go to the model marked as not addressed. Whether they are for the bot is the model's to say (the rule that people's words are never sorted by patterns): it answers, says only SKIP (not for it: nothing is posted), or only ASK (it can't tell). ASK posts "Was that for me, <name>?" under the message with Yes and No that only its sender can tap (table `reply_checks` in the group's object, ten minutes); Yes answers it as if the bot had been named, No says nothing, and the question is deleted either way. A message replying to someone else's is theirs and is never looked at. No "typing…" until the model has said it answers. These looks are counted apart (30 an hour), and against the twenty answers an hour only when answered.

## 2026-12-21: What the bot can't do goes to the main assistant

The owner (2026-12-21, through another session): "hand-over to the main Claude chat of what the bot can't do".

The group's bot gets one more tool, `hand_over {what}`: when someone asks for a thing none of its tools does and that needs doing, it passes a line with the facts given to the person who turned answering on. Kept in the group's object (table `handovers`: who asked, where, the line, open / done / dropped), told to that person as an app notification, counted in `telegram_groups` (`handovers_open`), and read by their own assistant (Claude over MCP) with `telegram_handovers`. It does what it can with its own tools and closes each with `telegram_handover_done`; with `say`, the bot answers the person in the chat under what they asked, once (claimed before it is posted; given back if Telegram says no). The same line from the same person is not handed over twice while open; twenty a day at most. The bot only says it was passed on, never that it is done. Nothing reaches the main assistant by itself: MCP is asked, it never pushes, so the notification is what makes the owner look.

## 2026-12-21: Photos sent in the chat go to the page

The owner (2026-12-21, through another session): "photos/videos sent in chat saved to the page Media". Until now the bot saved them only when asked (decision "The bot saves photos and videos from the chat").

A photo or video sent where a page keeps them is now saved there by itself, as the sender's: the page must be the only one in that part of the chat (its topic; in a group with topics the general chat never counts) with exactly one media part, and that part must not say `from_chat: false`. They wait 20 seconds (an album comes as several messages), then go one sender at a time through the same way as when the bot is asked (`botSaveMedia`: guests' are not saved, none twice, over 20 MB never), eight at a time; one that fails is tried twice more, a minute apart. The line "… added N photos" in the topic is the confirmation, as for photos added on the page.

## 2026-12-21: The bot changes everything a page says, never its layout

The owner (2026-12-21, through another session): "bot edits all page content except the layout".

`change_page` now also changes a row's note and links, a button's words and link, and at the top the smaller line under the title, the page's day and time, and its title. Parts themselves (adding, removing, moving or renaming one, tabs, kinds) stay out of reach: that is the layout, changed by whoever linked the group through their own assistant. The page's day and time and its title are what the page is, so only the person who linked the group changes them from the chat (a time of day left open to change keeps its own tool for everyone); the rest is for anyone who may change the page, as before. Money stays out of the bot's reach here (see the amounts not confirmed yet). Polls are Telegram's own posts and are not changed.

## 2026-12-21: Adding a dated thing offers what is there, and asks who comes

The owner (2026-12-21, through another session): "Add rehearsal on the page (posts an I'm in poll in the gig's topic)".

Not a new kind of thing (the app has no words of one trade): every block of dated things that takes them from the page now offers, when adding, the names its things already have when it names none of its own (`titlesOf`); a tap on one brings the last one's time, length and place, so adding the next of a kind is a name and a day. And it always offers "Ask in the chat who is coming" (ticked): the post in the page's topic carries the block's own answers, or "I'm in" / "Can't make it" (`ASK_DEFAULT`), counted on the page as before. Live pages change no data: their blocks simply offer this when someone adds.

## 2026-12-21: Waiting on, at the top of a page

The owner (2026-12-21, through another session): a "Waiting on" line on pages.

Under the top of a page still to come (or with no day), one line names who the page waits on: the people who haven't answered its questions (polls and choices posted in its topic), and those whose things to do are still open; under it, smaller, what for ("Who's in: Rushi and Omkar · Before the gig: Raffi, 1 for nobody yet"). Drawn on the phone from what the page already holds; nothing waits, no line. From six hours after the page's moment it is no longer shown.

## 2026-12-21: The day's sheet and the wrap

The owner (2026-12-21, through another session): "gig-day pinned sheet and after-gig wrap".

Every page with a moment at its top gets two posts in its topic, by default (`day_sheet: false`, `wrap: false` turn them off; a label in `remind_skip`, like one that calls it off, keeps both quiet). The day's sheet, at eight in the morning of the day on the page's own clock (eight the evening before for a moment before ten), is pinned quietly: the time and place, the short things at the top, what else that day holds in order, for each question the first answer's people and who hasn't answered, and what is still to do. The wrap, at ten the morning after the moment's evening (one in the small hours counts as the evening before), thanks everyone, says how many photos and videos the page has and where to send more, that who sends what to whom is on the page (never an amount in the chat), how many things are left to do, and takes the sheet's pin off. Both are made from the page as it stands when they are due, kept in `page_tells` like reminders, said once (`day_said:` / `wrap_said:`), moved when the page's moment moves (a moved day's new sheet takes the old one's pin). Pages put up before this get theirs at the group's next alarm (`day_scan`). The live NYE page gets its sheet on 31 December at 8:00 and its wrap on 1 January at 10:00; Mulshi's on 9 and 10 January.

## 2026-12-21: What needs work, for the next time together

The owner (2026-12-21, through another session): "rehearsal focus from shaky songs".

On a list for people (one with `people`, as the setlist), anyone who may change the page marks a row "Needs work" for themselves, and takes it off again (page marks under `#work:<list>`, theirs alone, in the order their phone made them; the topic is told when the page says so). The row shows who else marked it; a "Needs work" chip shows only those rows, with the most marked named first. The reminder before each of the page's dated things (a rehearsal, say) names them, most marked first, so the time together starts from what people are unsure of; the bot reads them on the page. No app words of one trade: the words are "Needs work", and the list is whatever the page has.

## 2026-12-21: Amounts not confirmed yet, from forms and the bot

The owner (2026-12-21, through another session): "unconfirmed amounts settable by forms and the bot". Until now only the page's own sheet and the owner's assistant (`telegram_page_money_set`) wrote money entries.

The bot gets `set_money`: for the person who asked (never a guest), it puts something that comes in or was spent on a page's money part, not confirmed unless they say it is final, as a range ("up to") or for each one who shares, and confirms an amount not confirmed yet with its final amount (an entry in its place, as on the page). Never a payment between two people. It goes through the page's own money rule (`moneyChange`), so the same limits, the same line in the topic when the page says so, and the same record. The rule "never anything about what a person is paid or owes" in `change_page` stays: money has its own tool. A form's page takes `money` ([{kind, what, amount, part?, confirmed?, each?}]) with {Label} for an answer: an answer that reads as an amount ("30000", "₹30,000", "Rs 1,50,000", or two of them apart by "-" or "to", kept as a range) goes on the page as whoever filled the form, once per run; one that does not read as an amount is left out (`amountOf` reads only the form's own amount field, never a message for its meaning).

## 2026-12-23: A post says what its page's status says

The owner (2026-12-23, on an iPhone): the New Year's Eve page reads "New Year's Eve gig (tentative)" under Who's in although the gig is Confirmed. The page shows each question posted in its topic by the post's first line, and that line was written before the gig was confirmed; nothing changed it when the page's label did. The gig form's posts end "… Tentative." the same way.

When a page's label changes (from the page, the bot, or the page written afresh), the app's own question posts in its topic (posted from here, with buttons to answer) have another of the header's labels changed to the new one, only where it stands alone: in brackets ("(tentative)") or as a sentence of its own ("Tentative."), in the same case. "To be confirmed" and every other use of those words stay as written. The post is edited in the chat from the alarm (an edit notifies nobody; answers belong to the post and stay; tried three times). Telegram's own polls can't be edited and are left as they are. Only a page that is the one page of its part of the chat has its questions changed: where several share a topic (or a group without topics), whose question is whose can't be told, and none is. A status changed again while an edit travels is edited again with the newest words. Pages already out of step are put right once, at the group's first look after this is deployed (`status_scan`): the live New Year's Eve post will then read "(confirmed)".

Also, on the "Add to …" sheet for dated things the day and time boxes ran past the right edge on iPhone: Safari draws date and time boxes at a width of their own unless their native look is off. They now have `appearance: none` and keep to their box (the picker still opens).
