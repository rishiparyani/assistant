// What a page in a Telegram group is made of (decision "Pages from blocks"): a title and a
// short list of blocks, each one of a few kinds the page itself knows how to draw well. The
// assistant writes the list; the page draws it. Two kinds take taps from the people in the
// group (a pick among options, a list to tick off); what they tapped is kept beside the page
// and merged in here when it is shown. A third, the numbered list, can be changed from the page
// by the people given that right for it. All of it is words and marks: data, never markup.

import { z } from "zod";
import { formatINR } from "@assistant/shared";
import type { Tip } from "./features.ts";
import {
  type MoneyPerson,
  type MoneyRow,
  type PayDetails,
  isRough,
  moneyKey,
  moneySum,
  moneyWords,
  span,
  standing,
} from "./money.ts";

/**
 * Every block may name a `tab`: blocks with the same name are shown together under it, and a
 * page with tabs opens on a tile for each of its views (a block with no tab is a view by its heading).
 */
type Tab = { tab?: string };

/** One thing with a moment of its own on a page (`poll`: the id of a poll's message, for how many answered). */
export interface EventItem {
  title: string;
  at: string;
  minutes?: number;
  place?: string;
  /** Where a tap on the place goes (a map's own link to it); without it, a map's search for the place's words. */
  place_url?: string;
  poll?: string;
  /**
   * Only on a thing someone added from the page (never taken from the page's writer): its own
   * id, who added it (Telegram's id) and their name.
   */
  id?: string;
  who?: string;
  by?: string;
}
/** How many dated things a block holds with those added from the page. */
export const EVENTS_MAX = 80;
/** The name a block of dated things is known by from the page: its `id`, or its heading. */
/** The answers under the post that asks who comes to a thing added from the page, when the block names none. */
export const ASK_DEFAULT = ["I'm in", "Can't make it"];

/** The names a block of dated things offers when adding: its own, else those its things have (up to eight). */
export function titlesOf(b: { titles?: string[]; items: { title: string }[] }): string[] {
  if (b.titles?.length) return b.titles;
  const seen = new Map<string, string>();
  for (const i of b.items) if (!seen.has(i.title.toLowerCase())) seen.set(i.title.toLowerCase(), i.title);
  return [...seen.values()].slice(0, 8);
}

export const eventsKey = (b: { id?: string; heading: string }): string => b.id ?? b.heading;

export type PageBlock =
  /** A heading and plain lines. */
  | ({ type: "lines"; heading?: string; items: string[]; pdf?: boolean } & Tab)
  /** The top of the page: a line under the title, a moment counted down to, a place, a picture, a short label. */
  | {
      type: "header";
      subtitle?: string;
      at?: string;
      place?: string;
      /** Where a tap on the place goes; without it, a map's search for the place's words. */
      place_url?: string;
      image_url?: string;
      /** A picture drawn behind the top of the page, under a shade: only for looks. */
      backdrop_url?: string;
      label?: string;
      /** The labels it may take: with them, people in the group (not its guests) change the label from the page. */
      labels?: string[];
      /** The time of day is a guess: shown as "to be confirmed" until someone in the group sets it. */
      tbc?: boolean;
      /** People in the group (not its guests) may change the time of day, from the page or by asking the bot. */
      time_open?: boolean;
      /** Short things worth knowing at a glance, each under a name, shown as badges under the moment. */
      facts?: HeaderFact[];
    }
  /** A button that opens a link (a map, a document). */
  | ({ type: "button"; text: string; url: string } & Tab)
  /** Options people pick from (one each, or several with `multiple`), with who picked what. */
  | ({ type: "choices"; id?: string; heading: string; options: string[]; multiple?: boolean } & Tab)
  /** Things to tick off; anyone in the group ticks, and it shows who did. */
  /** `add`: people in the group (not its guests) add things to it from the page. */
  | ({
      type: "checklist";
      id?: string;
      heading: string;
      items: string[];
      add?: boolean;
      /** Only ever on its way in: the list kept for the page is to be these things. Never stored. */
      items_replace?: boolean;
    } & Tab)
  /** Telegram's own polls posted in the page's topic through here, with who voted for what, as they stand. */
  | ({ type: "polls"; heading?: string } & Tab)
  /**
   * The group's other pages, listed by themselves: the coming ones first, each a tap away.
   * `next`: what comes next, of the pages and the dated things on them, at the top.
   * `calendar`: a month to look through, with a mark on each day that has one.
   * `numbers`: how many pages are coming and gone by, and what their money adds up to.
   * `tips`: what the group's pages can do as they stand, each with its picture and a page to try it on.
   */
  | ({
      type: "pages";
      heading?: string;
      next?: boolean;
      calendar?: boolean;
      numbers?: boolean;
      tips?: boolean;
    } & Tab)
  /** Photos and videos people in the group add from the page and look through there (media.ts). */
  | ({ type: "media"; id?: string; heading: string; from_chat?: boolean } & Tab)
  /**
   * What each person has to say for themselves, under their own name: every person in the group
   * (not its guests) writes and changes their own lines from the page, with a word beside their
   * name if they like. `people` are lines written for someone from outside the page, shown until
   * a person of that name writes their own.
   */
  | OwnBlock
  | MoneyBlock
  /** Things with a moment of their own, in order of time; the next one is counted down to. */
  | ({
      type: "events";
      id?: string;
      heading: string;
      items: EventItem[];
      /** People in the group (not its guests) add a dated thing from the page. */
      add?: boolean;
      /** Names offered for a thing added from the page. */
      titles?: string[];
      /** The answers to tap under the post that asks about a thing added from the page. */
      ask?: string[];
      /** Only ever on its way in: what people added from the page goes too. Never stored. */
      items_replace?: boolean;
    } & Tab)
  /** A numbered list in a set order, which people with the right may change from the page. */
  | ListBlock;

/**
 * One short thing at the top of a page, under a name ("Parking": "Behind the hall"). People in
 * the group (not its guests) change its words from the page or by asking the bot. `usual` is
 * what it reads when nothing special holds: a page made from a pattern starts with it.
 */
export type HeaderFact = { label: string; text: string; usual?: string; icon?: FactIcon };
export const FACT_ICONS = ["shirt", "note", "star", "flag", "tag", "bell", "car", "food"] as const;
export type FactIcon = (typeof FACT_ICONS)[number];
export const FACTS_MAX = 4;
export const FACT_TEXT_MAX = 80;
/** The name changes to one of a page's facts are kept under: this, then the fact's name as `factKey` has it. */
export const FACT_SLOT = "#fact:";
export const factKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Money: what comes in, what was spent and by whom, and who shares what is left (money.ts).
 * `people` are those who share it, in equal parts unless they say otherwise; the entries are
 * made on the page and kept apart from its words. Never shown to the group's guests.
 */
export type MoneyBlock = {
  type: "money";
  id?: string;
  heading: string;
  people?: MoneyPerson[];
} & Tab;

export type OwnBlock = {
  type: "own";
  id?: string;
  heading: string;
  /** The words on the button a person adds theirs with ("Add mine" when left out). */
  add?: string;
  /** What the word beside a person's name is, shown where they type it ("What you do"). */
  role_hint?: string;
  people?: { name: string; role?: string; items: string[] }[];
  /** With it, the view's sheet (`LINES_SHEET`) may be saved, and holds this too. */
  pdf?: boolean;
  /** The lines are counted, one thing to a line: how many in all and each person's, and the whole copied as words. */
  count?: boolean;
} & Tab;
/** What one person wrote for themselves in such a block. */
export type OwnRow = { who: string; name: string; role: string; items: string[] };
/** How much one person may write for themselves. */
export const OWN_ITEMS_MAX = 40;
export const OWN_ITEM_MAX = 200;
export const OWN_ROLE_MAX = 40;
export const OWN_NAME_MAX = 60;
/** Whose part a change is to, when not the person's own: one that is there (`key`), or a name. */
export type OwnTo = { key?: string; name: string };
/** What a part is kept under when it is written for someone by name, not by that person. */
export const ownKey = (name: string) => `n:${name.trim().replace(/\s+/g, " ").toLowerCase()}`;
/**
 * How many a counted list's lines stand for: each line is one, and one ending "+2" (the
 * page's own stepper writes it) is that one and two more with them.
 */
