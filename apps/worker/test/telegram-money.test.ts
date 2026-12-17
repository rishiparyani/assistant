// Money on a page (decision "Money on a page"): entries that are only added, and everything
// else worked out from them. Fake data only: made-up people, things and amounts.
import { describe, expect, it, vi } from "vitest";
import { call, json, signUp } from "./http.ts";
import { fakeMembers, fakeSent, initDataHash } from "../src/core/telegram/client.ts";
import { ANU, BIJU, hook, link, newChat, said } from "./telegram-kit.ts";
import { byParts, moneySum, moneyWords, type MoneyRow } from "../src/core/telegram/money.ts";
import { plainSections } from "../src/core/telegram/pages.ts";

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
const row = (id: string, kind: MoneyRow["kind"], paise: number, who: string, to = ""): MoneyRow => ({
  id,
  kind,
  what: id,
  paise,
  who,
  to,
  by_name: "Test",
  at: `2030-01-01T00:00:${id.padStart(2, "0")}Z`,
});

describe("money on a page: the sums", () => {
  it("splits to the paisa, by parts and set amounts, and says who sends what to whom", () => {
    expect(byParts(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(byParts(-1000, [1, 1, 1])).toEqual([-334, -333, -333]);
    expect(byParts(900, [2, 1, 0])).toEqual([600, 300, 0]);
    expect(byParts(900, [0, 0])).toEqual([0, 0]);

    // Only things spent: each owes their part to the one who paid.
    const trip = moneySum(
      [{ name: "Test Anu" }, { name: "Test Biju" }, { name: "Test Chitra" }],
      [row("1", "out", 90000, "Test Anu")],
    );
    expect(trip.left_paise).toBe(-90000);
    expect(trip.pay).toEqual([
      { from: "Test Biju", to: "Test Anu", paise: 30000 },
      { from: "Test Chitra", to: "Test Anu", paise: 30000 },
    ]);

    // Money still to come: shares are a forecast, nobody is told to pay.
    const early = moneySum(
      [{ name: "Test Anu" }, { name: "Test Biju" }],
      [row("1", "in", 500000, "Test Anu"), row("2", "in", 500000, ""), row("3", "out", 100000, "Test Biju")],
    );
    expect(early).toMatchObject({ in_paise: 1000000, got_paise: 500000, left_paise: 900000, why: "waiting" });
    expect(early.pay).toEqual([]);
    expect(early.people.map((p) => p.share_paise)).toEqual([450000, 450000]);

    // All in: a set amount first, two parts to one, someone outside the split paid for a thing,
    // and a payment already sent counts. An entry taken back counts for nothing.
    const all = moneySum(
      [{ name: "Test Anu", parts: 2 }, { name: "Test Biju" }, { name: "Test Dev", fixed_paise: 100000 }],
      [
        row("1", "in", 1000000, "test anu"),
        row("2", "out", 100000, "Test Eve"),
        row("3", "out", 999900, "Test Biju"),
        row("4", "undo", 0, "", "3"),
        row("5", "pay", 100000, "Test Anu", "Test Dev"),
      ],
    );
    expect(all.left_paise).toBe(900000);
    expect(all.people.map((p) => [p.name, p.share_paise, p.owes_paise])).toEqual([
      ["Test Anu", 533334, 366666],
      ["Test Biju", 266666, -266666],
      ["Test Dev", 100000, 0],
      ["Test Eve", 0, -100000],
    ]);
    expect(all.pay).toEqual([
      { from: "Test Anu", to: "Test Biju", paise: 266666 },
      { from: "Test Anu", to: "Test Eve", paise: 100000 },
    ]);
    expect(all.pay.reduce((n, p) => n + p.paise, 0)).toBe(366666);

    // Nobody to share it: nothing is guessed.
    expect(moneySum([], [row("1", "out", 5000, "Test Anu")]).why).toBe("nobody");
  });
});

describe("money on a page: amounts not confirmed yet", () => {
  it("reads a guess as a guess: from-to, for each person, and nobody told to pay", () => {
    const three = [{ name: "Test Anu" }, { name: "Test Biju" }, { name: "Test Chitra" }];
    const fee: MoneyRow = { ...row("1", "in", 1000000, ""), max_paise: 1200000, each: true };
    const s = moneySum(three, [fee, { ...row("2", "out", 300000, "Test Anu"), max_paise: 600000 }]);
    // The careful end first: the least coming in, the most spent.
    expect(s).toMatchObject({ in_paise: 3000000, out_paise: 600000, left_paise: 2400000, rough: true });
    expect(s.upto).toEqual({ in_paise: 3600000, out_paise: 300000, left_paise: 3300000 });
    expect(s.people.map((p) => [p.share_paise, p.share_upto_paise])).toEqual([
      [800000, 1100000],
      [800000, 1100000],
      [800000, 1100000],
    ]);
    expect(s.why).toBe("rough");
    expect(s.pay).toEqual([]);
    // A single amount marked as a guess: one figure, still nobody told to pay.
    const guess = moneySum(three, [{ ...row("1", "out", 90000, "Test Anu"), rough: true }]);
    expect(guess).toMatchObject({ out_paise: 90000, rough: true, why: "rough", pay: [] });
    expect(guess.upto.out_paise).toBe(90000);
    // The same once confirmed: the page says who sends what.
    expect(moneySum(three, [row("1", "out", 90000, "Test Anu")]).pay).toHaveLength(2);
    // One taken back counts for nothing, a guess or not.
    const back = moneySum(three, [fee, row("3", "undo", 0, "", "1"), row("4", "out", 90000, "Test Anu")]);
    expect(back).toMatchObject({ rough: false, why: "" });
    // For each person counts those who share: someone with no part is not a head.
    const two = moneySum([{ name: "Test Anu" }, { name: "Test Biju", parts: 0 }], [{ ...fee, max_paise: 0 }]);
    expect(two.in_paise).toBe(1000000);
    // A share that may come out short or over keeps both signs in the words.
    const cross = moneyWords(
      "Trip money",
      [{ name: "Test Anu" }],
      [row("1", "in", 10000, "Test Anu"), { ...row("2", "out", 5000, "Test Anu"), max_paise: 15000 }],
    ).join("\n");
    expect(cross).toContain("- Test Anu: -₹50 to ₹50");
    const words = moneyWords("Trip money", three, [fee]).join("\n");
    expect(words).toContain("₹10,000 to ₹12,000 each (not confirmed)");
    expect(words).toContain("Coming in: ₹30,000 to ₹36,000");
    expect(words).toContain("not confirmed yet");
  });
});

describe("Telegram groups: amounts not confirmed on a page", () => {
  it("keeps a guess, tells nobody to pay, and is confirmed by one entry in its place", async () => {
    const me = await signUp("Test Tele Rough");
    const { chat, group } = await link(me, newChat("Test Rough Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    await hook(said(chat, 991, "Me too", { from: BIJU }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Hill trip",
        blocks: [
          {
            type: "money",
            id: "pot",
            heading: "Trip money",
            people: [{ name: "Test Anu" }, { name: "Test Biju" }],
          },
          { type: "header", at: "2031-01-31T19:00:00+05:30" },
        ],
      },
      idempotencyKey: "tele-rough-1",
    });
    expect(made.status).toBe(201);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    type Block = {
      type: string;
      rough?: boolean;
      why: string;
      in: { paise: number; text: string };
      left: { paise: number; text: string };
      entries: {
        id: string;
        what: string;
        amount: { paise: number };
        max?: { paise: number };
        rough?: boolean;
        each?: boolean;
      }[];
      people: { share: { text: string } }[];
      pay: unknown[];
    };
    const money = async (who: typeof ANU, body: Record<string, unknown>) => {
      const res = await call(`${APP}/money`, {
        body: { init_data: await initData(who.id, param, who.first_name), block: "pot", ...body },
      });
      if (res.status !== 200) return res.status;
      return (await json<{ page: { blocks: Block[] } }>(res)).page.blocks.find((b) => b.type === "money")!;
    };
    const fee = { kind: "in", what: "Prize", paise: 1000000, who: "" };
    // A far end that is not more than the near one, and a guess about money someone holds: refused.
    expect(await money(ANU, { id: "roughbad0001", add: { ...fee, max_paise: 1000000 } })).toBe(404);
    expect(await money(ANU, { id: "roughbad0002", add: { ...fee, who: "Test Anu", rough: true } })).toBe(404);
    expect(await money(ANU, { id: "roughbad0003", add: { ...fee, max_paise: "2000000" } })).toBe(404);
    const first = (await money(ANU, {
      id: "roughfee0001",
      add: { ...fee, max_paise: 1200000, each: true },
    })) as Block;
    expect(first.rough).toBe(true);
    expect(first.entries[0]).toMatchObject({ rough: true, each: true, max: { paise: 1200000 } });
    expect(first.in).toEqual({ paise: 2000000, text: "₹20,000 to ₹24,000" });
    expect(first.people.map((p) => p.share.text)).toEqual(["₹10,000 to ₹12,000", "₹10,000 to ₹12,000"]);
    await money(ANU, {
      id: "roughout0001",
      add: { kind: "out", what: "Cab", paise: 100000, who: "Test Anu" },
    });
    const mid = (await money(BIJU, {
      id: "roughnoop001",
      say: undefined,
      people: undefined,
      undo: "nothere",
    })) as Block;
    expect(mid.why).toBe("rough");
    expect(mid.pay).toEqual([]);
    // Nobody is told to pay, so a payment marked meanwhile is kept by nobody.
    const early = (await money(BIJU, {
      id: "roughpay0001",
      add: { kind: "pay", what: "", paise: 50000, who: "Test Biju", to: "Test Anu" },
    })) as Block;
    expect(early.entries).toHaveLength(2);
    // The page that lists it gives the sums as a guess too.
    const home = await json<{ page: { link: string } }>(
      await call(`/api/telegram/groups/${group.id}/pages`, {
        cookie: me.cookie,
        body: { title: "Everything", blocks: [{ type: "pages", heading: "All", numbers: true }] },
        idempotencyKey: "tele-rough-home",
      }),
    );
    const homeParam = new URL(home.page.link).searchParams.get("startapp")!;
    const listed = await json<{ page: { blocks: { type: string; pages?: { money?: unknown }[] }[] } }>(
      await call(`${APP}/page`, { body: { init_data: await initData(ANU.id, homeParam, ANU.first_name) } }),
    );
    expect(listed.page.blocks.find((b) => b.type === "pages")!.pages![0]!.money).toMatchObject({
      in: 2000000,
      in_to: 2400000,
      left: 1900000,
      left_to: 2300000,
      rough: true,
    });
    // Confirmed: one entry in its place, with the final amount, held by someone.
    const sure = { ...fee, paise: 1100000, each: true, who: "Test Anu" };
    const done = (await money(BIJU, { id: "roughsure001", was: "roughfee0001", add: sure })) as Block;
    expect(done.rough).toBeUndefined();
    expect(done.in).toEqual({ paise: 2200000, text: "₹22,000" });
    expect(done.entries.find((e) => e.what === "Prize")).toMatchObject({ id: "roughsure001", each: true });
    expect(done.why).toBe("");
    expect(done.pay).toHaveLength(1);
    // The confirming sent again (its answer was lost), and a second person confirming the one
    // that is no longer there: neither adds anything.
    const again = (await money(BIJU, { id: "roughsure001", was: "roughfee0001", add: sure })) as Block;
    const late = (await money(ANU, {
      id: "roughsure002",
      was: "roughfee0001",
      add: { ...sure, paise: 1200000 },
    })) as Block;
    expect(again.entries).toHaveLength(2);
    expect(late.in.paise).toBe(2200000);
  });

  it("is read and changed from outside Telegram by whoever linked the group, and by nobody else", async () => {
    const me = await signUp("Test Tele Rough Out");
    const other = await signUp("Test Tele Rough Other");
    const { group } = await link(me, newChat("Test Rough Out Lane"));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Hill trip",
        blocks: [{ type: "money", id: "pot", heading: "Trip money", people: [{ name: "Test Anu" }] }],
      },
      idempotencyKey: "tele-rough-out-1",
    });
    const { page } = await json<{ page: { id: string } }>(made);
    const at = `/api/telegram/groups/${group.id}/pages/${page.id}/money/pot`;
    type Out = {
      changed?: boolean;
      entries: { id: string; amount: string; not_confirmed?: boolean; max_paise?: number }[];
      lines: string[];
    };
    const add = { kind: "in", what: "Prize", amount_paise: 1000000, max_paise: 1200000, each: true };
    expect((await call(at, { cookie: other.cookie, body: { add }, idempotencyKey: "tro-x" })).status).toBe(
      404,
    );
    expect((await call(at, { cookie: other.cookie })).status).toBe(404);
    for (const bad of [
      { add: { ...add, max_paise: 1000000 } },
      { add, remove: "x" },
      { replaces: "x" },
      { add: { kind: "out", what: "Cab", amount_paise: 100 } },
      { add: { kind: "pay", what: "", amount_paise: 100, who: "Test Anu" } },
    ])
      expect((await call(at, { cookie: me.cookie, body: bad, idempotencyKey: "tro-bad" })).status).toBe(400);
    const one = await json<Out>(
      await call(at, { cookie: me.cookie, body: { add }, idempotencyKey: "tro-1" }),
    );
    expect(one.changed).toBe(true);
    expect(one.entries).toHaveLength(1);
    expect(one.entries[0]).toMatchObject({
      amount: "₹10,000 to ₹12,000 each (not confirmed)",
      not_confirmed: true,
    });
    // The same request again is the same entry.
    const twice = await json<Out>(
      await call(at, { cookie: me.cookie, body: { add }, idempotencyKey: "tro-1" }),
    );
    expect(twice.entries).toHaveLength(1);
    const read = await json<Out>(await call(at, { cookie: me.cookie }));
    expect(read.lines.join("\n")).toContain("not confirmed");
    const sure = await json<Out>(
      await call(at, {
        cookie: me.cookie,
        body: {
          add: { kind: "in", what: "Prize", amount_paise: 1100000, each: true },
          replaces: one.entries[0]!.id,
        },
        idempotencyKey: "tro-2",
      }),
    );
    expect(sure.entries).toHaveLength(1);
    expect(sure.entries[0]).toMatchObject({ amount: "₹11,000 each" });
    expect(sure.entries[0]!.not_confirmed).toBeUndefined();
    const off = await json<Out>(
      await call(at, { cookie: me.cookie, body: { remove: sure.entries[0]!.id }, idempotencyKey: "tro-3" }),
    );
    expect(off.entries).toEqual([]);
    expect((await call(`${at}x`, { cookie: me.cookie })).status).toBe(404);
  });
});

