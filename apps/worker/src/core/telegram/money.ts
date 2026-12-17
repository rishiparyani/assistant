// Money on a page (decision "Money on a page"): what comes in, what was spent and by whom, who
// shares what is left and in what parts, and from that alone who should send what to whom.
// Everything is an entry that is only ever added: one taken off is undone by another entry, and
// a payment is an entry too, never a tick (rules 5 and 6). All amounts are whole paise.
import { formatINR } from "@assistant/shared";

export const MONEY_WHAT_MAX = 80;
export const MONEY_NAME_MAX = 60;
export const MONEY_PEOPLE_MAX = 30;
export const MONEY_ENTRIES_MAX = 300;
export const MONEY_PARTS_MAX = 100;
/** ₹10 crore: more than that in one entry is a slip of the finger. */
export const MONEY_PAISE_MAX = 10_000_000_000;

/** One who shares what is left: by `parts` (1 when left out), or a set amount whatever is left. */
export type MoneyPerson = { name: string; parts?: number; fixed_paise?: number };

/**
 * `in`: money that comes in, held by `who` ("" while it is still to come). `out`: something
 * spent, paid by `who`. `pay`: `who` sent it to `to`. `undo`: takes the entry `to` back.
 */
export type MoneyKind = "in" | "out" | "pay" | "undo";
export interface MoneyRow {
  id: string;
  kind: MoneyKind;
  what: string;
  paise: number;
  who: string;
  to: string;
  by_name: string;
  at: string;
  /**
   * Not settled yet (decision "Amounts not confirmed yet"): `rough` says the amount is a guess;
   * `max_paise`, when more than `paise`, that it lies somewhere from `paise` up to it; `each`
   * (money that comes in only) that it is for each one who shares, not for all of them.
   */
  rough?: boolean;
  max_paise?: number;
  each?: boolean;
}

/** Whether an entry's amount is still a guess: said so, or given as from-to. */
export const isRough = (r: Pick<MoneyRow, "rough" | "max_paise" | "paise">) =>
  !!r.rough || (r.max_paise ?? 0) > r.paise;

/** "₹100", or "₹100 to ₹200" when the two ends differ (whichever way round they come). */
export const span = (a: number, b: number) =>
  a === b ? formatINR(a) : `${formatINR(Math.min(a, b))} to ${formatINR(Math.max(a, b))}`;

export const moneyKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The entries that stand: every one but those taken back, and the takings back themselves. */
export function standing(rows: MoneyRow[]): MoneyRow[] {
  const undone = new Set(rows.filter((r) => r.kind === "undo").map((r) => r.to));
  return rows.filter((r) => r.kind !== "undo" && !undone.has(r.id));
}

/** `total` in `parts`, to the paisa: what is left over goes one paisa each to the first ones. */
export function byParts(total: number, parts: number[]): number[] {
  const whole = parts.reduce((a, b) => a + b, 0);
  if (whole <= 0) return parts.map(() => 0);
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const out = parts.map((p) => Math.floor((abs * p) / whole));
  let left = abs - out.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length)
    if (parts[i]! > 0) {
      out[i]!++;
      left--;
    }
  return out.map((v) => sign * v);
}

export interface MoneySum {
  /** All that comes in, and how much of it someone holds already. */
  in_paise: number;
  got_paise: number;
  out_paise: number;
  /** What is left to share: in less out (less than nothing when things were only spent). */
  left_paise: number;
  people: {
    name: string;
    parts: number;
    fixed_paise: number | null;
    /** What is theirs of what is left. */
    share_paise: number;
    /** What they hold of what came in, what they spent, and what they sent less what they got. */
    held_paise: number;
    spent_paise: number;
    /** More than nothing: they have that much to send on. Less: that much is owed to them. */
    owes_paise: number;
    /** Their share at the other end of amounts given as from-to (`upto`). */
    share_upto_paise: number;
  }[];
  /** Who should send what to whom for all to be even; empty while that can't be said (`why`). */
  pay: { from: string; to: string; paise: number }[];
  /**
   * Why nobody is told to pay yet: nobody shares it, an amount is not confirmed, or money is
   * still to come. Else "even" or "".
   */
  why: "" | "nobody" | "rough" | "waiting" | "even";
  /** Some amount that stands is not confirmed: everything here is then an estimate. */
  rough: boolean;
  /**
   * The other end of each figure when amounts are given as from-to. The figures above take
   * the careful end (the least coming in, the most spent); these the other.
   */
  upto: { in_paise: number; out_paise: number; left_paise: number };
}

