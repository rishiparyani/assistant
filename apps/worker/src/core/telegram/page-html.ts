// The app Telegram opens inside itself for a page link (decisions "Telegram topics, buttons
// and pages", "Pages from blocks", "A page that is an app"). One self-contained document: it
// asks this app for the page its link names, proving who is asking with what Telegram signed,
// and draws the blocks it gets back (pages.ts). Each kind of block has one well-made drawing
// here, so a page is a short list; blocks that name a tab are shown under it, and the first
// view sums the others up. It moves between the group's pages, looks again by itself while
// open, and says of every change whether it saved.
// Words are only ever set as text (never as markup): what a page says is data.
// It has a look of its own (paper, ink, condensed letters; decision "A page that looks
// made"), in light and dark as Telegram says.
// Both parts are raw strings: no backticks and no "${" inside them.

import { LIST_SCRIPT, LIST_STYLE } from "./page-list.ts";

const STYLE = String.raw`
@font-face { font-family: "Barlow Condensed"; font-weight: 700; font-display: swap; src: url(/api/telegram/app/font/barlow700.woff2) format("woff2"); }
@font-face { font-family: "Barlow Condensed"; font-weight: 800; font-display: swap; src: url(/api/telegram/app/font/barlow800.woff2) format("woff2"); }
@font-face { font-family: "Archivo"; font-weight: 400 700; font-display: swap; src: url(/api/telegram/app/font/archivo.woff2) format("woff2"); }
@font-face { font-family: "JetBrains Mono"; font-weight: 700; font-display: swap; src: url(/api/telegram/app/font/mono700.woff2) format("woff2"); }
:root {
  color-scheme: light;
  --bg: #f6f6f3; --card: #ffffff; --fg: #15171c; --muted: #62666f; --line: #dcdcd6;
  --accent: #1f3fbf; --on: #ffffff; --link: #1f3fbf; --soft: #e6eaf8;
  --tape: #ece5cc; --tapeink: #4a3f12;
  --good: #1f7a52; --goodsoft: #e2f1ea; --bad: #b3261e; --badsoft: #f8e6e4; --warn: #9a5a00; --warnsoft: #f6ecd6;
  --display: "Barlow Condensed", "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", sans-serif;
  --body: "Archivo", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --mono: "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace;
  --top: calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px));
  --bottom: calc(env(safe-area-inset-bottom, 0px) + var(--tg-safe-area-inset-bottom, 0px));
}
:root.dark {
  color-scheme: dark;
  --bg: #101114; --card: #191b20; --fg: #f0efea; --muted: #9a9ea8; --line: #2c2f36;
  --accent: #8ea6ff; --on: #101114; --link: #8ea6ff; --soft: #1e2540;
  --tape: #2f2b1d; --tapeink: #e8d999;
  --good: #5fcf9a; --goodsoft: #16302a; --bad: #ff8a80; --badsoft: #3a1f1e; --warn: #e2b44a; --warnsoft: #332a14;
}
* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
html, body { margin: 0; }
body {
  background: var(--bg);
  color: var(--fg);
  font: 16px/1.45 var(--body);
  overflow-wrap: anywhere;
  -webkit-text-size-adjust: 100%;
  -webkit-font-smoothing: antialiased;
}
main { max-width: 640px; margin: 0 auto; padding: 0 0 calc(40px + var(--bottom)); }
main.busy { opacity: 0.6; pointer-events: none; }
button { font: inherit; color: inherit; border: 0; background: none; padding: 0; margin: 0; cursor: pointer; text-align: inherit; }
button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
[hidden] { display: none !important; }
h1 { margin: 2px 0 8px; font-family: var(--display); font-weight: 800; font-size: clamp(40px, 11.5vw, 60px); line-height: 0.95; letter-spacing: 0.005em; text-wrap: balance; }
h2 { margin: 0 0 12px; font-family: var(--display); font-weight: 800; font-size: 20px; line-height: 1.1; letter-spacing: 0.12em; text-transform: uppercase; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
h2 em { flex: 0 0 auto; font: 600 13px var(--body); font-style: normal; text-transform: none; letter-spacing: 0; color: var(--muted); font-variant-numeric: tabular-nums; }
h3 { margin: 0 0 10px; font-family: var(--display); font-weight: 700; font-size: 23px; line-height: 1.08; letter-spacing: 0.01em; }
ul { list-style: none; margin: 0; padding: 0; }

.hero { padding: calc(12px + var(--top)) 16px 0; }
.hero img { display: block; width: 100%; max-height: 200px; object-fit: cover; border-radius: 6px; margin: 0 0 14px; }
.crumb { display: inline-flex; align-items: center; min-height: 44px; margin: -8px 0 -6px; color: var(--muted); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; }
.crumb i { display: none; }
.sub { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; color: var(--muted); font-size: 15px; }
.pill { display: inline-flex; align-items: center; min-height: 24px; padding: 1px 9px 0; border-radius: 3px; font-family: var(--display); font-size: 15px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; background: var(--tape); color: var(--tapeink); }
.pill.calm { background: var(--fg); color: var(--bg); }
.when { margin-top: 18px; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 16px; align-items: center; padding: 14px 16px; border-radius: 6px; background: var(--fg); color: var(--bg); }
.when .cd { min-width: 62px; text-align: center; }
.when .n { color: inherit; font-family: var(--display); font-size: 64px; font-weight: 800; line-height: 0.86; font-variant-numeric: tabular-nums; }
.when .u { margin-top: 6px; font-family: var(--display); font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.16em; opacity: 0.75; }
.when .d { font-family: var(--display); font-size: 25px; font-weight: 700; line-height: 1.08; letter-spacing: 0.01em; }
.when .p { margin-top: 2px; font-size: 14px; opacity: 0.75; }
.when.next { margin-top: 0; padding: 12px 0; border-radius: 0; background: none; color: var(--fg); border-bottom: 1px solid var(--line); }
.when.next .cd { min-width: 78px; }
.when.next .n { font-size: 36px; }
.when.next .u { margin-top: 3px; font-size: 13px; color: var(--muted); opacity: 1; }
.when.next .k, .where .k { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: var(--muted); }
.when.next .d { font-size: 22px; }
.when.next .p { color: var(--muted); opacity: 1; }
.where { display: flex; align-items: center; gap: 12px; padding: 12px 0; }
.where .tx { flex: 1 1 auto; min-width: 0; }
.where b { display: block; font-weight: 600; }

.tabs { position: sticky; top: var(--top); z-index: 4; display: flex; gap: 2px; margin-top: 6px; padding: 8px 12px 0; background: var(--bg); border-bottom: 2px solid var(--fg); overflow-x: auto; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
.tab { flex: 0 0 auto; min-height: 44px; padding: 2px 12px 0; border-radius: 6px 6px 0 0; color: var(--muted); font-family: var(--display); font-weight: 700; font-size: 18px; letter-spacing: 0.1em; text-transform: uppercase; display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.tab[aria-selected="true"] { background: var(--fg); color: var(--bg); }
.tab b { font: 700 11px var(--mono); min-width: 20px; height: 20px; padding: 0 5px; border-radius: 3px; background: var(--tape); color: var(--tapeink); display: inline-grid; place-items: center; letter-spacing: 0; }
.tab[aria-selected="true"] b { background: var(--bg); color: var(--fg); }
.pane { padding: 20px 16px 0; }

.card { margin: 0 0 26px; padding: 12px 0 0; border-top: 2px solid var(--fg); }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 8px; margin: 0 0 26px; }
.tile { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 12px 12px 12px; min-height: 104px; display: flex; flex-direction: column; justify-content: space-between; gap: 6px; }
.tile .k { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.12em; }
.tile .v { font-family: var(--display); font-size: 40px; font-weight: 800; line-height: 0.9; font-variant-numeric: tabular-nums; }
.tile .v small { display: block; margin-top: 5px; font: 500 13px/1.25 var(--body); color: var(--muted); }
.bar { display: block; height: 5px; border-radius: 0; background: var(--line); overflow: hidden; }
.bar i { display: block; height: 100%; background: var(--good); transition: width 0.25s; }
.bar.blue i { background: var(--fg); }
.bar.red i { background: var(--bad); }
.w0 { width: 0; } .w1 { width: 10%; } .w2 { width: 20%; } .w3 { width: 30%; } .w4 { width: 40%; } .w5 { width: 50%; } .w6 { width: 60%; } .w7 { width: 70%; } .w8 { width: 80%; } .w9 { width: 90%; } .w10 { width: 100%; }

.line { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 10px 0; border-top: 1px solid var(--line); }
.line:first-of-type { border-top: 0; padding-top: 0; }
.line:last-child { padding-bottom: 0; }
.line .tx { flex: 1 1 auto; min-width: 0; }
.line .tx b { font-family: var(--display); font-weight: 700; font-size: 22px; line-height: 1.08; letter-spacing: 0.01em; }
.line small, .tx small { display: block; color: var(--muted); font-size: 13px; }
.line.past { opacity: 0.5; }
.date { flex: 0 0 46px; height: 52px; border: 1px solid var(--line); border-radius: 4px; background: var(--card); display: grid; place-items: center; align-content: center; line-height: 1; overflow: hidden; }
.date b { font-family: var(--display); font-size: 25px; font-weight: 800; font-variant-numeric: tabular-nums; }
.date span { font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--bad); letter-spacing: 0.1em; margin-bottom: 2px; }
.tally { flex: 0 0 auto; max-width: 40%; text-align: right; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--good); }
.tally.none { color: var(--muted); }

.opt { padding: 10px 0 12px; border-top: 1px solid var(--line); }
.opt:first-of-type { border-top: 0; padding-top: 2px; }
.opt .top { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; font-weight: 600; margin-bottom: 6px; }
.opt .top span { font-family: var(--display); font-size: 22px; font-weight: 800; line-height: 1; color: var(--fg); font-variant-numeric: tabular-nums; }
.opt .bar { margin-bottom: 8px; }
.who { display: flex; flex-wrap: wrap; gap: 6px; }
.person { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 2px 9px 2px 3px; border: 1px solid var(--line); border-radius: 4px; background: var(--card); font-size: 13px; font-weight: 600; }
.person.me { border-color: var(--fg); box-shadow: inset 0 0 0 1px var(--fg); }
.av { flex: 0 0 22px; width: 22px; height: 22px; border-radius: 3px; display: inline-grid; place-items: center; font: 700 10px var(--body); color: #fff; }
.c0 { background: #1f3fbf; } .c1 { background: #b4471f; } .c2 { background: #6a3fb0; } .c3 { background: #1f7a52; } .c4 { background: #b0356b; } .c5 { background: #0f6f86; }
.wait { margin-top: 12px; padding: 9px 12px; border-radius: 3px; background: var(--tape); color: var(--tapeink); font-size: 13px; font-weight: 600; }
.cta, .go { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; margin: 14px 0 0; padding: 8px 18px; border-radius: 999px; background: var(--accent); color: var(--on); font-weight: 600; text-align: center; }
.cta.ghost { background: var(--card); color: var(--fg); border: 1px solid var(--line); }
.pane > .go { margin: -8px 0 26px; }
.retry { width: auto; margin: 16px auto 0; }

.pick { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 8px 0; border-top: 1px solid var(--line); }
li:first-child > .pick { border-top: 0; }
.box { flex: 0 0 26px; height: 26px; border-radius: 50%; border: 2px solid var(--fg); background: var(--card); display: grid; place-items: center; color: transparent; font-size: 14px; font-weight: 800; line-height: 1; transition: background 0.15s, border-color 0.15s; }
.many .box, .tick .box { border-radius: 4px; }
.pick[aria-pressed="true"] .box { background: var(--fg); border-color: var(--fg); color: var(--bg); }
.tick[aria-pressed="true"] .box { background: var(--good); border-color: var(--good); color: var(--card); }
.tick[aria-pressed="true"] .what { color: var(--muted); text-decoration: line-through; }
.words { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.words .what { font-weight: 500; }
.by { font-size: 13px; color: var(--muted); }
.n { flex: 0 0 auto; font-variant-numeric: tabular-nums; font-weight: 700; color: var(--muted); }
.state { flex: 0 0 auto; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.state.ok { color: var(--good); }

.foot { margin: 4px 0 0; text-align: center; color: var(--muted); font-size: 12px; }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--good); margin-right: 6px; }
.dot.off { background: var(--warn); }
.note { margin: 30vh auto 0; padding: 0 24px; max-width: 340px; text-align: center; color: var(--muted); }
.oops { position: fixed; left: 16px; right: 16px; bottom: calc(16px + var(--bottom)); z-index: 30; padding: 12px 14px; border-radius: 6px; background: var(--fg); color: var(--bg); text-align: center; font-weight: 600; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25); }

.sk { border-radius: 6px; background: var(--card); margin: 0 16px 12px; position: relative; overflow: hidden; }
.sk::after { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, var(--line), transparent); animation: sk 1.2s infinite; }
.sk.a { height: 210px; margin: 0 0 14px; border-radius: 0; } .sk.b { height: 96px; } .sk.c { height: 180px; }
@keyframes sk { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
@media (prefers-reduced-motion: reduce) { .sk::after { animation: none; } * { transition: none !important; } }

.veil { position: fixed; inset: 0; z-index: 20; background: rgba(0, 0, 0, 0.5); display: flex; align-items: flex-end; justify-content: center; }
.sheet { width: 100%; max-width: 640px; max-height: 80vh; overflow-y: auto; background: var(--bg); border-top: 2px solid var(--fg); border-radius: 14px 14px 0 0; padding: 10px 16px calc(20px + var(--bottom)); }
.sheet::before { content: ""; display: block; width: 40px; height: 4px; border-radius: 2px; background: var(--line); margin: 0 auto 14px; }
.sheet h3 { font-size: 12px; font-family: var(--body); font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
.sheet .line { width: 100%; min-height: 60px; }
.here { flex: 0 0 auto; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
`;