describe("Telegram groups: money on a page", () => {
  it("keeps entries from the page once each, works out the rest, and never shows a guest", async () => {
    const me = await signUp("Test Tele Money");
    const { chat, group } = await link(me, newChat("Test Money Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    await hook(said(chat, 991, "Me too", { from: BIJU }));
    const block = (people: unknown[]) => ({ type: "money", id: "pot", heading: "Trip money", people });
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Hill trip",
        notify: true,
        blocks: [block([{ name: "Test Anu" }, { name: "Test Biju" }])],
      },
      idempotencyKey: "tele-money-1",
    });
    expect(made.status).toBe(201);
    // Two of one name sharing it would lose a share: refused when the page is written.
    const twice = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: { title: "Hill trip", blocks: [block([{ name: "Test Anu" }, { name: " test  anu " }])] },
      idempotencyKey: "tele-money-twice",
    });
    expect(twice.status).toBe(400);
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    type Block = {
      type: string;
      closed?: boolean;
      can_set: boolean;
      names: string[];
      entries: {
        id: string;
        kind: string;
        what: string;
        amount: { paise: number; text: string };
        who: string;
      }[];
      left: { paise: number; text: string };
      people: { name: string; shares: boolean; share: { paise: number }; owes: { paise: number } }[];
      pay: { from: string; to: string; amount: { paise: number; text: string } }[];
      why: string;
    };
    const money = async (who: typeof ANU, body: Record<string, unknown>) =>
      call(`${APP}/money`, {
        body: { init_data: await initData(who.id, param, who.first_name), block: "pot", ...body },
      });
    const seen = async (who: typeof ANU) =>
      (
        await json<{ page: { blocks: Block[] } }>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks[0]!;

    expect(await seen(ANU)).toMatchObject({ type: "money", can_set: true, entries: [], pay: [], why: "" });

    // Something spent; the same id sent again (a retry, a double tap) is the same entry.
    const cab = { add: { kind: "out", what: "  Cab   there ", paise: 120050, who: "Test Anu" } };
    const before = fakeSent.length;
    expect((await money(ANU, { id: "MONEYCAB0001", ...cab })).status).toBe(200);
    expect((await money(ANU, { id: "MONEYCAB0001", ...cab })).status).toBe(200);
    let now = await seen(BIJU);
    expect(now.entries).toMatchObject([
      { id: "MONEYCAB0001", kind: "out", what: "Cab there", amount: { paise: 120050, text: "₹1,200.50" } },
    ]);
    expect(now.pay).toEqual([
      { from: "Test Biju", to: "Test Anu", amount: { paise: 60025, text: "₹600.25" } },
    ]);
    await vi.waitFor(() => expect(fakeSent.length).toBe(before + 1));
    expect(fakeSent.at(-1)!.text).toBe("Test Anu added to Trip money: Cab there, ₹1,200.50 paid by Test Anu");

    // Not an amount, nobody who paid, a kind there is none of, two things at once: nothing kept.
    for (const bad of [
      { add: { kind: "out", what: "Tea", paise: 0, who: "Test Anu" } },
      { add: { kind: "out", what: "Tea", paise: 10.5, who: "Test Anu" } },
      { add: { kind: "out", what: "Tea", paise: 1000, who: " " } },
      { add: { kind: "gift", what: "Tea", paise: 1000, who: "Test Anu" } },
      { add: { kind: "pay", what: "", paise: 1000, who: "Test Anu", to: "test anu" } },
      { add: { kind: "out", what: "Tea", paise: 1000, who: "Test Anu" }, undo: "MONEYCAB0001" },
    ])
      expect((await money(ANU, { id: "MONEYBAD00001", ...bad })).status).toBe(404);
    expect((await seen(ANU)).entries).toHaveLength(1);

    // Changed: the old entry is taken back by another, the new one stands in its place. A change
    // sent late against the entry that is no longer standing changes nothing.
    const set = {
      add: { kind: "out", what: "Cab there", paise: 100000, who: "Test Anu" },
      was: "MONEYCAB0001",
    };
    expect((await money(BIJU, { id: "MONEYCAB0002", ...set })).status).toBe(200);
    expect(
      (
        await money(ANU, {
          id: "MONEYCAB0003",
          add: { kind: "out", what: "Cab there", paise: 5, who: "Test Anu" },
          was: "MONEYCAB0001",
        })
      ).status,
    ).toBe(200);
    now = await seen(ANU);
    expect(now.entries.map((e) => [e.id, e.amount.paise])).toEqual([["MONEYCAB0002", 100000]]);

    // The payment is an entry: marked as sent, both are even; taken back, it is owed again.
    const sent = { add: { kind: "pay", what: "", paise: 50000, who: "Test Biju", to: "Test Anu" } };
    expect((await money(BIJU, { id: "MONEYPAY0001", ...sent })).status).toBe(200);
    // Marked again under another id (a second tap while the first was on its way, or someone
    // else marking the same one): nothing is owed any more, so nothing more is kept.
    expect((await money(ANU, { id: "MONEYPAY0002", ...sent })).status).toBe(200);
    const more = { add: { kind: "pay", what: "", paise: 50001, who: "Test Anu", to: "Test Biju" } };
    expect((await money(ANU, { id: "MONEYPAY0003", ...more })).status).toBe(200);
    now = await seen(ANU);
    expect(now.entries.filter((e) => e.kind === "pay").map((e) => e.id)).toEqual(["MONEYPAY0001"]);
    expect(now.pay).toEqual([]);
    expect(now.why).toBe("even");
    expect((await money(ANU, { id: "MONEYUNDO001", undo: "MONEYPAY0001" })).status).toBe(200);
    expect((await money(ANU, { id: "MONEYUNDO002", undo: "MONEYPAY0001" })).status).toBe(200);
    expect((await seen(ANU)).pay).toHaveLength(1);

    // Who shares it, set on the page: a third person, with a part twice the others'.
    const people = [{ name: "Test Anu" }, { name: "Test Biju" }, { name: "Test Chitra", parts: 2 }];
    expect((await money(ANU, { id: "MONEYWHO0001", people })).status).toBe(200);
    expect((await money(ANU, { id: "MONEYWHO0002", people: [{ name: "A" }, { name: "a" }] })).status).toBe(
      404,
    );
    now = await seen(ANU);
    expect(now.people.map((p) => [p.name, p.share.paise])).toEqual([
      ["Test Anu", -25000],
      ["Test Biju", -25000],
      ["Test Chitra", -50000],
    ]);

    // The page written afresh with the same people keeps the page's list and every entry; with
    // other people, those are who shares it from then on. A block gone and back keeps its entries.
    const write = (blocks: unknown[], key: string) =>
      call(`/api/telegram/groups/${group.id}/pages/${page.id}`, {
        method: "PUT",
        cookie: me.cookie,
        body: { title: "Hill trip", notify: true, blocks },
        idempotencyKey: key,
      });
    expect((await write([block([{ name: "Test Anu" }, { name: "Test Biju" }])], "tele-money-2")).status).toBe(
      200,
    );
    expect((await seen(ANU)).people).toHaveLength(3);
    expect((await write([block([{ name: "Test Anu" }])], "tele-money-3")).status).toBe(200);
    expect((await seen(ANU)).people.filter((p) => p.shares).map((p) => p.name)).toEqual(["Test Anu"]);
    expect((await write([{ type: "lines", heading: "Notes", items: ["Soon"] }], "tele-money-4")).status).toBe(
      200,
    );
    expect((await write([block([{ name: "Test Anu" }])], "tele-money-5")).status).toBe(200);
    now = await seen(ANU);
    expect(now.entries).toHaveLength(1);
    expect(now.people.filter((p) => p.shares).map((p) => p.name)).toEqual(["Test Anu"]);

    // Whoever linked the group reads it all through the app; the assistant gets it in words.
    const read = await json<{ page: { blocks: Block[] } }>(
      await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie }),
    );
    expect(read.page.blocks[0]).toMatchObject({
      type: "money",
      can_set: false,
      entries: [{ what: "Cab there" }],
    });
    expect(
      plainSections(
        { sections: [], blocks: [block([{ name: "Test Anu" }, { name: "Test Biju" }]) as never] },
        [],
        false,
        [],
        undefined,
        () => ({
          rows: [row("1", "out", 100000, "Test Anu")],
          people: [{ name: "Test Anu" }, { name: "Test Biju" }],
        }),
      ).at(-1)!.items,
    ).toEqual([
      "Spent: ₹1,000",
      "- 1: ₹1,000, paid by Test Anu",
      "Each one's part of it:",
      "- Test Anu: ₹500",
      "- Test Biju: ₹500",
      "To be even:",
      "- Test Biju sends Test Anu ₹500",
    ]);

    // Posted in the chat once for its id.
    const posts = () => fakeSent.filter((m) => m.text.startsWith('Trip money, "Hill trip"')).length;
    expect((await money(ANU, { id: "MONEYSAY0001", say: true })).status).toBe(200);
    expect((await money(ANU, { id: "MONEYSAY0001", say: true })).status).toBe(200);
    expect(posts()).toBe(1);

    // A stranger gets nothing; a guest sees that it is there and no more, and changes nothing.
    expect(
      (await money({ id: 697, first_name: "Test Stranger" }, { id: "MONEYSTR0001", undo: "MONEYCAB0002" }))
        .status,
    ).toBe(404);
    const guests = await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-money-guests",
    });
    expect(guests.status).toBe(200);
    const closed = await seen(BIJU);
    expect(closed).toEqual({ type: "money", key: "pot", heading: "Trip money", closed: true });
    expect((await money(BIJU, { id: "MONEYGST0001", undo: "MONEYCAB0002" })).status).toBe(404);
    expect((await seen(ANU)).entries).toHaveLength(1);
  });

  it("hands how someone likes to be paid only to the one the page says owes them", async () => {
    const me = await signUp("Test Tele Pay");
    const { chat, group } = await link(me, newChat("Test Pay Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    const CHITRA = { id: 603, first_name: "Test Chitra" };
    await hook(said(chat, 991, "Me too", { from: CHITRA }));
    const made = await call(`/api/telegram/groups/${group.id}/pages`, {
      cookie: me.cookie,
      body: {
        title: "Hill trip",
        blocks: [
          {
            type: "money",
            id: "pot",
            heading: "Trip money",
            people: [{ name: "Test Anu" }, { name: "Test Biju" }, { name: "Test Chitra" }],
          },
        ],
      },
      idempotencyKey: "tele-pay-1",
    });
    const { page } = await json<{ page: { id: string; link: string } }>(made);
    const param = new URL(page.link).searchParams.get("startapp")!;
    for (const p of [ANU, BIJU, CHITRA]) fakeMembers.add(`${chat.id}:${p.id}`);
    const post = async (path: string, who: typeof ANU, body: Record<string, unknown>) =>
      call(`${APP}${path}`, {
        body: { init_data: await initData(who.id, param, who.first_name), block: "pot", ...body },
      });
    type Block = {
      mine?: { upi: string; bank: string } | null;
      pay: { from: string; to: string; payable?: boolean }[];
    };
    const seen = async (who: typeof ANU) =>
      (
        await json<{ page: { blocks: Block[] } }>(
          await call(`${APP}/page`, { body: { init_data: await initData(who.id, param, who.first_name) } }),
        )
      ).page.blocks[0]!;
    const spent = { add: { kind: "out", what: "Cab", paise: 90000, who: "Test Anu" } };
    expect((await post("/money", ANU, { id: "PAYCAB000001", ...spent })).status).toBe(200);

    // Nothing written yet: nobody can be paid from the page, and nothing is handed over.
    expect((await seen(BIJU)).pay).toEqual([
      { from: "Test Biju", to: "Test Anu", amount: { paise: 30000, text: "₹300" } },
      { from: "Test Chitra", to: "Test Anu", amount: { paise: 30000, text: "₹300" } },
    ]);
    expect((await post("/money/pay", BIJU, { to: "Test Anu" })).status).toBe(404);

    // Not a UPI id, or too long: not kept. A real one is theirs alone to see as written.
    const details = (upi: string, bank = "") => ({ id: "PAYDETAILS01", details: { upi, bank } });
    expect((await post("/money", ANU, details("not an id"))).status).toBe(404);
    expect((await post("/money", ANU, details("", "x".repeat(301)))).status).toBe(404);
    expect((await post("/money", ANU, details(" test.anu@testbank ", "Test Bank\nAcct 000111"))).status).toBe(
      200,
    );
    expect((await seen(ANU)).mine).toEqual({ upi: "test.anu@testbank", bank: "Test Bank\nAcct 000111" });
    const biju = await seen(BIJU);
    expect(biju.mine).toBeNull();
    expect(biju.pay.map((p) => p.payable)).toEqual([true, true]);
    expect(JSON.stringify(biju)).not.toContain("testbank");

    // The one who owes gets them, with how much; the one who is owed, a stranger and a guest do not.
    const pay = await post("/money/pay", BIJU, { to: "test anu" });
    expect(pay.status).toBe(200);
    expect((await json<{ pay: unknown }>(pay)).pay).toEqual({
      name: "Test Anu",
      upi: "test.anu@testbank",
      bank: "Test Bank\nAcct 000111",
      paise: 30000,
      text: "₹300",
      note: "Hill trip",
    });
    expect((await post("/money/pay", ANU, { to: "Test Anu" })).status).toBe(404);
    expect((await post("/money/pay", { id: 697, first_name: "Test Biju" }, { to: "Test Anu" })).status).toBe(
      404,
    );
    // Whoever linked the group reads the money through the tools, never anyone's details.
    const read = await call(`/api/telegram/groups/${group.id}/pages/${page.id}`, { cookie: me.cookie });
    expect(await read.text()).not.toContain("testbank");

    // Once they are even, nothing more is handed over; nor to a guest who owes.
    const sent = { add: { kind: "pay", what: "", paise: 30000, who: "Test Biju", to: "Test Anu" } };
    expect((await post("/money", BIJU, { id: "PAYSENT00001", ...sent })).status).toBe(200);
    expect((await post("/money/pay", BIJU, { to: "Test Anu" })).status).toBe(404);
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Chitra"] },
      idempotencyKey: "tele-pay-guests",
    });
    expect((await post("/money/pay", CHITRA, { to: "Test Anu" })).status).toBe(404);

    // A write sent again after they took their details off (its answer was lost, the phone
    // tries once more): done once for its id, so what they withdrew does not come back.
    const first = {
      id: "PAYDETAILS01",
      details: { upi: " test.anu@testbank ", bank: "Test Bank\nAcct 000111" },
    };
    expect((await post("/money", ANU, { id: "PAYDETAILSOFF", details: { upi: "", bank: "" } })).status).toBe(
      200,
    );
    expect((await seen(ANU)).mine).toBeNull();
    expect((await post("/money", ANU, first)).status).toBe(200);
    expect((await seen(ANU)).mine).toBeNull();
    expect((await post("/money", ANU, { ...first, id: "PAYDETAILS1B" })).status).toBe(200);
    expect((await seen(ANU)).mine).toEqual({ upi: "test.anu@testbank", bank: "Test Bank\nAcct 000111" });

    // Two people of one name who both said how: neither is guessed at.
    const TWIN = { id: 604, first_name: "Test Anu" };
    fakeMembers.add(`${chat.id}:${TWIN.id}`);
    expect(
      (await post("/money", TWIN, { id: "PAYDETAILS02", details: { upi: "other@testbank", bank: "" } }))
        .status,
    ).toBe(200);
    expect((await post("/money", ANU, { id: "PAYUNDO00001", undo: "PAYSENT00001" })).status).toBe(200);
    expect((await post("/money/pay", BIJU, { to: "Test Anu" })).status).toBe(404);
    // Taken off again by one of them: the other's are the only ones of that name.
    expect((await post("/money", TWIN, { id: "PAYDETAILS03", details: { upi: "", bank: "" } })).status).toBe(
      200,
    );
    expect((await post("/money/pay", BIJU, { to: "Test Anu" })).status).toBe(200);
  });
});

