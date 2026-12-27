// How a page draws a numbered list block (pages.ts, decision "Pages from blocks"): rows in a
// set order with a boxed tag at the right, who does what, parts, pauses and spare rows; chips
// to see one person's rows; a compact view and a large full-screen one that keeps the screen
// awake. People with the right change it here: drag to reorder, tap the tag, a small form to
// add, change or remove a row, and Undo. Every word is set as text, never as markup.

export const LIST_STYLE = String.raw`
.list { background: none; box-shadow: none; padding: 4px 2px 0; border-radius: 0; }
.listtop, .bigtop { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 0 0 12px; }
.listtop .name, .bigtop .name { min-width: 0; }
.list h2 { margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.03em; }
.count { margin: 2px 0 0; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
.saving { font-weight: 600; } .saving.ok { color: var(--good); }
.tools { flex: 0 0 auto; display: flex; gap: 6px; }
.chips, .adds, .btns { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.chips { margin: 0 0 12px; }
.adds { margin: 12px 0 0; }
.chip { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 44px; padding: 0 16px; border-radius: 22px; background: var(--card); box-shadow: var(--shadow); font-size: 14px; font-weight: 600; white-space: nowrap; }
.chip .ic { width: 18px; height: 18px; }
/* A tap anywhere on a chip is a tap on the chip. */
.chip > * { pointer-events: none; }
.chip.sq { width: 44px; padding: 0; border-radius: 15px; }
.chip.glow { background: var(--lit); color: var(--onlit); }
.chip[aria-pressed="true"] { background: var(--fg); color: var(--bg); }
.chip.main { background: var(--fg); color: var(--bg); }
.chip.who i { font-style: normal; font-weight: 500; font-size: 12px; opacity: 0.6; }
.dot2 { flex: 0 0 8px; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.chip[aria-pressed="true"] .dot2 { color: inherit; }
.hint { margin: -4px 2px 12px; font-size: 13px; color: var(--muted); }
ol.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.row { display: grid; grid-template-columns: auto 2.2ch minmax(0, 1fr) auto; gap: 2px 10px; align-items: center; padding: 12px 14px 12px 6px; border-radius: 22px; background: var(--card); box-shadow: var(--shadow); }
.row.drag { position: relative; z-index: 5; box-shadow: 0 14px 34px rgba(0, 0, 0, 0.28); }
/* Small things to tap (the handle, a link, a tag in the compact view) look their size and take 44 px: the ::after is the part that is tapped. */
.grip, .lnk, button.tag { position: relative; }
.grip::after, .lnk::after, .compact button.tag::after { content: ""; position: absolute; left: 50%; top: 50%; width: max(100%, 44px); height: max(100%, 44px); transform: translate(-50%, -50%); }
.grip { width: 28px; height: 44px; display: grid; place-items: center; border: 0; background: none; color: var(--muted); opacity: 0.55; font-size: 18px; line-height: 1; touch-action: none; cursor: grab; }
.grip .ic { width: 18px; height: 18px; stroke-width: 3; }
.gap { width: 8px; }
.num { white-space: nowrap; text-align: center; font-family: var(--display); font-weight: 800; font-size: 20px; letter-spacing: -0.02em; color: var(--muted); opacity: 0.7; font-variant-numeric: tabular-nums; }
.what { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.t { font-weight: 600; font-size: 17px; line-height: 1.22; letter-spacing: -0.01em; }
.s { font-size: 13px; color: var(--muted); }
/* What a row runs through: a line of marks in order, each name its own colour. */
.steps { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 2px; padding: 0; border: 0; background: none; text-align: left; font: inherit; color: inherit; }
.step { display: inline-flex; flex-direction: column; justify-content: center; min-height: 30px; padding: 3px 10px; border-radius: 10px; background: var(--kb, var(--soft)); color: var(--kf, var(--fg)); font-weight: 600; font-size: 13px; line-height: 1.2; }
.step b { font-weight: 600; }
.step b i { font-style: normal; font-weight: 500; opacity: 0.75; margin-left: 4px; }
.step small { font-weight: 400; font-size: 11.5px; opacity: 0.85; }
button.steps { min-height: 44px; align-items: center; align-content: center; cursor: pointer; }
.steps.open { flex-direction: column; flex-wrap: nowrap; gap: 6px; }
.steps.open .step { flex-direction: row; align-items: baseline; justify-content: flex-start; gap: 10px; min-height: 40px; padding: 8px 12px; font-size: 16px; }
.steps.open .step small { font-size: 14px; }
.part .steps { margin: 4px 0 0; }
.bigview .steps { gap: 8px; margin: 10px 0 2px; }
.bigview .step { min-height: 0; padding: 6px 12px; border-radius: 12px; font-size: clamp(15px, 4vw, 22px); }
.bigview .step small { font-size: clamp(12px, 3.2vw, 16px); }
.bigview .steps.open .step { min-height: 52px; padding: 10px 14px; border: 0; font-size: clamp(22px, 6vw, 36px); cursor: pointer; text-align: left; }
.bigview .steps.open .step small { font-size: clamp(15px, 4vw, 22px); }
.bigview .steps.open .step.at { box-shadow: 0 0 0 3px #fff; }
.bigview .steps.open .step.gone { opacity: 0.4; }
.nt { margin-top: 4px; padding: 7px 10px; border-radius: 12px; background: var(--soft); font-size: 13px; color: var(--muted); }
.meta { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; font-size: 13px; }
.role { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
.role i { font-style: normal; font-weight: 500; color: var(--muted); }
.p0 { color: #d9541a; } .p1 { color: #0f9960; } .p2 { color: #7a4df0; } .p3 { color: #0e7fa6; } .p4 { color: #cf3d78; } .p5 { color: #a67800; }
.dark .p0 { color: #ff9a62; } .dark .p1 { color: #4fdb97; } .dark .p2 { color: #b9a4ff; } .dark .p3 { color: #6fd0ee; } .dark .p4 { color: #ff9cc4; } .dark .p5 { color: #f0c552; }
.lnk { border: 0; background: none; padding: 6px 0; font-size: 13px; font-weight: 600; color: var(--link); }
/* "Needs work": a person's own mark on a row, and how many marked it. */
.lnk.work { color: var(--muted); }
.lnk.work[aria-pressed="true"] { color: var(--bad); }
.worked { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 600; color: var(--bad); }
.worked::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.side { display: flex; flex-direction: column; align-items: center; gap: 3px; }
/* The tag at the right: a tile whose colour goes by its first letter. */
.tag { min-width: 50px; min-height: 44px; padding: 4px 9px; display: inline-grid; place-items: center; border: 0; border-radius: 15px; background: var(--kb, var(--soft)); color: var(--kf, var(--fg)); font: 600 16px var(--mono); text-align: center; }
.k0 { --kb: #ffe4dc; --kf: #b5350f; } .k1 { --kb: #ffeec9; --kf: #8a5a00; } .k2 { --kb: #dff5d4; --kf: #2c6e12; } .k3 { --kb: #d3f4ec; --kf: #0b6b57; } .k4 { --kb: #dbeaff; --kf: #1a56b8; } .k5 { --kb: #e9e2ff; --kf: #5a35d6; } .k6 { --kb: #ffdfee; --kf: #b02665; }
.dark .k0 { --kb: #45201a; --kf: #ffa48c; } .dark .k1 { --kb: #40300d; --kf: #ffd070; } .dark .k2 { --kb: #1e3a17; --kf: #9be27c; } .dark .k3 { --kb: #103830; --kf: #6fe0c8; } .dark .k4 { --kb: #162f52; --kf: #8dbcff; } .dark .k5 { --kb: #2a2152; --kf: #c0adff; } .dark .k6 { --kb: #45182d; --kf: #ff9cc8; }
input.tag { width: 76px; outline: 2px solid var(--accent); }
.mark { font-size: 10.5px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
/* A row made of parts: each on a thread, with its own tag. */
.parts { display: flex; flex-direction: column; gap: 10px; margin: 8px 0 6px; padding-left: 16px; border-left: 2px solid var(--line); }
.part { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; align-items: center; }
.part::before { content: ""; position: absolute; left: -22px; top: 50%; width: 10px; height: 10px; margin-top: -5px; border-radius: 50%; background: var(--card); border: 2px solid var(--muted); }
.part .t { font-size: 16px; }
.part .tag { min-width: 44px; min-height: 36px; font-size: 14px; border-radius: 12px; }
/* A pause is not a row among the rows: a line across with its words in the middle. */
.pause { grid-template-columns: auto minmax(0, 1fr) auto; padding: 0 14px 0 6px; background: none; box-shadow: none; min-height: 44px; }
.pause .t { display: flex; align-items: center; gap: 12px; font: 600 12px var(--body); letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
.pause .t::before, .pause .t::after { content: ""; flex: 1 1 12px; height: 2px; border-radius: 1px; background: var(--line); }
.head { display: flex; justify-content: space-between; align-items: baseline; margin: 14px 4px 0; font-family: var(--display); font-weight: 700; font-size: 18px; letter-spacing: -0.01em; }
.head span { font: 500 13px var(--body); color: var(--muted); }
.sp { box-shadow: none; background: none; border: 1.5px dashed var(--line); }
.sp .t { color: var(--muted); }
.rows .none { padding: 28px 16px; border-radius: 22px; border: 1.5px dashed var(--line); text-align: center; color: var(--muted); }
.ed { display: block; padding: 16px; border-radius: 22px; background: var(--card); box-shadow: 0 0 0 2px var(--accent), var(--shadow); }
.ed label { display: flex; flex-direction: column; gap: 5px; margin: 0 0 12px; font-size: 12px; font-weight: 600; color: var(--muted); }
.ed input[type="text"], .ed input[type="url"], .ed textarea { font: inherit; font-size: 16px; padding: 11px 12px; border: 1.5px solid var(--line); border-radius: 14px; background: var(--bg); color: var(--fg); width: 100%; }
.ed .chk { flex-direction: row; align-items: center; gap: 8px; font-size: 15px; color: inherit; min-height: 44px; }
.ed .chk input { width: 22px; height: 22px; accent-color: var(--accent); }
.ed .chip { background: var(--soft); box-shadow: none; }
.ed .chip.main { background: var(--accent); color: var(--on); }
.chip.warn, .ed .chip.warn { color: var(--bad); background: var(--badsoft); }
/* A hint under the top of a list, said once and put away with a tap. */
.tip { display: flex; align-items: center; gap: 4px; margin: 10px 0 0; padding: 0 0 0 14px; border-radius: 16px; background: var(--soft); color: var(--muted); font-size: 13px; }
.tip > span { flex: 1 1 auto; min-width: 0; padding: 8px 0; }
.tip > button { flex: 0 0 auto; min-width: 44px; min-height: 44px; border: 0; background: none; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
.tip > button.try { padding: 0 8px; color: var(--accent); }
/* Compact: one line a row, nothing but the number, the name and the tag. */
.compact ol.rows { gap: 0; padding: 4px 0; border-radius: 22px; background: var(--card); box-shadow: var(--shadow); }
.compact .row { padding: 3px 12px 3px 4px; border-radius: 0; background: none; box-shadow: none; border: 0; }
.compact .s, .compact .nt, .compact .meta, .compact .parts, .compact .mark, .compact .steps { display: none; }
.tags { display: none; }
.compact .tags { display: block; max-width: 44vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.compact .t { font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.compact .num { font-size: 15px; }
.compact .tag { min-width: 42px; min-height: 28px; padding: 1px 7px; font-size: 13px; border-radius: 9px; }
.compact .grip { height: 34px; }
.compact .pause { min-height: 30px; }
.compact .head { margin: 8px 14px 0; font-size: 14px; }
.compact .ed, .compact .none { margin: 6px; }
/* The large view is a stage: always dark, whatever the phone is set to, and nothing but the rows. */
main.stage { max-width: none; min-height: 100vh; padding: 0 0 calc(30px + var(--bottom)); background: #000; }
.bigview { --bg: #000; --card: #121016; --fg: #fff; --muted: #a9a3b8; --line: #2b2634; --soft: #1d1924; margin: 0; padding: calc(8px + var(--top)) 14px 0; color: var(--fg); }
.bigview .k0 { --kb: #45201a; --kf: #ffa48c; } .bigview .k1 { --kb: #40300d; --kf: #ffd070; } .bigview .k2 { --kb: #1e3a17; --kf: #9be27c; } .bigview .k3 { --kb: #103830; --kf: #6fe0c8; } .bigview .k4 { --kb: #162f52; --kf: #8dbcff; } .bigview .k5 { --kb: #2a2152; --kf: #c0adff; } .bigview .k6 { --kb: #45182d; --kf: #ff9cc8; }
.bigview .p0 { color: #ff9a62; } .bigview .p1 { color: #4fdb97; } .bigview .p2 { color: #b9a4ff; } .bigview .p3 { color: #6fd0ee; } .bigview .p4 { color: #ff9cc4; } .bigview .p5 { color: #f0c552; }
/* Stuck at the very top, with Telegram's top inset (the clock, its Back and menu buttons) as its
   own black padding: rows scrolling past never show above it. */
.bigtop { position: sticky; top: 0; z-index: 10; padding: calc(8px + var(--top)) 0 10px; margin: calc(-8px - var(--top)) 0 0; background: #000; }
.bigview .chip { background: #1d1924; color: #fff; box-shadow: none; }
.bigview .row { grid-template-columns: 2.4ch minmax(0, 1fr) auto; padding: 14px 14px 14px 12px; box-shadow: none; cursor: pointer; transition: opacity 0.2s; }
.bigview .t { font-family: var(--display); font-weight: 700; font-size: clamp(24px, 6.6vw, 44px); line-height: 1.05; letter-spacing: -0.02em; }
.bigview .part .t { font-size: clamp(21px, 5.6vw, 38px); }
.bigview .num { font-size: clamp(20px, 5.2vw, 34px); }
.bigview .tag { font-size: clamp(19px, 5.2vw, 30px); min-width: clamp(62px, 16vw, 94px); min-height: clamp(50px, 13vw, 72px); border-radius: 18px; }
.bigview .part .tag { font-size: clamp(17px, 4.6vw, 26px); min-width: clamp(54px, 14vw, 84px); min-height: clamp(42px, 11vw, 60px); }
.bigview .s, .bigview .nt, .bigview .lnk, .bigview .mark, .bigview .hint { display: none; }
.bigview .role { font-size: clamp(13px, 3.4vw, 17px); }
.bigview .role i { display: none; }
.bigview .sp { opacity: 0.55; }
.bigview .pause { grid-template-columns: minmax(0, 1fr); padding: 0 12px; }
.bigview .pause .t { font-size: 14px; color: #ffcf5c; }
.bigview .row.was { opacity: 0.32; }
.bigview .row.now { background: #1d1730; box-shadow: 0 0 0 2px #ffcf5c; }
.bigview .row.now .num { color: #ffcf5c; opacity: 1; }
`;

