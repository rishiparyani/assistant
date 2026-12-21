// Guided forms in a Telegram group (decision 2026-12-14 "Guided forms and mentions in
// Telegram"): a form is data (a command, steps answered with buttons or a typed line, and
// what the bot posts once it is filled in). Anyone in the group runs the command and the bot
// walks them through it in one message. Nothing here knows what a form is for: this file is
// the plain parts (what a step offers, how a run reads, which buttons it has); the group's
// object keeps the forms and the runs.
import type { PageBlock } from "./pages.ts";
import type { Keyboard } from "./client.ts";

export interface FormStep {
  label: string;
  /**
   * `choice`: buttons; `date`: the coming days as buttons; `text`: a typed line; `topic`: the
   * open topics this group's forms made, as buttons (or none): what is made is then posted in
   * the topic picked instead of a new one; `duration`: hours, then minutes, as buttons ("5 hrs
   * 30 min"); `time`: the hour with AM or PM, then the minutes, as buttons ("7:30 PM"); after
   * a date step answered with today, only times still to come.
   */
  kind: "choice" | "date" | "text" | "topic" | "duration" | "time";
  choices?: string[];
  /**
   * For a choice step: the time of day ("18:00") a choice stands for until a better one is
   * known. With no time step answered, {when} takes it, and the page says it is to be confirmed.
   */
  times?: Record<string, string>;
  /** A choice or date step also takes a typed answer. */
  other?: boolean;
  /** For a date step: the days of the week offered (0 Sunday … 6 Saturday); none: every day. */
  weekdays?: number[];
  /** For a duration step: the most hours offered (8 when not given). */
  hours?: number;
  optional?: boolean;
  /** Asked only when the answer to that earlier step (its label) is one of these. */
  when?: StepIs;
  /** For a topic step: only topics made by a run whose answer to that step is one of these. */
  of?: StepIs;
}

export interface StepIs {
  step: string;
  is: string[];
}

export interface FormSpec {
  title: string;
  /** Where "today" is, for the days a date step offers. */
  timezone: string;
  steps: FormStep[];
  create: {
    /** A new topic for what was made, named from this (with {Label} filled in); null: none. */
    topic: string | null;
    /** What the bot posts ({Label} filled in); null: the answers, line by line. */
    text: string | null;
    /** Choices under that post for everyone to tap. */
    buttons: string[];
    /** Name the people who have written in the group, so they are told. */
    mention: boolean;
    /** The choices are one of Telegram's own polls under the post, not buttons. */
    poll?: boolean;
    /** What the poll asks ({Label} filled in); none: the form's title. */
    question?: string | null;
    /**
     * A page put up with it (form-page.ts), in the same topic, after the post: its title and
     * blocks as written ahead, with {Label} for a step's answer and {when} for the moment the
     * date and time steps name. `pin` pins its post.
     */
    page?: {
      title: string | null;
      /** The page written ahead; empty where it is made from a pattern instead. */
      blocks: PageBlock[];
      /**
       * A pattern of the group, by name: the page is made from it as it stands when the form is
       * finished, at the form's moment, at `place`, with the `facts` named here reading what
       * they are given (each may hold {Label}; one that comes to nothing reads as the pattern has it).
       */
      template?: string;
      place?: string;
      facts?: { label: string; text: string }[];
      /**
       * Amounts put on the page's money part, each from an answer ({Label}): an amount in
       * rupees ("30000", "₹30,000"), or a low and a high one ("25000-30000", kept as up to the
       * high). Not confirmed unless `confirmed`; one whose answer is no amount is left out.
       */
      money?: FormMoney[];
      pin: boolean;
      notify?: boolean;
      remind?: boolean;
      reminders?: string[];
      remind_skip?: string[];
    };
  };
}

/** An amount a form puts on its page's money part (decision "Amounts not confirmed yet, from forms and the bot"). */
export interface FormMoney {
  /** The money part's heading, when the page has more than one. */
  part?: string;
  /** `in`: what comes in (a fee); `out`: what was spent, by whoever filled the form. */
  kind: "in" | "out";
  what: string;
  amount: string;
  confirmed?: boolean;
  /** For what comes in: for each one who shares, not for all of them. */
  each?: boolean;
}

