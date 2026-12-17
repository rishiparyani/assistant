// Short things at the top of a page, each under a name, shown as badges and changed from the
// page or by asking the bot (decision "Short things at the top of a page"). Fake data only.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { fromTemplate, templateOf, type PageBlock } from "../src/core/telegram/pages.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);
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
type Fact = { label: string; text: string; usual?: string; icon?: string };
type Head = { type: string; facts?: Fact[]; can_fact?: boolean };
type Seen = { page: { blocks: Head[] } };

describe("Telegram groups: short things at the top of a page", () => {
  it("shows them, lets people of the group change their words in order, and never a guest", async () => {
    const me = await signUp("Test Tele Facts");
    const { chat, group } = await link(me, newChat("Test Facts Lane"));
    await call(`/api/telegram/groups/${group.id}/replies`, {
      method: "PUT",
      cookie: me.cookie,
      body: { on: true },
      idempotencyKey: "tele-facts-on",
    });
    await hook(said(chat, 900, "I'm here", { from: ANU }));
    await hook(said(chat, 901, "Me too", { from: BIJU }));
    for (const p of [ANU, BIJU]) fakeMembers.add(`${chat.id}:${p.id}`);
    const post = (key: string, facts: Fact[]) =>
      call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: {
          title: "Street party",
          notify: true,
          blocks: [{ type: "header", place: "Test Lane", facts }],
        },
        idempotencyKey: key,
      });
    // Two of one name are refused.
    expect(
      (
        await post("tele-facts-bad", [
          { label: "What to wear", text: "Anything" },
          { label: "what to  wear", text: "Smart" },
        ])
      ).status,
    ).toBe(400);
    const made = await post("tele-facts-1", [
      { label: "What to wear", text: "Anything comfortable", usual: "Anything comfortable", icon: "shirt" },
      { label: "Parking", text: "Behind the hall" },
    ]);
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-facts-guests",
    });
    const head = async (who: typeof ANU) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks[0]!;
    const set = async (who: typeof ANU, label: string, text: string, seq: number, on = true) =>
      call(`${APP}/mark`, {
        body: {
          init_data: await initData(who.id, param, who.first_name),
          block: `#fact:${label}`,
          item: text,
          on,
          seq,
        },
      });
    expect((await head(ANU)).can_fact).toBe(true);
    expect((await head(BIJU)).can_fact).toBe(false);

    const before = fakeSent.length;
    expect((await set(ANU, "what to wear", "Smart: a jacket", 5)).status).toBe(200);
    expect((await head(ANU)).facts![0]).toMatchObject({
      text: "Smart: a jacket",
      usual: "Anything comfortable",
    });
    // The group is told, as the page asks.
    await runDurableObjectAlarm(stubOf(chat));
    await vi.waitFor(() =>
      expect(
        fakeSent
          .slice(before)
          .map((m) => m.text)
          .join(" "),
      ).toContain('changed What to wear of "Street party" to Smart: a jacket'),
    );
    // An older change of theirs arriving late changes nothing; the same one again neither.
    expect((await set(ANU, "what to wear", "Old words", 4)).status).toBe(200);
    expect((await set(ANU, "what to wear", "Smart: a jacket", 5)).status).toBe(200);
    expect((await head(ANU)).facts![0]!.text).toBe("Smart: a jacket");
    // Another fact has its own order.
    expect((await set(ANU, "Parking", "On the street", 1)).status).toBe(200);
    expect((await head(ANU)).facts![1]!.text).toBe("On the street");
    // A guest, a name not there, no words, too many words, a taking back: no.
    expect((await set(BIJU, "Parking", "Anywhere", 9)).status).toBe(404);
    expect((await set(ANU, "Food", "Bring some", 9)).status).toBe(404);
    expect((await set(ANU, "Parking", "   ", 9)).status).toBe(404);
    expect((await set(ANU, "Parking", "x".repeat(81), 9)).status).toBe(404);
    expect((await set(ANU, "Parking", "Nowhere", 9, false)).status).toBe(404);
    expect((await head(ANU)).facts![1]!.text).toBe("On the street");

    // Asked of the bot in the chat: by its name, for the person who asked.
    let n = 1000;
    const ask = async (who: typeof ANU, args: Record<string, unknown>) => {
      const from = fakeSent.length;
      const words = `Test look up change_page ${JSON.stringify({ page: page.id, part: "top", do: "change", ...args })}`;
      await hook(
        said(chat, ++n, `@fake_test_bot ${words}`, {
          from: who,
          entities: [{ type: "mention", offset: 0, length: 14 }],
        }),
      );
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(from));
      return fakeSent
        .slice(from)
        .map((m) => m.text)
        .join(" ");
    };
    expect(await ask(ANU, { was: "What to wear", now: "Fancy dress" })).toContain("Done: What to wear of");
    expect((await head(ANU)).facts![0]!.text).toBe("Fancy dress");
    expect(await ask(ANU, { was: "Food", now: "Bring some" })).toContain("It has: What to wear, Parking");
    expect(await ask(BIJU, { was: "Parking", now: "Anywhere" })).toContain("only reads");
    expect((await head(ANU)).facts![1]!.text).toBe("On the street");
    // The place at the top is still changed the same way.
    expect(await ask(ANU, { place: "Test Yard" })).toContain("Done: the place");
  });

  it("goes back to what it usually reads in a pattern, and keeps the rest", () => {
    const blocks: PageBlock[] = [
      {
        type: "header",
        at: "2030-01-31T19:00:00+05:30",
        facts: [
          { label: "What to wear", text: "Fancy dress", usual: "Anything comfortable", icon: "shirt" },
          { label: "Parking", text: "On the street" },
        ],
      },
    ];
    const made = fromTemplate(templateOf({ sections: [], blocks }), { at: "2030-03-02T10:00:00+05:30" });
    expect(made.blocks![0]).toEqual({
      type: "header",
      at: "2030-03-02T10:00:00+05:30",
      facts: [
        { label: "What to wear", text: "Anything comfortable", usual: "Anything comfortable", icon: "shirt" },
        { label: "Parking", text: "On the street" },
      ],
    });
  });
});