/**
 * Everything the entries add up to. The people who share are the block's; anyone else an entry
 * names (someone who paid for a thing, or holds money) has no share but is still made even.
 * Who pays whom is said only once all the money that comes in is held by someone: before
 * that the shares are a forecast.
 */
export function moneySum(people: MoneyPerson[], rows: MoneyRow[]): MoneySum {
  const live = standing(rows);
  const lo = moneyAt(people, live, false);
  const hi = moneyAt(people, live, true);
  const rough = live.some((r) => r.kind !== "pay" && isRough(r));
  const why = lo.why === "nobody" ? "nobody" : rough ? "rough" : lo.why;
  return {
    ...lo,
    people: lo.people.map((p, i) => ({ ...p, share_upto_paise: hi.people[i]!.share_paise })),
    pay: why === "rough" ? [] : lo.pay,
    why,
    rough,
    upto: { in_paise: hi.in_paise, out_paise: hi.out_paise, left_paise: hi.left_paise },
  };
}

/** The sums at one end of the amounts given as from-to: the careful end, or (`best`) the other. */
function moneyAt(
  people: MoneyPerson[],
  live: MoneyRow[],
  best: boolean,
): Omit<MoneySum, "rough" | "upto" | "people" | "why"> & {
  people: Omit<MoneySum["people"][number], "share_upto_paise">[];
  why: "" | "nobody" | "waiting" | "even";
} {
  const heads = Math.max(1, people.filter((p) => p.fixed_paise != null || (p.parts ?? 1) > 0).length);
  // The careful end: the least that comes in, the most that is spent.
  const of1 = (r: MoneyRow) => {
    const top = Math.max(r.paise, r.max_paise ?? 0);
    const one = r.kind === "pay" ? r.paise : (r.kind === "in") === best ? top : r.paise;
    return one * (r.kind === "in" && r.each ? heads : 1);
  };
  const sum = (k: MoneyKind, f: (r: MoneyRow) => boolean = () => true) =>
    live.filter((r) => r.kind === k && f(r)).reduce((a, r) => a + of1(r), 0);
  const inAll = sum("in");
  const got = sum("in", (r) => r.who !== "");
  const out = sum("out");
  const left = inAll - out;
  // A set amount is taken from money that comes in: with none coming in, there is none.
  const fixed = people.map((p) => (p.fixed_paise != null && inAll > 0 ? p.fixed_paise : 0));
  const parts = people.map((p) => (p.fixed_paise != null ? 0 : (p.parts ?? 1)));
  const rest = left - fixed.reduce((a, b) => a + b, 0);
  const split = byParts(rest, parts);
  const shared = parts.some((p) => p > 0) || rest === 0;
  const names = new Map<string, string>();
  for (const p of people) if (!names.has(moneyKey(p.name))) names.set(moneyKey(p.name), p.name);
  for (const r of live)
    for (const n of [r.who, r.kind === "pay" ? r.to : ""])
      if (n && !names.has(moneyKey(n))) names.set(moneyKey(n), n);
  const of = (name: string) => (r: MoneyRow) => moneyKey(r.who) === moneyKey(name);
  const all = [...names.values()].map((name) => {
    const i = people.findIndex((p) => moneyKey(p.name) === moneyKey(name));
    const share = i < 0 ? 0 : fixed[i]! + split[i]!;
    const held = sum("in", of(name));
    const spent = sum("out", of(name));
    const sent = sum("pay", of(name));
    const had = sum("pay", (r) => moneyKey(r.to) === moneyKey(name));
    return {
      name,
      parts: i < 0 ? 0 : parts[i]!,
      fixed_paise: i < 0 ? null : (people[i]!.fixed_paise ?? null),
      share_paise: share,
      held_paise: held,
      spent_paise: spent,
      owes_paise: held - spent - share - sent + had,
    };
  });
  const why = !shared ? "nobody" : got < inAll ? "waiting" : "";
  const pay: MoneySum["pay"] = [];
  if (!why) {
    const owing = all.filter((p) => p.owes_paise > 0).map((p) => ({ name: p.name, n: p.owes_paise }));
    const owed = all.filter((p) => p.owes_paise < 0).map((p) => ({ name: p.name, n: -p.owes_paise }));
    const big = (a: { name: string; n: number }, b: { name: string; n: number }) =>
      b.n - a.n || a.name.localeCompare(b.name);
    while (owing.length && owed.length) {
      owing.sort(big);
      owed.sort(big);
      const a = owing[0]!;
      const b = owed[0]!;
      const n = Math.min(a.n, b.n);
      pay.push({ from: a.name, to: b.name, paise: n });
      a.n -= n;
      b.n -= n;
      if (!a.n) owing.shift();
      if (!b.n) owed.shift();
    }
  }
  return {
    in_paise: inAll,
    got_paise: got,
    out_paise: out,
    left_paise: left,
    people: all,
    pay,
    why: why || (pay.length ? "" : live.length ? "even" : ""),
  };
}

