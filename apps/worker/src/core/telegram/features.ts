// What people can do on a group's pages, said once (decision "One list of what the pages can
// do"): "/help" in the group, the how-to answers and the tips an assistant posts all read this
// list, so none of them falls behind the others. Each thing is told only where a page of the
// group has the part it is about.
import type { PageBlock } from "./pages.ts";

export interface Feature {
  id: string;
  /** A few words naming it. */
  name: string;
  /** How it is done, in a sentence or two a person can follow with the page open. */
  how: string;
  /** Whether this part of a page offers it. */
  on: (b: PageBlock) => boolean;
}

export const FEATURES: Feature[] = [
  {
    id: "place",
    name: "Find the place",
    how: "Tap the place under the page's title: it opens on a map.",
    on: (b) => b.type === "header" && !!b.place,
  },
  {
    id: "label",
    name: "Change where things stand",
    how: "Tap the small badge at the top of the page and pick what it should say. Everyone sees it.",
    on: (b) => b.type === "header" && (b.labels?.length ?? 0) > 1,
  },
  {
    id: "time",
    name: "Set the time",
    how: 'Tap the time at the top of the page (it says "to be confirmed" until someone does) and pick it. The countdown follows.',
    on: (b) => b.type === "header" && (!!b.tbc || !!b.time_open),
  },
  {
    id: "fact",
    name: "Change a short note at the top",
    how: "Tap one of the badges under the date and write what it should read.",
    on: (b) => b.type === "header" && (b.facts?.length ?? 0) > 0,
  },
  {
    id: "answer",
    name: "Answer what is asked",
    how: "Open the page and tap your answer. Tap another to change it; the page shows who has not answered yet.",
    on: (b) => b.type === "polls",
  },
  {
    id: "pick",
    name: "Pick an option",
    how: "Tap the option you want on the page. It shows who picked what, and you can change yours.",
    on: (b) => b.type === "choices",
  },
  {
    id: "todo",
    name: "Tick things off",
    how: "Tap a thing on the list when it is done; it shows who ticked it.",
    on: (b) => b.type === "checklist",
  },
  {
    id: "todo_add",
    name: "Add a thing to do",
    how: "Tap Add under the list, write it, and say who it is for and by when if you like. Tap a thing to change it.",
    on: (b) => b.type === "checklist" && !!b.add,
  },
  {
    id: "list",
    name: "Change a list's order",
    how: "Open the list, then hold a row by its handle and drag it. Compact view fits more rows on the screen, which makes moving them easier. Tap a row to change or remove it.",
    on: (b) => b.type === "list",
  },
  {
    id: "dates",
    name: "See what is coming",
    how: "The dated things are in order of time, the next one counted down. Tap a place to open it on a map.",
    on: (b) => b.type === "events",
  },
  {
    id: "dates_add",
    name: "Add a date",
    how: "Tap Add under the dated things, pick what it is, the day and the time. The chat is asked who is coming unless you turn that off.",
    on: (b) => b.type === "events" && !!b.add,
  },
  {
    id: "media",
    name: "Add photos and videos",
    how: "Tap Add in the photos part of the page and choose them from your phone. Everyone in the group can look through them there.",
    on: (b) => b.type === "media",
  },
  {
    id: "own",
    name: "Write your own part",
    how: "In that part of the page, tap Add to write what is yours, or tap your lines to change them. You can write someone else's for them too.",
    on: (b) => b.type === "own",
  },
  {
    id: "money",
    name: "Keep track of shared money",
    how: "Add what was spent and who paid, and what is coming in. The page works out each one's share and who should send what to whom. Mark an amount Not confirmed yet while it is a guess.",
    on: (b) => b.type === "money",
  },
  {
    id: "pay",
    name: "Pay someone from the page",
    how: 'Tap "Add how to pay me" once to save your UPI id or bank details. Whoever owes you then gets a Pay button, and taps Sent when it is done.',
    on: (b) => b.type === "money",
  },
  {
    id: "pages",
    name: "Move between pages",
    how: "Tap the group's name at the top of any page to see all its pages, the coming ones first.",
    on: (b) => b.type === "pages",
  },
  {
    id: "calendar",
    name: "Look through the month",
    how: "On the page that lists the others, tap a marked day to see what is on it, and tap that to open its page.",
    on: (b) => b.type === "pages" && !!b.calendar,
  },
];

/** Where a thing's how-to picture is served (made by apps/e2e/pictures, shipped with the site). */
export const featurePicture = (base: string, id: string) => `${base}/tips/${id}.jpg`;

/** The words that go with a thing's picture: its name, then how it is done. */
export const featureWords = (f: { name: string; how: string }) => `${f.name}\n\n${f.how}`;

export interface FeatureSeen {
  id: string;
  name: string;
  how: string;
  /** The pages that have it, newest first, and the view of each where it is (0 and no name: the first one). */
  pages: { id: string; title: string; tab: number; view: string }[];
}

/**
 * The things the group's pages offer as they stand: each with the pages that have the part,
 * and which of a page's views it is on (its place among the page's views, 1 up; 0 for the first view).
 */
/**
 * The view each of a page's parts is on, as the page itself sorts them (`viewsOf` in
 * page-html.ts, kept in step with this): a page with no view named has none; on one that has,
 * a part with no view named makes one by its heading, and one with no heading goes with the
 * part before it. "" for what stays on the first view.
 */
export function viewsOf(blocks: PageBlock[]): string[] {
  const tabOf = (b: PageBlock) => ("tab" in b && b.tab ? b.tab : "");
  if (!blocks.some(tabOf)) return blocks.map(() => "");
  let last = "";
  return blocks.map((b) => {
    if (b.type === "header") return "";
    if (b.type === "pages" && !tabOf(b)) return "";
    if (b.type === "button" && !tabOf(b)) return "";
    last = tabOf(b) || ("heading" in b && b.heading ? b.heading : "") || last || "More";
    return last;
  });
}

export function featuresOf(pages: { id: string; title: string; blocks: PageBlock[] }[]): FeatureSeen[] {
  return FEATURES.map((f) => ({
    id: f.id,
    name: f.name,
    how: f.how,
    pages: pages.flatMap((p) => {
      const views = viewsOf(p.blocks);
      const names = [...new Set(views.filter((v) => v))];
      const at = p.blocks.findIndex(f.on);
      const t = at < 0 ? "" : views[at]!;
      return at < 0 ? [] : [{ id: p.id, title: p.title, tab: t ? names.indexOf(t) + 1 : 0, view: t }];
    }),
  })).filter((f) => f.pages.length);
}

/** A thing the pages can do as the group's home page tells it: its picture, and a page to try it on. */
export interface Tip {
  id: string;
  name: string;
  how: string;
  /** Where its picture is, on the site the page is served from. */
  picture: string;
  /** A page that has it, and the view of that page it is on ("" for the first). */
  page: string;
  view: string;
}

/** What is about money: never told to a group's guests, who never see any. */
const MONEY_FEATURES = new Set(["money", "pay"]);

export const tipsOf = (seen: FeatureSeen[], guest: boolean): Tip[] =>
  seen
    .filter((f) => !guest || !MONEY_FEATURES.has(f.id))
    .map((f) => ({
      id: f.id,
      name: f.name,
      how: f.how,
      picture: featurePicture("", f.id),
      page: f.pages[0]!.id,
      view: f.pages[0]!.view,
    }));