/**
 * An answer read as an amount in paise: digits with commas and an optional ₹ and paise, or two
 * of them apart by a dash or "to" (low, high). Null: not an amount. Reads the form's own
 * field for an amount, never a message to tell what someone meant.
 */
export function amountOf(text: string): { paise: number; max_paise?: number } | null {
  const one = (t: string) => {
    const m = /^(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})*|\d+)(?:\.(\d{1,2}))?$/i.exec(t.trim());
    if (!m) return null;
    const rupees = Number(m[1]!.replaceAll(",", ""));
    const paise = rupees * 100 + Number((m[2] ?? "").padEnd(2, "0") || 0);
    return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
  };
  const parts = text.split(/\s*(?:-|–|to)\s*/i);
  if (parts.length === 1) {
    const p = one(parts[0]!);
    return p === null ? null : { paise: p };
  }
  if (parts.length !== 2) return null;
  const [lo, hi] = parts.map(one);
  return lo && hi && hi > lo ? { paise: lo, max_paise: hi } : null;
}

export interface FormRun {
  id: string;
  command: string;
  spec: FormSpec;
  fromId: string;
  fromName: string;
  /** The step being asked; `spec.steps.length` is the summary. */
  step: number;
  /** The number of this showing of a question (a question can be asked again). */
  visit: number;
  /** Part of what the form makes is already made (its topic): the answers can no longer change. */
  locked: boolean;
  /** The summary is showing its "which one to change" list. */
  menu: boolean;
  /**
   * A date step is showing its calendar: the month shown ("2026-12"), or nothing. A duration or
   * time step has its hour picked and asks for the rest: "h5", or nothing.
   */
  cal: string;
  awaiting: boolean;
  options: string[];
  answers: (string | null)[];
  state: "open" | "creating" | "done" | "cancelled" | "failed";
  note: string;
}

export const ANSWER_MAX = 200;
export const TOPIC_OPTIONS = 6;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const stepNamed = (spec: FormSpec, label: string) => spec.steps.findIndex((s) => same(s.label, label));

/** Whether these answers have one of the wanted answers to the step named. */
export function answerIs(spec: FormSpec, answers: (string | null)[], want: StepIs): boolean {
  const answer = answers[stepNamed(spec, want.step)];
  return typeof answer === "string" && want.is.some((v) => same(v, answer));
}

/** Whether a step is asked, given the answers so far: a step with `when` only for those answers. */
export function stepShown(spec: FormSpec, answers: (string | null)[], step: number): boolean {
  const when = spec.steps[step]?.when;
  if (!when) return true;
  const on = stepNamed(spec, when.step);
  // A step can only hang on an earlier one (a form is refused otherwise); anything else is asked.
  if (on < 0 || on >= step) return true;
  return stepShown(spec, answers, on) && answerIs(spec, answers, when);
}

/** The answers with those of steps that are not asked (any more) taken out. */
export function shownAnswers(spec: FormSpec, answers: (string | null)[]): (string | null)[] {
  const out: (string | null)[] = [];
  spec.steps.forEach((_, i) => out.push(stepShown(spec, out, i) ? (answers[i] ?? null) : null));
  return out;
}

/**
 * The step to ask after `after`: the next one that is asked, or the summary. With `unanswered`
 * (a changed answer brought new questions), the next one asked that has no answer yet.
 */
export function nextStep(
  spec: FormSpec,
  answers: (string | null)[],
  after: number,
  unanswered = false,
): number {
  for (let i = after + 1; i < spec.steps.length; i++)
    if (stepShown(spec, answers, i) && !(unanswered && answers[i])) return i;
  return spec.steps.length;
}
const DATE_OPTIONS = 6;

