// A place on a page with a link of its own to a map (decision "A place opens the map").
// Fake data only: made-up places.
import { describe, expect, it } from "vitest";
import { call, json, signUp } from "./http.ts";
import { link, newChat } from "./telegram-kit.ts";

describe("Telegram groups: a place's own link on a page", () => {
  it("keeps an https link for the top's place and for a dated thing's, and takes no other kind", async () => {
    const me = await signUp("Test Tele Place");
    const { group } = await link(me, newChat("Test Place Lane"));
    const post = (key: string, top: unknown, thing: unknown) =>
      call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: {
          title: "Street party",
          blocks: [
            { type: "header", at: "2030-01-31T19:00:00+05:30", place: "Test Hall", place_url: top },
            {
              type: "events",
              heading: "Coming up",
              items: [
                {
                  title: "Test set-up",
                  at: "2030-01-31T16:00:00+05:30",
                  place: "Test Yard",
                  place_url: thing,
                },
                { title: "Test talk", at: "2030-01-31T18:00:00+05:30", place: "Test Room" },
              ],
            },
          ],
        },
        idempotencyKey: key,
      });
    expect((await post("tele-place-1", "http://maps.test/hall", undefined)).status).toBe(400);
    expect((await post("tele-place-2", undefined, "javascript:alert(1)")).status).toBe(400);
    const made = await post("tele-place-3", "https://maps.test/hall", "https://maps.test/yard");
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string } }>(made);
    type Block = { type: string; place_url?: string; items?: { title: string; place_url?: string }[] };
    const read = await json<{ page: { blocks: Block[] } }>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect(read.page.blocks[0]!.place_url).toBe("https://maps.test/hall");
    expect(read.page.blocks[1]!.items!.map((i) => i.place_url)).toEqual([
      "https://maps.test/yard",
      undefined,
    ]);
  });
});
