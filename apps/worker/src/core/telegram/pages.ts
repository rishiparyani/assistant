// What a page in a Telegram group is made of (decision "Pages from blocks"): a title and a
// short list of blocks, each one of a few kinds the page itself knows how to draw well. The
// assistant writes the list; the page draws it. Two kinds take taps from the people in the
// group (a pick among options, a list to tick off); what they tapped is kept beside the page
// and merged in here when it is shown. All of it is words and marks: data, never markup.

export type PageBlock =
  /** A heading and plain lines. */
  | { type: "lines"; heading?: string; items: string[] }
  /** The top of the page: a line under the title, a moment counted down to, a place, a picture. */
  | { type: "header"; subtitle?: string; at?: string; place?: string; image_url?: string }
  /** A button that opens a link (a map, a document). */
  | { type: "button"; text: string; url: string }
  /** Options people pick from (one each, or several with `multiple`), with who picked what. */
  | { type: "choices"; id?: string; heading: string; options: string[]; multiple?: boolean }
  /** Things to tick off; anyone in the group ticks, and it shows who did. */
  | { type: "checklist"; id?: string; heading: string; items: string[] };

/** What a page says. `sections` is the first shape pages had (plain lines); `blocks` the richer one. */
export interface PageBody {
  sections: { heading?: string; items: string[] }[];
  blocks?: PageBlock[];
}

export const BLOCKS_MAX = 30;

/** One mark as kept: `who` is a person for a pick, and "" for a tick (a tick is the group's). */
export type MarkRow = {
  block: string;
  item: string;
  who: string;
  name: string;
  on: number;
};

/** The name a block's marks are kept under: its `id`, or its heading. */
export const blockKey = (b: PageBlock): string | null =>
  b.type === "choices" || b.type === "checklist" ? (b.id ?? b.heading) : null;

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
      const items = blockItems(b);
      if (new Set(items).size !== items.length) return `"${key}" lists the same thing twice`;
    }
    if (b.type === "header" && b.at && Number.isNaN(Date.parse(b.at)))
      return "`at` must be a date and time like 2030-01-31T19:00:00+05:30";
  }
  return null;
}

export type BlockView =
  | Exclude<PageBlock, { type: "choices" } | { type: "checklist" }>
  | {
      type: "choices";
      key: string;
      heading: string;
      multiple: boolean;
      options: { text: string; people: string[]; mine: boolean }[];
    }
  | {
      type: "checklist";
      key: string;
      heading: string;
      items: { text: string; done: boolean; by: string | null }[];
    };

/** The blocks as someone sees them: each markable one with what people have marked. */
export function blocksView(blocks: PageBlock[], marks: MarkRow[], viewer: string | null): BlockView[] {
  const on = marks.filter((m) => m.on);
  return blocks.map((b): BlockView => {
    if (b.type === "choices") {
      const key = blockKey(b)!;
      return {
        type: "choices",
        key,
        heading: b.heading,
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
    if (b.type === "checklist") {
      const key = blockKey(b)!;
      return {
        type: "checklist",
        key,
        heading: b.heading,
        items: b.items.map((text) => {
          const tick = on.find((m) => m.block === key && m.item === text && m.who === "");
          return { text, done: !!tick, by: tick ? tick.name : null };
        }),
      };
    }
    return b;
  });
}

/** A page's words as plain sections: what the bot's own answers are handed (replies.ts). */
export function plainSections(body: PageBody, marks: MarkRow[] = []): PageBody["sections"] {
  const out = [...body.sections];
  for (const b of blocksView(body.blocks ?? [], marks, null)) {
    if (b.type === "lines") out.push(b.heading ? { heading: b.heading, items: b.items } : { items: b.items });
    else if (b.type === "header") {
      const items = [b.subtitle, b.at ? `When: ${b.at}` : null, b.place ? `Where: ${b.place}` : null].filter(
        (x): x is string => !!x,
      );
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
  }
  return out;
}