/** Whether a time zone name is one the runtime knows. */
export function knownTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The coming days a date step offers, from today (in the form's time zone), as short lines. */
export function dateOptions(step: FormStep, now: Date, timezone: string): string[] {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const num = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const day = new Date(Date.UTC(num("year"), num("month") - 1, num("day")));
  const wanted = step.weekdays?.length ? new Set(step.weekdays) : null;
  const show = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const out: string[] = [];
  for (let i = 0; i < 60 && out.length < DATE_OPTIONS; i++) {
    if (!wanted || wanted.has(day.getUTCDay())) out.push(show.format(day).replace(",", ""));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return out;
}

type Day = { y: number; m: number; d: number };
const MONTHS_AHEAD = 24;
const monthIndex = (day: { y: number; m: number }) => day.y * 12 + day.m - 1;

/** Today in the form's time zone. */
export function todayIn(timezone: string, now: Date): Day {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const num = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: num("year"), m: num("month"), d: num("day") };
}

/** A month the calendar may show ("2026-12"): from this month to two years on. Null for anything else. */
export function calendarMonth(raw: string, today: Day): { y: number; m: number } | null {
  const hit = /^(\d{4})-?(\d{2})$/.exec(raw);
  if (!hit) return null;
  const month = { y: Number(hit[1]), m: Number(hit[2]) };
  const ahead = monthIndex(month) - monthIndex(today);
  return month.m >= 1 && month.m <= 12 && ahead >= 0 && ahead <= MONTHS_AHEAD ? month : null;
}

/** A day picked on the calendar ("20261219") as the answer's words; null when it is no real coming day. */
export function calendarDay(raw: string, today: Day): string | null {
  const hit = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  if (!hit) return null;
  const [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  if (!calendarMonth(`${hit[1]}-${hit[2]}`, today)) return null;
  if (date.getTime() < Date.UTC(today.y, today.m - 1, today.d)) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(y === today.y ? {} : { year: "numeric" }),
  })
    .format(date)
    .replace(",", "");
}

const two = (n: number) => String(n).padStart(2, "0");

export const DURATION_HOURS = 8;
const QUARTERS = [0, 15, 30, 45];
const clockStep = (step: FormStep) => step.kind === "duration" || step.kind === "time";