export function headsOf(items: string[]): number {
  return items.reduce((n, line) => {
    const m = /\S\s*\+\s*(\d{1,2})$/.exec(line.trim());
    return n + 1 + (m ? Math.min(20, Number(m[1])) : 0);
  }, 0);
}

/** What a person's own lines are kept under, where a phone's changes are counted by block: this, then the block's name. */
export const OWN_SLOT = "#own:";

/** A block's `tab`, as every kind takes it. */
export const TabName = z.string().trim().min(1).max(24);

const Short = z.string().trim().max(120);
const Https = z
  .string()
  .trim()
  .max(500)
  .regex(/^https:\/\/[^\s]+$/, "Must be an https:// address");
const RowId = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, "A row's id is letters, digits, - and _");

/**
 * What a row runs through, in order (decision "Steps on a row"): each a short name and, when
 * it helps, a word or two about it. One line each; a name holds no " - ", which is how the
 * page's form tells a name from its note.
 */
export const STEPS_MAX = 24;
export const StepSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(24)
      .regex(/^(?!.* - )[^\r\n]*$/, 'one line, with no " - " in it'),
    note: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[^\r\n]*$/, "one line")
      .optional(),
  })
  .strict();
export type Step = z.infer<typeof StepSchema>;
const Steps = z.array(StepSchema).max(STEPS_MAX).optional();

/** Steps as words: "Verse ×2, Chorus (all), End". */
export function stepWords(steps: readonly Step[]): string {
  const out: string[] = [];
  let n = 0;
  steps.forEach((s, i) => {
    n++;
    const next = steps[i + 1];
    if (next && next.name === s.name && (next.note ?? "") === (s.note ?? "")) return;
    out.push(`${s.name}${n > 1 ? ` ×${n}` : ""}${s.note ? ` (${s.note})` : ""}`);
    n = 0;
  });
  return out.join(", ");
}

/**
 * Steps from one line of words, as an assistant gives them: names apart by commas, slashes or
 * new lines, a note in brackets after a name, "x2" or "×2" after a name for one that comes
 * twice running. Null when a name or note is too long or there are too many.
 */
export function stepsFrom(words: string): Step[] | null {
  const out: Step[] = [];
  for (const raw of words.split(/[,/\n]+/)) {
    const bit = raw.trim();
    if (!bit) continue;
    const m = /^(.*?)(?:\s*[x×]\s*(\d{1,2}))?\s*(?:\(([^()]*)\))?$/i.exec(bit);
    const name = (m?.[1] ?? bit).trim();
    const note = m?.[3]?.trim();
    const step = StepSchema.safeParse({ name, ...(note ? { note } : {}) });
    if (!step.success) return null;
    for (let k = 0; k < Math.max(1, Number(m?.[2] ?? 1)); k++) out.push(step.data);
    if (out.length > STEPS_MAX) return null;
  }
  return out;
}

/**
 * The entry of the group's shared list that a row or a part is (decision "A row knows its
 * entry"): made on a device, so letters, digits, - and _. The page shows nothing of it and
 * keeps it while the title stays as it was.
 */
export const SongId = z.string().regex(/^[A-Za-z0-9_-]{8,40}$/, "8 to 40 letters, digits, - and _");

/**
 * A row of a numbered list: a title with a small line under it, a boxed `tag` at the right
 * (and a word beside the box), who does what on it, a note, its `steps`, links, and the `parts` it is made
 * of when it is several things run together. A `spare` row sits in its own group at the end.
 * A row with only `divider` is a pause between rows.
 */
export const ListRowSchema = z.union([
  z.object({ id: RowId, divider: Short.min(1) }).strict(),
  z
    .object({
      id: RowId,
      title: Short.min(1),
      sub: Short.optional(),
      tag: z.string().trim().max(12).optional(),
      tag_mark: z.string().trim().max(12).optional(),
      people: z
        .array(z.object({ role: z.string().trim().min(1).max(30), name: z.string().trim().min(1).max(60) }))
        .max(4)
        .optional(),
      note: z.string().trim().max(200).optional(),
      /** What it runs through, in order: shown as a line of marks, and large on the large view. */
      steps: Steps,
      links: z
        .array(z.object({ text: z.string().trim().min(1).max(30), url: Https }))
        .max(3)
        .optional(),
      parts: z
        .array(
          // A part's title is one line and its tag has no bar: the page's form shows the parts
          // as lines of "Title | Tag", and what it shows has to come back as it was.
          z.object({
            title: Short.min(1).regex(/^[^\r\n]*$/, "one line"),
            sub: Short.optional(),
            tag: z
              .string()
              .trim()
              .max(12)
              .regex(/^[^|\r\n]*$/, "no bar or new line")
              .optional(),
            note: z.string().trim().max(200).optional(),
            steps: Steps,
            song_id: SongId.optional(),
            url: Https.optional(),
            links: z
              .array(z.object({ text: z.string().trim().min(1).max(30), url: Https }))
              .max(3)
              .optional(),
          }),
        )
        .max(12)
        .optional(),
      spare: z.boolean().optional(),
      song_id: SongId.optional(),
    })
    .strict(),
]);
export type ListRow = z.infer<typeof ListRowSchema>;

export const ROWS_MAX = 150;
export const ListBlockSchema = z.object({
  type: z.literal("list"),
  id: z.string().trim().min(1).max(40).optional(),
  heading: z.string().trim().min(1).max(80),
  /** The people the list is for (shown as chips to filter by); `every` marks one on every row. */
  people: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        role: z.string().trim().max(30).optional(),
        every: z.boolean().optional(),
      }),
    )
    .max(12)
    .optional(),
  /** What the group of `spare` rows at the end is called ("Spare" when not given); they are numbered with its first letter. */
  spare_heading: z.string().trim().min(1).max(40).optional(),
  tab: TabName.optional(),
  rows: z.array(ListRowSchema).max(ROWS_MAX),
});
export type ListBlock = z.infer<typeof ListBlockSchema>;

/** What a change to a list came to: the rows it put in, took out and changed (as they were, and as they are), and whether the order moved. */
export interface ListDiff {
  added: ListRow[];
  removed: ListRow[];
  changed: { from: ListRow; to: ListRow }[];
  moved: boolean;
}

export function listDiff(before: ListRow[], after: ListRow[]): ListDiff {
  const was = new Map(before.map((r) => [r.id, r]));
  const is = new Map(after.map((r) => [r.id, r]));
  const kept = (rows: ListRow[], other: Map<string, ListRow>) =>
    rows.filter((r) => other.has(r.id)).map((r) => r.id);
  return {
    added: after.filter((r) => !was.has(r.id)),
    removed: before.filter((r) => !is.has(r.id)),
    changed: after.flatMap((to) => {
      const from = was.get(to.id);
      return from && JSON.stringify(from) !== JSON.stringify(to) ? [{ from, to }] : [];
    }),
    moved: kept(before, is).join() !== kept(after, was).join(),
  };
}

