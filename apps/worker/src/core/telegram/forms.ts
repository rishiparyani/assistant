// Guided forms in a Telegram group (decision 2026-12-14 "Guided forms and mentions in
// Telegram"): a form is data (a command, steps answered with buttons or a typed line, and
// what the bot posts once it is filled in). Anyone in the group runs the command and the bot
// walks them through it in one message. Nothing here knows what a form is for: this file is
// the plain parts (what a step offers, how a run reads, which buttons it has); the group's
// object keeps the forms and the runs.
import type { Keyboard } from "./client.ts";

export interface FormStep {
  label: string;
  /** `choice`: buttons; `date`: the coming days as buttons; `text`: a typed line. */
  kind: "choice" | "date" | "text";
  choices?: string[];
  /** A choice or date step also takes a typed answer. */
  other?: boolean;
  /** For a date step: the days of the week offered (0 Sunday … 6 Saturday); none: every day. */
  weekdays?: number[];
  optional?: boolean;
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
  };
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
  /** A date step is showing its calendar: the month shown ("2026-12"), or nothing. */
  cal: string;
  awaiting: boolean;
  options: string[];
  answers: (string | null)[];
  state: "open" | "creating" | "done" | "cancelled" | "failed";
  note: string;
}

export const ANSWER_MAX = 200;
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

/** A month as buttons: a row to move by a month, the days of the week, then the days (Monday first). */
function calendarRows(run: FormRun, month: { y: number; m: number }, today: Day): Keyboard {
  const blank = { text: " ", callback_data: data(run, "n") };
  const shift = (by: number) => {
    const i = monthIndex(month) + by;
    const to = `${Math.floor(i / 12)}-${two((i % 12) + 1)}`;
    return calendarMonth(to, today) ? to.replace("-", "") : null;
  };
  const [back, on] = [shift(-1), shift(1)];
  const name = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(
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
  return template
    .replace(/\{([^{}]{1,40})\}/g, (whole, name: string) => {
      const i = spec.steps.findIndex((s) => s.label.toLowerCase() === name.trim().toLowerCase());
      return i < 0 ? whole : (answers[i] ?? "");
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

const answered = (spec: FormSpec, answers: (string | null)[]) =>
  spec.steps.flatMap((s, i) => (answers[i] ? [`${s.label}: ${answers[i]}`] : []));

/** What the bot posts once a form is filled in. */
export function createdText(run: FormRun): string {
  const { spec, answers } = run;
  const own = spec.create.text ? fill(spec.create.text, spec, answers) : "";
  const body = own || [spec.title, ...answered(spec, answers)].join("\n");
  // Room is left for the names under it (a message holds 4096 characters).
  return `${body}\n\nFrom ${run.fromName}`.slice(0, 3000);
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
    i === run.step && run.state === "open"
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
          ...rows(spec.steps.map((s, i) => ({ text: s.label, callback_data: data(run, `e${i}`) }))),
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
  if (step.optional) last.push({ text: "Skip", callback_data: data(run, "k") });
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
      keyboard: [...calendarRows(run, month, today), [{ text: "Back", callback_data: data(run, "q") }, stop]],
    };
  }
  const picks = run.options.map((o, i) => ({ text: o, callback_data: data(run, `c${i}`) }));
  if (step.kind === "date") picks.push({ text: "📅 Another day", callback_data: data(run, "p") });
  if (step.other) picks.push({ text: "Something else", callback_data: data(run, "o") });
  return { text: text("", `▸ ${step.label}?`), keyboard: [...rows(picks), last] };
}

/** A tap on one of a run's buttons, read from the button's own data; null for anything else. */
export function readFormTap(raw: string): { runId: string; visit: number; action: string } | null {
  const m = /^f:([0-9A-Z]{26}):(\d{1,6}):([a-z]{1,2})(\d{0,8})$/.exec(raw);
  return m ? { runId: m[1]!, visit: Number(m[2]), action: m[3]! + m[4]! } : null;
}