/** A length of time in words: "5 hrs 30 min", "1 hr", "45 min". */
export function durationText(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h ? `${h} ${h === 1 ? "hr" : "hrs"}` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** A time of day in words, from its hour (0 to 23) and minutes: "7:30 PM". */
export function timeText(hour: number, minute: number): string {
  return `${hour % 12 || 12}:${two(minute)} ${hour < 12 ? "AM" : "PM"}`;
}

/** An hour of the day as a button reads: "12 AM", "7 PM". */
const hourText = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

/**
 * The hour tapped on a duration step (how many hours) or a time step (the hour of the day, 0
 * to 23), as what the run remembers ("h5"); null when it isn't offered.
 */
export function hourPicked(step: FormStep, raw: string): string | null {
  if (!/^\d{1,2}$/.test(raw)) return null;
  const h = Number(raw);
  const ok = step.kind === "duration" ? h <= (step.hours ?? DURATION_HOURS) : step.kind === "time" && h <= 23;
  return ok ? `h${h}` : null;
}

/** A time's words ("7:30 PM") as minutes into the day; null for anything else (a typed answer). */
function minutesOf(text: string): number | null {
  const hit = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(text);
  if (!hit) return null;
  return ((Number(hit[1]) % 12) + (hit[3] === "PM" ? 12 : 0)) * 60 + Number(hit[2]);
}

/**
 * The earliest a time step may be answered with, in minutes into the day: when the nearest
 * date step before it was answered with today (in the form's time zone), the time now there;
 * otherwise null (any time, since the day isn't today or isn't known).
 */
export function timeFloor(
  spec: FormSpec,
  answers: (string | null)[],
  step: number,
  now: Date,
): number | null {
  const i = dayStep(spec, answers, step);
  if (i !== null) {
    const today = dateOptions({ label: "", kind: "date" }, now, spec.timezone)[0];
    if (answers[i] !== today) return null;
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: spec.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const num = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return num("hour") * 60 + num("minute");
  }
  return null;
}

/** The nearest date step before this one that was asked and answered; null when there is none. */
export function dayStep(spec: FormSpec, answers: (string | null)[], step: number): number | null {
  for (let i = step - 1; i >= 0; i--)
    if (spec.steps[i]?.kind === "date" && stepShown(spec, answers, i) && answers[i]) return i;
  return null;
}

/** A time step whose answer has gone by (its day is today and the time is past); null when none. */
export function pastTime(spec: FormSpec, answers: (string | null)[], now: Date): number | null {
  for (let i = 0; i < spec.steps.length; i++) {
    if (spec.steps[i]!.kind !== "time" || !stepShown(spec, answers, i)) continue;
    const at = answers[i] ? minutesOf(answers[i]!) : null;
    const floor = timeFloor(spec, answers, i, now);
    if (at !== null && floor !== null && at <= floor) return i;
  }
  return null;
}

/**
 * The answer for the last tap of a duration step (all its minutes, "330") or a time step (the
 * time on a 24-hour clock, "1930"), given the hour picked before; null when the two don't fit.
 */
export function clockAnswer(
  step: FormStep,
  picked: string,
  raw: string,
  floor: number | null = null,
): string | null {
  const hour = /^h(\d{1,2})$/.exec(picked)?.[1];
  if (hour === undefined || hourPicked(step, hour) !== picked || !/^\d{1,4}$/.test(raw)) return null;
  const n = Number(raw);
  if (step.kind === "duration")
    return n > 0 && Math.floor(n / 60) === Number(hour) && QUARTERS.includes(n % 60) ? durationText(n) : null;
  const [h, m] = [Math.floor(n / 100), n % 100];
  const gone = floor !== null && h * 60 + m <= floor;
  return h < 24 && h === Number(hour) && QUARTERS.includes(m) && !gone ? timeText(h, m) : null;
}

const inRows = (buttons: Keyboard[number], width: number): Keyboard => {
  const out: Keyboard = [];
  for (let i = 0; i < buttons.length; i += width) out.push(buttons.slice(i, i + width));
  return out;
};

/**
 * A duration or time step as buttons: the hours first, then the rest for the hour picked.
 * Short labels, four to a row at most, so none is cut short on a phone ("10:00 AM" was).
 */
function clockRows(run: FormRun, step: FormStep, now: Date): { ask: string; keyboard: Keyboard } {
  const floor = step.kind === "time" ? timeFloor(run.spec, run.answers, run.step, now) : null;
  const toCome = (minutes: number) => floor === null || minutes > floor;
  const hour = /^h(\d{1,2})$/.exec(run.cal)?.[1];
  const button = (text: string, action: string) => ({ text, callback_data: data(run, action) });
  if (hour === undefined) {
    if (step.kind === "duration")
      return {
        ask: "How many hours?",
        keyboard: inRows(
          Array.from({ length: (step.hours ?? DURATION_HOURS) + 1 }, (_, h) => button(String(h), `h${h}`)),
          5,
        ),
      };
    // An hour with a quarter still to come today (every hour on another day).
    const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => toCome(h * 60 + 45));
    return {
      ask: hours.length ? "Pick the hour." : "No time is left today. Pick another day.",
      keyboard: inRows(
        hours.map((h) => button(hourText(h), `h${h}`)),
        4,
      ),
    };
  }
  const h = Number(hour);
  if (step.kind === "duration")
    return {
      ask: `${h} ${h === 1 ? "hr" : "hrs"} and how many minutes?`,
      keyboard: [QUARTERS.filter((m) => h + m > 0).map((m) => button(String(m), `u${h * 60 + m}`))],
    };
  return {
    ask: `${hourText(h)}, and the minutes?`,
    keyboard: [
      QUARTERS.filter((m) => toCome(h * 60 + m)).map((m) =>
        button(`${h % 12 || 12}:${two(m)}`, `t${h * 100 + m}`),
      ),
    ],
  };
}

