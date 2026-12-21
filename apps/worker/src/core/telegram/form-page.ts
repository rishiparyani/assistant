// The page a form puts up with what it makes (decision 2026-12-15 "A page with what a form
// makes"): the form's `create.page` is a page written ahead, as data, with {Label} wherever a
// step's answer goes and {when} for the moment its date and time steps name. Nothing here
// knows what a form is for.
import { fill, type FormMoney, type FormRun, type FormSpec } from "./forms.ts";
import { FACT_TEXT_MAX, blocksProblem, type PageBlock } from "./pages.ts";
import { MONEY_WHAT_MAX } from "./money.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** A wall-clock time in a time zone as a moment with its offset ("2030-01-31T19:00:00+05:30"). */
function inZone(y: number, m: number, d: number, h: number, min: number, timezone: string): string {
  const asUtc = Date.UTC(y, m - 1, d, h, min);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(asUtc));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  // How far the zone's clock is from UTC at about that time.
  const offset = Math.round(
    (Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute")) - asUtc) / 60_000,
  );
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return `${y}-${two(m)}-${two(d)}T${two(h)}:${two(min)}:00${sign}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

/**
 * The moment a run's answers name: its first date step, at the time of its first time step.
 * Without one, at the time a choice stands for (a choice step's `times`), which is then only
 * `rough`; without that either, the start of the day. Read from the answers in the words the
 * app itself wrote for a day or a time tapped ("Sun 20 Dec", "Fri 2 Jan 2027", "7:30 PM"); an
 * answer someone typed in other words names no moment (null), and nothing is guessed from it.
 */
export function momentOf(
  spec: FormSpec,
  answers: (string | null)[],
  now: Date,
): { at: string; rough: boolean } | null {
  const of = (kind: string) => {
    const i = spec.steps.findIndex((s, k) => s.kind === kind && answers[k]);
    return i < 0 ? null : answers[i]!;
  };
  const day = /^[A-Z][a-z]{2} (\d{1,2}) ([A-Z][a-z]{2})(?: (\d{4}))?$/.exec(of("date") ?? "");
  if (!day) return null;
  const d = Number(day[1]);
  const m = MONTHS.indexOf(day[2]!) + 1;
  if (!m) return null;
  // A run may be finished up to two hours after its day was tapped: "today" tapped just before
  // midnight is still this year's when Create comes just after.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: spec.timezone }).format(
    new Date(now.getTime() - 3 * 3_600_000),
  );
  let y = day[3] ? Number(day[3]) : Number(today.slice(0, 4));
  // A day offered without its year is the next one to come.
  if (!day[3] && `${y}-${two(m)}-${two(d)}` < today) y++;
  const real = new Date(Date.UTC(y, m - 1, d));
  if (real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) return null;
  const said = of("time");
  const time = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(said ?? "");
  // A time given in other words is not the start of the day.
  if (said && !time) return null;
  if (time) {
    const h = (Number(time[1]) % 12) + (time[3] === "PM" ? 12 : 0);
    return { at: inZone(y, m, d, h, Number(time[2]), spec.timezone), rough: false };
  }
  // The time a choice stands for: the first choice step that has one for its answer.
  for (const [k, s] of spec.steps.entries()) {
    const answer = answers[k]?.trim().toLowerCase();
    if (s.kind !== "choice" || !s.times || !answer) continue;
    const hit = Object.entries(s.times).find(([c]) => c.trim().toLowerCase() === answer);
    const clock = /^(\d{2}):(\d{2})$/.exec(hit?.[1] ?? "");
    if (clock) return { at: inZone(y, m, d, Number(clock[1]), Number(clock[2]), spec.timezone), rough: true };
  }
  return { at: inZone(y, m, d, 0, 0, spec.timezone), rough: false };
}

export const whenOf = (spec: FormSpec, answers: (string | null)[], now: Date): string | null =>
  momentOf(spec, answers, now)?.at ?? null;

/** Every line of a block filled in; a line left empty goes, and so does a thing that needs one. */
function filled(value: unknown, put: (s: string) => string, key = ""): unknown {
  if (typeof value === "string") return key === "type" || key === "id" ? value : put(value);
  if (Array.isArray(value))
    return value.map((v) => filled(v, put)).filter((v) => v !== "" && v !== undefined && v !== null);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const f = filled(v, put, k);
      if (f !== "" && f !== undefined && f !== null) out[k] = f;
    }
    // A thing whose name came to nothing is not shown at all.
    if ("title" in value && !("title" in out)) return undefined;
    if ("text" in value && !("text" in out)) {
      // (One that says what it usually reads, reads so.)
      if (typeof out.usual !== "string") return undefined;
      out.text = out.usual;
    }
    return out;
  }
  return value;
}

/** The page a finished run puts up, or null: the form asks for none, or what it came to can't be a page. */
export function formPage(
  run: FormRun,
  now: Date,
): {
  title: string;
  blocks: PageBlock[];
  /** Made from a pattern of the group instead of `blocks`: its name, the moment and place, and what its short things read. */
  from?: {
    name: string;
    at?: string;
    rough: boolean;
    place?: string;
    facts: { label: string; text: string }[];
    /** What the form says about telling the group, when it says anything: else the pattern's own. */
    notify?: boolean;
  };
  pin: boolean;
  notify: boolean;
  remind?: boolean;
  reminders?: string[];
  remind_skip: string[];
  /** The amounts to put on its money part, filled in (`amount` as the answer reads). */
  money?: FormMoney[];
} | null {
  const page = run.spec.create.page;
  if (!page) return null;
  const moment = momentOf(run.spec, run.answers, now);
  const when = moment?.at ?? null;
  const put = (s: string) => fill(s.replaceAll("{when}", when ?? ""), run.spec, run.answers);
  const money = (page.money ?? []).flatMap((m) => {
    const what = put(m.what).trim();
    const amount = put(m.amount).trim();
    // Filled in, it may run past what an entry's words hold: cut to fit, never left out.
    return what && amount
      ? [{ ...m, what: what.slice(0, MONEY_WHAT_MAX).trim(), amount: amount.slice(0, 60) }]
      : [];
  });
  const more = money.length ? { money } : {};
  if (page.template) {
    const place = page.place ? put(page.place).trim() : "";
    return {
      title: ((page.title ? put(page.title) : "") || run.spec.title).slice(0, 120),
      blocks: [],
      from: {
        name: page.template,
        ...(when ? { at: when } : {}),
        rough: !!moment?.rough,
        ...(place ? { place: place.slice(0, 200) } : {}),
        facts: (page.facts ?? [])
          .map((f) => ({ label: f.label, text: put(f.text).trim().slice(0, FACT_TEXT_MAX) }))
          .filter((f) => f.text),
        ...(page.notify !== undefined ? { notify: page.notify } : {}),
      },
      pin: page.pin,
      notify: page.notify === true,
      ...(page.remind === false ? { remind: false } : {}),
      ...(page.reminders ? { reminders: page.reminders } : {}),
      remind_skip: page.remind_skip ?? [],
      ...more,
    };
  }
  // A header whose moment is only what a choice stands for says so, until someone sets the time.
  const guessed = (b: PageBlock) => b.type === "header" && !!moment?.rough && !!b.at?.includes("{when}");
  const blocks = (
    filled(
      page.blocks.map((b) => (guessed(b) ? { ...b, tbc: true } : b)),
      put,
    ) as PageBlock[]
  ).filter((b) => {
    // Lists of lines, ticks or choices that came to nothing are left out; a list of rows may start empty.
    if (b.type === "lines" || b.type === "checklist")
      return b.items?.length > 0 && (b.type === "lines" || !!b.heading);
    if (b.type === "choices") return b.options?.length >= 2 && !!b.heading;
    if (b.type === "events") return b.items?.length > 0 && !!b.heading;
    if (b.type === "button") return !!b.text && !!b.url;
    if (b.type === "list") return !!b.heading && Array.isArray(b.rows);
    if (b.type === "media") return !!b.heading;
    return true;
  });
  for (const b of blocks)
    if (b.type === "events") b.items = b.items.filter((i) => i.at && !Number.isNaN(Date.parse(i.at)));
  // A short thing at the top whose words came to nothing was left out above, or reads as it
  // usually does; one whose name came to nothing is left out here.
  for (const b of blocks)
    if (b.type === "header" && b.facts) {
      b.facts = b.facts.filter((f) => f.label && f.text);
      if (!b.facts.length) delete b.facts;
    }
  const kept = blocks.filter((b) => b.type !== "events" || b.items.length > 0);
  const title = (page.title ? put(page.title) : "") || run.spec.title;
  if (!kept.length || blocksProblem(kept) !== null) return null;
  return {
    title: title.slice(0, 120),
    blocks: kept,
    pin: page.pin,
    notify: page.notify === true,
    ...(page.remind === false ? { remind: false } : {}),
    ...(page.reminders ? { reminders: page.reminders } : {}),
    remind_skip: page.remind_skip ?? [],
    ...more,
  };
}