export const LIST_SCRIPT = String.raw`
function PageList(h) {
  var el = h.el;
  var ui = {};
  var lock = null;
  var compact = false;
  try { compact = localStorage.getItem("list-compact") === "1"; } catch (e) {}
  // The hint that rows move more easily in Compact: gone for good once put away or tried.
  var tipOff = false;
  try { tipOff = localStorage.getItem("list-tip-off") === "1"; } catch (e) {}
  function tipDone() { tipOff = true; try { localStorage.setItem("list-tip-off", "1"); } catch (e) {} }
  function st(key) { return ui[key] || (ui[key] = { filter: "all", big: false, editing: null, tag: null, sure: false, at: null, steps: null, step: null }); }
  // A button that is a small drawing, with its name for whoever can't see it; or a drawing and words.
  function tool(name, label, cls, tap) {
    var b = btn(label, cls, tap);
    if (!label) b.setAttribute("aria-label", name.label);
    if (h.icon) b.insertBefore(h.icon(name.icon), b.firstChild);
    else if (!label) b.textContent = name.label;
    return b;
  }
  // The steps of a row as a line of marks; the same step several times running is one mark
  // with how many. "mode": "" a line of small marks (a tap opens them), "open" one to a line,
  // "play" one to a line where a tap says which is on now (the large view's row that is on).
  function stepKey(x) { return x.name + "\n" + (x.note || ""); }
  function stepHue(name) {
    var t = String(name).trim().toLowerCase(), i = 0;
    for (var k = 0; k < t.length; k++) i = (i * 31 + t.charCodeAt(k)) % 7;
    return " k" + i;
  }
  function steps(list, mode, s, id) {
    var whole = mode === "open" || mode === "play";
    var tap = mode === "" && !s.big;
    var box = el(tap ? "button" : "div", null, "steps" + (whole ? " open" : ""));
    if (tap) {
      box.type = "button";
      box.setAttribute("aria-label", "Steps: " + list.map(function (x) { return x.name; }).join(", ") + ". Show them large");
      box.addEventListener("click", function () { s.steps = id; h.redraw(); });
    }
    var runs = [];
    list.forEach(function (x, i) {
      var last = runs[runs.length - 1];
      if (!whole && last && stepKey(last.x) === stepKey(x)) last.n++;
      else runs.push({ x: x, n: 1, i: i });
    });
    runs.forEach(function (r) {
      var one = el(mode === "play" ? "button" : "span", null, "step" + stepHue(r.x.name));
      var name = el("b", r.x.name);
      if (r.n > 1) name.appendChild(el("i", "\u00d7" + r.n));
      one.appendChild(name);
      if (r.x.note) one.appendChild(el("small", r.x.note));
      if (mode === "play") {
        one.type = "button";
        if (s.step === r.i) one.className += " at";
        else if (s.step !== null && s.step !== undefined && r.i < s.step) one.className += " gone";
        one.setAttribute("aria-pressed", s.step === r.i ? "true" : "false");
        one.addEventListener("click", function (e) {
          e.stopPropagation();
          s.step = s.step === r.i ? null : r.i;
          if (h.haptic) h.haptic("tap");
          h.redraw();
        });
      }
      box.appendChild(one);
    });
    if (mode === "open" && !s.big) {
      var shut = btn("Close", "lnk", function () { s.steps = null; h.redraw(); });
      shut.setAttribute("aria-label", "Close the steps");
      box.appendChild(shut);
    }
    return box;
  }
  // A row's steps as the form shows them, a line each ("Name - note"), and back.
  function stepLines(list) { return (list || []).map(function (x) { return x.name + (x.note ? " - " + x.note : ""); }).join("\n"); }
  function stepsRead(text) {
    var out = [];
    String(text).split("\n").forEach(function (line) {
      var at = line.indexOf(" - ");
      var name = (at < 0 ? line : line.slice(0, at)).trim().slice(0, 24).trim();
      var note = at < 0 ? "" : line.slice(at + 3).trim().slice(0, 40).trim();
      if (!name || out.length >= 24) return;
      var x = { name: name };
      if (note) x.note = note;
      out.push(x);
    });
    return out;
  }
  // A tag's colour goes by its first letter, so the same tags look the same down the list.
  function hue(tag) {
    var t = String(tag || "").trim().toUpperCase();
    if (!t) return " kx";
    var i = "ABCDEFG".indexOf(t.charAt(0));
    if (i < 0) { i = 0; for (var k = 0; k < t.length; k++) i = (i * 31 + t.charCodeAt(k)) % 7; }
    return " k" + i;
  }
  function rid(n) {
    var a = new Uint8Array(n), s = "";
    crypto.getRandomValues(a);
    for (var i = 0; i < n; i++) s += "abcdefghijklmnopqrstuvwxyz0123456789"[a[i] % 36];
    return s;
  }
  function isPause(r) { return typeof r.divider === "string"; }
  function btn(text, cls, tap) {
    var b = el("button", text, cls);
    b.type = "button";
    b.addEventListener("click", tap);
    return b;
  }
  function names(r) { return (r.people || []).map(function (p) { return p.name; }); }
  function shows(b, r, who) {
    if (who === "all" || isPause(r)) return true;
    if ((b.people || []).some(function (p) { return p.name === who && p.every; })) return true;
    var named = b.rows.some(function (x) { return names(x).indexOf(who) >= 0; });
    return named ? names(r).indexOf(who) >= 0 : true;
  }
  function colour(b, name) {
    var i = (b.people || []).map(function (p) { return p.name; }).indexOf(name);
    return i < 0 ? "" : " p" + (i % 6);
  }
  // The same change the app will make, made here first so the page answers at once.
  function apply(rows, e) {
    var out = rows.filter(function (r) { return !((e.kind === "move" || e.kind === "remove") && r.id === e.id); });
    var row = e.kind === "move" ? rows.filter(function (r) { return r.id === e.id; })[0] : e.row;
    if (e.kind === "set") return rows.map(function (r) { return r.id === e.row.id ? e.row : r; });
    if (e.kind === "remove" || !row) return out;
    var i = e.after === null ? -1 : out.map(function (r) { return r.id; }).indexOf(e.after);
    var to = e.after !== null && i < 0 ? out.length : i + 1;
    out.splice(to, 0, row);
    return out;
  }
  function change(b, e) {
    if (e.kind !== "undo") b.rows = apply(b.rows, e);
    var s = st(b.key);
    s.editing = null; s.tag = null; s.sure = false;
    h.send(b.key, rid(16), e);
  }
  function awake(on) {
    try { if (lock) lock.release(); } catch (e) {}
    lock = null;
    if (on && navigator.wakeLock) navigator.wakeLock.request("screen").then(function (l) { lock = l; }, function () {});
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && Object.keys(ui).some(function (k) { return ui[k].big; })) awake(true);
  });
  function big(b, on) {
    st(b.key).big = on;
    awake(on);
    try { if (on) h.app.requestFullscreen(); else h.app.exitFullscreen(); } catch (e) {}
    h.redraw();
    if (on) window.scrollTo(0, 0);
  }
  function field(box, label, value, id, type) {
    var l = el("label", label);
    var i = el(type === "area" ? "textarea" : "input");
    if (type !== "area") i.type = type || "text";
    else i.rows = Math.max(2, String(value).split("\n").length + 1);
    i.value = value || "";
    // What a one-line box shows may not be what it was given (it drops line breaks): a box
    // left as it was hands back what it was given (got), so saving changes only what was typed.
    i.orig = value || "";
    i.was = i.value;
    i.id = id;
    i.autocomplete = "off";
    l.appendChild(i);
    box.appendChild(l);
    return i;
  }
  function got(i, max) { return i.value === i.was ? i.orig : i.value.trim().slice(0, max); }
  function form(b, s, r) {
    var fresh = !r;
    // The boxes of an open form are made once and kept while it stays open (s.form), so
    // whatever redraws the list (Compact, a name picked, Remove asking first) keeps what was typed.
    var li = el("li", null, "ed");
    var kept = s.form && s.form.id === s.editing ? s.form : null;
    var box = kept ? kept.box : el("div");
    var out = kept ? kept.out : {};
    li.appendChild(box);
    if (!kept) (function () {
    s.form = { id: s.editing, box: box, out: out };
    if (r && isPause(r) || s.editing === "pause") {
      var word = field(box, "Pause label", r ? r.divider : "Pause", "f-div");
      out.read = function () { var v = got(word, 120); return v ? { id: r ? r.id : "r" + rid(10), divider: v } : null; };
    } else {
      r = r || { title: "" };
      var roles = [];
      b.rows.forEach(function (x) { (x.people || []).forEach(function (p) { if (roles.indexOf(p.role) < 0 && roles.length < 4) roles.push(p.role); }); });
      var title = field(box, "Title", r.title, "f-title");
      var sub = field(box, "Line under it", r.sub, "f-sub");
      var tag = field(box, "Tag (the box at the right)", r.tag, "f-tag");
      tag.maxLength = 12;
      // One box for each person in a role (two people may share one), so saving drops nobody.
      var who = [];
      roles.forEach(function (role, k) {
        var cur = (r.people || []).filter(function (p) { return p.role === role; });
        for (var j = 0; j < Math.max(1, cur.length); j++)
          who.push({ role: role, input: field(box, role, cur[j] ? cur[j].name : "", "f-role" + k + (j ? "-" + j : "")) });
      });
      var note = field(box, "Note", r.note, "f-note", "area");
      var run = field(box, "Steps, one per line; a few words about one after \" - \" (Start - everyone)", stepLines(r.steps), "f-steps", "area");
      var link = field(box, "Link (https)", r.links && r.links[0] ? r.links[0].url : "", "f-link", "url");
      var parts = field(box, "Parts, one per line as Title | Tag (leave empty for a single row)", (r.parts || []).map(function (p) { return p.title + " | " + (p.tag || ""); }).join("\n"), "f-parts", "area");
      var chk = el("label", null, "chk");
      var spare = el("input");
      spare.type = "checkbox";
      spare.checked = !!r.spare;
      chk.appendChild(spare);
      chk.appendChild(el("span", "Spare (kept at the end)"));
      box.appendChild(chk);
      out.read = function () {
        var t = got(title, 120);
        if (!t) return null;
        var row = { id: fresh ? "r" + rid(10) : r.id, title: t };
        var v = got(sub, 120); if (v) row.sub = v;
        v = got(tag, 12); if (v) row.tag = v;
        // The word beside the tag stays while the tag is as it was, a tag there isn't included.
        if ((row.tag || "") === (r.tag || "") && r.tag_mark) row.tag_mark = r.tag_mark;
        var people = who.map(function (w) { return { role: w.role, name: got(w.input, 60) }; }).filter(function (p) { return p.name; });
        (r.people || []).forEach(function (p) { if (roles.indexOf(p.role) < 0) people.push(p); });
        if (people.length) row.people = people.slice(0, 4);
        v = got(note, 200); if (v) row.note = v;
        var st2 = stepsRead(run.value); if (st2.length) row.steps = st2;
        var links = (r.links || []).slice();
        v = link.value.trim();
        if (v.indexOf("https://") === 0 && v.length <= 500 && v.indexOf(" ") < 0) links[0] = { text: links[0] ? links[0].text : "Open", url: v };
        else if (!v) links.shift();
        if (links.length) row.links = links;
        // A part keeps what the form doesn't show (its line under, note, link): found by its
        // title, or, when the title was changed, by its place, if no other line has that title.
        // A line is cut at its last bar: a title may have bars of its own, a tag has none.
        function cut(line) { var at = line.lastIndexOf("|"); return at < 0 ? [line, ""] : [line.slice(0, at), line.slice(at + 1)]; }
        var typed = parts.value.split("\n").map(function (line) { return cut(line)[0].trim().slice(0, 120); });
        // Each old part is handed to one line only (two parts may share a title): first to the
        // line still in its place, then to the first other line with its title.
        var was = r.parts || [], given = [], from = [];
        typed.forEach(function (pt, at) { if (pt && was[at] && was[at].title === pt) { from[at] = was[at]; given[at] = true; } });
        typed.forEach(function (pt, at) {
          if (!pt || from[at]) return;
          for (var k = 0; k < was.length; k++) if (!given[k] && was[k].title === pt) { from[at] = was[k]; given[k] = true; return; }
        });
        var ps = parts.value.split("\n").map(function (line, at) {
          var bits = cut(line), pt = bits[0].trim().slice(0, 120), pk = bits[1].trim().slice(0, 12);
          if (!pt) return null;
          var old = from[at];
          var there = was[at];
          if (!old && there && !given[at] && typed.indexOf(there.title) < 0) old = there;
          var p = { title: pt };
          if (pk) p.tag = pk;
          if (old) { if (old.sub) p.sub = old.sub; if (old.note) p.note = old.note; if (old.steps) p.steps = old.steps; if (old.song_id && old.title === pt) p.song_id = old.song_id; if (old.url) p.url = old.url; if (old.links) p.links = old.links; }
          return p;
        }).filter(Boolean).slice(0, 12);
        if (ps.length) row.parts = ps;
        if (spare.checked) row.spare = true;
        // Which entry of the shared list it is stays while the title is as it was.
        if (r.song_id && t === r.title) row.song_id = r.song_id;
        return row;
      };
    }
    })();
    var btns = el("div", null, "btns");
    btns.appendChild(btn(fresh ? "Add" : "Save", "chip main", function () {
      var row = out.read();
      if (!row) return h.oops("It needs a few words first.");
      var last = b.rows.length ? b.rows[b.rows.length - 1].id : null;
      change(b, fresh ? { kind: "add", row: row, after: last } : { kind: "set", row: row });
    }));
    btns.appendChild(btn("Cancel", "chip", function () { s.editing = null; s.sure = false; h.redraw(); }));
    if (!fresh) {
      if (s.sure) btns.appendChild(btn("Yes, remove it", "chip warn", function () { change(b, { kind: "remove", id: r.id }); }));
      else btns.appendChild(btn("Remove", "chip warn", function () { s.sure = true; h.redraw(); }));
    }
    li.appendChild(btns);
    return li;
  }
  function drag(b, list, handle, row, sec) {
    handle.addEventListener("keydown", function (ev) {
      if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
      ev.preventDefault();
      var ids = [].slice.call(list.querySelectorAll('.row[data-sec="' + sec + '"]')).map(function (r) { return r.getAttribute("data-id"); });
      var i = ids.indexOf(row.getAttribute("data-id")), j = i + (ev.key === "ArrowUp" ? -1 : 1);
      if (j < 0 || j >= ids.length) return;
      var me = ids.splice(i, 1)[0];
      ids.splice(j, 0, me);
      drop(b, me, ids);
    });
    handle.addEventListener("pointerdown", function (ev) {
      ev.preventDefault();
      var rows = [].slice.call(list.querySelectorAll('.row[data-sec="' + sec + '"]'));
      var rects = rows.map(function (r) { return r.getBoundingClientRect(); });
      var idx = rows.indexOf(row), y0 = ev.clientY, target = idx;
      row.classList.add("drag");
      try { handle.setPointerCapture(ev.pointerId); } catch (e) {}
      function move(e) {
        var dy = e.clientY - y0, mid = rects[idx].top + rects[idx].height / 2 + dy;
        target = idx;
        for (var k = 0; k < rects.length; k++) if (mid >= rects[k].top && mid <= rects[k].bottom) { target = k; break; }
        if (mid < rects[0].top) target = 0;
        if (mid > rects[rects.length - 1].bottom) target = rects.length - 1;
        row.style.transform = "translateY(" + dy + "px)";
        rows.forEach(function (r, k) {
          if (r === row) return;
          var shift = target > idx && k > idx && k <= target ? -rects[idx].height : target < idx && k < idx && k >= target ? rects[idx].height : 0;
          r.style.transition = "transform .12s";
          r.style.transform = shift ? "translateY(" + shift + "px)" : "";
        });
      }
      function up() {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        if (target === idx) return h.redraw();
        var ids = rows.map(function (r) { return r.getAttribute("data-id"); });
        var me = ids.splice(idx, 1)[0];
        ids.splice(target, 0, me);
        drop(b, me, ids);
      }
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }
  // The row now sits at its place among the rows of its group: say which row it follows.
  function drop(b, id, ids) {
    var pos = ids.indexOf(id), after = null;
    if (pos > 0) after = ids[pos - 1];
    else {
      var rest = b.rows.filter(function (r) { return r.id !== id; }).map(function (r) { return r.id; });
      var next = rest.indexOf(ids[1]);
      after = next > 0 ? rest[next - 1] : null;
    }
    if (h.haptic) h.haptic("move");
    change(b, { kind: "move", id: id, after: after });
  }
  function draw(b) {
    var s = st(b.key);
    var edits = b.can_edit && !s.big;
    if (!s.editing) s.form = null;
    var box = el("section", null, "card list" + (compact && !s.big ? " compact" : "") + (s.big ? " bigview" : ""));
    var real = b.rows.filter(function (r) { return !isPause(r); });
    var spares = real.filter(function (r) { return r.spare; });
    var bits = [String(real.length - spares.length)];
    var spareName = b.spare_heading || "Spare";
    var spareMark = b.spare_heading ? b.spare_heading.charAt(0).toUpperCase() : "+";
    if (spares.length) bits.push(spares.length + " " + spareName.toLowerCase());
    if (b.rows.length - real.length) bits.push(b.rows.length - real.length + (b.rows.length - real.length === 1 ? " pause" : " pauses"));
    var count = el("p", bits.join(" · "), "count");
    var state = h.state ? h.state() : "";
    if (state && edits) {
      count.appendChild(document.createTextNode(" · "));
      var st8 = el("span", state === "saved" ? "Saved" : "Saving…", "saving" + (state === "saved" ? " ok" : ""));
      st8.setAttribute("role", "status");
      count.appendChild(st8);
    }
    var top = el("div", null, s.big ? "bigtop" : "listtop");
    var name = el("div", null, "name");
    name.appendChild(el("h2", b.heading));
    name.appendChild(s.big ? el("p", "Tap a row to mark where you are.", "count") : count);
    top.appendChild(name);
    if (s.big) top.appendChild(tool({ icon: "x", label: "Close" }, "Close", "chip", function () { big(b, false); }));
    else {
      // How it is seen and taken away: four small things beside the name.
      var view = el("div", null, "tools");
      var cb = tool({ icon: "rows", label: "Compact" }, null, "chip sq", function () {
        compact = !compact;
        try { localStorage.setItem("list-compact", compact ? "1" : "0"); } catch (e) {}
        h.redraw();
      });
      cb.setAttribute("aria-pressed", compact ? "true" : "false");
      view.appendChild(cb);
      view.appendChild(tool({ icon: "copy", label: "Copy" }, null, "chip sq", function () {
        var n = 0;
        var text = b.rows.map(function (r) {
          if (isPause(r)) return "-- " + r.divider + " --";
          return (r.spare ? spareMark : ++n) + ". " + r.title + (r.tag ? "  [" + r.tag + "]" : "") + (r.parts ? "\n" + r.parts.map(function (p) { return "     " + p.title + (p.tag ? "  [" + p.tag + "]" : ""); }).join("\n") : "");
        }).join("\n");
        try { navigator.clipboard.writeText(text).then(function () { h.oops("Copied."); }, function () { h.oops("Couldn't copy here."); }); } catch (e) { h.oops("Couldn't copy here."); }
      }));
      if (h.pdf) view.appendChild(tool({ icon: "down", label: "PDF" }, null, "chip sq", function () { h.pdf(b.key); }));
      view.appendChild(tool({ icon: "expand", label: "Big view" }, null, "chip sq glow", function () { big(b, true); }));
      top.appendChild(view);
    }
    box.appendChild(top);
    if (edits && !compact && !tipOff && b.rows.length > 5) {
      var tip = el("div", null, "tip");
      tip.setAttribute("role", "note");
      tip.appendChild(el("span", "Moving rows is easier in Compact."));
      var tryIt = btn("Try it", "try", function () {
        tipDone();
        compact = true;
        try { localStorage.setItem("list-compact", "1"); } catch (e) {}
        h.redraw();
      });
      tip.appendChild(tryIt);
      var put = btn(null, null, function () { tipDone(); h.redraw(); });
      put.setAttribute("aria-label", "Hide this tip");
      put.appendChild(document.createTextNode("\u00d7"));
      tip.appendChild(put);
      box.appendChild(tip);
    }
    var people = b.people || [];
    // (A row's id can be any word, "constructor" too: no inherited names here.)
    var work = Object.create(null);
    (b.work || []).forEach(function (w) { work[w.id] = w; });
    var worked = (b.work || []).length;
    if (people.length && !s.big) {
      if (s.filter !== "all" && s.filter !== "#work" && !people.some(function (p) { return p.name === s.filter; })) s.filter = "all";
      if (s.filter === "#work" && !worked) s.filter = "all";
      // Whose rows to see: each person with their part, in the colour their name has down the list.
      var chips = el("div", null, "chips");
      [{ name: "all" }].concat(people).forEach(function (p) {
        var c = btn(null, "chip who", function () { s.filter = p.name; h.redraw(); });
        c.setAttribute("aria-label", p.name === "all" ? "All" : p.name);
        if (p.name !== "all") c.appendChild(el("span", null, "dot2" + colour(b, p.name)));
        c.appendChild(el("span", p.name === "all" ? "All" : p.name));
        if (p.role) c.appendChild(el("i", p.role));
        c.setAttribute("aria-pressed", s.filter === p.name ? "true" : "false");
        chips.appendChild(c);
      });
      // What someone said needs work: those rows only, with the most marked named first below.
      if (worked) {
        var wc = btn(null, "chip who", function () { s.filter = s.filter === "#work" ? "all" : "#work"; h.redraw(); });
        wc.appendChild(el("span", null, "dot2"));
        wc.appendChild(el("span", "Needs work"));
        wc.appendChild(el("i", String(worked)));
        wc.setAttribute("aria-label", "Needs work: " + worked);
        wc.setAttribute("aria-pressed", s.filter === "#work" ? "true" : "false");
        chips.appendChild(wc);
      }
      box.appendChild(chips);
      if (s.filter === "#work") {
        var most = (b.work || []).slice().sort(function (x, y) { return y.people.length - x.people.length; }).map(function (w) {
          var r = b.rows.filter(function (x) { return x.id === w.id; })[0];
          return r ? r.title + " (" + w.people.length + ")" : null;
        }).filter(Boolean);
        box.appendChild(el("p", "Needs work, most marked first: " + most.join(", "), "hint"));
      } else if (s.filter !== "all") {
        var mine = real.filter(function (r) { return names(r).indexOf(s.filter) >= 0; }).length;
        var me = people.filter(function (p) { return p.name === s.filter; })[0];
        box.appendChild(el("p", s.filter + (me.role ? " (" + me.role + ")" : "") + ": " + (mine && !me.every ? "named on " + mine + ". Showing those." : "on every row. Showing all."), "hint"));
      }
    }
    var list = el("ol", null, "rows");
    if (!b.rows.length) list.appendChild(el("li", edits ? "Nothing here yet. Add the first row." : "Nothing here yet.", "none"));
    var n = 0, sp = 0;
    var order = b.rows.filter(function (r) { return isPause(r) || !r.spare; });
    if (spares.length) order = order.concat([{ head: true }], spares);
    var nowAt = s.big && s.at ? order.map(function (r) { return r.id; }).indexOf(s.at) : -1;
    order.forEach(function (r, k) {
      if (r.head) {
        var head = el("li", spareName, "head");
        head.appendChild(el("span", String(spares.length)));
        return void list.appendChild(head);
      }
      if (edits && s.editing === r.id) { if (!isPause(r) && !r.spare) n++; return void list.appendChild(form(b, s, r)); }
      var sec = !isPause(r) && r.spare ? "spare" : "main";
      var li = el("li", null, "row" + (isPause(r) ? " pause" : "") + (sec === "spare" ? " sp" : ""));
      li.setAttribute("data-id", r.id);
      li.setAttribute("data-sec", sec);
      if (!s.big && (s.filter === "#work" ? isPause(r) || !work[r.id] : !shows(b, r, s.filter))) li.hidden = true;
      if (s.big) {
        // On the large view a tap says "we are here": what came before steps back.
        if (k === nowAt) li.className += " now";
        else if (k < nowAt) li.className += " was";
        li.addEventListener("click", function () { s.at = s.at === r.id ? null : r.id; s.step = null; if (h.haptic) h.haptic("tap"); h.redraw(); });
      }
      if (!s.big) {
        if (edits && s.filter === "all") {
          var g = el("button", h.icon ? null : "≡", "grip");
          if (h.icon) g.appendChild(h.icon("grip"));
          g.type = "button";
          g.setAttribute("aria-label", "Move (drag, or the arrow keys)");
          drag(b, list, g, li, sec);
          li.appendChild(g);
        } else li.appendChild(el("span", null, "gap"));
      }
      if (isPause(r)) {
        li.appendChild(el("span", r.divider, "t"));
        if (edits) li.appendChild(btn("Edit", "lnk", function () { s.editing = r.id; s.sure = false; h.redraw(); }));
        return void list.appendChild(li);
      }
      li.appendChild(el("span", sec === "spare" ? spareMark + (++sp) : String(++n), "num"));
      var what = el("div", null, "what");
      what.appendChild(el("span", r.title, "t"));
      if (r.sub) what.appendChild(el("span", r.sub, "s"));
      if (r.parts && r.parts.length) {
        var parts = el("div", null, "parts");
        r.parts.forEach(function (p, pi) {
          var one = el("div", null, "part");
          var w = el("div", null, "what");
          w.appendChild(el("span", p.title, "t"));
          var under = [p.sub, p.note].filter(Boolean).join(" · ");
          if (under) w.appendChild(el("span", under, "s"));
          if (p.steps && p.steps.length) w.appendChild(steps(p.steps, s.big ? (k === nowAt ? "open" : "") : s.steps === r.id + " " + pi ? "open" : "", s, r.id + " " + pi));
          var plinks = (p.url ? [{ text: "Open", url: p.url }] : []).concat(p.links || []);
          if (plinks.length) {
            var pm = el("div", null, "meta");
            plinks.forEach(function (l) {
              if (l.url.indexOf("https://") === 0) pm.appendChild(btn(l.text, "lnk", function () { h.open(l.url); }));
            });
            w.appendChild(pm);
          }
          one.appendChild(w);
          one.appendChild(el("span", p.tag || "—", "tag" + hue(p.tag)));
          parts.appendChild(one);
        });
        what.appendChild(parts);
      }
      var meta = el("div", null, "meta");
      (r.people || []).forEach(function (p) {
        var role = el("span", null, "role" + colour(b, p.name));
        role.appendChild(el("span", null, "dot2"));
        role.appendChild(document.createTextNode(p.name));
        role.appendChild(el("i", p.role));
        meta.appendChild(role);
      });
      (r.links || []).forEach(function (l) {
        if (l.url.indexOf("https://") === 0) meta.appendChild(btn(l.text, "lnk", function () { h.open(l.url); }));
      });
      if (edits) meta.appendChild(btn("Edit", "lnk", function () { s.editing = r.id; s.sure = false; h.redraw(); }));
      // Who said it needs work; and for each person, their own mark to set or take off.
      var w = work[r.id];
      var myName = h.me ? h.me() : "";
      var others = w ? w.people.filter(function (n) { return !(w.mine && n === myName); }) : [];
      if (w && !s.big && (!w.mine || others.length))
        meta.appendChild(el("span", (w.mine ? "Also " : "Needs work: ") + others.join(", "), "worked"));
      if (b.can_work && !s.big && h.mark) {
        var wb = btn(w && w.mine ? "Needs work" : w ? "Me too" : "Needs work?", "lnk work", function () {
          var on = !(w && w.mine);
          // Shown at once; the app's answer follows.
          var all = b.work || (b.work = []);
          var had = all.filter(function (x) { return x.id === r.id; })[0];
          if (!had) all.push(had = { id: r.id, people: [], mine: false });
          var me = myName || "You";
          had.mine = on;
          had.people = had.people.filter(function (n) { return n !== me; });
          if (on) had.people.push(me);
          b.work = all.filter(function (x) { return x.people.length; });
          h.mark("#work:" + b.key, r.id, on);
          h.redraw();
        });
        wb.setAttribute("aria-pressed", w && w.mine ? "true" : "false");
        wb.setAttribute("aria-label", (w && w.mine ? "Needs work (yours): " : "Mark as needing work: ") + r.title);
        meta.appendChild(wb);
      }
      if (meta.childNodes.length) what.appendChild(meta);
      // Its steps: a line of marks; one to a line when tapped open, and on the large view's
      // row that is on, where a tap says which step it has got to.
      if (r.steps && r.steps.length) what.appendChild(steps(r.steps, s.big ? (k === nowAt ? "play" : "") : s.steps === r.id ? "open" : "", s, r.id));
      if (r.note) what.appendChild(el("span", r.note, "nt"));
      li.appendChild(what);
      var side = el("div", null, "side");
      // A row made of parts shows their tags on its one line in the compact view.
      if (r.parts && r.parts.length) side.appendChild(el("span", r.parts.map(function (p) { return p.tag || "—"; }).join(" · "), "tag tags"));
      if (!(r.parts && r.parts.length)) {
        if (edits && s.tag === r.id) {
          var inp = el("input", null, "tag" + hue(r.tag));
          inp.type = "text";
          inp.maxLength = 12;
          inp.value = r.tag || "";
          // What the box shows of the tag (a one-line box drops line breaks): left at that, nothing changed.
          var shown = inp.value;
          inp.setAttribute("aria-label", "Tag");
          var done = false;
          var save = function (keep) {
            if (done) return;
            done = true;
            var v = inp.value.trim();
            s.tag = null;
            if (!keep || inp.value === shown || v === (r.tag || "")) return h.redraw();
            var row = JSON.parse(JSON.stringify(r));
            if (v) row.tag = v; else delete row.tag;
            delete row.tag_mark;
            change(b, { kind: "set", row: row });
          };
          inp.addEventListener("keydown", function (e) { if (e.key === "Enter") save(true); if (e.key === "Escape") save(false); });
          inp.addEventListener("blur", function () { save(true); });
          side.appendChild(inp);
          setTimeout(function () { inp.focus(); inp.select(); }, 0);
        } else if (edits) side.appendChild(btn(r.tag || "—", "tag" + hue(r.tag), function () { s.tag = r.id; h.redraw(); }));
        else side.appendChild(el("span", r.tag || "—", "tag" + hue(r.tag)));
        if (r.tag_mark) side.appendChild(el("span", r.tag_mark, "mark"));
      }
      li.appendChild(side);
      list.appendChild(li);
    });
    if (edits && (s.editing === "new" || s.editing === "pause")) list.appendChild(form(b, s, null));
    box.appendChild(list);
    if (edits) {
      // New rows go at the end, so that is where they are asked for.
      var add = el("div", null, "adds");
      add.appendChild(tool({ icon: "plus", label: "Add row" }, "Add row", "chip main", function () { s.editing = "new"; s.sure = false; h.redraw(); }));
      add.appendChild(tool({ icon: "plus", label: "Add pause" }, "Add pause", "chip", function () { s.editing = "pause"; s.sure = false; h.redraw(); }));
      if (b.undo) add.appendChild(tool({ icon: "undo", label: "Undo" }, "Undo (" + b.undo.by + ")", "chip", function () { change(b, { kind: "undo" }); }));
      box.appendChild(add);
    }
    return box;
  }
  return {
    draw: draw,
    /** Whether someone is in the middle of typing a change. */
    busy: function () { return Object.keys(ui).some(function (k) { return ui[k].editing || ui[k].tag; }); },
    /** Another page is being opened: nothing open or typed on this one goes along (a form, a name picked, the large view). */
    reset: function () {
      if (Object.keys(ui).some(function (k) { return ui[k].big; })) {
        awake(false);
        try { h.app.exitFullscreen(); } catch (e) {}
      }
      ui = {};
      lock = null;
    },
    /** Shows a list large, as its own button does. */
    open: function (b) { big(b, true); },
    /** Puts the large view away. */
    close: function (b) { big(b, false); },
    /** The list shown large, if one is: the page then shows only it. */
    big: function (blocks) { return blocks.filter(function (b) { return b.type === "list" && st(b.key).big; })[0] || null; },
  };
}
`;
