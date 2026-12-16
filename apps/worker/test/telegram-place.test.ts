// Places on a page: a place's own link to a map, and the places a group knows by a name of
// its own (decisions "A place opens the map", "Places the group knows"). Fake data only.
import { describe, expect, it } from "vitest";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, hook, link, newChat, said } from "./telegram-kit.ts";

const APP = "/api/telegram/app";
async function initData(userId: number, startParam: string, name: string) {
  const fields: [string, string][] = [
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["user", JSON.stringify({ id: userId, first_name: name })],
    ["start_param", startParam],
  ];
  const hash = (await initDataHash({ TELEGRAM_FAKE: "1" }, fields))!;
  return new URLSearchParams([...fields, ["hash", hash]]).toString();
}
type Place = { id: string; names: string[]; name: string; address: string; url: string };
type Item = { title: string; place?: string; place_url?: string; place_find?: string };
type Block = { type: string; place_url?: string; place_find?: string; items?: Item[] };
type Seen = { page: { blocks: Block[]; places?: { items: Place[]; can_set: boolean } } };

describe("Telegram groups: places on a page", () => {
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
    const read = await json<{ page: { blocks: Block[] } }>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect(read.page.blocks[0]!.place_url).toBe("https://maps.test/hall");
    expect(read.page.blocks[1]!.items!.map((i) => i.place_url)).toEqual([
      "https://maps.test/yard",
      undefined,
    ]);
  });

  it("opens a place the group knows by a name of its own where it really is, set by a tool or from the page", async () => {
    const me = await signUp("Test Tele Places");
    const { chat, group } = await link(me, newChat("Test Places Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    await hook(said(chat, 991, "Me too", { from: BIJU }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [
          { type: "header", at: "2030-01-31T19:00:00+05:30", place: "  the  HALL " },
          {
            type: "events",
            heading: "Coming up",
            items: [
              { title: "Test practice", at: "2030-01-30T18:00:00+05:30", place: "Asha's" },
              { title: "Test set-up", at: "2030-01-31T16:00:00+05:30", place: "Asha's back room" },
              {
                title: "Test talk",
                at: "2030-01-31T18:00:00+05:30",
                place: "Asha's",
                place_url: "https://maps.test/own",
              },
            ],
          },
        ],
      },
      idempotencyKey: "tele-places-1",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const seen = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page;
    const set = (key: string, body: Record<string, unknown>) =>
      call(`/api/telegram/groups/${group.id}/places`, {
        method: "PUT",
        cookie: me.cookie,
        body,
        idempotencyKey: key,
      });

    // Nothing known yet: nothing added to the places written.
    expect((await seen(ANU)).blocks[1]!.items!.every((i) => !i.place_find)).toBe(true);

    // Set by a tool: a name alone, a link that is not https, too many names are refused.
    expect((await set("tele-places-2", { names: ["Asha's"] })).status).toBe(400);
    expect((await set("tele-places-3", { names: ["Asha's"], url: "http://maps.test/a" })).status).toBe(400);
    expect(
      (await set("tele-places-4", { names: ["a", "b", "c", "d", "e", "f", "g"], name: "Test Studio" }))
        .status,
    ).toBe(400);
    const one = await set("tele-places-5", {
      names: ["Asha's", "asha's"],
      name: "Test Studio",
      address: "1 Test Road, Test Town",
    });
    expect(one.status).toBe(200);
    expect((await set("tele-places-6", { names: ["The Hall"], url: "https://maps.test/hall" })).status).toBe(
      200,
    );
    const page1 = await seen(ANU);
    // Written by exactly that name (whatever the letters and spaces): where it really is. A
    // place of the page's own link keeps it; words that only start alike are not that place.
    expect(page1.blocks[0]).toMatchObject({ place_url: "https://maps.test/hall" });
    expect(page1.blocks[0]!.place_find).toBeUndefined();
    expect(page1.blocks[1]!.items).toMatchObject([
      { title: "Test practice", place: "Asha's", place_find: "Test Studio, 1 Test Road, Test Town" },
      { title: "Test set-up", place: "Asha's back room" },
      { title: "Test talk", place_url: "https://maps.test/own" },
    ]);
    expect(page1.blocks[1]!.items![1]!.place_find).toBeUndefined();
    expect(page1.blocks[1]!.items![2]!.place_find).toBeUndefined();
    expect(page1.places).toMatchObject({
      can_set: true,
      items: [{ names: ["Asha's"] }, { names: ["The Hall"] }],
    });

    // The same name set again writes that place afresh, not a second one; names of two places are not guessed between.
    const again = await set("tele-places-7", { names: ["ASHA'S", "The studio"], name: "Test Studio Two" });
    expect(again.status).toBe(200);
    expect((await json<{ places: Place[] }>(again)).places).toHaveLength(2);
    expect((await seen(ANU)).blocks[1]!.items![0]!.place_find).toBe("Test Studio Two");
    expect((await set("tele-places-8", { names: ["The studio", "The Hall"], name: "Both" })).status).toBe(
      409,
    );

    // From the page: added once however often it is sent; a name taken is refused; taken off, an older send does not bring it back.
    const place = async (who: typeof ANU, id: string, body?: Record<string, unknown>) =>
      call(`${APP}/place`, {
        body: {
          init_data: await initData(who.id, param, who.first_name),
          id,
          ...(body ? { set: body } : {}),
        },
      });
    const yard = { names: ["The yard"], name: "Test Yard", address: "", url: "" };
    expect((await place(ANU, "TESTPLACE0000000001", yard)).status).toBe(200);
    expect((await place(ANU, "TESTPLACE0000000001", yard)).status).toBe(200);
    expect((await seen(BIJU)).places!.items.map((p) => p.names[0])).toEqual(
      expect.arrayContaining(["ASHA'S", "The Hall", "The yard"]),
    );
    expect((await seen(BIJU)).places!.items).toHaveLength(3);
    expect((await place(BIJU, "TESTPLACE0000000002", { names: ["the YARD"], name: "Other" })).status).toBe(
      404,
    );
    expect((await place(BIJU, "TESTPLACE0000000003", { names: ["Nowhere"] })).status).toBe(404);
    expect((await place(BIJU, "TESTPLACE0000000004", { names: ["Bad"], url: "http://x.test" })).status).toBe(
      404,
    );
    expect((await place(BIJU, "TESTPLACE0000000001")).status).toBe(200);
    expect((await place(ANU, "TESTPLACE0000000001", yard)).status).toBe(200);
    expect((await place(BIJU, "TESTPLACE0000000001")).status).toBe(200);
    expect((await seen(ANU)).places!.items).toHaveLength(2);
    expect((await place({ id: 699, first_name: "Test Stranger" }, "TESTPLACE0000000005", yard)).status).toBe(
      404,
    );

    // A guest sees the places and changes none.
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-places-guests",
    });
    expect((await seen(BIJU)).places).toMatchObject({ can_set: false });
    expect((await place(BIJU, "TESTPLACE0000000006", yard)).status).toBe(404);

    // Read by its owner, and by nobody else; taken off the list, the page searches the words again.
    const list = await json<{ places: Place[] }>(
      await call(`/api/telegram/groups/${group.id}/places`, { cookie: me.cookie }),
    );
    expect(list.places).toHaveLength(2);
    const other = await signUp("Test Tele Places Other");
    expect((await call(`/api/telegram/groups/${group.id}/places`, { cookie: other.cookie })).status).toBe(
      404,
    );
    const studio = list.places.find((p) => p.name === "Test Studio Two")!;
    expect(
      (
        await call(`/api/telegram/groups/${group.id}/places/${studio.id}`, {
          method: "DELETE",
          cookie: me.cookie,
          idempotencyKey: "tele-places-9",
        })
      ).status,
    ).toBe(200);
    expect((await seen(ANU)).blocks[1]!.items![0]!.place_find).toBeUndefined();

    // What a place is called is found too, but a name another place goes by wins over it,
    // and what two places are both called is neither's.
    const put = async (key: string, place: string) => {
      const r = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
        method: "PUT",
        cookie: me.cookie,
        body: { title: "Street party", blocks: [{ type: "header", place }] },
        idempotencyKey: key,
      });
      expect(r.status).toBe(200);
      return (await seen(ANU)).blocks[0]!;
    };
    expect(await put("tele-places-a", "the hall")).toMatchObject({ place_url: "https://maps.test/hall" });
    expect((await set("tele-places-a2", { names: ["Up"], name: "Test Studio Two" })).status).toBe(200);
    expect(await put("tele-places-a3", "test studio two")).toMatchObject({ place_find: "Test Studio Two" });
    expect(
      (
        await set("tele-places-b", {
          names: ["Test Studio Two"],
          name: "Elsewhere",
          url: "https://maps.test/else",
        })
      ).status,
    ).toBe(200);
    expect(await put("tele-places-c", "Test Studio Two")).toMatchObject({
      place_url: "https://maps.test/else",
    });
    expect(
      (await set("tele-places-d", { names: ["North"], name: "Twin", url: "https://maps.test/n" })).status,
    ).toBe(200);
    expect(
      (await set("tele-places-e", { names: ["South"], name: "Twin", url: "https://maps.test/s" })).status,
    ).toBe(200);
    const twin = await put("tele-places-f", "Twin");
    expect(twin.place_url).toBeUndefined();
    expect(twin.place_find).toBeUndefined();
    expect(await put("tele-places-g", "south")).toMatchObject({ place_url: "https://maps.test/s" });
  });
});
