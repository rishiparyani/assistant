// The music module (docs/design/music.md): each person's song library with chord charts.
// Setlists are the gigs module's lists, whose items can point at a song.
import { defineModule } from "../../core/module.ts";
import { musicOperations } from "./operations.ts";
import { exportMusic, importMusic } from "./backup.ts";
import { songbookRoutes } from "./songbook-routes.ts";

export const musicModule = defineModule({
  id: "music",
  name: "Music",
  operations: musicOperations,
  backup: { export: exportMusic, import: importMusic },
  // The phone songbook app: people in a linked group sign in with a code from the bot.
  memberApp: { command: "songbook", name: "Songbook", page: "/api/songbook/link" },
  routes: { path: "songbook", app: songbookRoutes },
});
