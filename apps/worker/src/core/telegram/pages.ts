// What a page in a Telegram group is made of (decision "Pages from blocks"): a title and a
// short list of blocks, each one of a few kinds the page itself knows how to draw well. The
// assistant writes the list; the page draws it. Two kinds take taps from the people in the
// group (a pick among options, a list to tick off); what they tapped is kept beside the page
// and merged in here when it is shown. A third, the numbered list, can be changed from the page
// by the people given that right for it. All of it is words and marks: data, never markup.

import { z } from "zod";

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
  | { type: "checklist"; id?: string; heading: string; items: string[] }
  /** A numbered list in a set order, which people with the right may change from the page. */
  | ListBlock;

const Short = z.string().trim().max(120);
const Https = z
  .string()
  .trim()
  .max(500)
  .regex(/^https:\/\/[^\s]+$/, "Must be an https:// address");
const RowId = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, "A row's id is letters, digits, - and _");

/**
 * A row of a numbered list: a title with a small line under it, a boxed `tag` at the right
 * (and a word beside the box), who does what on it, a note, links, and the `parts` it is made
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
            url: Https.optional(),
          }),
        )
        .max(12)
        .optional(),
      spare: z.boolean().optional(),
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
  rows: z.array(ListRowSchema).max(ROWS_MAX),
});
export type ListBlock = z.infer<typeof ListBlockSchema>;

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

/** The name a block's marks (or a list's changes) are kept under: its `id`, or its heading. */
export const blockKey = (b: PageBlock): string | null =>
  b.type === "choices" || b.type === "checklist" || b.type === "list" ? (b.id ?? b.heading) : null;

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
  }
  return null;
}

/** What the viewer may do with the page's lists, and the change that Undo would take back. */
export interface ListRights {
  canEdit: boolean;
  undo: Map<string, { by: string; kind: string }>;
}

export type BlockView =
  | Exclude<PageBlock, { type: "choices" } | { type: "checklist" } | { type: "list" }>
  | (Omit<ListBlock, "id"> & { key: string; can_edit: boolean; undo: { by: string; kind: string } | null })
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
export function blocksView(
  blocks: PageBlock[],
  marks: MarkRow[],
  viewer: string | null,
  rights: ListRights = { canEdit: false, undo: new Map() },
): BlockView[] {
  const on = marks.filter((m) => m.on);
  return blocks.map((b): BlockView => {
    if (b.type === "list") {
      const key = blockKey(b)!;
      return {
        type: "list",
        key,
        heading: b.heading,
        ...(b.people ? { people: b.people } : {}),
        rows: b.rows,
        can_edit: rights.canEdit,
        undo: rights.canEdit ? (rights.undo.get(key) ?? null) : null,
      };
    }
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
    else if (b.type === "list") {
      let n = 0;
      out.push({
        heading: b.heading,
        items: b.rows
          .slice(0, 60)
          .map((r) =>
            "divider" in r
              ? `(${r.divider})`
              : [
                  `${r.spare ? "spare" : ++n}. ${r.title}`,
                  r.tag,
                  ...(r.people ?? []).map((p) => `${p.role}: ${p.name}`),
                  ...(r.parts ?? []).map((p) => p.title),
                ]
                  .filter(Boolean)
                  .join(" · ")
                  .slice(0, 300),
          ),
      });
    }
  }
  return out;
}