/** A list's change in a few words ("added 2, changed 1, reordered"), or "" when it came to nothing. */
export function diffWords(d: ListDiff): string {
  return [
    d.added.length ? `added ${d.added.length}` : "",
    d.changed.length ? `changed ${d.changed.length}` : "",
    d.removed.length ? `removed ${d.removed.length}` : "",
    d.moved ? "reordered" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** One change to a list, as the page sends it. Rows are named by id, so changes made at once by two people both land. */
export const ListEditSchema = z.discriminatedUnion("kind", [
  /** Put the row after another (null: first). */
  z.object({ kind: z.literal("move"), id: RowId, after: RowId.nullable() }),
  z.object({ kind: z.literal("set"), row: ListRowSchema }),
  z.object({ kind: z.literal("add"), row: ListRowSchema, after: RowId.nullable() }),
  z.object({ kind: z.literal("remove"), id: RowId }),
  z.object({ kind: z.literal("undo") }),
]);
export type ListEdit = z.infer<typeof ListEditSchema>;

/** The rows after a change, or null when it changes nothing (the row is gone, already there, already so). */
export function applyListEdit(rows: ListRow[], edit: Exclude<ListEdit, { kind: "undo" }>): ListRow[] | null {
  const at = (id: string) => rows.findIndex((r) => r.id === id);
  const place = (rest: ListRow[], row: ListRow, after: string | null) => {
    const i = after === null ? -1 : rest.findIndex((r) => r.id === after);
    // The row it was to follow is gone: it goes last.
    const to = after !== null && i < 0 ? rest.length : i + 1;
    return [...rest.slice(0, to), row, ...rest.slice(to)];
  };
  if (edit.kind === "move") {
    const i = at(edit.id);
    if (i < 0 || edit.after === edit.id) return null;
    const next = place(
      rows.filter((r) => r.id !== edit.id),
      rows[i]!,
      edit.after,
    );
    return next.every((r, k) => r.id === rows[k]!.id) ? null : next;
  }
  if (edit.kind === "set") {
    const i = at(edit.row.id);
    if (i < 0 || JSON.stringify(rows[i]) === JSON.stringify(edit.row)) return null;
    return rows.map((r, k) => (k === i ? edit.row : r));
  }
  if (edit.kind === "add") {
    if (at(edit.row.id) >= 0 || rows.length >= ROWS_MAX) return null;
    return place(rows, edit.row, edit.after);
  }
  return at(edit.id) < 0 ? null : rows.filter((r) => r.id !== edit.id);
}

/** What a page says. `sections` is the first shape pages had (plain lines); `blocks` the richer one. */
export interface PageBody {
  sections: { heading?: string; items: string[] }[];
  blocks?: PageBlock[];
  /** The bot says in the page's topic what people change on it (decision "The group is told"). */
  notify?: boolean;
  /**
   * When the bot says in the page's topic that one of its moments is coming (decision
   * "Reminders the group sets"): each is `m<minutes>` (that long before) or `d<days>@HH:MM`
   * (at that time of day, so many days before, on the moment's own clock). Left out, they are
   * `REMIND_DEFAULT`; the people of the group change them from the page.
   */
  reminders?: string[];
  /** `false` with no `reminders`: none, until someone adds one. */
  remind?: boolean;
  /** Labels at which nothing is said of the header's moment (for example one that calls it off). */
  remind_skip?: string[];
  /**
   * On the morning of the page's day the bot posts what the day holds in its topic and pins it
   * (decision "The day's sheet and the wrap"); `false`: not.
   */
  day_sheet?: boolean;
  /** The morning after, the bot posts a wrap and takes the day's pin off; `false`: not. */
  wrap?: boolean;
}

/** A pattern for pages as it is listed: its name and which parts it has, never their words. */
export type TemplateView = {
  id: string;
  name: string;
  at: string;
  parts: { type: string; heading?: string; tab?: string }[];
};

/**
 * A page as a pattern for new ones (decision "Pages from a pattern"): its parts and settings,
 * without what belongs to the one occasion: the moment, place, subtitle and picture at the top and its label
 * (the first of its labels again), the dated things, the rows of its lists, and what was
 * written there for people.
 */
export function templateOf(body: PageBody): PageBody {
  const blocks = (body.blocks ?? []).map((b): PageBlock => {
    if (b.type === "header") {
      const {
        at: _at,
        place: _place,
        place_url: _url,
        backdrop_url: _back,
        image_url: _image,
        subtitle: _sub,
        tbc: _tbc,
        label: _label,
        ...rest
      } = b;
      return {
        ...rest,
        ...(b.labels?.length ? { label: b.labels[0]! } : {}),
        // Each short thing goes back to what it usually reads, where the page says what that is.
        ...(b.facts ? { facts: b.facts.map((f) => (f.usual ? { ...f, text: f.usual } : f)) } : {}),
      };
    }
    if (b.type === "events") {
      const { items_replace: _r, ...rest } = b;
      return { ...rest, items: [] };
    }
    if (b.type === "list") return { ...b, rows: [] };
    if (b.type === "own") {
      const { people: _people, ...rest } = b;
      return rest;
    }
    return b;
  });
  return { ...body, blocks };
}

/**
 * A new page's body from a pattern: the moment and the place at its top when given, and for
 * each part of people's own lines what `own` has for it (the lines kept on the group's page
 * that lists the others, so a new page starts with them and is then changed on its own).
 */
export function fromTemplate(
  body: PageBody,
  o: { at?: string; place?: string; own?: (b: OwnBlock) => OwnBlock["people"] },
): PageBody {
  const blocks = (body.blocks ?? []).map((b): PageBlock => {
    if (b.type === "header")
      return { ...b, ...(o.at ? { at: o.at } : {}), ...(o.place ? { place: o.place } : {}) };
    if (b.type === "own") {
      const people = o.own?.(b) ?? [];
      return people.length ? { ...b, people } : b;
    }
    return b;
  });
  // A moment or a place with no top to carry it: the page gets one.
  if ((o.at || o.place) && !blocks.some((b) => b.type === "header"))
    blocks.unshift({ type: "header", ...(o.at ? { at: o.at } : {}), ...(o.place ? { place: o.place } : {}) });
  return { ...body, blocks };
}

/** The night before at eleven, and an hour before. */
export const REMIND_DEFAULT = ["d1@23:00", "m60"];
/** The name changes to a page's reminders are kept under, where marks are kept by block. */
export const REMIND_SLOT = "#remind";
const REMINDER = /^(?:m([1-9]\d{0,4})|d(\d{1,2})@((?:[01]\d|2[0-3]):[0-5]\d))$/;
/** A reminder as it is kept, taken apart; null for any other shape. */
export function readReminder(r: string): { minutes: number } | { days: number; time: string } | null {
  const m = REMINDER.exec(r);
  if (!m) return null;
  return m[1] ? { minutes: Number(m[1]) } : { days: Number(m[2]), time: m[3]! };
}
/** A page's reminders as they stand: its own, or the usual two. */
export const remindersOf = (body: PageBody): string[] =>
  (body.reminders ?? (body.remind === false ? [] : REMIND_DEFAULT)).filter((r) => readReminder(r));

/** When a reminder of a moment is due, as an instant; null when the moment has no time for it. */
export function remindAt(at: string, reminder: string): string | null {
  const m = MOMENT.exec(at);
  const r = readReminder(reminder);
  if (!m || !r) return null;
  if ("minutes" in r) {
    const t = Date.parse(at);
    // A moment that is only a day has no hour to count back from.
    return Number.isNaN(t) || m[2] === "00:00" ? null : new Date(t - r.minutes * 60_000).toISOString();
  }
  const day = new Date(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return null;
  day.setUTCDate(day.getUTCDate() - r.days);
  const t = Date.parse(`${day.toISOString().slice(0, 10)}T${r.time}:00${m[3]}`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** A page's moments that reminders are for: the header's, and each dated thing's. */
export interface RemindTarget {
  /** Null for the header's moment (the page itself). */
  title: string | null;
  at: string;
  place?: string;
  tbc?: boolean;
  /** The message that asks about it, if one does. */
  poll?: string;
}
export function remindTargets(body: PageBody): RemindTarget[] {
  const out: RemindTarget[] = [];
  for (const b of body.blocks ?? []) {
    if (b.type === "header" && b.at && MOMENT.test(b.at))
      out.push({ title: null, at: b.at, place: b.place, tbc: b.tbc });
    if (b.type === "events")
      for (const i of b.items)
        if (MOMENT.test(i.at)) out.push({ title: i.title, at: i.at, place: i.place, poll: i.poll });
  }
  return out;
}
/** Every reminder of a page with when it is due, soonest first. */
export function remindDue(body: PageBody): { due: string; target: RemindTarget; reminder: string }[] {
  const out: { due: string; target: RemindTarget; reminder: string }[] = [];
  const targets = remindTargets(body);
  const own = targets.find((t) => t.title === null);
  for (const target of targets)
    for (const reminder of remindersOf(body)) {
      // A dated thing on the page's own day is named in the page's reminder of that day; an
      // hour before it, it has its own.
      if (target.title !== null && own && reminder.startsWith("d") && dayOf(target.at) === dayOf(own.at))
        continue;
      const due = remindAt(target.at, reminder);
      // One that would come at or after its moment says nothing.
      if (due && Date.parse(due) < Date.parse(target.at)) out.push({ due, target, reminder });
    }
  return out.sort((x, y) => (x.due < y.due ? -1 : x.due > y.due ? 1 : 0));
}
/** A stretch of minutes as people say it ("1 hour", "45 min", "1 h 30 min"). */
export function spanWords(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!m) return h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`;
  return `${h} h ${m} min`;
}
/** A reminder in words ("1 hour before", "The day before at 11:00 PM"). */
export function reminderWords(reminder: string): string {
  const r = readReminder(reminder);
  if (!r) return reminder;
  if ("minutes" in r) return `${spanWords(r.minutes)} before`;
  const day = r.days === 0 ? "On the day" : r.days === 1 ? "The day before" : `${r.days} days before`;
  return `${day} at ${clock(r.time)}`;
}

/** The day an instant falls on, on the clock a moment is written with. */
export function dayOn(instant: string, like: string): string {
  const off = MOMENT.exec(like)?.[3] ?? "Z";
  const o = /^([+-])(\d{2}):(\d{2})$/.exec(off);
  const min = o ? (o[1] === "-" ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3])) : 0;
  return new Date(Date.parse(instant) + min * 60_000).toISOString().slice(0, 10);
}

/** The day a moment is written with ("2030-01-31"), or null. */
export const dayOf = (at: string): string | null => MOMENT.exec(at)?.[1] ?? null;

/** What reminders of a block's things to do are kept under, where marks are kept by block: this, then the block's name. */
export const TODO_SLOT = "#todo:";
/**
 * The words of one of the app's own question posts with the page's status brought up to date
 * (decision "A post says what its page's status says"): another of the header's labels standing
 * alone, in brackets ("(tentative)") or as a sentence of its own ("Tentative."), becomes the
 * label the page has now, in the same case. Nowhere else: "to be confirmed" stays as written.
 * Null when nothing changes. Reads the app's own posts, never a person's message.
 */
export function statusWords(text: string, labels: string[], now: string): string | null {
  const cased = (was: string) =>
    was === was.toLowerCase()
      ? now.toLowerCase()
      : was === was.toUpperCase() && was.length > 1
        ? now.toUpperCase()
        : now;
  let out = text;
  for (const l of labels) {
    if (!l || l.toLowerCase() === now.toLowerCase()) continue;
    const e = l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out
      .replace(new RegExp(`\\((${e})\\)`, "gi"), (_m, w: string) => `(${cased(w)})`)
      .replace(
        new RegExp(`(^|[.!?]\\s+|\\n\\s*)(${e})(?=[.!?]?(?:\\s|$))`, "gim"),
        (m, lead: string, w: string, at: number, all: string) => {
          // A sentence of its own: nothing else before its end.
          const rest = all.slice(at + m.length);
          return /^(?:[.!?](?:\s|$)|[ \t]*(?:\n|$))/.test(rest) ? `${lead}${cased(w)}` : m;
        },
      );
  }
  return out === text ? null : out;
}

/** Where a person's "needs work" marks on a list's rows are kept: this and the list's key; the item is the row's id. */
export const WORK_SLOT = "#work:";

/** The rows of a page's lists that need work, most marked first ("Title (Anu, Biju)"); empty when none. */
export function workWords(blocks: BlockView[]): string[] {
  const out: { words: string; n: number }[] = [];
  for (const b of blocks) {
    if (b.type !== "list" || !b.work?.length) continue;
    for (const w of b.work) {
      const r = b.rows.find((x) => x.id === w.id);
      if (r && !("divider" in r))
        out.push({ words: `${r.title} (${w.people.join(", ")})`, n: w.people.length });
    }
  }
  return out.sort((a, b) => b.n - a.n).map((o) => o.words);
}
const SET_FOR = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d)(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
/**
 * A reminder of a thing to do as a page sends it: the moment it is for, written to the minute
 * with its offset ("2030-01-31T18:00+05:30"), a bar, then the thing. Null for any other shape.
 */
export function readTodoReminder(sent: string): { at: string; item: string; due: string } | null {
  const bar = sent.indexOf("|");
  const at = bar < 0 ? "" : sent.slice(0, bar);
  const ms = SET_FOR.test(at) ? Date.parse(at) : NaN;
  return Number.isNaN(ms) ? null : { at, item: sent.slice(bar + 1), due: new Date(ms).toISOString() };
}
/** A moment as people read it, on the clock it was written with ("Fri 31 Jan, 6:00 PM"). */
export function momentWords(at: string): string {
  const m = MOMENT.exec(at);
  if (!m) return at;
  const d = new Date(`${m[1]}T00:00:00Z`);
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][
    d.getUTCMonth()
  ];
  return `${day} ${d.getUTCDate()} ${month}, ${clock(m[2]!)}`;
}

/** When a thing that lasts some minutes ends, on the clock its start was written with ("2:00 PM"); null with no length. */
export function endClock(at: string, minutes: number | undefined): string | null {
  const m = MOMENT.exec(at);
  if (!m || !minutes) return null;
  const [h, min] = m[2]!.split(":").map(Number) as [number, number];
  const t = (h * 60 + min + minutes) % 1440;
  return clock(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
}
/** A moment with when it ends, where it lasts ("Fri 31 Jan, 6:00 PM to 8:00 PM"). */
export function stretchWords(at: string, minutes: number | undefined): string {
  const end = endClock(at, minutes);
  return momentWords(at) + (end ? ` to ${end}` : "");
}

/** The name a change of the header's label is kept under, where marks are kept by block. */
export const LABEL_SLOT = "#label";
/** The same for a change of the header's time of day. */
export const TIME_SLOT = "#time";

/** A moment as written on a page, with its day, time of day and offset apart; null for any other shape. */
const MOMENT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** An offset like "+05:30" in minutes ("Z" is 0). */
const offsetMinutes = (off: string) =>
  off === "Z" ? 0 : (off.startsWith("-") ? -1 : 1) * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6)));
/** The day (YYYY-MM-DD) an instant falls on, on a clock with that offset. */
const dayAt = (ms: number, off: string) =>
  new Date(ms + offsetMinutes(off) * 60_000).toISOString().slice(0, 10);

/**
 * When the day's sheet is posted, for a page whose top has a moment: eight in the morning of
 * that day on its own clock; for a moment before ten in the morning, eight the evening before.
 * Null with no moment, or when the page says not.
 */
export function daySheetAt(body: PageBody): string | null {
  if (body.day_sheet === false) return null;
  const head = (body.blocks ?? []).find((b) => b.type === "header");
  const m = head?.type === "header" && head.at ? MOMENT.exec(head.at) : null;
  if (!m) return null;
  return Number(m[2]!.slice(0, 2)) < 10 ? remindAt(m[0], "d1@20:00") : remindAt(m[0], "d0@08:00");
}

/**
 * When the wrap is posted: ten in the morning of the day after the moment's evening (one in
 * the small hours belongs to the evening before), on its own clock.
 */
export function wrapAt(body: PageBody): string | null {
  if (body.wrap === false) return null;
  const head = (body.blocks ?? []).find((b) => b.type === "header");
  const m = head?.type === "header" && head.at ? MOMENT.exec(head.at) : null;
  if (!m) return null;
  const start = Date.parse(m[0]);
  if (Number.isNaN(start)) return null;
  const day = dayAt(start - 4 * 3600_000, m[3]!);
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const t = Date.parse(`${next.toISOString().slice(0, 10)}T10:00:00${m[3]}`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Whether the people of the group may change a header's time of day. */
export const timeOpen = (b: PageBlock): boolean =>
  b.type === "header" && !!(b.tbc || b.time_open) && MOMENT.test(b.at ?? "");

/** The same day and offset at another time of day ("18:30"); null when either is not in the shape kept. */
export function atTime(at: string, time: string): string | null {
  const m = MOMENT.exec(at);
  const t = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return m && t ? `${m[1]}T${time}:00${m[3]}` : null;
}

/** A time of day as people read it ("6:30 PM"). */
export function clock(time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** The time of day a moment is written with ("18:30"), or null. */
export const timeOf = (at: string): string | null => MOMENT.exec(at)?.[2] ?? null;

export const BLOCKS_MAX = 30;
/** How long a plain line of a page may be, and how many a part of them holds. */
export const LINE_MAX = 300;
export const LINES_MAX = 60;

/** One mark as kept: `who` is a person for a pick, and "" for a tick (a tick is the group's). */
export type MarkRow = {
  block: string;
  item: string;
  who: string;
  name: string;
  on: number;
  /** When it was last changed. */
  at?: string;
};

/** The name a block's marks (or a list's changes) are kept under: its `id`, or its heading. */
export const blockKey = (b: PageBlock): string | null =>
  b.type === "choices" ||
  b.type === "checklist" ||
  b.type === "list" ||
  b.type === "media" ||
  b.type === "own" ||
  b.type === "money"
    ? (b.id ?? b.heading)
    : null;

/** The things in a block that can be marked. */
export const blockItems = (b: PageBlock): string[] =>
  b.type === "choices" ? b.options : b.type === "checklist" ? b.items : [];

/** Why a list of blocks can't be kept, or null when it can. */
export function blocksProblem(blocks: PageBlock[]): string | null {
  const keys = new Set<string>();
  for (const b of blocks) {
    const key = blockKey(b);
    if (key !== null) {
      if (keys.has(key)) return `Two blocks are both called "${key}"; give one an \`id\``;
      keys.add(key);
      const items = b.type === "list" ? b.rows.map((r) => r.id) : blockItems(b);
      if (new Set(items).size !== items.length) return `"${key}" lists the same thing twice`;
    }
    if (b.type === "header" && b.at && Number.isNaN(Date.parse(b.at)))
      return "`at` must be a date and time like 2030-01-31T19:00:00+05:30";
    if (b.type === "events" && b.items.some((i) => Number.isNaN(Date.parse(i.at))))
      return `Every item of "${b.heading}" needs an \`at\` like 2030-01-31T19:00:00+05:30`;
  }
  if (blocks.filter((b) => b.type === "header").length > 1) return "A page has one header";
  for (const b of blocks)
    if (
      b.type === "header" &&
      b.labels &&
      new Set(b.labels.map((l) => l.toLowerCase())).size < b.labels.length
    )
      return "Each of a header's `labels` must be different";
  for (const b of blocks)
    if (b.type === "header" && b.facts && new Set(b.facts.map((f) => factKey(f.label))).size < b.facts.length)
      return "Each of a header's `facts` needs a `label` of its own";
  for (const b of blocks)
    if (
      b.type === "money" &&
      b.people &&
      new Set(b.people.map((p) => moneyKey(p.name))).size < b.people.length
    )
      return `Each of the people who share "${b.heading}" needs a name of their own`;
  if (blocks.filter((b) => b.type === "polls").length > 1) return "A page has one polls block";
  if (blocks.filter((b) => b.type === "pages").length > 1) return "A page has one pages block";
  if (new Set(blocks.map((b) => ("tab" in b ? b.tab : undefined)).filter(Boolean)).size > 5)
    return "A page has at most five tabs";
  return null;
}

/** What the viewer may do with the page's lists, and the change that Undo would take back. */
export interface ListRights {
  canEdit: boolean;
  undo: Map<string, { by: string; kind: string }>;
  /** The viewer is the one whose account the group is linked to: may take away what anyone added. */
  owner?: boolean;
}

/** A thing someone added from the page to a list of things to do: kept apart from the page's words. */
export type AddedRow = {
  block: string;
  text: string;
  /** Who added it ("" for a thing the page was written with, once the list is kept for the page). */
  who: string;
  name: string;
  /** Who it is for, where someone was named; and the day it is due (YYYY-MM-DD). */
  for_id: string | null;
  for_name: string | null;
  due: string | null;
};
/** How long such a thing may be, and how many a list takes from the page. */
export const ADDED_ITEM_MAX = 100;
export const ADDED_MAX = 200;
/** The slot a person's numbers for adding and taking off are kept under, before the block's name. */
export const ADD_SLOT = "#add:";

/** One photo or video of a media block, as kept (never its bytes: those are in Drive). */
export type MediaRow = {
  id: string;
  block: string;
  who: string;
  name: string;
  file_name: string;
  mime: string;
  size: number;
  at: string;
  /** Marked as one of the best (1), by anyone of the group. */
  best?: number;
};

/** Something people answer in the chat (choices under a post, or one of Telegram's polls) as a page shows it. */
export interface PollSeen {
  /** The id of the poll's message. */
  id: string;
  question: string;
  multiple: boolean;
  /** The person looking can answer it on the page (choices under a post); a poll is answered in the chat. */
  pick: boolean;
  options: { text: string; people: string[]; mine: boolean }[];
  /** How many people answered. */
  answered: number;
  /** People known to be in the group who have not answered (those who wrote or voted there). */
  waiting: string[];
  /** Whether the person looking is among those. */
  waiting_me: boolean;
  /** Where the poll is in the chat, when Telegram has a link for it. */
  link: string | null;
}

/** Another page of the group, as a list of them shows it: what its top says. */
export interface OtherPage {
  id: string;
  title: string;
  at: string | null;
  place?: string;
  label?: string;
  /** The dated things on it, where the page that lists it shows what is next or a calendar. */
  events?: { title: string; at: string; minutes?: number; place?: string }[];
  /** What its money adds up to, in paise, where the page that lists it shows numbers; never for a guest. */
  /** `in_to` and `left_to`: the far end of each where amounts are given as from-to; `rough`: some amount is not confirmed. */
  money?: {
    in: number;
    got: number;
    out: number;
    left: number;
    in_to: number;
    left_to: number;
    rough?: boolean;
  };
  /** What waits on it, for the person looking (the soonest few only): things to do not done, questions they have not answered, and how many others have not. */
  needs?: { todo: number; ask: number; waiting: number };
}

/** What a page shows that lives beside it in the group: the polls of its topic, and any poll by its message's id. */
export interface PageLive {
  polls: PollSeen[];
  poll: (messageId: string) => PollSeen | null;
  /** Who has not answered the newest thing asked in the page's topic: for the bot to name, never shown. */
  unanswered?: (id?: string) => { question: string; people: { id: string; name: string }[] } | null;
  /** What was added to the media block kept under that name, newest first. */
  media?: (block: string) => MediaRow[];
  /** The reminders set for the things to do of the block kept under that name. */
  todo?: (block: string) => { item: string; at: string }[];
  /** What people wrote for themselves in the block kept under that name, first written first. */
  own?: (block: string) => OwnRow[];
  /** The things people added from the page to the list of things to do kept under that name. */
  added?: (block: string) => AddedRow[];
  /** The people a thing to do may be given to: asked for only where someone may give one. */
  people?: () => { id: string; name: string }[];
  /** The places the group knows by a name of its own. */
  places?: () => PlaceRow[];
  /** The group's other pages that are up. */
  pages?: () => OtherPage[];
  /** What the group's pages can do, for a page that tells it. */
  tips?: () => Tip[];
  /** The money entries of the block kept under that name, oldest first, and who shares it now. */
  money?: (
    block: string,
    seeds: MoneyPerson[],
  ) => {
    rows: MoneyRow[];
    people: MoneyPerson[];
    /** How the person looking likes to be paid, and whether one person of that name said how they do. */
    mine?: PayDetails | null;
    payable?: (name: string) => boolean;
  };
  /** The money is shown though nobody of the group is looking: to someone who has the group linked. */
  moneyOpen?: boolean;
}
export const NO_LIVE: PageLive = { polls: [], poll: () => null };

export type BlockView =
  /** `can_set`: the person looking may change the label to another of its `labels`; `can_time`: its time of day. */
  | (Extract<PageBlock, { type: "header" }> & {
      can_set?: boolean;
      can_time?: boolean;
      /** The person looking may change the words of its `facts`. */
      can_fact?: boolean;
      place_find?: string;
    })
  /** `can_edit`: the person looking may change, add and take off its lines from the page; `n`: its place among the parts of plain lines, to name it by. */
  | (Extract<PageBlock, { type: "lines" }> & { can_edit?: true; n?: number })
  | Exclude<
      PageBlock,
      | { type: "lines" }
      | { type: "choices" }
      | { type: "checklist" }
      | { type: "list" }
      | { type: "polls" }
      | { type: "events" }
      | { type: "media" }
      | { type: "own" }
      | { type: "money" }
    >
  | MoneyView
  | ({
      type: "own";
      key: string;
      heading: string;
      add: string;
      role_hint?: string;
      pdf?: boolean;
      count?: boolean;
      /** The person looking may write theirs, and anyone else's. */
      can_add: boolean;
      /** People of the group with no part yet, to pick from when writing someone else's. */
      names?: string[];
      /** `mine`: the person looking's own. `key`: what a change to that part names it by. */
      people: { key: string; name: string; role: string; items: string[]; mine: boolean }[];
    } & Tab)
  | ({
      type: "media";
      key: string;
      heading: string;
      /** The person looking may add to it. */
      can_add: boolean;
      items: {
        id: string;
        kind: "photo" | "video";
        name: string;
        by: string;
        at: string;
        size: number;
        /** The person looking may take it away: it is theirs, or the group is linked to their account. */
        /** One of the best, as anyone of the group marked it. */
        best?: boolean;
        can_remove: boolean;
      }[];
    } & Tab)
  | (Omit<ListBlock, "id"> & {
      key: string;
      can_edit: boolean;
      undo: { by: string; kind: string } | null;
      /** Rows someone marked as needing work, with who (only on a list with people). */
      work?: { id: string; people: string[]; mine: boolean }[];
      /** This person may mark rows as needing work. */
      can_work?: boolean;
    })
  | ({
      type: "choices";
      key: string;
      heading: string;
      multiple: boolean;
      options: { text: string; people: string[]; mine: boolean }[];
    } & Tab)
  | ({
      type: "checklist";
      key: string;
      heading: string;
      /** The person looking may set a reminder of a thing to do, and take one off. */
      can_remind: boolean;
      /** The person looking may add a thing to it from the page, and change the things on it. */
      can_add: boolean;
      /** People of the group may add to it from the page, whoever is looking. */
      add?: true;
      /** Who a thing may be given to, for someone who may change the list. */
      people?: { id: string; name: string }[];
      /**
       * `reminders`: the moments the chat is reminded of it, soonest first, as they were written.
       * `added_by`: who added it from the page (absent for a thing the page was written with);
       * `can_remove`: the person looking may take it off again (whoever added it, or the linker);
       * `for`: who it is for (`for_me`: the person looking); `due`: the day it is due.
       */
      items: {
        text: string;
        done: boolean;
        by: string | null;
        at: string | null;
        reminders: string[];
        added_by?: string;
        can_remove?: boolean;
        for?: string;
        for_id?: string;
        for_me?: boolean;
        due?: string;
      }[];
    } & Tab)
  | ({ type: "polls"; heading?: string; polls: PollSeen[] } & Tab)
  | ({
      type: "pages";
      heading?: string;
      next?: true;
      calendar?: true;
      numbers?: true;
      tips?: Tip[];
      pages: OtherPage[];
    } & Tab)
  | ({
      type: "events";
      heading: string;
      key: string;
      /** The person looking may add a dated thing from the page; the names offered for one. */
      can_add: boolean;
      /** The person looking may change any thing on it, or take it off, from the page. */
      can_edit?: true;
      /** People of the group may add to it from the page, whoever is looking. */
      add?: true;
      titles?: string[];
      /** A thing added from the page can also be asked about in the chat. */
      asks?: boolean;
      /**
       * In order of time. `answer` is the poll's first option and how many picked it.
       * `id` and `added_by` only on a thing added from the page; `can_remove`: the person
       * looking may take it off (whoever added it, or the linker).
       */
      items: (Omit<EventItem, "poll" | "who" | "by"> & {
        /** What to search a map for, where the group knows the place by a name of its own. */
        place_find?: string;
        answer?: { text: string; n: number; answered: number };
        added_by?: string;
        can_remove?: boolean;
      })[];
    } & Tab);

/** An amount as the page shows it: whole paise, and the words for it. */
export type Amount = { paise: number; text: string };
const amount = (paise: number): Amount => ({ paise, text: formatINR(paise) });
/** A sum that may lie between two ends: the careful end in paise, both in the words. */
const between = (paise: number, upto: number): Amount => ({ paise, text: span(paise, upto) });

/** A money block as someone in the group sees it; a guest gets only `closed`. */
export type MoneyView = {
  type: "money";
  key: string;
  heading: string;
} & Tab &
  (
    | { closed: true }
    | {
        can_set: boolean;
        /** People of the group who are not sharing it yet, to pick from. */
        names: string[];
        entries: {
          id: string;
          kind: "in" | "out" | "pay";
          what: string;
          amount: Amount;
          who: string;
          to: string;
          by: string;
          at: string;
          /** Not confirmed yet; `max` the far end when it is given as from-to; `each`: for each one who shares. */
          rough?: boolean;
          max?: Amount;
          each?: boolean;
        }[];
        /** With amounts not confirmed, each sum's words read as from-to and `rough` is set. */
        in: Amount;
        got: Amount;
        out: Amount;
        left: Amount;
        rough?: boolean;
        people: {
          name: string;
          /** Whether they share what is left, and how: by parts, or a set amount. */
          shares: boolean;
          parts: number;
          fixed: Amount | null;
          share: Amount;
          owes: Amount;
        }[];
        /** `payable`: the one to be paid has said how; the details are handed only to the one who owes (`payTo`). */
        pay: { from: string; to: string; amount: Amount; payable?: boolean }[];
        why: "" | "nobody" | "rough" | "waiting" | "even";
        /** How the person looking likes to be paid, as they wrote it; null when they wrote nothing. */
        mine?: PayDetails | null;
      }
  );

/** The blocks as someone sees them: each markable one with what people have marked. */
export function blocksView(
  blocks: PageBlock[],
  marks: MarkRow[],
  viewer: string | null,
  rights: ListRights = { canEdit: false, undo: new Map() },
  live: PageLive = NO_LIVE,
): BlockView[] {
  const on = marks.filter((m) => m.on);
  const tab = (b: PageBlock) => ("tab" in b && b.tab ? { tab: b.tab } : {});
  const places = live.places?.() ?? [];
  return blocks.map((b): BlockView => {
    if (b.type === "header")
      return {
        ...b,
        ...placeTo(places, b.place, b.place_url),
        ...(b.labels?.length ? { can_set: rights.canEdit } : {}),
        ...(timeOpen(b) ? { can_time: rights.canEdit } : {}),
        ...(b.facts?.length ? { can_fact: rights.canEdit } : {}),
      };
    if (b.type === "polls")
      return { type: "polls", ...(b.heading ? { heading: b.heading } : {}), ...tab(b), polls: live.polls };
    if (b.type === "pages")
      return {
        type: "pages",
        ...(b.heading ? { heading: b.heading } : {}),
        ...(b.next ? { next: true as const } : {}),
        ...(b.calendar ? { calendar: true as const } : {}),
        ...(b.numbers ? { numbers: true as const } : {}),
        ...(b.tips && live.tips ? { tips: live.tips() } : {}),
        ...tab(b),
        pages: live.pages?.() ?? [],
      };
    if (b.type === "media") {
      const key = blockKey(b)!;
      return {
        type: "media",
        key,
        heading: b.heading,
        ...tab(b),
        can_add: rights.canEdit,
        items: (live.media?.(key) ?? []).map((m) => ({
          id: m.id,
          kind: m.mime.startsWith("video/") ? ("video" as const) : ("photo" as const),
          name: m.file_name,
          by: m.name,
          at: m.at,
          size: m.size,
          ...(m.best ? { best: true } : {}),
          can_remove: viewer !== null && rights.canEdit && (m.who === viewer || rights.owner === true),
        })),
      };
    }
    if (b.type === "events")
      return {
        type: "events",
        key: eventsKey(b),
        heading: b.heading,
        ...tab(b),
        can_add: b.add === true && rights.canEdit,
        ...(viewer !== null && rights.canEdit ? { can_edit: true as const } : {}),
        ...(b.add === true ? { add: true as const } : {}),
        // The names offered when adding: the block's own, else the names its things already
        // have (one tap brings the last one's time, length and place). Asking in the chat who
        // comes is offered on every such block: with its own answers, or "I'm in" / "Can't make it".
        ...(b.add === true && rights.canEdit && titlesOf(b).length ? { titles: titlesOf(b) } : {}),
        ...(b.add === true && rights.canEdit ? { asks: true } : {}),
        items: b.items
          .map(({ poll, who, by, ...rest }) => {
            const p = poll ? live.poll(poll) : null;
            const first = p?.options[0];
            return {
              ...rest,
              ...placeTo(places, rest.place, rest.place_url),
              ...(first
                ? { answer: { text: first.text, n: first.people.length, answered: p!.answered } }
                : {}),
              ...(who
                ? {
                    added_by: by ?? "",
                    can_remove: viewer !== null && rights.canEdit,
                  }
                : {}),
            };
          })
          .sort((x, y) => Date.parse(x.at) - Date.parse(y.at)),
      };
    if (b.type === "list") {
      const key = blockKey(b)!;
      return {
        type: "list",
        key,
        heading: b.heading,
        ...(b.people ? { people: b.people } : {}),
        ...(b.spare_heading ? { spare_heading: b.spare_heading } : {}),
        ...tab(b),
        rows: b.rows,
        can_edit: rights.canEdit,
        undo: rights.canEdit ? (rights.undo.get(key) ?? null) : null,
        // Rows that need work, by who said so (decision "What needs work, for the next time
        // together"): a list for people (one with `people`) takes the marks.
        ...(b.people?.length
          ? {
              work: b.rows.flatMap((r) => {
                const by = on.filter((m) => m.block === WORK_SLOT + key && m.item === r.id && m.who !== "");
                return by.length
                  ? [{ id: r.id, people: by.map((m) => m.name), mine: by.some((m) => m.who === viewer) }]
                  : [];
              }),
              ...(viewer !== null && rights.canEdit ? { can_work: true } : {}),
            }
          : {}),
      };
    }
    if (b.type === "choices") {
      const key = blockKey(b)!;
      return {
        type: "choices",
        key,
        heading: b.heading,
        ...tab(b),
        multiple: b.multiple === true,
        options: b.options.map((text) => {
          const picked = on.filter((m) => m.block === key && m.item === text && m.who !== "");
          return {
            text,
            people: picked.map((m) => m.name),
            mine: viewer !== null && picked.some((m) => m.who === viewer),
          };
        }),
      };
    }
    if (b.type === "money") {
      const key = blockKey(b)!;
      const head = { type: "money" as const, key, heading: b.heading, ...tab(b) };
      // Only for the people of the group: a guest, or nobody known, sees that it is there and no more.
      if (!live.moneyOpen && (viewer === null || !rights.canEdit)) return { ...head, closed: true };
      const kept = live.money?.(key, b.people ?? []) ?? { rows: [], people: b.people ?? [] };
      const s = moneySum(kept.people, kept.rows);
      const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
      return {
        ...head,
        can_set: rights.canEdit,
        names: (live.people?.() ?? [])
          .map((p) => p.name)
          .filter((n, i, all) => !kept.people.some((p) => same(p.name, n)) && all.indexOf(n) === i),
        entries: standing(kept.rows).map((r) => ({
          id: r.id,
          kind: r.kind as "in" | "out" | "pay",
          what: r.what,
          amount: amount(r.paise),
          who: r.who,
          to: r.to,
          by: r.by_name,
          at: r.at,
          ...(r.kind !== "pay" && isRough(r) ? { rough: true } : {}),
          ...((r.max_paise ?? 0) > r.paise ? { max: amount(r.max_paise!) } : {}),
          ...(r.each ? { each: true } : {}),
        })),
        in: between(s.in_paise, s.upto.in_paise),
        got: amount(s.got_paise),
        out: between(s.out_paise, s.upto.out_paise),
        left: between(s.left_paise, s.upto.left_paise),
        ...(s.rough ? { rough: true } : {}),
        people: s.people.map((p) => ({
          name: p.name,
          shares: kept.people.some((k) => same(k.name, p.name)),
          parts: p.parts,
          fixed: p.fixed_paise == null ? null : amount(p.fixed_paise),
          share: between(p.share_paise, p.share_upto_paise),
          owes: amount(p.owes_paise),
        })),
        pay: s.pay.map((x) => ({
          from: x.from,
          to: x.to,
          amount: amount(x.paise),
          ...(kept.payable?.(x.to) ? { payable: true } : {}),
        })),
        why: s.why,
        ...(kept.mine !== undefined ? { mine: kept.mine } : {}),
      };
    }
    if (b.type === "own") {
      const key = blockKey(b)!;
      const rows = live.own?.(key) ?? [];
      const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
      const people = [
        // Written with the page for someone: until a part of that name is written on the page.
        ...(b.people ?? [])
          .filter((p) => !rows.some((r) => same(r.name, p.name)))
          .map((p) => ({
            key: ownKey(p.name),
            name: p.name,
            role: p.role ?? "",
            items: p.items,
            mine: false,
          })),
        // A part with no lines only says that what the page was written with was taken off.
        ...rows
          .filter((r) => r.items.length)
          .map((r) => ({
            key: r.who,
            name: r.name,
            role: r.role,
            items: r.items,
            mine: viewer !== null && r.who === viewer,
          })),
      ];
      const names =
        rights.canEdit && live.people
          ? live
              .people()
              .map((p) => p.name)
              .filter((n, i, all) => !people.some((p) => same(p.name, n)) && all.indexOf(n) === i)
          : [];
      return {
        type: "own",
        key,
        heading: b.heading,
        add: b.add ?? "Add mine",
        ...(b.role_hint ? { role_hint: b.role_hint } : {}),
        ...(b.pdf ? { pdf: true } : {}),
        ...(b.count ? { count: true } : {}),
        ...tab(b),
        can_add: rights.canEdit,
        ...(names.length ? { names } : {}),
        people,
      };
    }
    if (b.type === "checklist") {
      const key = blockKey(b)!;
      const set = live.todo?.(key) ?? [];
      const more = live.added?.(key) ?? [];
      return {
        type: "checklist",
        key,
        heading: b.heading,
        ...tab(b),
        can_remind: rights.canEdit,
        can_add: b.add === true && rights.canEdit,
        ...(b.add === true ? { add: true as const } : {}),
        ...(b.add === true && rights.canEdit && live.people ? { people: live.people() } : {}),
        items: b.items.map((text) => {
          const tick = on.find((m) => m.block === key && m.item === text && m.who === "");
          const reminders = set
            .filter((r) => r.item === text)
            .map((r) => r.at)
            .sort((x, y) => Date.parse(x) - Date.parse(y));
          const added = more.find((r) => r.text === text);
          return {
            text,
            done: !!tick,
            by: tick ? tick.name : null,
            at: tick?.at ?? null,
            reminders,
            ...(added
              ? {
                  ...(added.who ? { added_by: added.name } : {}),
                  can_remove: viewer !== null && rights.canEdit,
                  ...(added.for_name
                    ? {
                        for: added.for_name,
                        ...(rights.canEdit ? { for_id: added.for_id! } : {}),
                        for_me: viewer !== null && added.for_id === viewer,
                      }
                    : {}),
                  ...(added.due ? { due: added.due } : {}),
                }
              : {}),
          };
        }),
      };
    }
    if (b.type === "lines")
      return {
        ...b,
        ...(viewer !== null && rights.canEdit
          ? { can_edit: true as const, n: blocks.filter((o) => o.type === "lines").indexOf(b) }
          : {}),
      };
    return b;
  });
}

/**
 * A place the group knows by a name of its own (decision "Places the group knows"): the names
 * people write it by, what it is really called, and where it is (words, or a link to a map).
 */
export type PlaceRow = { id: string; names: string[]; name: string; address: string; url: string };
export const PLACES_MAX = 200;
export const PLACE_NAMES_MAX = 6;
/**
 * The place the group knows by exactly these words, ignoring case and spare spaces, never a
 * near match: the one that goes by that name, or else the one that is called so, when only
 * one is (two places may be called the same; neither is guessed).
 */
export function placeOf(places: PlaceRow[], words: string | undefined): PlaceRow | null {
  const w = (words ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!w) return null;
  const by = places.find((p) => p.names.some((n) => n.toLowerCase() === w));
  if (by) return by;
  const called = places.filter((p) => p.name.toLowerCase() === w);
  return called.length === 1 ? called[0]! : null;
}
/** Where a tap on a place written in those words goes: its own link, or what to search a map for. */
export function placeTo(
  places: PlaceRow[],
  words: string | undefined,
  url: string | undefined,
): { place_url?: string; place_find?: string } {
  if (url) return {};
  const p = placeOf(places, words);
  if (!p) return {};
  const find = [p.name, p.address].filter(Boolean).join(", ");
  return { ...(p.url ? { place_url: p.url } : {}), ...(find ? { place_find: find } : {}) };
}

/** What a sheet of a view's plain lines is asked for under: this, then the view's name ("" for the first view). */
export const LINES_SHEET = "#lines:";

/**
 * The view each block of a page is in, as the page app shows them (decision "Tiles for a way
 * in"; `viewsOf` in page-html.ts is the same rule): on a page with any tab, a block's tab,
 * else its heading, else the view of the block before it. Null for the top, "#top" for a
 * button with neither, "" for the first view (a `pages` block; every block of a page with no tab).
 */
export function blockViews(
  blocks: readonly { type: string; tab?: string; heading?: string }[],
): (string | null)[] {
  const whole = blocks.some((b) => !!b.tab);
  let last = "";
  return blocks.map((b) => {
    if (b.type === "header") return null;
    if (!whole || (b.type === "pages" && !b.tab)) return "";
    if (b.type === "button" && !b.tab && !b.heading) return "#top";
    last = b.tab || b.heading || last || "More";
    return last;
  });
}

/** A page's words as plain sections: what the bot's own answers are handed (replies.ts). */
export function plainSections(
  body: PageBody,
  marks: MarkRow[] = [],
  /** Every row there is, with its notes and links (a page opened in full). */
  full = false,
  /** The places the group knows: a place written by a name of the group's is said in full. */
  places: PlaceRow[] = [],
  /** What people wrote for themselves on the page, by block: without it only what the page was written with. */
  own?: (block: string) => OwnRow[],
  /** The money entries of the page, by block: without it only that the block is there. */
  money?: PageLive["money"],
): PageBody["sections"] {
  const out = [...body.sections];
  const where = (words: string | undefined) => {
    const p = placeOf(places, words);
    const full = p ? [p.name, p.address].filter(Boolean).join(", ") : "";
    return words && full && full.toLowerCase() !== words.toLowerCase() ? `${words} (${full})` : words;
  };
  for (const b of blocksView(
    body.blocks ?? [],
    marks,
    null,
    undefined,
    own ? { ...NO_LIVE, own } : NO_LIVE,
  )) {
    // What people answered in the chat is handed to the bot apart (`ReplyContext.answered`).
    if (b.type === "polls") continue;
    if (b.type === "money") {
      const raw = (body.blocks ?? []).find((x) => x.type === "money" && blockKey(x) === b.key);
      const seeds = raw?.type === "money" ? (raw.people ?? []) : [];
      const kept = money?.(b.key, seeds) ?? { rows: [], people: seeds };
      out.push({ heading: b.heading, items: moneyWords(b.heading, kept.people, kept.rows) });
      continue;
    }
    // The other pages are handed to the bot themselves; here only that this page lists them.
    if (b.type === "pages") {
      out.push({
        ...(b.heading ? { heading: b.heading } : {}),
        items: ["The group's other pages are listed here, the coming ones first"],
      });
      continue;
    }
    // Nothing of a photo or video is words to hand on; only that the page has a place for them.
    if (b.type === "media") {
      out.push({ heading: b.heading, items: ["Photos and videos are added and looked at on the page"] });
      continue;
    }
    if (b.type === "events") {
      out.push({
        heading: b.heading,
        items: b.items.map((i) =>
          [i.title, i.at, endClock(i.at, i.minutes) && `until ${endClock(i.at, i.minutes)}`, where(i.place)]
            .filter(Boolean)
            .join(" · "),
        ),
      });
      continue;
    }
    if (b.type === "own") {
      out.push({
        heading: b.heading,
        items: b.people.length
          ? b.people.map((p) => `${p.name}${p.role ? ` (${p.role})` : ""}: ${p.items.join("; ")}`)
          : ["Nobody has written theirs yet"],
      });
      if (b.count && b.people.length)
        out.push({
          items: [
            `"${b.heading}" is counted, one to a line (a line ending "+2" is that one and two more with them): ${b.people.reduce((n, p) => n + headsOf(p.items), 0)} in all (${b.people.map((p) => `${p.name} ${headsOf(p.items)}`).join(", ")})`,
          ],
        });
      out.push({
        items: [
          `In "${b.heading}" each person has their own lines; theirs, or anyone else's they name, can be set for them when they ask`,
        ],
      });
      continue;
    }
    if (b.type === "lines") out.push(b.heading ? { heading: b.heading, items: b.items } : { items: b.items });
    else if (b.type === "header") {
      const items = [
        b.subtitle,
        b.label,
        b.labels?.length ? `Its label can be changed to: ${b.labels.join(", ")}` : null,
        b.at ? `When: ${b.at}${b.tbc ? " (the time of day is a guess, to be confirmed)" : ""}` : null,
        timeOpen(b) ? "Its time of day can be changed" : null,
        b.place ? `Where: ${where(b.place)}` : null,
        ...(b.facts ?? []).map(
          (f) =>
            `${f.label}: ${f.text} (its words can be changed${f.usual && f.usual !== f.text ? `; usually ${f.usual}` : ""})`,
        ),
      ].filter((x): x is string => !!x);
      if (items.length) out.push({ items });
    } else if (b.type === "choices")
      out.push({
        heading: b.heading,
        items: b.options.map((o) => `${o.text}: ${o.people.length ? o.people.join(", ") : "nobody yet"}`),
      });
    else if (b.type === "checklist")
      out.push({
        heading: b.heading,
        items: b.items.map((i) => `${i.text}: ${i.done ? `done (${i.by ?? ""})` : "not yet"}`),
      });
    else if (b.type === "list") {
      let n = 0;
      out.push({
        heading: b.heading,
        items: b.rows.slice(0, full ? b.rows.length : 60).map((r) =>
          "divider" in r
            ? `(${r.divider})`
            : [
                `${r.spare ? "spare" : ++n}. ${r.title}`,
                ...(full ? [r.sub] : []),
                r.tag,
                ...(full ? [r.tag_mark] : []),
                ...(r.people ?? []).map((p) => `${p.role}: ${p.name}`),
                ...(r.parts ?? []).map((p) =>
                  full
                    ? [
                        p.title,
                        p.sub,
                        p.tag,
                        p.note,
                        p.steps?.length ? `steps: ${stepWords(p.steps)}` : "",
                        p.url,
                        ...(p.links ?? []).map((l) => `${l.text}: ${l.url}`),
                      ]
                        .filter(Boolean)
                        .join(", ")
                    : p.title,
                ),
                ...(full && r.note ? [`note: ${r.note}`] : []),
                ...(b.work?.find((w) => w.id === r.id)
                  ? [`needs work (${b.work.find((w) => w.id === r.id)!.people.join(", ")})`]
                  : []),
                ...(full && r.steps?.length ? [`steps: ${stepWords(r.steps)}`] : []),
                ...(full ? (r.links ?? []).map((l) => `${l.text}: ${l.url}`) : []),
              ]
                .filter(Boolean)
                .join(" · ")
                .slice(0, full ? 2000 : 300),
        ),
      });
    }
  }
  return out;
}