const SCRIPT = String.raw`
(function () {
  var app = window.Telegram && window.Telegram.WebApp;
  var main = document.getElementById("main");
  var base = location.pathname.replace(/\/$/, "");
  var shown = null, cur = null, stale = false, sheet = null, tabs = {};
  function tg(f) { try { return f(); } catch (e) { return undefined; } }
  function scheme() {
    var dark = app && app.colorScheme ? app.colorScheme === "dark" : !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.className = dark ? "dark" : "";
    // Telegram's own bars around the page take the page's paper.
    tg(function () { app.setHeaderColor(dark ? "#101114" : "#f6f6f3"); });
    tg(function () { app.setBackgroundColor(dark ? "#101114" : "#f6f6f3"); });
  }
  scheme();
  function haptic(kind) {
    tg(function () {
      var h = app.HapticFeedback;
      if (kind === "tap") h.impactOccurred("light");
      else if (kind === "move") h.selectionChanged();
      else h.notificationOccurred(kind);
    });
  }
  function el(tag, text, cls) {
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function btn(text, cls, tap) {
    var b = el("button", text, cls);
    b.type = "button";
    b.addEventListener("click", tap);
    return b;
  }
  function open(url) {
    if (!/^https:\/\//.test(url)) return;
    try { app.openLink(url); } catch (e) { window.open(url, "_blank", "noopener"); }
  }
  function skeleton() {
    shown = null;
    main.className = "";
    main.replaceChildren(el("div", null, "sk a"), el("div", null, "sk b"), el("div", null, "sk c"), el("div", null, "sk c"));
    main.setAttribute("aria-busy", "true");
  }
  function note(text, retry) {
    shown = null;
    main.className = "";
    main.removeAttribute("aria-busy");
    main.replaceChildren(el("p", text, "note"));
    if (retry) main.appendChild(btn("Try again", "go retry", function () { load(false); }));
  }
  function oops(text) {
    var old = document.querySelector(".oops");
    if (old) old.remove();
    var o = el("div", text, "oops");
    o.setAttribute("role", "status");
    document.body.appendChild(o);
    setTimeout(function () { o.remove(); }, 3500);
  }
  // How long until a moment: the number shown large, its unit, and the same in words.
  function until(at) {
    var ms = at.getTime() - Date.now();
    if (ms <= 0) return ms > -6 * 3600000 ? { n: "Now", u: "", text: "Under way" } : null;
    var m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 1) return { n: String(d), u: d === 1 ? "day" : "days", text: "In " + d + (d === 1 ? " day" : " days") + (h % 24 ? ", " + (h % 24) + " h" : "") };
    if (h >= 1) return { n: String(h), u: h === 1 ? "hour" : "hours", text: "In " + h + " h " + (m % 60) + " min" };
    return { n: String(Math.max(m, 1)), u: "min", text: "In " + Math.max(m, 1) + " min" };
  }
  function ago(iso) {
    var t = new Date(iso);
    if (!iso || isNaN(t)) return "";
    var m = Math.floor((Date.now() - t.getTime()) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    if (m < 1440) return Math.floor(m / 60) + " h ago";
    if (m < 2880) return "yesterday";
    return t.toLocaleDateString([], { day: "numeric", month: "short" });
  }
  function dayTime(at) { return at.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); }
  function lasts(min) {
    if (!min) return "";
    var h = Math.floor(min / 60), m = min % 60;
    return (h ? h + " h" : "") + (h && m ? " " : "") + (m ? m + " min" : "");
  }
  function initials(name) {
    var bits = String(name).trim().split(/\s+/);
    return ((bits[0] || "?").charAt(0) + (bits.length > 1 ? bits[bits.length - 1].charAt(0) : "")).toUpperCase();
  }
  function tint(name) {
    var n = 0;
    for (var i = 0; i < name.length; i++) n = (n * 31 + name.charCodeAt(i)) % 997;
    return "c" + (n % 6);
  }
  function person(name, me) {
    var p = el("span", null, "person" + (me ? " me" : ""));
    p.appendChild(el("span", initials(name), "av " + tint(name)));
    p.appendChild(document.createTextNode(me ? "You" : name));
    return p;
  }
  function bar(part, whole, cls) {
    var b = el("span", null, "bar" + (cls ? " " + cls : ""));
    b.appendChild(el("i", null, "w" + (whole > 0 ? Math.max(part > 0 ? 1 : 0, Math.round((part / whole) * 10)) : 0)));
    return b;
  }
  function card(heading, right) {
    var c = el("section", null, "card");
    if (heading || right) {
      var h = el("h2");
      h.appendChild(el("span", heading || ""));
      if (right) h.appendChild(el("em", right));
      c.appendChild(h);
    }
    return c;
  }
  function row(text, small) {
    var r = el("div", null, "line");
    var t = el("div", null, "tx");
    t.appendChild(el("span", text));
    if (small) t.appendChild(el("small", small));
    r.appendChild(t);
    return r;
  }

  // A countdown card: drawn once, and its words moved along by the clock.
  function countdown(at, next, title) {
    var c = el("div", null, "when" + (next ? " next" : ""));
    c.setAttribute("data-at", at.toISOString());
    var cd = el("div", null, "cd");
    cd.appendChild(el("div", "", "n"));
    cd.appendChild(el("div", "", "u"));
    var words = el("div");
    if (next) words.appendChild(el("div", "Next", "k"));
    words.appendChild(el("div", next ? title : dayTime(at), "d"));
    words.appendChild(el("div", "", "p"));
    c.appendChild(cd);
    c.appendChild(words);
    if (next) c.setAttribute("data-next", dayTime(at));
    tell(c);
    return c;
  }
  function tell(c) {
    var left = until(new Date(c.getAttribute("data-at")));
    var next = c.getAttribute("data-next");
    c.querySelector(".n").textContent = left ? left.n : "✓";
    c.querySelector(".u").textContent = left ? left.u : "";
    c.querySelector(".p").textContent = (next ? next + " · " : "") + (left ? left.text : "Over");
  }
  setInterval(function () { [].forEach.call(document.querySelectorAll("[data-at]"), tell); }, 20000);

  // ---- The blocks, one drawing each.
  function lines(s) {
    var box = card(s.heading);
    s.items.forEach(function (item) { box.appendChild(row(item)); });
    return box;
  }
  var pend = {};
  function pick(cls, on, what, under, n, state, tap) {
    var li = el("li");
    var b = btn(null, "pick " + cls, tap);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.appendChild(el("span", "✓", "box"));
    var words = el("span", null, "words");
    words.appendChild(el("span", what, "what"));
    if (under) words.appendChild(el("span", under, "by"));
    b.appendChild(words);
    if (state) b.appendChild(el("span", state === "saved" ? "Saved" : "Saving…", "state" + (state === "saved" ? " ok" : "")));
    else if (n) b.appendChild(el("span", String(n), "n"));
    li.appendChild(b);
    return li;
  }
  function choices(b) {
    var all = {};
    b.options.forEach(function (o) { o.people.forEach(function (p) { all[p] = 1; }); });
    var n = Object.keys(all).length;
    var box = card(b.heading, n ? n + " answered" : "");
    var list = el("ul");
    b.options.forEach(function (o) {
      list.appendChild(pick(b.multiple ? "many" : "one", o.mine, o.text, o.people.join(", "), o.people.length, pend[b.key + "\n" + o.text], function () {
        if (!b.multiple && !o.mine) b.options.forEach(function (x) { if (x.mine) x.mine = false; });
        o.mine = !o.mine;
        mark(b.key, o.text, o.mine);
      }));
    });
    box.appendChild(list);
    return box;
  }
  function checklist(b) {
    var left = b.items.filter(function (i) { return !i.done; }).length;
    var box = card(b.heading, left ? left + " of " + b.items.length + " to go" : "All done");
    box.appendChild(bar(b.items.length - left, b.items.length));
    var list = el("ul");
    b.items.forEach(function (i) {
      var under = i.done ? [i.by, ago(i.at)].filter(Boolean).join(" · ") : "";
      list.appendChild(pick("tick", i.done, i.text, under, 0, pend[b.key + "\n" + i.text], function () {
        i.done = !i.done;
        i.by = null;
        i.at = null;
        mark(b.key, i.text, i.done);
      }));
    });
    box.appendChild(list);
    return box;
  }
  function poll(p) {
    var total = p.answered + p.waiting.length + (p.waiting_me ? 1 : 0);
    var box = card(p.multiple ? "Pick any" : "Pick one", p.answered + " of " + total + " answered");
    box.appendChild(el("h3", p.question));
    if (p.pick) return answer(p, box, total);
    var most = Math.max.apply(null, p.options.map(function (o) { return o.people.length; }).concat([1]));
    p.options.forEach(function (o, k) {
      var opt = el("div", null, "opt");
      var top = el("div", null, "top");
      top.appendChild(document.createTextNode(o.text));
      top.appendChild(el("span", String(o.people.length)));
      opt.appendChild(top);
      opt.appendChild(bar(o.people.length, most, k === 0 ? "" : k === 1 ? "red" : "blue"));
      if (o.people.length) {
        var who = el("div", null, "who");
        var mine = o.mine;
        // The person's own answer first; their name is among the people once.
        if (mine) who.appendChild(person("You", true));
        var skipped = !mine;
        o.people.forEach(function (name) {
          if (!skipped && name === me()) { skipped = true; return; }
          who.appendChild(person(name, false));
        });
        opt.appendChild(who);
      }
      box.appendChild(opt);
    });
    var waiting = (p.waiting_me ? ["you"] : []).concat(p.waiting);
    if (waiting.length) box.appendChild(el("p", "Not answered yet: " + waiting.join(", "), "wait"));
    if (p.link) box.appendChild(btn(p.waiting_me ? "Answer in the chat" : "Change my answer in the chat", "cta" + (p.waiting_me ? "" : " ghost"), function () {
      haptic("tap");
      try { app.openTelegramLink(p.link); } catch (e) { open(p.link); }
    }));
    return box;
  }
  // Choices under a post in the chat: answered here or there, it is one answer, shown in both.
  function answer(p, box, total) {
    var list = el("ul");
    p.options.forEach(function (o, k) {
      // The person's own name is not read back to them.
      var names = o.people.slice(), at = o.mine ? names.indexOf(me()) : -1;
      if (at >= 0) names.splice(at, 1);
      var under = (o.mine ? ["You"] : []).concat(names).join(", ");
      list.appendChild(pick("one", o.mine, o.text, under, o.people.length, pend["pick:" + p.id + "\n" + o.text], function () {
        var name = me(), now = !o.mine;
        p.options.forEach(function (x) {
          if (!x.mine) return;
          x.mine = false;
          var i = x.people.indexOf(name);
          if (i >= 0) x.people.splice(i, 1);
        });
        if (now) { o.mine = true; o.people.push(name); }
        p.answered += (now ? 1 : 0) - (p.waiting_me ? 0 : 1);
        p.waiting_me = !now;
        haptic("tap");
        pend["pick:" + p.id + "\n" + o.text] = "saving";
        seq = Math.max(seq + 1, Date.now());
        change("/pick", { message: p.id, choice: now ? k : null, seq: seq });
      }));
    });
    box.appendChild(list);
    var waiting = (p.waiting_me ? ["you"] : []).concat(p.waiting);
    if (waiting.length) box.appendChild(el("p", "Not answered yet: " + waiting.join(", "), "wait"));
    box.appendChild(el("p", "The same as the buttons under the post in the chat: an answer in either shows in both.", "by"));
    return box;
  }
  function me() {
    var u = tg(function () { return app.initDataUnsafe.user; });
    return u ? [u.first_name, u.last_name].filter(function (x) { return typeof x === "string" && x.trim(); }).join(" ") : "";
  }
  function polls(b) {
    if (!b.polls.length) {
      var none = card(b.heading);
      none.appendChild(el("p", "Nothing to answer here yet. A question posted in this topic shows up on its own.", "by"));
      return [none];
    }
    return b.polls.map(poll);
  }
  function events(b) {
    var box = card(b.heading);
    var now = Date.now(), flagged = false;
    b.items.forEach(function (i) {
      var at = new Date(i.at);
      if (isNaN(at)) return;
      var r = el("div", null, "line");
      var past = at.getTime() + (i.minutes || 0) * 60000 < now;
      if (past) r.className += " past";
      var d = el("div", null, "date");
      d.appendChild(el("span", at.toLocaleDateString([], { month: "short" })));
      d.appendChild(el("b", String(at.getDate())));
      r.appendChild(d);
      var t = el("div", null, "tx");
      var title = el("b", i.title);
      t.appendChild(title);
      var bits = [at.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }), lasts(i.minutes), i.place].filter(Boolean);
      t.appendChild(el("small", bits.join(" · ")));
      r.appendChild(t);
      if (!past && !flagged && at.getTime() > now) { flagged = true; r.appendChild(el("span", "Next", "pill calm")); }
      else if (i.answer) r.appendChild(el("span", i.answer.answered ? i.answer.text + ": " + i.answer.n : "No answers", "tally" + (i.answer.answered ? "" : " none")));
      box.appendChild(r);
    });
    return box;
  }
  var lists = PageList({
    el: el,
    app: app,
    oops: oops,
    haptic: haptic,
    // An answer that came while a form was open is drawn once the form is put away.
    redraw: function () {
      if (late && !lists.busy()) { var p = late; late = null; return draw(p); }
      if (shown) draw(shown);
    },
    open: open,
    send: function (block, key, edit) { change("/edit", { block: block, key: key, edit: edit }); },
    state: function () { return listState; },
    pdf: function (block) {
      oops("Making the PDF…");
      ask("/pdf", { block: block }, 20000).then(function (r) {
        if (!(r.status === 200 && r.body && r.body.url)) return oops("Couldn't make the PDF. Try again.");
        try { app.downloadFile({ url: r.body.url, file_name: r.body.name }); } catch (e) { open(r.body.url); }
      }, function () { oops("Couldn't make the PDF. Check your connection."); });
    },
  });
  function drawBlock(b) {
    if (b.type === "lines") return [lines(b)];
    if (b.type === "list") return [lists.draw(b)];
    if (b.type === "choices") return [choices(b)];
    if (b.type === "checklist") return [checklist(b)];
    if (b.type === "polls") return polls(b);
    if (b.type === "events") return [events(b)];
    if (b.type === "button" && /^https:\/\//.test(b.url)) return [btn(b.text, "go", function () { open(b.url); })];
    return [];
  }

  // ---- The top of the page.
  function nextEvent(blocks, not) {
    var best = null, now = Date.now();
    blocks.forEach(function (b) {
      if (b.type !== "events") return;
      b.items.forEach(function (i) {
        var t = Date.parse(i.at);
        if (isNaN(t) || t <= now || (not && Math.abs(t - not) < 60000)) return;
        if (!best || t < best.t) best = { t: t, item: i };
      });
    });
    return best;
  }
  function hero(page, head) {
    var box = el("div", null, "hero");
    var many = (page.others || []).length;
    var crumb = many ? btn(null, "crumb", function () { haptic("tap"); pages(true); }) : el("div", null, "crumb");
    crumb.appendChild(el("i", initials(page.group || "?")));
    crumb.appendChild(document.createTextNode((page.group || "") + (many ? " · " + (many + 1) + " pages ▾" : "")));
    box.appendChild(crumb);
    if (head.image_url && /^https:\/\//.test(head.image_url)) {
      var img = el("img");
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () { img.remove(); });
      img.src = head.image_url;
      box.appendChild(img);
    }
    box.appendChild(el("h1", page.title));
    if (head.label || head.subtitle) {
      var sub = el("div", null, "sub");
      if (head.label) sub.appendChild(el("span", head.label, "pill"));
      if (head.subtitle) sub.appendChild(el("span", head.subtitle));
      box.appendChild(sub);
    }
    var at = head.at ? new Date(head.at) : null;
    if (at && isNaN(at)) at = null;
    if (at) box.appendChild(countdown(at, false));
    var next = nextEvent(page.blocks || [], at ? at.getTime() : 0);
    if (next) box.appendChild(countdown(new Date(next.t), true, next.item.title));
    if (head.place) {
      var where = el("div", null, "where");
      var t = el("div", null, "tx");
      t.appendChild(el("div", "Where", "k"));
      t.appendChild(el("b", head.place));
      where.appendChild(t);
      box.appendChild(where);
    }
    return box;
  }
  // The group's other pages, to move to one.
  function pages(on) {
    if (sheet) { sheet.remove(); sheet = null; }
    back();
    if (!on || !shown) return;
    sheet = el("div", null, "veil");
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Pages");
    box.appendChild(el("h3", shown.group || "Pages"));
    [{ id: shown.id, title: shown.title, at: headOf(shown).at || null, here: true }].concat(shown.others || []).forEach(function (p) {
      var r = btn(null, "line", function () { pages(false); if (!p.here) go(p.id); });
      var at = p.at ? new Date(p.at) : null;
      if (at && !isNaN(at)) {
        var d = el("div", null, "date");
        d.appendChild(el("span", at.toLocaleDateString([], { month: "short" })));
        d.appendChild(el("b", String(at.getDate())));
        r.appendChild(d);
      }
      var t = el("div", null, "tx");
      t.appendChild(el("b", p.title));
      var left = at && !isNaN(at) ? until(at) : null;
      if (at && !isNaN(at)) t.appendChild(el("small", left ? left.text : "Over"));
      r.appendChild(t);
      if (p.here) r.appendChild(el("span", "Open now", "here"));
      box.appendChild(r);
    });
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  function headOf(page) { return (page.blocks || []).filter(function (b) { return b.type === "header"; })[0] || {}; }
  // Another page of the group. Changes still on their way belong to the page they were made
  // on, so the move waits for them: nothing of one page is ever drawn on another.
  function go(id) {
    if (waiting || owed.length) return oops("Still saving. Try again in a moment.");
    cur = id === first ? null : id;
    late = null;
    pend = {};
    lists.reset();
    window.scrollTo(0, 0);
    load(false);
  }
  // Telegram's own back button: out of a sheet, a large list, or a page moved to.
  var first = null;
  function back() {
    tg(function () {
      if (sheet || cur || (shown && lists.big(shown.blocks || []))) app.BackButton.show(); else app.BackButton.hide();
    });
  }
  tg(function () {
    app.BackButton.onClick(function () {
      if (sheet) return pages(false);
      var large = shown && lists.big(shown.blocks || []);
      if (large) return lists.close(large);
      if (cur) go(first);
    });
  });

  // ---- The whole page.
  function tabsOf(page) {
    var names = [];
    (page.blocks || []).forEach(function (b) { if (b.tab && names.indexOf(b.tab) < 0) names.push(b.tab); });
    return names;
  }
  function badge(blocks) {
    var n = 0;
    blocks.forEach(function (b) {
      if (b.type === "checklist") n += b.items.filter(function (i) { return !i.done; }).length;
      if (b.type === "polls") n += b.polls.filter(function (p) { return p.waiting_me; }).length;
    });
    return n;
  }
  function tile(b, pickTab) {
    var k = b.tab, v, small, part = 0, whole = 0, cls = "";
    if (b.type === "checklist") {
      whole = b.items.length;
      part = b.items.filter(function (i) { return i.done; }).length;
      v = String(part); small = " of " + whole + " done";
    } else if (b.type === "polls") {
      var p = b.polls[0];
      if (!p) return null;
      whole = p.answered + p.waiting.length + (p.waiting_me ? 1 : 0);
      part = p.answered;
      v = String(part); small = " of " + whole + " answered";
    } else if (b.type === "list") {
      var rows = b.rows.filter(function (r) { return typeof r.divider !== "string" && !r.spare; }).length;
      v = String(rows); small = rows === 1 ? " row" : " rows";
      part = whole = 1; cls = "blue";
    } else return null;
    var t = btn(null, "tile", function () { pickTab(k, true); });
    t.appendChild(el("span", k, "k"));
    var val = el("span", v, "v");
    val.appendChild(el("small", small));
    t.appendChild(val);
    t.appendChild(bar(part, whole, cls));
    return t;
  }
  function draw(page) {
    shown = page;
    main.className = "";
    main.removeAttribute("aria-busy");
    document.title = page.title;
    var blocks = page.blocks || [];
    var large = lists.big(blocks);
    back();
    if (large) return void main.replaceChildren(lists.draw(large));
    var out = [hero(page, headOf(page))];
    var names = tabsOf(page);
    var sel = tabs[page.id] || "";
    if (names.indexOf(sel) < 0) sel = "";
    // From a tile the tab's own things are brought up under the bar; from the bar the page stays where it is, unless the bar is at the top.
    function pickTab(name, up) {
      haptic("move");
      tabs[page.id] = name;
      try { sessionStorage.setItem("tab:" + page.id, name); } catch (e) {}
      var was = document.querySelector(".tabs");
      var stuck = was && was.getBoundingClientRect().top <= 1;
      draw(shown);
      var barEl = document.querySelector(".tabs");
      if (barEl && (up || stuck)) window.scrollTo(0, barEl.offsetTop);
    }
    if (names.length) {
      var strip = el("div", null, "tabs");
      strip.setAttribute("role", "tablist");
      [""].concat(names).forEach(function (name) {
        var t = btn(name || "Overview", "tab", function () { pickTab(name); });
        t.setAttribute("role", "tab");
        t.setAttribute("aria-selected", name === sel ? "true" : "false");
        var n = name ? badge(blocks.filter(function (b) { return b.tab === name; })) : 0;
        if (n) t.appendChild(el("b", String(n)));
        strip.appendChild(t);
      });
      out.push(strip);
    }
    var pane = el("div", null, "pane");
    if (!sel) {
      if (names.length) {
        var tiles = el("div", null, "tiles"), seen = {};
        blocks.forEach(function (b) {
          if (!b.tab || seen[b.tab] || tiles.childNodes.length >= 3) return;
          var t = tile(b, pickTab);
          if (t) { seen[b.tab] = 1; tiles.appendChild(t); }
        });
        if (tiles.childNodes.length) pane.appendChild(tiles);
      }
      (page.sections || []).forEach(function (s) { pane.appendChild(lines(s)); });
    }
    blocks.forEach(function (b) {
      if (b.type === "header" || (b.tab || "") !== sel) return;
      drawBlock(b).forEach(function (x) { pane.appendChild(x); });
    });
    var foot = el("p", null, "foot");
    foot.appendChild(el("span", null, "dot" + (stale ? " off" : "")));
    foot.appendChild(document.createTextNode(stale ? "Couldn't look for changes. Showing what was last loaded." : "Up to date · looks again by itself"));
    pane.appendChild(foot);
    out.push(pane);
    main.replaceChildren.apply(main, out);
    var on = main.querySelector('.tab[aria-selected="true"]');
    if (on && on.scrollIntoView) tg(function () { on.scrollIntoView({ block: "nearest", inline: "nearest" }); });
  }

  // ---- Talking to the app.
  function ask(path, body, ms) {
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, ms);
    body.init_data = app.initData;
    if (!body.page && cur) body.page = cur;
    return fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: stop.signal,
    })
      .then(function (res) {
        return res.json().then(function (b) { return { status: res.status, body: b }; });
      })
      .then(function (r) { clearTimeout(timer); return r; }, function (e) { clearTimeout(timer); throw e; });
  }
  // Each change carries a number that only grows, so the app can tell an old one from a new
  // one. While changes are still on their way the page stays as the person left it: an answer
  // may not hold the others yet. Once the last one is back, its answer is drawn if nothing
  // else was asked meanwhile; otherwise the page is fetched afresh. When a change didn't
  // save, or its answer never came (it may have saved all the same, or may yet), nothing is
  // guessed: the page is read again in the open, and says so (with "Try again") if that
  // fails too. A change whose answer never came is owed: it is sent again, with its own
  // number, before the page is read, so what is then shown is what came of it. A change the
  // app could not take just then (it could not ask Telegram who is in the group) is tried
  // twice more by itself before any of that.
  // The numbers start above the newest the app holds for this person ("seq" in its answers),
  // so a phone whose clock is behind another of theirs is still heard.
  var turn = 0, seq = 0, waiting = 0, mixed = false, failed = "", owed = [], listState = "";
  // While someone is typing in a list's form, an answer is held back ("late") rather than
  // drawn over what they typed; a change of their own after that makes it stale.
  var late = null;
  function answered(page) {
    if (page.seq > seq) seq = page.seq;
    stale = false;
    if (shown && lists.busy()) return void (late = page);
    late = null;
    draw(page);
  }
  function mark(block, item, on) {
    haptic("tap");
    pend[block + "\n" + item] = "saving";
    seq = Math.max(seq + 1, Date.now());
    change("/mark", { block: block, item: item, on: on, seq: seq });
  }
  // Changes to a list go one at a time, in the order they were made: the next is sent when
  // the one before it is answered. When one's answer never comes, it and those waiting
  // behind it are owed together, in that order.
  var line = [], sending = false;
  function change(path, body) {
    // A change belongs to the page it was made on, wherever the person is by the time it is sent again.
    if (cur) body.page = cur;
    var job = { path: path, body: body, mine: ++turn, tries: 0 };
    late = null;
    if (waiting) mixed = true;
    waiting++;
    if (path === "/edit") listState = "saving";
    if (shown) draw(shown);
    if (path === "/edit") {
      if (sending) return void line.push(job);
      sending = true;
    }
    send(job);
  }
  function send(job) {
    ask(job.path, job.body, 15000).then(
      function (r) {
        if (r.status >= 500 && job.tries < 2) {
          job.tries++;
          return void setTimeout(function () { send(job); }, 700 * job.tries);
        }
        settle(job, r, "");
      },
      function () { settle(job, null, "That didn't save. Check your connection."); },
    );
  }
  function settle(job, r, lost) {
    waiting--;
    if (lost) {
      failed = lost;
      owed.push(job);
      if (job.path === "/edit") {
        waiting -= line.length;
        owed = owed.concat(line);
        line = [];
        sending = false;
      }
    } else {
      if (r.status === 404) failed = "gone";
      else if (r.status === 429) failed = "That's enough changes for one day.";
      else if (!(r.status === 200 && r.body && r.body.page)) failed = "That didn't save. Try again.";
      if (job.path === "/edit") {
        var next = line.shift();
        if (next) send(next); else sending = false;
      }
    }
    if (waiting) return;
    var bad = failed, again = mixed || job.mine !== turn;
    failed = "";
    mixed = false;
    // No longer theirs to change, or gone: shown as it now is.
    if (bad) {
      pend = {};
      listState = "";
      haptic("error");
      oops(bad === "gone" ? "That didn't save." : bad);
      return load(false);
    }
    saved();
    if (again) return load(true);
    answered(r.body.page);
  }
  // Every change is in: each thing changed says "Saved" for a moment.
  var fade = null;
  function saved() {
    Object.keys(pend).forEach(function (k) { pend[k] = "saved"; });
    if (listState) listState = "saved";
    clearTimeout(fade);
    fade = setTimeout(function () {
      if (waiting) return;
      pend = {};
      listState = "";
      if (shown && !lists.busy()) draw(shown);
    }, 1800);
  }
  function load(quiet) {
    var mine = ++turn;
    if (!app || !app.initData) return note("Open this from its post in your Telegram group.");
    // In the open: the page's outline while there is nothing to show, else the page dimmed.
    if (!quiet) { if (shown && shown.id === (cur || first)) main.className = "busy"; else skeleton(); }
    function fail(text) {
      if (mine !== turn) return;
      if (!quiet || !shown) return note(text, true);
      if (!stale) { stale = true; if (!lists.busy()) draw(shown); }
    }
    function step() {
      var next = owed[0];
      ask(next ? next.path : "/page", next ? next.body : {}, 15000).then(
        function (r) {
          // Answered, whatever the answer: it is owed no longer.
          if (next && owed[0] === next) owed.shift();
          if (mine !== turn || waiting) return;
          // A form someone is filling in is left alone by a look in the background.
          if (quiet && shown && lists.busy()) return;
          if (r.status === 404) {
            owed = [];
            return note("This page isn't available. It may have been taken down, or it is for people in another group.");
          }
          if (owed.length) return step();
          // What a change sent again answers is the page it was made on, which may not be this one.
          if (r.status === 200 && r.body && r.body.page && (!next || r.body.page.id === (cur || first) || !r.body.page.id)) {
            if (!first) first = r.body.page.id || null;
            if (!(r.body.page.id in tabs)) tabs[r.body.page.id] = tg(function () { return sessionStorage.getItem("tab:" + r.body.page.id); }) || "";
            return answered(r.body.page);
          }
          if (next) return step();
          fail("Couldn't load the page.");
        },
        function () { fail("Couldn't load the page. Check your connection."); },
      );
    }
    step();
  }
  function look() { if (shown && !waiting && !owed.length && !document.hidden && !sheet) load(true); }
  // Brought back after a while: what others marked meanwhile is fetched, and the countdown moves.
  document.addEventListener("visibilitychange", function () { if (!document.hidden && shown) load(true); });
  // Back on a connection: the same.
  window.addEventListener("online", function () {
    if (owed.length && !waiting) load(false);
    else if (shown && !waiting) load(true);
  });
  // And while it is open: what others did shows up by itself.
  setInterval(look, 30000);
  if (app) {
    tg(function () { app.ready(); });
    tg(function () { app.expand(); });
    // A pull down moves a row of a list, it does not put the app away.
    tg(function () { app.disableVerticalSwipes(); });
    tg(function () { app.onEvent("themeChanged", scheme); });
  }
  load(false);
})();
`;

export const pageHtml = (nonce: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">` +
  `<meta name="robots" content="noindex"><title>Page</title>` +
  `<style nonce="${nonce}">${STYLE}${LIST_STYLE}</style>` +
  `<script nonce="${nonce}" src="https://telegram.org/js/telegram-web-app.js"></script></head>` +
  `<body><main id="main"></main><script nonce="${nonce}">${LIST_SCRIPT}${SCRIPT}</script></body></html>`;