/** A month as buttons: a row to move by a month, the days of the week, then the days (Monday first). */
function calendarRows(run: FormRun, month: { y: number; m: number }, today: Day): Keyboard {
  const blank = { text: " ", callback_data: data(run, "n") };
  const shift = (by: number) => {
    const i = monthIndex(month) + by;
    const to = `${Math.floor(i / 12)}-${two((i % 12) + 1)}`;
    return calendarMonth(to, today) ? to.replace("-", "") : null;
  };
  const [back, on] = [shift(-1), shift(1)];
  const name = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short", year: "numeric" }).format(
    new Date(Date.UTC(month.y, month.m - 1, 1)),
  );
  const rows: Keyboard = [
    [
      back ? { text: "‹", callback_data: data(run, `m${back}`) } : blank,
      { text: name, callback_data: data(run, "n") },
      on ? { text: "›", callback_data: data(run, `m${on}`) } : blank,
    ],
    ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((text) => ({ text, callback_data: data(run, "n") })),
  ];
  const days = new Date(Date.UTC(month.y, month.m, 0)).getUTCDate();
  // Monday first: how many empty places before the 1st.
  const lead = (new Date(Date.UTC(month.y, month.m - 1, 1)).getUTCDay() + 6) % 7;
  let week: Keyboard[number] = Array.from({ length: lead }, () => blank);
  for (let d = 1; d <= days; d++) {
    const past = monthIndex(month) === monthIndex(today) && d < today.d;
    week.push(
      past ? blank : { text: String(d), callback_data: data(run, `d${month.y}${two(month.m)}${two(d)}`) },
    );
    if (week.length === 7) {
      rows.push(week);
      week = [];
    }
  }
  if (week.length) rows.push([...week, ...Array.from({ length: 7 - week.length }, () => blank)]);
  return rows;
}

/** What a step offers as buttons, fixed when the step is first shown. */
export function optionsOf(spec: FormSpec, step: number, now: Date): string[] {
  const s = spec.steps[step];
  if (!s) return [];
  if (s.kind === "choice") return s.choices ?? [];
  if (s.kind === "date") return dateOptions(s, now, spec.timezone);
  return [];
}

/** Whether a step is answered only by typing. */
export const typedOnly = (spec: FormSpec, step: number) => spec.steps[step]?.kind === "text";

/** A line with each {Label} replaced by that step's answer (nothing, when it has none). */
export function fill(template: string, spec: FormSpec, answers: (string | null)[]): string {
  return (
    template
      // A step with no answer leaves no gap where it stood ("{Kind} {Type}: {Day}" reads "Trip: Sat").
      .replace(/([ \t]*)\{([^{}]{1,40})\}/g, (whole, gap: string, name: string) => {
        const i = spec.steps.findIndex((s) => s.label.toLowerCase() === name.trim().toLowerCase());
        return i < 0 ? whole : answers[i] ? gap + answers[i] : "";
      })
      .replace(/[ \t]{2,}/g, " ")
      .trim()
  );
}

const answered = (spec: FormSpec, answers: (string | null)[]) =>
  spec.steps.flatMap((s, i) =>
    answers[i] && stepShown(spec, answers, i) ? [`${s.label}: ${answers[i]}`] : [],
  );

/** What the bot posts once a form is filled in. */
export function createdText(run: FormRun): string {
  const { spec, answers } = run;
  const own = spec.create.text ? fill(spec.create.text, spec, answers) : "";
  const body = own || [spec.title, ...answered(spec, answers)].join("\n");
  // Room is left for the names under it (a message holds 4096 characters).
  return `${body}\n\nFrom ${run.fromName}`.slice(0, 3000);
}

/** What the poll under the post asks (Telegram takes 300 characters). */
export function createdQuestion(run: FormRun): string {
  const own = run.spec.create.question ? fill(run.spec.create.question, run.spec, run.answers) : "";
  return (own || run.spec.title).slice(0, 300);
}

/** The name of the topic made for it. */
export function createdTopic(run: FormRun): string {
  const name = run.spec.create.topic ? fill(run.spec.create.topic, run.spec, run.answers) : "";
  return (name || run.spec.title).slice(0, 128);
}

const data = (run: FormRun, action: string) => `f:${run.id}:${run.visit}:${action}`;
const rows = (buttons: Keyboard[number]): Keyboard => {
  const out: Keyboard = [];
  for (let i = 0; i < buttons.length; i += 2) out.push(buttons.slice(i, i + 2));
  return out;
};

