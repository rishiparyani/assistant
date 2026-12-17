// Every thing the pages of a Telegram group can do (apps/worker/src/core/telegram/features.ts)
// has its how-to picture shipped with the site (decision "How-to pictures"): the bot and the
// page name the picture by the thing's id, so a thing without one would be sent as nothing.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../../worker/src/core/telegram/features.ts", import.meta.url), "utf8");
const ids = [...source.matchAll(/^\s{4}id: "([a-z_]+)",$/gm)].map((m) => m[1]!);
const dir = new URL("../public/tips/", import.meta.url);

describe("how-to pictures", () => {
  it("there is one for each thing the pages can do, and none left over", () => {
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) expect(existsSync(new URL(`${id}.jpg`, dir)), `${id}.jpg`).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(ids.map((id) => `${id}.jpg`).sort());
  });
  it("each is light enough to send at once", () => {
    for (const id of ids) expect(statSync(new URL(`${id}.jpg`, dir)).size).toBeLessThan(200_000);
  });
});
