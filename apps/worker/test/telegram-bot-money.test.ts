// Amounts not confirmed yet, from the bot (decision "Amounts not confirmed yet, from forms and
// the bot"): it puts an amount on a page's money part for the person who asked, confirmed or
// not, and confirms one with its final amount. Fake data only: made-up people and amounts.
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent } from "../src/core/telegram/client.ts";
import { amountOf } from "../src/core/telegram/forms.ts";
import { ANU, BIJU, type Chat, hook, link, newChat, said } from "./telegram-kit.ts";

const stubOf = (chat: Chat) =>
  (env as unknown as { TELEGRAM: DurableObjectNamespace }).TELEGRAM.getByName(`tg:${chat.id}`);

describe("Telegram groups: amounts from the bot and from forms", () => {
  it("reads an answer as an amount only when it is one", () => {
    expect(amountOf("30000")).toEqual({ paise: 3_000_000 });
    expect(amountOf("₹30,000")).toEqual({ paise: 3_000_000 });
    expect(amountOf("Rs. 1,50,000.50")).toEqual({ paise: 15_000_050 });
    expect(amountOf("25000 - 30000")).toEqual({ paise: 2_500_000, max_paise: 3_000_000 });
    expect(amountOf("25k")).toBeNull();
    expect(amountOf("about 3000")).toBeNull();
    expect(amountOf("3000 to 2000")).toBeNull();
    expect(amountOf("0")).toBeNull();
  });

  it("puts an amount on a page for who asked, not confirmed unless said, and confirms one in its place", async () => {
    const me = await signUp("Test Tele Bot Money");
    const { chat, group } = await link(me, newChat("Test Bot Money Lane"));
    await call(`/api/telegram/groups/${group.id}/replies`, {
      method: "PUT",
      cookie: me.cookie,
      body: { on: true },
      idempotencyKey: "tele-botmoney-on",
    });
    for (const [n, p] of [ANU, BIJU].entries()) {
      await hook(said(chat, 900 + n, "Here", { from: p }));
      fakeMembers.add(`${chat.id}:${p.id}`);
    }
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Street party",
        blocks: [
          { type: "header", at: "2030-01-31T19:00:00+05:30" },
          { type: "money", heading: "Money", people: [{ name: "Test Anu" }, { name: "Test Biju" }] },
        ],
      },
      idempotencyKey: "tele-botmoney-page",
    });
    const { page } = await json<{ page: { id: string } }>(made);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-botmoney-guests",
    });
    let n = 1000;
    const ask = async (who: typeof ANU, args: Record<string, unknown>) => {
      const before = fakeSent.length;
      const words = `Test look up set_money ${JSON.stringify({ page: page.id, ...args })}`;
      await hook(
        said(chat, ++n, `@fake_test_bot ${words}`, {
          from: who,
          entities: [{ type: "mention", offset: 0, length: 14 }],
        }),
      );
      expect(await runDurableObjectAlarm(stubOf(chat))).toBe(true);
      await vi.waitFor(() => expect(fakeSent.length).toBeGreaterThan(before));
      return fakeSent
        .slice(before)
        .map((m) => m.text)
        .join(" ");
    };
    const entries = async () =>
      (
        await json<{
          entries: {
            kind: string;
            what: string;
            amount_paise: number;
            max_paise?: number;
            not_confirmed?: boolean;
            who: string;
          }[];
        }>(await call(`/api/telegram/groups/${group.id}/pages/${page.id}/money/Money`, { cookie: me.cookie }))
      ).entries.map((e) => [e.kind, e.what, e.amount_paise, e.max_paise, !!e.not_confirmed, e.who]);

    expect(await ask(BIJU, { do: "add", kind: "in", what: "Fee", amount: 30000 })).toContain("only reads");
    expect(await ask(ANU, { do: "add", kind: "in", what: "Fee", amount: 25000, upto: 30000 })).toContain(
      "not confirmed yet",
    );
    expect(await ask(ANU, { do: "add", kind: "out", what: "Hall", amount: 1500, confirmed: true })).toContain(
      'Done: "Hall"',
    );
    expect(await ask(ANU, { do: "add", kind: "in", what: "Fee", amount: 30000, upto: 20000 })).toContain(
      "`upto`",
    );
    expect(await entries()).toEqual([
      ["in", "Fee", 2_500_000, 3_000_000, true, ""],
      ["out", "Hall", 150_000, undefined, false, "Test Anu"],
    ]);
    // Confirmed with its final amount, in its place.
    expect(await ask(ANU, { do: "confirm", what: "Nope", amount: 28000 })).toContain("say which amount");
    expect(await ask(ANU, { do: "confirm", what: "fee", amount: 28000 })).toContain(
      'Done: "Fee" is confirmed.',
    );
    expect(await entries()).toEqual([
      ["in", "Fee", 2_800_000, undefined, false, ""],
      ["out", "Hall", 150_000, undefined, false, "Test Anu"],
    ]);
    expect(await ask(ANU, { do: "confirm", what: "Fee", amount: 28000 })).toContain("there are none");
    // The same ask answered twice (another model after the first failed mid-answer): one entry.
    const twice = { do: "add", kind: "out", what: "Chairs", amount: 800, confirmed: true, page: page.id };
    await runInDurableObject(stubOf(chat), async (o) => {
      const bot = o as unknown as {
        botMoney: (
          p: string,
          w: { from_id: string; from_name: string },
          a: unknown,
          f: number[],
        ) => Promise<string>;
      };
      for (let i = 0; i < 2; i++)
        await bot.botMoney(page.id, { from_id: String(ANU.id), from_name: "Test Anu" }, twice, [4242]);
    });
    expect((await entries()).filter((e) => e[1] === "Chairs")).toHaveLength(1);
  });
});