/** One entry's amount in words: "₹100", "₹100 to ₹200", "each" and "not confirmed" as they hold. */
export function entryWords(r: Pick<MoneyRow, "paise" | "max_paise" | "rough" | "each">): string {
  return `${span(r.paise, Math.max(r.paise, r.max_paise ?? 0))}${r.each ? " each" : ""}${isRough(r) ? " (not confirmed)" : ""}`;
}

/** The whole of it in plain words: for the chat, and for the assistant asked there. */
export function moneyWords(heading: string, people: MoneyPerson[], rows: MoneyRow[]): string[] {
  const s = moneySum(people, rows);
  const live = standing(rows);
  const out: string[] = [];
  const ins = live.filter((r) => r.kind === "in");
  if (ins.length) {
    out.push(`Coming in: ${span(s.in_paise, s.upto.in_paise)}`);
    for (const r of ins)
      out.push(`- ${r.what}: ${entryWords(r)}${r.who ? `, with ${r.who}` : ", still to come"}`);
  }
  const outs = live.filter((r) => r.kind === "out");
  if (outs.length) {
    out.push(`Spent: ${span(s.out_paise, s.upto.out_paise)}`);
    for (const r of outs) out.push(`- ${r.what}: ${entryWords(r)}, paid by ${r.who}`);
  }
  if (!ins.length && !outs.length) return [`${heading}: nothing yet`];
  if (ins.length) out.push(`Left to share: ${span(s.left_paise, s.upto.left_paise)}`);
  const sharers = s.people.filter((p) => p.parts > 0 || p.fixed_paise != null);
  if (sharers.length) {
    out.push(ins.length ? "Each one's share:" : "Each one's part of it:");
    for (const p of sharers)
      // One figure, or two on the same side of nothing, read without their sign (the line above
      // says which it is); a range that runs from short to over keeps both signs.
      out.push(
        `- ${p.name}: ${
          p.share_paise < 0 !== p.share_upto_paise < 0 && p.share_paise !== 0 && p.share_upto_paise !== 0
            ? span(p.share_paise, p.share_upto_paise)
            : span(Math.abs(p.share_paise), Math.abs(p.share_upto_paise))
        }`,
      );
  }
  for (const r of live.filter((r) => r.kind === "pay"))
    out.push(`Sent: ${r.who} to ${r.to}, ${formatINR(r.paise)}`);
  if (s.why === "rough")
    out.push(
      "Some amounts are not confirmed yet, so this is an estimate; who pays whom is said once they are.",
    );
  else if (s.why === "waiting")
    out.push(`${formatINR(s.in_paise - s.got_paise)} is still to come; who pays whom is said once it is in.`);
  else if (s.why === "nobody") out.push("Nobody is set to share it yet.");
  else if (s.why === "even") out.push("Everyone is even.");
  else {
    out.push("To be even:");
    for (const p of s.pay) out.push(`- ${p.from} sends ${p.to} ${formatINR(p.paise)}`);
  }
  return out;
}

/** A UPI id as banks write them: a name, an at sign, a handle. */
export const UPI_ID = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;
export const PAY_BANK_MAX = 300;
/** How a person likes to be paid: a UPI id, and bank details in their own words. Either may be empty. */
export type PayDetails = { upi: string; bank: string };