/** A run as its one message in the group reads right now: the words and the buttons under them. */
export function drawRun(run: FormRun, now = new Date()): { text: string; keyboard: Keyboard } {
  const { spec, answers } = run;
  const n = spec.steps.length;
  const head = `${spec.title} · ${run.fromName}`;
  const lines = spec.steps.flatMap((s, i) =>
    (i === run.step && run.state === "open") || !stepShown(spec, answers, i)
      ? []
      : answers[i]
        ? [`✓ ${s.label}: ${answers[i]}`]
        : i < run.step || run.step === n
          ? [`– ${s.label}: (nothing)`]
          : [],
  );
  const note = run.note ? [``, run.note] : [];
  const text = (...more: string[]) => [head, ...lines, ...more, ...note].join("\n").slice(0, 4000);
  if (run.state === "done") return { text: text("", "Done ✓"), keyboard: [] };
  if (run.state === "creating") return { text: text("", "Making it…"), keyboard: [] };
  if (run.state === "cancelled")
    return { text: text("", `Stopped. Send /${run.command} to start again.`), keyboard: [] };
  if (run.state === "failed") return { text: text(), keyboard: [] };
  const stop = { text: "Stop", callback_data: data(run, "x") };
  if (run.step >= n) {
    if (run.menu)
      return {
        text: text("", "Which one do you want to change?"),
        keyboard: [
          ...rows(
            spec.steps.flatMap((s, i) =>
              stepShown(spec, answers, i) ? [{ text: s.label, callback_data: data(run, `e${i}`) }] : [],
            ),
          ),
          [{ text: "Back", callback_data: data(run, "b") }],
        ],
      };
    return {
      text: text("", "Is this right?"),
      keyboard: [
        [
          { text: "Create", callback_data: data(run, "ok") },
          ...(run.locked ? [] : [{ text: "Change", callback_data: data(run, "ed") }]),
        ],
        [stop],
      ],
    };
  }
  const step = spec.steps[run.step]!;
  const last: Keyboard[number] = [];
  if (step.kind === "topic") last.push({ text: "None", callback_data: data(run, "k") });
  else if (step.optional) last.push({ text: "Skip", callback_data: data(run, "k") });
  last.push(stop);
  if (run.awaiting)
    return {
      text: text("", `▸ ${step.label}? Send your answer as a message here.`),
      keyboard: [last],
    };
  if (step.kind === "date" && run.cal) {
    const today = todayIn(spec.timezone, now);
    const month = calendarMonth(run.cal, today) ?? today;
    return {
      text: text("", `▸ ${step.label}? Pick a day.`),
      keyboard: [
        ...calendarRows(run, month, today),
        [
          { text: "Back", callback_data: data(run, "q") },
          { text: "Today", callback_data: data(run, `m${today.y}${two(today.m)}`) },
          stop,
        ],
      ],
    };
  }
  if (clockStep(step)) {
    const clock = clockRows(run, step, now);
    const more: Keyboard[number] = [];
    if (run.cal) more.push({ text: "Back", callback_data: data(run, "q") });
    // Nothing left to pick today: the day can be picked again, without starting over.
    else if (!clock.keyboard.flat().length && dayStep(spec, run.answers, run.step) !== null)
      more.push({ text: "Another day", callback_data: data(run, "dd") });
    if (step.other) more.push({ text: "Something else", callback_data: data(run, "o") });
    return {
      text: text("", `▸ ${step.label}? ${clock.ask}`),
      keyboard: [...clock.keyboard, [...more, ...last]],
    };
  }
  const picks = run.options.map((o, i) => ({ text: o, callback_data: data(run, `c${i}`) }));
  if (step.kind === "date") picks.push({ text: "📅 Another day", callback_data: data(run, "p") });
  if (step.other) picks.push({ text: "Something else", callback_data: data(run, "o") });
  const none = step.kind === "topic" && !picks.length ? " There is none to pick yet." : "";
  return { text: text("", `▸ ${step.label}?${none}`), keyboard: [...rows(picks), last] };
}

/** A tap on one of a run's buttons, read from the button's own data; null for anything else. */
export function readFormTap(raw: string): { runId: string; visit: number; action: string } | null {
  const m = /^f:([0-9A-Z]{26}):(\d{1,6}):([a-z]{1,2})(\d{0,8})$/.exec(raw);
  return m ? { runId: m[1]!, visit: Number(m[2]), action: m[3]! + m[4]! } : null;
}
