import { createApp } from "./core/app.ts";
import { queueHandler } from "./core/queues.ts";
import { scheduledHandler } from "./core/scheduled.ts";
import { runThisWeek, thisWeekDue } from "./core/assistant/this-week.ts";
import { morningDue, runMorning } from "./core/assistant/morning.ts";
import { backupDue, runBackup } from "./core/backup/service.ts";
import { ensureTelegramWebhook } from "./core/telegram/routes.ts";
import { modules } from "./modules/index.ts";

const app = createApp({ modules });

export default {
  fetch: app.fetch,
  queue: queueHandler(modules),
  scheduled: scheduledHandler(modules, [
    {
      id: "backup",
      due: backupDue,
      run: (env, now) => runBackup(env, modules, undefined, now).then(() => undefined),
    },
    // This week (home-first.md §2 point 13): proposals in each person's chat, Monday morning.
    { id: "this-week", due: thisWeekDue, run: runThisWeek },
    // The morning line: one or two sentences in each person's chat at their hour.
    { id: "morning", due: morningDue, run: runMorning },
    // Telegram groups (decision 2026-12-14): points the bot at this Worker once; nothing after.
    {
      id: "telegram-webhook",
      due: () => true,
      run: (env) => ensureTelegramWebhook(env).then(() => undefined),
    },
  ]),
} satisfies ExportedHandler<Env>;

// Durable Object classes are found by their export name (wrangler.jsonc).
export {
  BookingObject,
  MonthIndexObject,
  PendingObject,
  PersonObject,
} from "./modules/gigs/objects/index.ts";

// Music: one song library per person.
export { LibraryObject } from "./modules/music/objects/library.ts";

// Core: one database per space (collections, records; docs/design/universal.md).
export { SpaceObject } from "./core/spaces/space-object.ts";
export { ChatObject } from "./core/assistant/chat-object.ts";
export { BudgetObject } from "./core/assistant/budget-object.ts";
export { LiveObject } from "./core/live/live-object.ts";
export { GroupObject } from "./core/groups/group-object.ts";
export { SearchObject } from "./core/search/search-object.ts";
export { TelegramGroupObject } from "./core/telegram/telegram-object.ts";

// Core: one inbox (notifications, push devices) per person.
export { InboxObject } from "./core/push/inbox.ts";
