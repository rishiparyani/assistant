// A page's numbered list, or the plain lines of one of its views, as a sheet to print (decision "A page that is an app"): one
// line per row with its number, title and tag; a row made of parts is one line with its tags,
// and its parts in small print under it. Written by hand as a plain PDF with the three type
// faces every reader has, so nothing is added to the app for it. Those faces have only the
// Western European letters: other signs are written plainly ("b" for a flat) or left out.

import type { ListBlock } from "./pages.ts";

/** The file: a catalogue, the pages, the three faces, then each page and what is drawn on it. */
function file(pages: string[]): Uint8Array {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ");
  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  for (const face of ["Helvetica", "Helvetica-Bold", "Courier-Bold"])
    objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /${face} /Encoding /WinAnsiEncoding >>`);
  for (const [i, body] of pages.entries()) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${7 + i * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  }
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const at: number[] = [];
  objects.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const a of at) out += `${String(a).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character is one byte (the faces' own numbering), so places counted in characters are places in the file.
  // Every character is one byte (the faces' own numbering), so places counted in characters are places in the file.
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 0xff);
}

const W = 595.28;
const H = 841.89;
const L = 48;
const R = W - 48;
const TOP = 46;
const BOTTOM = 34;
const HEAD = 46;

/** What the sheet's faces can show. */
const plain = (s: string) =>
  s
    .replace(/♭/g, "b")
    .replace(/♯/g, "#")
    .replace(/[−–—]/g, "-")
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/·/g, "\xb7")
    .replace(/[^\x20-\x7e\xa1-\xff]/g, "")
    .trim();

/** Roughly how wide words are (in parts of the type size): the sheet only needs it to cut a long title short. */
const wide = (s: string, size: number, bold: boolean) => s.length * size * (bold ? 0.56 : 0.5);
const cut = (s: string, size: number, bold: boolean, room: number) => {
  if (wide(s, size, bold) <= room) return s;
  let out = s;
  while (out.length > 3 && wide(out + "...", size, bold) > room) out = out.slice(0, -1);
  return out.trimEnd() + "...";
};
const lit = (s: string) => `(${s.replace(/[\\()]/g, (c) => "\\" + c)})`;
const n = (x: number) => x.toFixed(2);

type Line = ListBlock["rows"][number] | { head: string };

export function listPdf(
  title: string,
  under: string,
  block: Pick<ListBlock, "rows" | "spare_heading">,
): Uint8Array {
  const isPause = (r: Line): r is { id: string; divider: string } => "divider" in r;
  const real = block.rows.filter((r) => !isPause(r));
  const main = block.rows.filter((r) => isPause(r) || !("spare" in r && r.spare));
  const spare = real.filter((r) => "spare" in r && r.spare);
  const spareName = block.spare_heading ?? "Spare";
  const order: Line[] = [...main, ...(spare.length ? [{ head: spareName }] : []), ...spare];
  const parts = (r: Line) => ("parts" in r && r.parts?.length ? r.parts : null);
  const tall = (r: Line, rh: number) =>
    "head" in r ? rh + 8 : isPause(r) ? rh + 4 : parts(r) ? rh * 1.62 : rh;
  // The largest rows that fit everything on one page; else smaller ones over several.
  let rh = 14;
  let one = false;
  for (let t = 16; t >= 11; t -= 0.5)
    if (TOP + HEAD + order.reduce((a, r) => a + tall(r, t), 0) <= H - BOTTOM) {
      rh = t;
      one = true;
      break;
    }
  const fs = rh * 0.72;
  const small = rh * 0.5;

  const pages: string[] = [];
  let out: string[] = [];
  const text = (font: 1 | 2 | 3, size: number, grey: number, x: number, y: number, s: string) =>
    out.push(`BT /F${font} ${n(size)} Tf ${n(grey)} g ${n(x)} ${n(H - y)} Td ${lit(s)} Tj ET`);
  const rule = (y: number, width: number, grey: number) =>
    out.push(`${n(grey)} G ${n(width)} w ${n(L)} ${n(H - y)} m ${n(R)} ${n(H - y)} l S`);
  // Courier's letters are all 0.6 of the size wide, so what is set in it can be put flush right or in the middle.
  const mono = (s: string, size: number) => s.length * size * 0.6;

  let y = TOP;
  text(2, 18, 0.08, L, y + 14, cut(plain(title), 18, true, R - L));
  if (under) text(1, 9, 0.4, L, y + 28, cut(plain(under), 9, false, R - L));
  y += HEAD - 8;
  rule(y, 1.2, 0.08);
  y += 8;
  let num = 0;
  let sp = 0;
  for (const r of order) {
    const h = tall(r, rh);
    if (!one && y + h > H - BOTTOM) {
      pages.push(out.join("\n"));
      out = [];
      y = TOP;
    }
    const base = y + rh * 0.72;
    if ("head" in r) {
      text(2, small + 1.5, 0.43, L, y + h - 5, plain(r.head).toUpperCase());
      rule(y + h - 1, 0.8, 0.08);
      y += h;
      continue;
    }
    if (isPause(r)) {
      out.push(`0.08 g ${n(L)} ${n(H - (y + 2 + rh))} ${n(R - L)} ${n(rh)} re f`);
      const word = cut(plain(r.divider).toUpperCase(), fs - 1.5, true, R - L - 20);
      text(3, fs - 1.5, 1, W / 2 - mono(word, fs - 1.5) / 2, y + 2 + rh * 0.7, word);
      y += h;
      continue;
    }
    const ps = parts(r);
    const tag = plain(ps ? ps.map((p) => p.tag || "-").join(" \xb7 ") : r.tag || "-").slice(0, 40);
    const tagW = mono(tag, fs);
    text(3, fs, 0.08, R - tagW, base, tag);
    const mark = r.spare ? `${spareName.charAt(0).toUpperCase()}${++sp}` : String(++num);
    text(2, fs - 1, 0.5, L + 16 - wide(mark, fs - 1, true), base, plain(mark));
    text(2, fs, 0.08, L + 26, base, cut(plain(r.title), fs, true, R - tagW - 14 - (L + 26)));
    if (ps)
      text(
        1,
        small + 1,
        0.43,
        L + 26,
        base + rh * 0.6,
        cut(plain(ps.map((p) => p.title).join("  \xb7  ")), small + 1, false, R - (L + 26)),
      );
    y += h;
    rule(y, 0.5, 0.87);
  }
  pages.push(out.join("\n"));

  return file(pages);
}