describe("Telegram groups: the page that lists the others, with what is next and the numbers", () => {
  it("hands the dated things and the money sums of the other pages only where asked, and no sums to a guest", async () => {
    const me = await signUp("Test Tele Numbers");
    const { chat, group } = await link(me, newChat("Test Numbers Lane"));
    await hook(said(chat, 990, "I'm here", { from: ANU }));
    await hook(said(chat, 991, "Me too", { from: BIJU }));
    const post = async (key: string, title: string, blocks: unknown[]) =>
      (
        await json<{ page: { id: string; link: string } }>(
          await call(`/api/telegram/groups/${group.id}/pages`, {
            cookie: me.cookie,
            body: { title, blocks },
            idempotencyKey: key,
          }),
        )
      ).page;
    const trip = await post("tele-num-1", "Hill trip", [
      { type: "header", at: "2031-03-01T10:00:00+05:30", place: "Test Hill" },
      {
        type: "events",
        heading: "Plan",
        items: [{ title: "Packing", at: "2031-02-27T18:00:00+05:30", minutes: 90, place: "Test Hall" }],
      },
      {
        type: "money",
        id: "pot",
        heading: "Trip money",
        people: [{ name: "Test Anu" }, { name: "Test Biju" }],
      },
    ]);
    await post("tele-num-2", "Notes", [{ type: "lines", heading: "Notes", items: ["Soon"] }]);
    // A page with many dated things, the coming ones last: none is dropped.
    const day = (n: number) =>
      `20${n < 70 ? "29" : "31"}-01-${String((n % 28) + 1).padStart(2, "0")}T10:00:00+05:30`;
    const many = await post("tele-num-many", "Long plan", [
      ...[0, 1, 2].map((k) => ({
        type: "events",
        heading: `Part ${k + 1}`,
        items: Array.from({ length: 30 }, (_, i) => ({ title: `Thing ${k * 30 + i}`, at: day(k * 30 + i) })),
      })),
    ]);
    const home = await post("tele-num-3", "Our street", [
      { type: "pages", heading: "Coming up", next: true, calendar: true, numbers: true },
    ]);
    const plain = await post("tele-num-4", "Plain list", [
      { type: "lines", heading: "About", items: ["Us"] },
    ]);
    fakeMembers.add(`${chat.id}:${ANU.id}`);
    fakeMembers.add(`${chat.id}:${BIJU.id}`);
    const param = (p: { link: string }) => new URL(p.link).searchParams.get("startapp")!;
    for (const [id, add] of [
      ["NUMIN0000001", { kind: "in", what: "Deposit", paise: 500000, who: "Test Anu" }],
      ["NUMIN0000002", { kind: "in", what: "The rest", paise: 300000, who: "" }],
      ["NUMOUT000001", { kind: "out", what: "Cab", paise: 120000, who: "Test Biju" }],
    ] as const)
      expect(
        (
          await call(`${APP}/money`, {
            body: { init_data: await initData(ANU.id, param(trip), ANU.first_name), block: "pot", id, add },
          })
        ).status,
      ).toBe(200);
    type Listed = { id: string; events?: unknown[]; money?: unknown };
    type Seen = { page: { others: Listed[]; blocks: { type: string; next?: boolean; pages?: Listed[] }[] } };
    const seen = async (who: typeof ANU, p: { link: string }) =>
      (
        await json<Seen>(
          await call(`${APP}/page`, {
            body: { init_data: await initData(who.id, param(p), who.first_name) },
          }),
        )
      ).page;

    const mine = await seen(ANU, home);
    expect(mine.blocks[0]).toMatchObject({ type: "pages", next: true, calendar: true, numbers: true });
    const listed = mine.blocks[0]!.pages!.find((p) => p.id === trip.id)!;
    expect(listed).toMatchObject({
      events: [{ title: "Packing", at: "2031-02-27T18:00:00+05:30", minutes: 90, place: "Test Hall" }],
      money: { in: 800000, got: 500000, out: 120000, left: 680000 },
    });
    const long = mine.blocks[0]!.pages!.find((p) => p.id === many.id)!;
    expect(long.events).toHaveLength(90);
    expect(long.events!.at(-1)).toMatchObject({ title: "Thing 89" });
    // The sheet that moves between pages carries none of it; nor does a page that lists nothing.
    expect(JSON.stringify(mine.others)).not.toContain("Packing");
    expect(JSON.stringify(mine.others)).not.toContain("680000");
    expect(JSON.stringify(await seen(ANU, plain))).not.toContain("680000");

    // A guest sees what is next, never the sums.
    await call(`/api/telegram/groups/${group.id}/guests`, {
      method: "PUT",
      cookie: me.cookie,
      body: { people: ["Test Biju"] },
      idempotencyKey: "tele-num-guests",
    });
    const guest = (await seen(BIJU, home)).blocks[0]!.pages!.find((p) => p.id === trip.id)!;
    expect(guest.events).toHaveLength(1);
    expect(guest.money).toBeUndefined();
  });
});
