// A block of a page where each person has their own lines, under their own name (decision
// "Each person's own lines"). Fake data only: made-up people and words.
import { describe, expect, it, vi } from "vitest";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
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

describe("Telegram groups: each person's own lines on a page", () => {
  it("lets each person write, change and take away only their own, and keeps them when the page is written afresh", async () => {
    const me = await signUp("Test Tele Own");
    const { chat, group } = await link(me, newChat("Test Own Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    const bring = (extra: Record<string, unknown> = {}) => ({
      type: "own",
      id: "bring",
      heading: "What I'll bring",
      add: "Add what I'll bring",
      role_hint: "Your stall",
      people: [{ name: "Test Biju", role: "Tea stall", items: ["Two kettles", "Cups"] }],
      ...extra,
    });
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Street party", notify: true, blocks: [bring({ pdf: true })] },
      idempotencyKey: "tele-own-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    type Person = { name: string; role: string; items: string[]; mine: boolean };
    type Block = { type: string; add: string; role_hint?: string; can_add: boolean; people: Person[] };
    type Seen = { page: { blocks: Block[] } };
    const own = async (who: typeof ANU, block: string, role: string, items: unknown, seq: number) =>
      call(`${APP}/own`, {
        body: { init_data: await initData(who.id, param, who.first_name), block, role, items, seq },
      });
    const seen = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks[0]!;

    // As it was posted: the lines written for someone, nobody's own yet.
    expect(await seen(ANU)).toMatchObject({
      type: "own",
      add: "Add what I'll bring",
      role_hint: "Your stall",
      can_add: true,
      people: [{ name: "Test Biju", role: "Tea stall", items: ["Two kettles", "Cups"], mine: false }],
    });

    // One person writes theirs: under their own name, theirs alone, tidied; the group is told.
    const before = fakeSent.length;
    expect((await own(ANU, "bring", "  Cake   stall ", [" Two  cakes ", "", "A knife"], 10)).status).toBe(
      200,
    );
    expect((await seen(ANU)).people).toEqual([
      { name: "Test Biju", role: "Tea stall", items: ["Two kettles", "Cups"], mine: false },
      { name: "Test Anu", role: "Cake stall", items: ["Two cakes", "A knife"], mine: true },
    ]);
    expect((await seen(BIJU)).people[1]!.mine).toBe(false);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text).toBe("Test Anu added theirs in What I'll bring: Two cakes, A knife");
    // Sent again, and an older change of theirs arriving late: nothing more.
    await own(ANU, "bring", "Cake stall", ["Two cakes", "A knife"], 10);
    await own(ANU, "bring", "", ["Nothing"], 9);
    expect((await seen(BIJU)).people[1]!.items).toEqual(["Two cakes", "A knife"]);
    // The one written for takes their own place: once, not twice.
    expect((await own(BIJU, "bring", "Tea stall", ["Three kettles"], 20)).status).toBe(200);
    expect((await seen(ANU)).people).toEqual([
      { name: "Test Anu", role: "Cake stall", items: ["Two cakes", "A knife"], mine: true },
      { name: "Test Biju", role: "Tea stall", items: ["Three kettles"], mine: false },
    ]);
    // Changed: only theirs moves.
    await own(ANU, "bring", "", ["Three cakes"], 30);
    expect((await seen(BIJU)).people).toEqual([
      { name: "Test Anu", role: "", items: ["Three cakes"], mine: false },
      { name: "Test Biju", role: "Tea stall", items: ["Three kettles"], mine: true },
    ]);

    // The sheet of the view holds each person's part.
    const sheet = await call(`${APP}/pdf`, {
      body: { init_data: await initData(ANU.id, param, ANU.first_name), block: "#lines:" },
    });
    expect(sheet.status).toBe(200);

    // The page written afresh keeps what people wrote; what was written for them still gives way.
    const save = async (key: string, blocks: unknown[]) =>
      call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
        method: "PUT",
        cookie: me.cookie,
        body: { title: "Street party", blocks },
        idempotencyKey: key,
      });
    expect((await save("tele-own-2", [bring()])).status).toBe(200);
    expect((await seen(ANU)).people.map((p) => p.name)).toEqual(["Test Anu", "Test Biju"]);
    // An older change from before the page was written afresh is still known as old.
    await own(ANU, "bring", "", ["Late"], 11);
    expect((await seen(ANU)).people[0]!.items).toEqual(["Three cakes"]);

    // Too much, no such block, another kind of block, not lines, a stranger: all the same "no".
    expect((await own(ANU, "bring", "x".repeat(41), ["A"], 40)).status).toBe(404);
    expect((await own(ANU, "bring", "", ["x".repeat(201)], 41)).status).toBe(404);
    expect(
      (
        await own(
          ANU,
          "bring",
          "",
          Array.from({ length: 41 }, (_, i) => `Thing ${i}`),
          42,
        )
      ).status,
    ).toBe(404);
    expect((await own(ANU, "other", "", ["A"], 43)).status).toBe(404);
    expect((await own(ANU, "bring", "", "A", 44)).status).toBe(404);
    expect((await own({ id: 697, first_name: "Test Stranger" }, "bring", "", ["A"], 45)).status).toBe(404);
    expect((await seen(ANU)).people[0]!.items).toEqual(["Three cakes"]);

    // A guest reads and writes nothing, not even over what they wrote before.
    const guests = await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Anu"] },
      idempotencyKey: "tele-own-guests",
    });
    expect(guests.status).toBe(200);
    expect((await seen(ANU)).can_add).toBe(false);
    expect((await own(ANU, "bring", "", ["More"], 50)).status).toBe(404);

    // Taken away with no lines: the lines written for them show again.
    expect((await own(BIJU, "bring", "", [], 60)).status).toBe(200);
    expect((await seen(BIJU)).people).toEqual([
      { name: "Test Biju", role: "Tea stall", items: ["Two kettles", "Cups"], mine: false },
      { name: "Test Anu", role: "", items: ["Three cakes"], mine: false },
    ]);
    // The block gone from the page: what was written in it goes with it.
    expect((await save("tele-own-3", [{ type: "lines", items: ["Soon"] }])).status).toBe(200);
    expect((await save("tele-own-4", [bring({ people: undefined })])).status).toBe(200);
    expect((await seen(BIJU)).people).toEqual([]);
  });
});