// How wide Helvetica's letters are, in thousandths of the type size, from the space to "~":
// what lines are broken by, so none runs off the sheet. Other letters count as a middling one.
const WIDE =
  "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584"
    .split(" ")
    .map(Number);
const span = (s: string, size: number, bold: boolean) => {
  let w = 0;
  for (const c of s) w += WIDE[c.charCodeAt(0) - 32] ?? 556;
  return (w / 1000) * size * (bold ? 1.07 : 1);
};
/** Words broken into lines no wider than the room; a word longer than a line is cut where it must be. */
const wrap = (s: string, size: number, bold: boolean, room: number) => {
  const out: string[] = [];
  let line = "";
  for (let word of s.split(/\s+/).filter(Boolean)) {
    while (span(word, size, bold) > room) {
      let k = word.length - 1;
      while (k > 1 && span(word.slice(0, k), size, bold) > room) k--;
      if (line) out.push(line);
      out.push(word.slice(0, k));
      line = "";
      word = word.slice(k);
    }
    const next = line ? `${line} ${word}` : word;
    if (span(next, size, bold) <= room) line = next;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out;
};

/**
 * Plain lines under their headings as a sheet: every word of them, broken over lines and
 * pages as it needs. A line written "Name: the rest" has its name in bold.
 */
export function linesPdf(
  title: string,
  under: string,
  sections: { heading?: string; items: string[] }[],
): Uint8Array {
  const pages: string[] = [];
  let out: string[] = [];
  const text = (font: 1 | 2, size: number, grey: number, x: number, y: number, s: string) =>
    out.push(`BT /F${font} ${n(size)} Tf ${n(grey)} g ${n(x)} ${n(H - y)} Td ${lit(s)} Tj ET`);
  const rule = (y: number, width: number, grey: number) =>
    out.push(`${n(grey)} G ${n(width)} w ${n(L)} ${n(H - y)} m ${n(R)} ${n(H - y)} l S`);
  let y = TOP;
  const room = (h: number) => {
    if (y + h <= H - BOTTOM) return;
    pages.push(out.join("\n"));
    out = [];
    y = TOP;
  };
  for (const [i, l] of wrap(plain(title), 18, true, R - L)
    .slice(0, 3)
    .entries()) {
    text(2, 18, 0.08, L, y + 14, l);
    if (i < 2) y += 22;
  }
  if (under) {
    text(1, 9, 0.4, L, y + 6, cut(plain(under), 9, false, R - L));
    y += 12;
  }
  y += 6;
  rule(y, 1.2, 0.08);
  y += 10;
  const size = 11;
  const lead = 15.5;
  for (const s of sections) {
    const heading = plain(s.heading ?? "");
    if (heading) {
      // A heading is never left alone at the foot of a page.
      room(26 + lead * 2);
      y += 8;
      text(2, 9.5, 0.43, L, y + 9, cut(heading.toUpperCase(), 9.5, true, R - L));
      y += 14;
      rule(y, 0.8, 0.08);
      y += 6;
    }
    for (const item of s.items) {
      const words = plain(item);
      if (!words) continue;
      // "Name: the rest", with a short name: the name is set in bold.
      const m = /^([^:]{1,20}):\s+(.+)$/.exec(words);
      const name = m ? `${m[1]}:` : "";
      const indent = name ? span(`${name} `, size, true) : 0;
      const rows = wrap(m ? m[2]! : words, size, false, R - L - indent);
      for (const [k, row] of rows.entries()) {
        room(lead);
        if (k === 0 && name) text(2, size, 0.08, L, y + 11, name);
        text(1, size, 0.08, L + indent, y + 11, row);
        y += lead;
      }
      y += 2.5;
      out.push(`0.87 G 0.5 w ${n(L)} ${n(H - y)} m ${n(R)} ${n(H - y)} l S`);
      y += 3;
    }
    y += 6;
  }
  pages.push(out.join("\n"));
  return file(pages);
}
