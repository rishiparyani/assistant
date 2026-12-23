// The app Telegram opens inside itself for a page link (decisions "Telegram topics, buttons
// and pages", "Pages from blocks", "A page that is an app"). One self-contained document: it
// asks this app for the page its link names, proving who is asking with what Telegram signed,
// and draws the blocks it gets back (pages.ts). Each kind of block has one well-made drawing
// here, so a page is a short list; blocks that name a tab are shown under it, and the first
// view sums the others up. It moves between the group's pages, looks again by itself while
// open, and says of every change whether it saved.
// Words are only ever set as text (never as markup): what a page says is data.
// It has a look of its own (decision "A page that looks made"): a poster in one deep colour for a top, a
// dock to move between the views, cards on a warm ground; light or dark as Telegram says.
// Both parts are raw strings: no backticks and no "${" inside them.

import { LIST_SCRIPT, LIST_STYLE } from "./page-list.ts";

const STYLE = String.raw`
@font-face { font-family: "Bricolage Grotesque"; font-weight: 500 800; font-display: swap; src: url(/api/telegram/app/font/display.woff2) format("woff2"); }
@font-face { font-family: "Geist"; font-weight: 400 700; font-display: swap; src: url(/api/telegram/app/font/text.woff2) format("woff2"); }
@font-face { font-family: "Geist Mono"; font-weight: 600; font-display: swap; src: url(/api/telegram/app/font/mono.woff2) format("woff2"); }
:root {
  color-scheme: light;
  --bg: #f5f2ec; --card: #ffffff; --fg: #1b1524; --muted: #6f677e; --line: #ebe5db; --soft: #f1ece4;
  --accent: #5b3df5; --on: #ffffff; --link: #5b3df5; --tint: #efeaff;
  --good: #0f9960; --goodsoft: #e0f5ec; --bad: #e5484d; --badsoft: #fde8e8; --warn: #a96500; --warnsoft: #fff1d6;
  --amber: #ffb224; --coral: #ff5d5d; --violet: #8b5cf6;
  --lit: #ffcf5c; --onlit: #2e1f00; --poster: #23164a;
  --shadow: 0 1px 2px rgba(27, 21, 36, 0.04), 0 8px 24px rgba(27, 21, 36, 0.06);
  --display: "Bricolage Grotesque", "Avenir Next", "Segoe UI", system-ui, sans-serif;
  --body: "Geist", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --mono: "Geist Mono", ui-monospace, Menlo, Consolas, monospace;
  --top: calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px));
  --bottom: calc(env(safe-area-inset-bottom, 0px) + var(--tg-safe-area-inset-bottom, 0px));
}
:root.dark {
  color-scheme: dark;
  --bg: #0d0a13; --card: #18141f; --fg: #f4f1f9; --muted: #9c95ad; --line: #272131; --soft: #211b2b;
  --accent: #a796ff; --on: #120e1a; --link: #b3a5ff; --tint: #241d40;
  --good: #3dd68c; --goodsoft: #12301f; --bad: #ff7b7b; --badsoft: #3a1a1d; --warn: #ffc24d; --warnsoft: #33260d;
  --shadow: 0 1px 0 rgba(255, 255, 255, 0.03) inset, 0 8px 24px rgba(0, 0, 0, 0.35);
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
main { max-width: 640px; margin: 0 auto; padding: 0 0 calc(110px + var(--bottom)); }
main.busy { opacity: 0.6; pointer-events: none; }
button { font: inherit; color: inherit; border: 0; background: none; padding: 0; margin: 0; cursor: pointer; text-align: inherit; }
button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
[hidden] { display: none !important; }
.ic { width: 20px; height: 20px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
h1 { margin: 0; font-family: var(--display); font-weight: 800; font-size: clamp(34px, 10vw, 46px); line-height: 1; letter-spacing: -0.03em; text-wrap: balance; }
h2 { margin: 0 0 12px; font-family: var(--display); font-weight: 700; font-size: 20px; line-height: 1.15; letter-spacing: -0.01em; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
h2 .chip.save { flex: 0 0 auto; align-self: center; margin: -12px 0; padding: 0 14px; background: var(--soft); box-shadow: none; font: 600 13px var(--body); letter-spacing: 0; }
h2 .chip.save .ic { width: 16px; height: 16px; }
h2 .acts { flex: 0 0 auto; align-self: center; display: flex; gap: 8px; }
.penb { flex: 0 0 auto; width: 44px; height: 44px; margin: -8px -10px -8px 0; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; background: var(--soft); color: var(--fg); }
.penb .ic { width: 18px; height: 18px; }
.lab { display: block; margin: 12px 0 0; font-size: 12px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted); }
.lab input.clock { margin-top: 4px; }
.sheet .noend { min-height: 44px; margin: 6px 0 0; padding: 0 14px; border-radius: 22px; background: var(--soft); font-size: 14px; font-weight: 600; }
.ownsheet .go.alt.bad { margin-top: 10px; }
.plan .k0 { --k: #5b3df5; } .plan .k1 { --k: #f0743a; } .plan .k2 { --k: #0f9960; } .plan .k3 { --k: #d6457a; } .plan .k4 { --k: #1389b0; } .plan .k5 { --k: #b8860b; }
.plan .line .dot { border-color: var(--k, var(--muted)); background: var(--k, var(--card)); }
.plan .line.k1 .dot, .plan .line.k4 .dot { border-radius: 3px; }
.plan .line.k2 .dot, .plan .line.k5 .dot { border-radius: 2px; transform: rotate(45deg); }
.plan .line .tx { padding: 8px 12px; border-left: 3px solid var(--k, var(--line)); border-radius: 4px 14px 14px 4px; background: var(--soft); background: color-mix(in srgb, var(--k, transparent) 9%, transparent); }
.plan .line.past .tx { border-left-color: var(--line); background: none; }
h2 em { flex: 0 0 auto; font: 500 13px var(--body); color: var(--muted); font-variant-numeric: tabular-nums; }
h3 { margin: 0 0 12px; font-family: var(--display); font-weight: 700; font-size: 22px; line-height: 1.12; letter-spacing: -0.02em; }
ul { list-style: none; margin: 0; padding: 0; }

/* The top: a poster of its own in one deep colour, the same by day and by night. */
.hero { position: relative; overflow: hidden; padding: calc(12px + var(--top)) 18px 18px; border-radius: 0 0 30px 30px; color: #fff; background: var(--poster); }
.hero .topbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 18px; }
.crumb { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; min-width: 0; padding: 0 12px 0 5px; border-radius: 22px; background: rgba(255, 255, 255, 0.14); font-size: 13px; font-weight: 600; }
.crumb { padding-top: 5px; padding-bottom: 5px; }
.crumb > span { min-width: 0; overflow-wrap: anywhere; line-height: 1.25; text-align: left; }
button.pill { min-height: 44px; padding: 3px 9px 3px 14px; border-radius: 22px; gap: 4px; }
button.pill .ic { width: 16px; height: 16px; }
.line.pick b { flex: 1 1 auto; font-weight: 600; }
button.fact.set { align-self: flex-start; align-items: center; max-width: 100%; min-height: 44px; margin: 0; padding: 6px 14px; border-radius: 22px; background: rgba(255, 255, 255, 0.12); color: inherit; text-align: left; flex-wrap: wrap; }
button.fact.set .ic { margin-top: 0; }
.tbc { padding: 2px 8px; border-radius: 9px; background: var(--lit); color: var(--onlit); font-size: 11px; font-weight: 700; letter-spacing: 0.02em; }
.rem .line .ic { color: var(--muted); }
.rem .off { flex: 0 0 auto; width: 44px; height: 44px; margin: -8px -10px -8px 0; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); }
.rem .go { margin-top: 12px; }
.offs { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; }
.offs .yes, .offs .keep { min-height: 44px; padding: 0 14px; border-radius: 22px; font-size: 14px; font-weight: 600; }
.offs .yes { background: var(--badsoft); color: var(--bad); }
.offs .keep { background: var(--soft); color: var(--fg); }
.sethead { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 2px 12px; }
.sethead h2 { margin: 0; font-size: 20px; }
.sethead button { min-height: 44px; padding: 0 16px; border-radius: 22px; background: var(--soft); color: var(--fg); font-size: 14px; font-weight: 600; }
.todoadd { margin-top: 12px; }
.plan .rail { position: relative; padding-left: 22px; }
.plan .rail::before { content: ""; position: absolute; left: 5px; top: 8px; bottom: 8px; width: 2px; border-radius: 1px; background: var(--line); }
.plan .day { margin: 14px 0 2px; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.plan .day:first-child { margin-top: 0; }
.plan .line, .plan .line:first-of-type, .plan .line:last-child { border-top: 0; padding: 8px 0; align-items: flex-start; }
.plan .line.past { opacity: 1; }
.plan .line.past .tx { opacity: 0.5; }
.plan .dot { position: absolute; left: -22px; top: 13px; width: 12px; height: 12px; border-radius: 6px; background: var(--card); border: 2px solid var(--muted); box-sizing: border-box; }
.plan .rail .line.past .dot { background: var(--line); border-color: var(--line); }
.plan .line.next .dot, .plan .line.now .dot { box-shadow: 0 0 0 4px var(--tint); box-shadow: 0 0 0 4px color-mix(in srgb, var(--k, var(--accent)) 24%, transparent); }
.plan .marks { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; }
.plan .marks .tally { max-width: none; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 -4px; }
.chipb { min-height: 44px; padding: 0 16px; border-radius: 22px; background: var(--soft); color: var(--fg); font-size: 15px; font-weight: 600; }
.askrow { display: flex; align-items: center; gap: 12px; min-height: 44px; margin: 12px 2px 0; font-weight: 500; }
.askrow input { width: 22px; height: 22px; flex: 0 0 auto; accent-color: var(--accent); }
li.todo.late .by { color: var(--bad); }
.sheet .fl { display: block; margin: 16px 2px -8px; font-size: 13px; font-weight: 600; color: var(--muted); }
.go.alt { background: var(--soft); color: var(--fg); }
.go.alt:disabled { opacity: 0.4; }
.go.alt.bad { background: var(--badsoft); color: var(--bad); }
.sheet .pair .go { margin-top: 12px; }
.rem .line .tx { overflow-wrap: anywhere; }
.rem.ownsheet .go + .line { margin-top: 14px; }
.own .ownp { padding: 14px 0 12px; border-top: 1px solid var(--line); }
.own h2 + .ownp { border-top: 0; padding-top: 2px; }
.own .ownh { display: flex; align-items: center; gap: 10px; min-height: 44px; }
.own .ownp .av { flex: 0 0 34px; width: 34px; height: 34px; font-size: 12px; }
.own .ownp .tx { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.own .ownp .tx b { display: block; font-weight: 600; }
.own .ownp .tx small { display: block; color: var(--muted); font-size: 13px; }
.own .ownp .chip { flex: 0 0 auto; min-height: 44px; padding: 0 16px; border-radius: 22px; background: var(--soft); font-size: 14px; font-weight: 600; }
.own .ownp .state { flex: 0 0 auto; font-size: 13px; color: var(--muted); }
.own .ownp ul { margin: 6px 0 0 44px; }
.own .ownp li { position: relative; padding: 5px 0 5px 16px; overflow-wrap: anywhere; }
.own .ownp li::before { content: ""; position: absolute; left: 0; top: 14px; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
.own .go { margin-top: 12px; }
.own .ownp li .plus { display: inline-block; margin-left: 8px; padding: 1px 8px; border-radius: 10px; background: var(--tint); color: var(--accent); font-size: 12px; font-weight: 700; vertical-align: 1px; }
.ownsheet .whose { margin-bottom: 10px; }
.ownsheet .grows { margin-top: 2px; }
.ownsheet .grow { display: flex; align-items: center; gap: 6px; margin-top: 10px; }
.ownsheet .grow input.clock { flex: 1 1 auto; min-width: 0; width: auto; margin: 0; }
.ownsheet .grow .step { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 50%; background: var(--soft); color: var(--fg); font-size: 20px; font-weight: 600; line-height: 1; }
.ownsheet .grow .step:disabled { opacity: 0.35; }
.ownsheet .grow .num { flex: 0 0 30px; text-align: center; font-weight: 700; font-size: 15px; color: var(--muted); }
.ownsheet .grow .num.on { color: var(--accent); }
.ownsheet p.sum { text-align: right; font-weight: 600; min-height: 20px; }
.ownsheet input.clock { font: 500 17px var(--body); min-height: 50px; }
.plan button.where { display: flex; align-items: center; gap: 6px; min-height: 44px; margin: 0 0 0 -10px; padding: 4px 10px; border-radius: 14px; color: var(--accent); font-size: 14px; font-weight: 600; text-align: left; overflow-wrap: anywhere; }
.plan button.where .ic { flex: 0 0 16px; width: 16px; height: 16px; }
button.fact.where { flex-wrap: nowrap; }
button.fact.where .ic { flex: 0 0 18px; }
button.fact.where span { flex: 1 1 auto; min-width: 0; text-decoration: underline; text-decoration-color: rgba(255, 255, 255, 0.45); text-underline-offset: 3px; overflow-wrap: anywhere; }
.ownsheet .sure { display: flex; gap: 10px; }
.ownsheet .sure .cta { flex: 1 1 0; }
.ownsheet .sure .yes { background: var(--badsoft); color: var(--bad); }
.ownsheet p.by { margin: 8px 0 0; }
.ownsheet .chips .chip { min-height: 44px; padding: 0 16px; border-radius: 22px; background: var(--soft); font-size: 14px; font-weight: 600; }
.own .cta.ghost { margin-top: 10px; }
.ownsheet textarea.clock { display: block; width: 100%; margin: 10px 0 0; padding: 12px 14px; border: 1px solid var(--line); border-radius: 16px; background: var(--bg); color: var(--fg); font: 500 17px/1.4 var(--body); resize: vertical; }
.sheet.rem .of { margin: 0 0 6px; font-weight: 600; overflow-wrap: anywhere; }
.sheet.rem small { display: block; margin: 10px 0 0; color: var(--muted); font-size: 13px; }
li.todo { display: flex; align-items: center; border-top: 1px solid var(--line); }
li.todo:first-child { border-top: 0; }
li.todo > .pick { flex: 1 1 auto; width: auto; min-width: 0; border-top: 0; }
li.todo > .bell { flex: 0 0 44px; height: 44px; margin-right: -8px; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); }
li.todo.set > .bell { color: var(--accent); }
li.todo > .bell .ic { width: 20px; height: 20px; }
.rem .state { flex: 0 0 auto; font-size: 13px; color: var(--muted); }
.seg { display: flex; gap: 6px; margin: 14px 0 0; padding: 4px; border-radius: 18px; background: var(--soft); }
.seg button { flex: 1 1 0; min-height: 44px; padding: 0 8px; border-radius: 14px; font-weight: 600; font-size: 14px; }
.seg button[aria-pressed="true"] { background: var(--card); box-shadow: var(--shadow); }
.pair { display: flex; gap: 10px; }
.pair > * { flex: 1 1 0; min-width: 0; }
select.clock { appearance: none; -webkit-appearance: none; font-size: 17px; }
input.clock, select.clock { display: block; width: 100%; min-height: 56px; margin: 14px 0 0; padding: 8px 14px; border: 1px solid var(--line); border-radius: 16px; background: var(--bg); color: var(--fg); font: 600 20px var(--body); }
/* A day or a time box: iPhone's Safari draws them at a width of their own and runs past the sheet
   unless their native look is put off (then the box keeps to the width it is given). */
input.clock[type="date"], input.clock[type="time"] { -webkit-appearance: none; appearance: none; min-width: 0; max-width: 100%; text-align: left; }
input.clock[type="date"]::-webkit-date-and-time-value, input.clock[type="time"]::-webkit-date-and-time-value { text-align: left; margin: 0; }
.lab { min-width: 0; }
.crumb i { flex: 0 0 30px; height: 30px; border-radius: 50%; background: rgba(255, 255, 255, 0.92); color: #23164a; display: grid; place-items: center; font-style: normal; font-size: 11px; font-weight: 700; }
.crumb .ic { width: 16px; height: 16px; opacity: 0.8; }
.crumb.back { padding-left: 10px; }
.crumb.back .ic { transform: rotate(90deg); }
.pill { flex: 0 0 auto; display: inline-flex; align-items: center; min-height: 28px; padding: 3px 11px; border-radius: 14px; font-size: 12px; font-weight: 700; letter-spacing: 0.02em; background: var(--lit); color: var(--onlit); }
.pill.calm { background: var(--tint); color: var(--accent); }
.hero > * { position: relative; }
.hero img.back { position: absolute; inset: 0; width: 100%; height: 100%; max-height: none; margin: 0; border-radius: 0; object-fit: cover; filter: blur(5px) saturate(0.9); transform: scale(1.08); }
.hero .backset { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 12px 0 -6px auto; padding: 0 14px; border-radius: 22px; color: #fff; font-size: 14px; font-weight: 600; background: rgba(255, 255, 255, 0.16); }
.hero .backset .ic { width: 18px; height: 18px; }
.hero .shade[hidden] { display: none; }
.backsheet .of { margin: 0 0 6px; color: var(--muted); }
.hero .shade { position: absolute; inset: 0; background: linear-gradient(rgba(20, 12, 44, 0.74), rgba(20, 12, 44, 0.9)); }
.hero img { display: block; width: 100%; max-height: 180px; object-fit: cover; border-radius: 18px; margin: 0 0 16px; }
.sub { margin-top: 8px; font-size: 16px; opacity: 0.85; }
.waiting { position: relative; display: flex; gap: 8px; align-items: flex-start; margin-top: 12px; padding: 9px 12px; border-radius: 14px; background: rgba(255, 255, 255, 0.13); font-size: 14px; line-height: 1.35; }
.waiting::before { content: ""; flex: none; width: 7px; height: 7px; margin-top: 6px; border-radius: 50%; background: #ffc94d; }
.waiting b { font-weight: 700; }
.waiting small { display: block; margin-top: 2px; font-size: 13px; opacity: 0.85; }
.facts { margin-top: 14px; display: flex; flex-direction: column; gap: 8px; }
.fact { display: flex; align-items: flex-start; gap: 9px; font-weight: 500; }
.fact .ic { margin-top: 2px; width: 18px; height: 18px; opacity: 0.8; }
.badges { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 8px; }
.badge { display: inline-flex; align-items: center; gap: 7px; max-width: 100%; min-height: 32px; padding: 5px 12px; border-radius: 16px; background: rgba(255, 255, 255, 0.16); color: inherit; font-size: 14px; font-weight: 600; text-align: left; }
button.badge { min-height: 44px; border-radius: 22px; }
.badge .ic { flex: 0 0 16px; width: 16px; height: 16px; opacity: 0.85; }
.badge small { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; opacity: 0.75; }
.badge span { min-width: 0; overflow-wrap: anywhere; }
.when { margin-top: 18px; }
.digits { display: flex; gap: 8px; }
.dg { flex: 1 1 0; min-width: 0; padding: 12px 6px 10px; border-radius: 18px; text-align: center; background: rgba(255, 255, 255, 0.13); border: 1px solid rgba(255, 255, 255, 0.16); }
.dg b { display: block; font-family: var(--display); font-weight: 800; font-size: 44px; line-height: 0.95; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.dg span { display: block; margin-top: 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.75; }
.dg.word b { font-size: 34px; }
.when > .p { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.when.next { margin-top: 8px; display: flex; align-items: center; gap: 12px; padding: 11px 12px 11px 14px; border-radius: 18px; background: rgba(13, 10, 19, 0.38); }
.pulse { flex: 0 0 10px; height: 10px; border-radius: 50%; background: #ffcf5c; box-shadow: 0 0 0 0 rgba(255, 207, 92, 0.7); animation: pulse 2s infinite; }
@keyframes pulse { to { box-shadow: 0 0 0 10px rgba(255, 207, 92, 0); } }
.when.next .tx { flex: 1 1 auto; min-width: 0; }
.when.next .k { font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.7; }
.when.next .d { font-weight: 600; line-height: 1.2; }
.when.next .p { font-size: 13px; opacity: 0.75; }
.eta { flex: 0 0 auto; padding: 5px 10px; border-radius: 12px; background: rgba(255, 255, 255, 0.16); font: 600 13px var(--mono); white-space: nowrap; }
/* Under a tab the top is only the name and how long is left, and stays in sight. */
.hero.small { position: sticky; top: 0; z-index: 5; padding-bottom: 14px; border-radius: 0 0 22px 22px; }
.hero.small .topbar { margin-bottom: 8px; }
.hero.small h1 { font-size: 24px; letter-spacing: -0.02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* The way back from a view to the page's first one: one button at the foot, under the thumb. */
.tabs { position: fixed; left: 50%; bottom: calc(14px + var(--bottom)); z-index: 6; transform: translateX(-50%); display: flex; padding: 6px; border-radius: 30px; background: var(--fg); color: var(--bg); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28); }
.tab { flex: 0 0 auto; min-width: 50px; height: 48px; padding: 0 16px 0 12px; border-radius: 24px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; font-weight: 600; font-size: 14px; white-space: nowrap; }
.tab .ic { width: 20px; height: 20px; }
/* While something is being typed the bar is put away: it would sit on the field above the keys. */
.typing .tabs { display: none; }
.pane { padding: 16px 14px 0; }

.card { background: var(--card); border-radius: 24px; padding: 18px; margin: 0 0 12px; box-shadow: var(--shadow); }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 0 0 12px; }
.tile { position: relative; background: var(--card); border-radius: 22px; padding: 12px; box-shadow: var(--shadow); display: flex; flex-direction: column; align-items: stretch; gap: 8px; min-width: 0; text-align: left; }
.tile.due { box-shadow: var(--shadow), inset 0 0 0 2px var(--coral); }
.tile { --k: var(--accent); --ks: var(--tint); }
.tile.c-polls { --k: #0f9960; --ks: #e0f5ec; } .tile.c-checklist { --k: #2f6fed; --ks: #e4edff; }
.tile.c-list { --k: #5b3df5; --ks: #efeaff; } .tile.c-events { --k: #c26a00; --ks: #fff1d6; }
.tile.c-media { --k: #e0457b; --ks: #ffe6ef; } .tile.c-money { --k: #0e8f8f; --ks: #dcf5f3; }
.tile.c-own { --k: #b0489d; --ks: #fae6f6; } .tile.c-choices { --k: #7a4ce0; --ks: #f0e9ff; }
.tile.c-lines { --k: #55607a; --ks: #e9edf5; } .tile.c-button { --k: #0e8f8f; --ks: #dcf5f3; }
:root.dark .tile.c-polls { --k: #3dd68c; --ks: #12301f; } :root.dark .tile.c-checklist { --k: #7fa8ff; --ks: #17233f; }
:root.dark .tile.c-list { --k: #a796ff; --ks: #241d40; } :root.dark .tile.c-events { --k: #ffc24d; --ks: #33260d; }
:root.dark .tile.c-media { --k: #ff8fb3; --ks: #3a1826; } :root.dark .tile.c-money { --k: #4fd1cf; --ks: #0f2e2e; }
:root.dark .tile.c-own { --k: #e59bd6; --ks: #351a30; } :root.dark .tile.c-choices { --k: #c0a6ff; --ks: #281d44; }
:root.dark .tile.c-lines { --k: #a9b4cc; --ks: #1e2330; } :root.dark .tile.c-button { --k: #4fd1cf; --ks: #0f2e2e; }
.tile .dial.plain { background: var(--ks); color: var(--k); }
.tile .ring circle { stroke: var(--ks); } .tile .ring .on, .tile .ring.blue .on { stroke: var(--k); }
.tile.wide { grid-column: 1 / -1; padding: 14px; }
.tile.wide .dial { width: 48px; height: 48px; } .tile.wide .dial b { font-size: 18px; } .tile.wide .k { font-size: 18px; }
.tile.wide .v small { -webkit-line-clamp: 3; }
.tile.none { flex-direction: row; align-items: center; gap: 10px; padding: 8px 12px 8px 8px; min-height: 56px; background: transparent; box-shadow: inset 0 0 0 1.5px var(--line); }
.tile.none .th { flex: 1 1 auto; } .tile.none .dial { width: 36px; height: 36px; } .tile.none .k { font-size: 15px; color: var(--muted); }
.tile.none .v { flex: 0 0 auto; } .tile.none .v small.top { margin: 0; color: var(--muted); font-weight: 500; font-size: 12px; }
.tile .tgo { position: absolute; top: 14px; right: 10px; width: 16px; height: 16px; color: var(--muted); opacity: 0.55; transform: rotate(-90deg); }
.tile.due .tgo, .tile.none .tgo { display: none; }
.tile .th { display: flex; align-items: center; gap: 10px; min-width: 0; }
.tile i { position: absolute; top: 8px; right: 8px; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 10px; background: var(--coral); color: #fff; font: 600 11.5px/20px var(--body); font-style: normal; text-align: center; font-variant-numeric: tabular-nums; }
.dial { position: relative; flex: 0 0 auto; width: 40px; height: 40px; display: grid; place-items: center; }
.dial b { font-family: var(--display); font-weight: 800; font-size: 15px; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.dial.plain { border-radius: 50%; background: var(--soft); }
.dial.plain .ic { width: 20px; height: 20px; }
.ring { position: absolute; inset: 0; width: 100%; height: 100%; fill: none; stroke-width: 4.5; stroke-linecap: round; }
.ring circle { stroke: var(--soft); }
.ring .on { stroke: var(--good); transition: stroke-dasharray 0.4s; }
.ring.blue .on { stroke: var(--accent); }
.tile .v { display: flex; flex-direction: column; min-width: 0; max-width: 100%; }
.tile .k { flex: 1 1 auto; min-width: 0; font-weight: 600; font-size: 16px; line-height: 1.2; overflow-wrap: anywhere; }
.tile .v small { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; margin-top: 2px; font-size: 13px; line-height: 1.35; color: var(--muted); }
.tile .v small.top { color: var(--fg); font-weight: 500; }
/* What is pressed rather than read (a link out) sits in the top, beside the way to the settings. */
.hero .acts { position: relative; display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin: 12px 0 -6px; }
.hero .acts .go { flex: 1 1 auto; width: auto; min-height: 44px; margin: 0; background: #fff; color: #1b1430; }
.hero .acts .backset { flex: 0 0 auto; margin: 0 0 0 auto; }
.bar { display: block; height: 8px; border-radius: 4px; background: var(--soft); overflow: hidden; }
.bar i { display: block; height: 100%; border-radius: 4px; background: var(--good); transition: width 0.25s; }
.bar.blue i { background: var(--accent); }
.bar.red i { background: var(--bad); }
.w0 { width: 0; } .w1 { width: 10%; } .w2 { width: 20%; } .w3 { width: 30%; } .w4 { width: 40%; } .w5 { width: 50%; } .w6 { width: 60%; } .w7 { width: 70%; } .w8 { width: 80%; } .w9 { width: 90%; } .w10 { width: 100%; }

.line { position: relative; display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 11px 0; border-top: 1px solid var(--line); }
.line:first-of-type { border-top: 0; padding-top: 0; }
.line:last-child { padding-bottom: 0; }
.line .tx { flex: 1 1 auto; min-width: 0; }
.line .tx b { display: block; font-weight: 600; line-height: 1.25; }
.line small, .tx small { display: block; color: var(--muted); font-size: 13px; }
.line.past { opacity: 0.5; }
.date { flex: 0 0 48px; height: 52px; border-radius: 16px; background: var(--soft); display: grid; place-items: center; align-content: center; line-height: 1; }
.date b { font-family: var(--display); font-size: 21px; font-weight: 800; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.date span { margin-bottom: 3px; font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--coral); letter-spacing: 0.08em; }
.tally { flex: 0 0 auto; max-width: 40%; padding: 4px 9px; border-radius: 10px; background: var(--goodsoft); text-align: right; font-size: 12px; font-weight: 600; color: var(--good); }
.tally.none { background: var(--soft); color: var(--muted); }

.stack { display: flex; gap: 3px; height: 12px; margin: 0 0 14px; }
.stack i { flex: 1 1 0; min-width: 6px; border-radius: 6px; }
.o0 { background: var(--good); } .o1 { background: var(--coral); } .o2 { background: var(--violet); } .o3 { background: var(--amber); }
.stack .open { background: var(--soft); }
.opt { padding: 10px 0; border-top: 1px solid var(--line); }
.opt:first-of-type { border-top: 0; padding-top: 0; }
.opt .top { display: flex; align-items: center; gap: 9px; font-weight: 600; margin-bottom: 8px; }
.opt .top .sw { flex: 0 0 10px; height: 10px; border-radius: 50%; }
.opt .top span { margin-left: auto; font-family: var(--display); font-size: 20px; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
.opt .top:last-child { margin-bottom: 0; }
.who { display: flex; flex-wrap: wrap; gap: 6px; }
.person { display: inline-flex; align-items: center; gap: 7px; min-height: 32px; padding: 3px 11px 3px 3px; border-radius: 16px; background: var(--soft); font-size: 13px; font-weight: 500; }
.person.me { background: var(--tint); color: var(--accent); font-weight: 600; }
.av { flex: 0 0 26px; width: 26px; height: 26px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 10px; font-weight: 700; color: #fff; }
.c0 { background: #5b3df5; } .c1 { background: #f0743a; } .c2 { background: #d6457a; } .c3 { background: #0f9960; } .c4 { background: #1389b0; } .c5 { background: #b8860b; }
.wait { margin: 12px 0 0; padding: 10px 12px; border-radius: 14px; background: var(--warnsoft); color: var(--warn); font-size: 13px; font-weight: 500; }
.cta, .go { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 50px; margin: 14px 0 0; padding: 8px 18px; border-radius: 25px; background: var(--fg); color: var(--bg); font-weight: 600; text-align: center; }
.cta.ghost { background: var(--soft); color: var(--fg); }
.pane > .go { margin: 0 0 12px; }
.go .ic { width: 18px; height: 18px; }
.retry { width: auto; margin: 16px auto 0; }

.pick { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 9px 0; border-top: 1px solid var(--line); }
li:first-child > .pick { border-top: 0; }
.box { flex: 0 0 28px; height: 28px; border-radius: 50%; border: 2px solid var(--line); background: var(--soft); display: grid; place-items: center; color: transparent; font-size: 14px; font-weight: 800; line-height: 1; transition: background 0.15s, border-color 0.15s, transform 0.15s; }
.many .box, .tick .box { border-radius: 10px; }
.pick[aria-pressed="true"] .box { background: var(--accent); border-color: var(--accent); color: var(--on); transform: scale(1.06); }
.tick[aria-pressed="true"] .box { background: var(--good); border-color: var(--good); color: #fff; }
.tick[aria-pressed="true"] .what { color: var(--muted); text-decoration: line-through; }
.words { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.words .what { font-weight: 500; }
.by { font-size: 13px; color: var(--muted); }
.card > .by { margin: 12px 0 0; }
.n { flex: 0 0 auto; font-variant-numeric: tabular-nums; font-weight: 600; color: var(--muted); }
.state { flex: 0 0 auto; font-size: 12px; font-weight: 600; color: var(--muted); }
.state.ok { color: var(--good); }

.foot { margin: 8px 0 0; text-align: center; color: var(--muted); font-size: 12px; }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--good); margin-right: 6px; }
.dot.off { background: var(--warn); }
.note { margin: 30vh auto 0; padding: 0 24px; max-width: 340px; text-align: center; color: var(--muted); }
.oops { position: fixed; left: 16px; right: 16px; bottom: calc(86px + var(--bottom)); z-index: 30; padding: 12px 16px; border-radius: 18px; background: var(--fg); color: var(--bg); text-align: center; font-weight: 500; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.3); }

.sk { border-radius: 24px; background: var(--card); margin: 0 14px 12px; position: relative; overflow: hidden; }
.sk { animation: sk 1.2s ease-in-out infinite alternate; }
.sk.a { height: 300px; margin: 0 0 16px; border-radius: 0 0 30px 30px; } .sk.b { height: 110px; } .sk.c { height: 180px; }
@keyframes sk { from { opacity: 1; } to { opacity: 0.45; } }
/* Coming in: a page, a view of it, or the large view arrives once, its parts one after
   another; looking again for changes moves nothing. */
@keyframes rise { from { opacity: 0; transform: translateY(10px); } }
@keyframes fade { from { opacity: 0; } }
#main.enter > * { animation: rise 0.32s cubic-bezier(0.2, 0.8, 0.25, 1) both; }
#main.enter > :nth-child(2) { animation-delay: 0.04s; }
#main.enter > :nth-child(3) { animation-delay: 0.08s; }
#main.enter > :nth-child(n+4) { animation-delay: 0.12s; }
#main.enter .tile { animation: rise 0.32s cubic-bezier(0.2, 0.8, 0.25, 1) both; }
#main.enter .tile:nth-child(2) { animation-delay: 0.03s; } #main.enter .tile:nth-child(3) { animation-delay: 0.06s; }
#main.enter .tile:nth-child(4) { animation-delay: 0.09s; } #main.enter .tile:nth-child(5) { animation-delay: 0.12s; }
#main.enter .tile:nth-child(n+6) { animation-delay: 0.15s; }
#main.stage.enter > * { animation: fade 0.25s ease-out both; }
/* The button at the foot is placed with a transform of its own: it only fades in. */
#main.enter > .tabs { animation: fade 0.3s ease-out both; }
.tile, .cta, .go, .tab, .chip, .line, .item, button.pill, button.badge { transition: transform 0.12s ease-out, background-color 0.18s, opacity 0.18s; }
.tile:active, .cta:active, .go:active, .tab:active, .chip:active, button.pill:active, button.badge:active { transform: scale(0.97); }
.box { transition: background-color 0.18s, border-color 0.18s, color 0.18s; }
.oops { animation: rise 0.22s ease-out; }
@keyframes pop { from { transform: scale(0.6); } 60% { transform: scale(1.15); } }
.box.pop { animation: pop 0.28s ease-out; }
@media (prefers-reduced-motion: reduce) { .sk, .pulse, .veil, .veil .sheet, .oops, .box.pop, #main.enter > *, #main.enter .tile { animation: none !important; } * { transition: none !important; } }

.veil { position: fixed; inset: 0; z-index: 20; background: rgba(13, 10, 19, 0.55); display: flex; align-items: flex-end; justify-content: center; animation: veilin 0.2s ease-out; }
.veil .sheet { animation: sheetin 0.3s cubic-bezier(0.2, 0.85, 0.25, 1); }
.veil.swap, .veil.swap .sheet { animation: none; }
.veil.out { pointer-events: none; animation: veilout 0.2s ease-in forwards; }
.veil.out .sheet { animation: sheetout 0.2s ease-in forwards; }
@keyframes veilin { from { opacity: 0; } }
@keyframes veilout { to { opacity: 0; } }
@keyframes sheetin { from { transform: translateY(100%); } }
@keyframes sheetout { to { transform: translateY(100%); } }
.sheet { width: 100%; max-width: 640px; max-height: 80vh; max-height: calc(100dvh - var(--top, 0px) - 16px); overflow-y: auto; background: var(--card); border-radius: 28px 28px 0 0; padding: 10px 18px calc(20px + var(--bottom)); }
.sheet::before { content: ""; display: block; width: 40px; height: 4px; border-radius: 2px; background: var(--line); margin: 0 auto 16px; }
.sheet h3 { font: 600 12px var(--body); letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); }
.sheet .line, .pgs .line { width: 100%; min-height: 64px; }
.pgs .line { border-left: 0; border-right: 0; border-bottom: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.pgs .line:first-of-type { border-top: 0; }
.pgs .line .tx { overflow-wrap: anywhere; }
.tips .line { min-height: 52px; display: flex; align-items: center; gap: 10px; }
.tips .line .tx { flex: 1; min-width: 0; }
.tips .line svg { flex: none; opacity: .5; transform: rotate(-90deg); }
.sheet.howto h3 { font: 700 19px/1.25 var(--display); letter-spacing: -0.01em; text-transform: none; color: var(--fg); overflow-wrap: anywhere; }
.sheet.howto .how { margin: 8px 0 14px; line-height: 1.45; overflow-wrap: anywhere; }
.sheet.howto .cta, .sheet.howto .go { width: 100%; margin-top: 10px; }
.sheet.howto img { display: block; width: 100%; max-height: 46vh; object-fit: contain; border-radius: 14px; margin: 0 0 12px; background: rgba(127,127,127,.12); }
.pgs .line .here { max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.upnext .line, .cal .line { width: 100%; border-left: 0; border-right: 0; border-bottom: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.upnext .line .tx, .cal .line .tx { overflow-wrap: anywhere; }
.upnext .line.first .tx b { font: 700 19px/1.2 var(--display); letter-spacing: -0.01em; }
.upnext .line .here { max-width: 40%; text-align: right; }
.nextup { display: flex; flex-direction: column; align-items: stretch; gap: 6px; width: 100%; margin: 0 0 12px; padding: 18px 18px 16px; border: 0; border-radius: 26px; background: var(--poster, #23164a); color: #fff; font: inherit; text-align: left; cursor: pointer; box-shadow: var(--shadow); transition: transform 0.12s ease-out; }
.nextup:active { transform: scale(0.98); }
.nextup > * { pointer-events: none; }
.nextup .nh { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 26px; }
.nextup .nh small { font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; opacity: 0.7; }
.nextup > b { font: 800 26px/1.12 var(--display); letter-spacing: -0.02em; overflow-wrap: anywhere; }
.nextup .when { font-size: 14px; opacity: 0.82; overflow-wrap: anywhere; }
.nextup .needs { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.nextup .need { display: inline-flex; align-items: center; gap: 7px; min-height: 30px; padding: 4px 11px; border-radius: 15px; background: rgba(255, 255, 255, 0.13); font-size: 13px; font-weight: 600; }
.nextup .need.hot::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: #ffc94d; }
.nextup .nf { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; padding-top: 12px; border-top: 1px solid rgba(255, 255, 255, 0.16); }
.nextup .left { font: 800 20px var(--display); letter-spacing: -0.01em; }
.nextup .open { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 14px; border-radius: 18px; background: #fff; color: #23164a; font-size: 14px; font-weight: 700; }
.nextup .open .ic { width: 16px; height: 16px; }
.cal .calh { display: flex; align-items: center; gap: 8px; margin: -4px 0 10px; }
.cal .calh h2 { flex: 1 1 auto; margin: 0; justify-content: center; font-size: 18px; }
.cal .step { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 22px; background: var(--soft); display: inline-flex; align-items: center; justify-content: center; }
.cal .step.prev .ic { transform: rotate(90deg); }
.cal .step.next .ic { transform: rotate(-90deg); }
.cal .calg { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.cal .wd { padding: 4px 0; text-align: center; font-size: 11px; font-weight: 600; color: var(--muted); }
.cal .day { position: relative; min-height: 44px; display: flex; align-items: center; justify-content: center; border-radius: 14px; font-size: 15px; font-variant-numeric: tabular-nums; color: var(--muted); }
.cal .day.has { color: var(--fg); font-weight: 600; background: var(--soft); }
.cal .day.today { box-shadow: inset 0 0 0 2px var(--accent); color: var(--fg); }
.cal .day.on { background: var(--fg); color: var(--bg); }
.cal .day .dot { position: absolute; bottom: 6px; left: 50%; width: 5px; height: 5px; margin-left: -2.5px; border-radius: 3px; background: var(--muted); }
.cal .day .dot.main { background: var(--coral); }
.cal .calg + .line { margin-top: 10px; }
.nums .mc b { font-variant-numeric: tabular-nums; }
.pgs .old, .sheet .old { margin-top: 12px; border-top: 1px solid var(--line); }
.pgs .old > .fold, .sheet .old > .fold { width: 100%; min-height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 8px; border: 0; background: none; color: var(--muted); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
.pgs .old .line, .sheet .old .line { opacity: 0.6; }
.shots { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 12px; }
@media (min-width: 700px) { .shots { grid-template-columns: repeat(5, 1fr); } }
.shot { position: relative; aspect-ratio: 1; min-width: 0; border-radius: 14px; overflow: hidden; background: var(--soft); color: var(--muted); display: grid; place-items: center; }
.shot img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.shot .ic { position: relative; width: 30px; height: 30px; }
.shot.on img { opacity: 0.55; transform: scale(0.9); border-radius: 10px; }
.shot img { transition: transform 0.15s ease-out, opacity 0.15s; }
.shot .bestm { position: absolute; left: 5px; top: 5px; width: 22px; height: 22px; border-radius: 50%; background: var(--lit); color: var(--onlit); display: grid; place-items: center; }
.shot .bestm .ic { width: 13px; height: 13px; fill: currentColor; }
.shot .tick { position: absolute; right: 5px; top: 5px; width: 24px; height: 24px; border-radius: 50%; border: 2px solid #fff; background: rgba(13, 10, 19, 0.35); color: #fff; display: grid; place-items: center; }
.shot.on .tick { background: var(--accent); border-color: var(--accent); }
.shot .tick .ic { width: 22px; height: 22px; }
.media .libtop { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.media .libtop .go { flex: 1 1 auto; min-width: 0; margin: 0; }
.media .libtop .libsel { flex: 0 0 auto; min-height: 52px; padding: 0 18px; border-radius: 26px; background: var(--soft); box-shadow: none; }
.media .libtop .libsel[aria-pressed="true"] { background: var(--fg); color: var(--bg); }
.media .libf { margin: 12px 0 0; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding: 2px; }
.media .libf::-webkit-scrollbar { display: none; }
.media .libf .chip { flex: 0 0 auto; background: var(--soft); box-shadow: none; }
.media .libf .chip[aria-pressed="true"] { background: var(--fg); color: var(--bg); }
.media .libf .chip .ic { width: 15px; height: 15px; }
.libg { display: flex; align-items: center; gap: 8px; min-height: 44px; margin-top: 14px; }
.libg b { min-width: 0; font-weight: 700; overflow-wrap: anywhere; }
.libg span { flex: 1 1 auto; color: var(--muted); font-size: 13px; }
.libg .chip { flex: 0 0 auto; background: var(--soft); box-shadow: none; }
.libg + .shots { margin-top: 4px; }
.libbar { position: sticky; bottom: calc(10px + var(--bottom)); z-index: 4; display: flex; align-items: center; gap: 4px; margin: 14px -6px 0; padding: 6px 6px 6px 14px; border-radius: 26px; background: var(--fg); color: var(--bg); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28); }
.libbar .n { flex: 1 1 auto; min-width: 0; font-size: 13px; font-weight: 600; }
.libbar .act { flex: 0 0 auto; min-width: 48px; min-height: 48px; padding: 4px 6px; border-radius: 16px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; color: inherit; font-size: 11px; font-weight: 600; }
.libbar .act .ic { width: 20px; height: 20px; }
.libbar .act:disabled { opacity: 0.35; }
.libbar .act.lit { color: var(--lit); }
.libbar .act.bad:not(:disabled) { color: #ff9a8f; }
.picking .tabs { display: none; }
.card.lit, .list.lit { animation: lit 1.6s ease-out 0.3s 2 both; }
@keyframes lit { 0%, 100% { box-shadow: var(--shadow); } 40% { box-shadow: 0 0 0 3px var(--accent), var(--shadow); } }
@media (prefers-reduced-motion: reduce) { .card.lit, .list.lit { animation: none; } }
.shot.film .ic { padding: 6px; border-radius: 50%; background: rgba(13, 10, 19, 0.6); color: #fff; fill: #fff; width: 40px; height: 40px; }
.none { margin-top: 10px; color: var(--muted); }
.ups { margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
.up { display: flex; flex-direction: column; gap: 6px; }
.up .tx { display: flex; justify-content: space-between; gap: 10px; font-size: 14px; }
.up .tx span { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.up .tx em { flex: 0 1 auto; font-style: normal; color: var(--muted); text-align: right; }
.up.bad > .tx:first-child { flex-direction: column; gap: 2px; }
.up.bad > .tx:first-child em { text-align: left; }
.up.bad .tx em { color: var(--bad, #c0392b); }
.up button { align-self: flex-start; min-height: 44px; padding: 0 16px; border-radius: 22px; background: var(--soft); font-weight: 600; }
.veil.view { align-items: stretch; background: #0d0a13; }
.look { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; color: #fff; padding: calc(8px + var(--top)) 0 calc(12px + var(--bottom)); }
.look .bar2 { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 10px; }
.look .bar2 button { min-width: 44px; min-height: 44px; padding: 0 12px; border-radius: 22px; background: rgba(255, 255, 255, 0.14); color: #fff; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-weight: 600; }
.look .bar2 button:disabled { opacity: 0.35; }
.look .bar2 .ic { width: 20px; height: 20px; }
.look .stage { flex: 1 1 auto; min-height: 0; display: grid; place-items: center; padding: 8px 0; }
.look .stage img, .look .stage video { max-width: 100%; max-height: 100%; object-fit: contain; }
.look .cap { padding: 0 16px; font-size: 14px; opacity: 0.8; overflow-wrap: anywhere; }
.money h4 { margin: 20px 0 6px; font: 600 12px var(--body); letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); }
.money .msum { display: flex; flex-wrap: wrap; gap: 8px; }
.money .mc { flex: 1 1 auto; max-width: 100%; padding: 12px; border-radius: 16px; background: var(--soft); }
.money .mc small { display: block; font-size: 12px; color: var(--muted); }
.money .mc b { display: block; margin-top: 2px; font: 700 17px var(--display); letter-spacing: -0.01em; white-space: nowrap; }
.money .mc.good b { color: var(--good); }
.money .mc.bad b { color: var(--bad); }
.money .mrow { width: 100%; border-top: 1px solid var(--line); padding: 10px 0; }
.money h4 + .mrow { border-top: 0; }
.money .mrow .av { flex: 0 0 34px; width: 34px; height: 34px; font-size: 12px; }
.money .mrow .amt { flex: 0 0 auto; font: 600 15px var(--mono); white-space: nowrap; }
.money .mrow .amt.wait { color: var(--warn); }
.money .est { margin: 8px 0 0; color: var(--warn); }
.money .mrow.long { flex-wrap: wrap; row-gap: 6px; }
.money .mrow.long .tx { flex: 1 1 100%; }
.money .mc b { white-space: normal; }
.money .mrow.done { opacity: 0.6; }
.money .mrow .chip { flex: 0 0 auto; min-height: 44px; padding: 0 16px; border-radius: 22px; background: var(--soft); font-size: 14px; font-weight: 600; }
.money .mrow .chip:disabled { opacity: 0.4; }
.money .mrow .chip.on { background: var(--fg); color: var(--bg); }
.paysheet .payamt { margin: 4px 0 0; font: 800 34px/1.1 var(--display); letter-spacing: -0.02em; }
.paysheet .payid { margin: 14px 0 0; padding: 12px 14px; border-radius: 16px; background: var(--soft); font: 500 15px/1.4 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.money .sure { display: flex; gap: 10px; }
.money .sure .cta { flex: 1 1 0; }
.ownsheet .chips .chip.on { background: var(--fg); color: var(--bg); }
.ownsheet .chips .chip { display: block; max-width: 100%; line-height: 44px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sheet .fl + .chips { margin-top: 16px; }
.mpeople .mperson { padding: 12px 0; border-top: 1px solid var(--line); }
.mpeople .mperson:first-child { border-top: 0; }
.mpeople .mperson b { display: block; overflow-wrap: anywhere; }
.mpeople .mset { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
.mpeople .step { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 22px; background: var(--soft); font-size: 20px; font-weight: 600; text-align: center; }
.mpeople .n { flex: 0 0 62px; text-align: center; font-size: 14px; color: var(--muted); }
.mpeople .mset input.clock { flex: 1 1 0; min-width: 0; margin: 0; }
.mpeople .off { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); }
.madd { align-items: center; margin-top: 10px; }
.madd .go { flex: 0 0 96px; margin: 0; }
.madd input.clock { margin: 0; }
.here { flex: 0 0 auto; padding: 4px 9px; border-radius: 10px; background: var(--tint); font-size: 12px; font-weight: 600; color: var(--accent); }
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
    // Telegram's own bar above the page takes the colour of the page's top.
    tg(function () { app.setHeaderColor("#23164a"); });
    tg(function () { app.setBackgroundColor(dark ? "#0d0a13" : "#f5f2ec"); });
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
  // Small drawings, made of lines (never markup from a page's words).
  var ICONS = {
    home: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z",
    people: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.87M15.5 3.13a3.5 3.5 0 0 1 0 6.75",
    check: "M8.5 12.5l2.5 2.5 5-5.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
    list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
    cal: "M7 3v3M17 3v3M4 9h16M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
    text: "M5 7h14M5 12h14M5 17h9",
    image: "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM4 16l4.5-4.5 4 4 2.5-2.5L20 18M9 9.5h.01",
    doc: "M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4M9 12h6M9 16h6",
    vote: "M5 6h4v4H5zM5 14h4v4H5zM13 8h6M13 16h6M6 16l1 1 2-2",
    link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    note: "M5 4h14a1 1 0 0 1 1 1v9l-6 6H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM20 14h-5a1 1 0 0 0-1 1v5",
    flag: "M6 21V4M6 5h11l-2 4 2 4H6",
    star: "M12 4l2.5 5.2 5.5.8-4 4 1 5.6-5-2.7-5 2.7 1-5.6-4-4 5.5-.8z",
    tag: "M4 5a1 1 0 0 1 1-1h6l9 9-7 7-9-9zM8.5 8.5h.01",
    pin: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5",
    expand: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    rows: "M4 6h16M4 10h16M4 14h16M4 18h16",
    down: "M12 4v11M7 11l5 5 5-5M5 20h14",
    dots: "M5 12h.01M12 12h.01M19 12h.01",
    up: "M12 20V9M7 13l5-5 5 5M5 4h14",
    copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
    pen: "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4",
    arrow: "M7 17L17 7M9 7h8v8",
    chev: "M6 9l6 6 6-6",
    plus: "M12 5v14M5 12h14",
    undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
    grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
    x: "M6 6l12 12M18 6L6 18",
    play: "M8 5.5v13l11-6.5z",
    bin: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
    gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
    bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0",
    shirt: "M9 4l3 2.5L15 4l5 3.5-2.5 3.5L16 10v10H8V10l-1.5 1L4 7.5z",
    car: "M5 13l1.6-5h10.8L19 13M4 13h16v5H4zM7 18v2M17 18v2M7.5 15.5h.01M16.5 15.5h.01",
    food: "M7 3v6a2 2 0 0 0 4 0V3M9 9v12M17 3c-2.2 2-2.2 7 0 9v9",
  };
  var SVG = "http://www.w3.org/2000/svg";
  function icon(name) {
    var s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("class", "ic");
    s.setAttribute("aria-hidden", "true");
    var p = document.createElementNS(SVG, "path");
    p.setAttribute("d", ICONS[name] || "");
    s.appendChild(p);
    return s;
  }
  // A ring filled as far as a part of a whole.
  function ring(part, whole, cls) {
    var s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 44 44");
    s.setAttribute("class", "ring" + (cls ? " " + cls : ""));
    s.setAttribute("aria-hidden", "true");
    [0, 1].forEach(function (k) {
      var c = document.createElementNS(SVG, "circle");
      c.setAttribute("cx", "22"); c.setAttribute("cy", "22"); c.setAttribute("r", "18");
      if (k) {
        var len = 2 * Math.PI * 18, f = whole > 0 ? Math.min(1, part / whole) : 0;
        c.setAttribute("class", "on");
        c.setAttribute("stroke-dasharray", (len * f).toFixed(1) + " " + len.toFixed(1));
        c.setAttribute("transform", "rotate(-90 22 22)");
      }
      s.appendChild(c);
    });
    return s;
  }
  function open(url) {
    // An https link, or the app's own address (the paying page).
    if (!/^https:\/\//.test(url) && url.indexOf(location.origin + "/") !== 0) return;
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
  // The way to take a thing off: asked once more before it goes, with "Keep" where the first
  // tap was, so a tap made twice by mistake takes nothing off.
  function offBtn(words, fn) {
    var wrap = el("span", null, "offs");
    var off = btn(null, "off", function () {
      haptic("tap");
      var yes = btn("Take off", "yes", fn), keep = btn("Keep", "keep", function () { wrap.replaceChildren(off); });
      yes.setAttribute("aria-label", "Yes, take off: " + words);
      wrap.replaceChildren(yes, keep);
    });
    off.setAttribute("aria-label", "Take off: " + words);
    off.appendChild(icon("x"));
    wrap.appendChild(off);
    return wrap;
  }
  // A place, to tap: the map opens at the link given for it, or else searching for its words.
  function placeBtn(place, url, cls, find) {
    var to = typeof url === "string" && /^https:\/\//.test(url) ? url : "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(find || place);
    var b = btn(null, cls, function () { haptic("tap"); open(to); });
    b.setAttribute("aria-label", "Open in maps: " + place);
    b.appendChild(icon("pin"));
    b.appendChild(el("span", place));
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

  // A countdown: drawn once, and moved along by the clock. The large one counts in days,
  // hours and minutes; the same is said in words for someone who has the page read to them.
  function countdown(at, next, title) {
    var c = el("div", null, "when" + (next ? " next" : ""));
    c.setAttribute("data-at", at.toISOString());
    if (next) {
      c.appendChild(el("span", null, "pulse"));
      var words = el("div", null, "tx");
      words.appendChild(el("div", "Next", "k"));
      words.appendChild(el("div", title, "d"));
      words.appendChild(el("div", "", "p"));
      c.appendChild(words);
      c.appendChild(el("span", "", "eta"));
      c.setAttribute("data-next", dayTime(at));
    } else {
      var digits = el("div", null, "digits");
      digits.setAttribute("aria-hidden", "true");
      c.appendChild(digits);
      c.appendChild(el("div", "", "p"));
    }
    tell(c);
    return c;
  }
  function short(ms) {
    if (ms <= 0) return ms > -6 * 3600000 ? "Now" : "Over";
    var m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    return d >= 1 ? d + "d " + (h % 24) + "h" : h >= 1 ? h + "h " + (m % 60) + "m" : Math.max(m, 1) + "m";
  }
  function tell(c) {
    var at = new Date(c.getAttribute("data-at")), ms = at.getTime() - Date.now();
    var left = until(at);
    var next = c.getAttribute("data-next");
    if (c.className === "eta") return void (c.textContent = short(ms));
    c.querySelector(".p").textContent = (next ? next + " · " : "") + (left ? left.text : "Over");
    if (next) return void (c.querySelector(".eta").textContent = short(ms));
    var digits = c.querySelector(".digits");
    var m = Math.max(0, Math.floor(ms / 60000)), h = Math.floor(m / 60), d = Math.floor(h / 24);
    var cells = ms <= 0 ? [[left ? "Now" : "Over", left ? "under way" : "it has been"]]
      : d >= 1 ? [[d, d === 1 ? "day" : "days"], [h % 24, "hrs"], [m % 60, "min"]]
      : [[h, h === 1 ? "hour" : "hrs"], [Math.max(m % 60, h ? 0 : 1), "min"]];
    digits.replaceChildren.apply(digits, cells.map(function (x) {
      var cell = el("div", null, "dg" + (typeof x[0] === "string" ? " word" : ""));
      cell.appendChild(el("b", typeof x[0] === "number" && x[0] < 10 && cells.length > 1 && x !== cells[0] ? "0" + x[0] : String(x[0])));
      cell.appendChild(el("span", x[1]));
      return cell;
    }));
  }
  setInterval(function () { [].forEach.call(document.querySelectorAll("[data-at]"), tell); }, 20000);

  // ---- The blocks, one drawing each.
  function lines(s) {
    var box = card(s.heading);
    var key = "lines\n" + (s.tab || "") + "\n" + (s.heading || ""), on = !!s.can_edit && !!editing[key];
    // Saved as a sheet: this view's plain lines, all of them.
    if (s.pdf) {
      var save = btn("PDF", "chip save", function () { pdfOf("#lines:" + viewNow); });
      save.insertBefore(icon("down"), save.firstChild);
      acts(box).appendChild(save);
    }
    if (s.can_edit) acts(box).appendChild(editChip(key, s.heading || "these lines"));
    s.items.forEach(function (item) {
      var state = pend["#line\n" + item];
      var r = row(item, state ? (state === "saved" ? "Saved" : "Saving…") : null);
      if (on) r.appendChild(penBtn(item, function () { lineEdit(s, item); }));
      box.appendChild(r);
    });
    if (on) {
      var add = btn("Add a line", "go todoadd", function () { haptic("tap"); lineEdit(s, null); });
      add.insertBefore(icon("plus"), add.firstChild);
      box.appendChild(add);
    }
    return box;
  }
  // Where a card's own buttons sit, beside its heading (made when first asked for).
  function acts(box) {
    var h = box.querySelector("h2");
    if (!h) { h = el("h2"); h.appendChild(el("span", "")); box.insertBefore(h, box.firstChild); }
    var a = h.querySelector(".acts");
    if (!a) { a = el("span", null, "acts"); h.appendChild(a); }
    return a;
  }
  // A card whose words can be changed from the page: "Edit" brings a way to change each, "Done" puts them away.
  function editChip(key, heading) {
    var on = !!editing[key];
    var c = btn(on ? "Done" : "Edit", "chip save", function () { haptic("tap"); editing[key] = !on; if (shown) draw(shown); });
    if (!on) c.insertBefore(icon("pen"), c.firstChild);
    c.setAttribute("aria-label", (on ? "Done changing " : "Change ") + heading);
    return c;
  }
  function penBtn(words, fn) {
    var b = btn(null, "penb", function () { haptic("tap"); fn(); });
    b.setAttribute("aria-label", "Change: " + words);
    b.appendChild(icon("pen"));
    return b;
  }
  // One plain line: written, changed, or (asked once more) taken off.
  function lineEdit(s, item) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem ownsheet");
    var name = item === null ? "Add a line" : "Change the line";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", name);
    box.appendChild(el("h3", name));
    if (s.heading) box.appendChild(el("p", s.heading, "of"));
    var words = el("textarea", null, "clock");
    words.rows = 3; words.maxLength = 300;
    words.value = item || "";
    words.placeholder = "What it should say";
    words.setAttribute("aria-label", "The line");
    box.appendChild(words);
    function send(was, now) {
      var body = { block: s.heading || "", key: newId() };
      if (typeof s.n === "number") body.n = s.n;
      if (was !== null) body.was = was;
      if (now !== null) { body.now = now; pend["#line\n" + now] = "saving"; }
      pages(false);
      haptic("tap");
      change("/line", body);
    }
    box.appendChild(btn("Save", "go", function () {
      var now = words.value.trim().replace(/\s+/g, " ");
      if (!now) return oops("Write the line.");
      if (now === item) return pages(false);
      if (s.items.indexOf(now) >= 0) return oops("That line is already there.");
      if (item === null) s.items.push(now);
      else s.items[s.items.indexOf(item)] = now;
      send(item, now);
    }));
    if (item !== null) {
      var off = btn("Take off", "go alt bad", function () {
        var sure = el("div", null, "sure");
        sure.appendChild(btn("Take off", "cta ghost yes", function () {
          s.items = s.items.filter(function (x) { return x !== item; });
          send(item, null);
        }));
        sure.appendChild(btn("Keep", "cta ghost", function () { sure.replaceWith(off); }));
        off.replaceWith(sure);
      });
      box.appendChild(off);
    }
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // What each person has to say for themselves: a part a person, under their name. Anyone
  // of the group may write, change or take off anyone's; a guest only reads.
  function sameName(x, y) { return String(x).trim().toLowerCase() === String(y).trim().toLowerCase(); }
  function isMine(p) { return p.mine || (!!me() && sameName(p.name, me())); }
  // A counted line may end in "+2": that one and two more with them. The sheet's stepper
  // writes it; the line itself stays plain words.
  function plusOf(line) {
    var m = /^(.*\S)\s*\+\s*(\d{1,2})$/.exec(String(line).trim());
    var k = m ? Math.min(20, Number(m[2])) : 0;
    return k > 0 ? { name: m[1], plus: k } : { name: String(line).trim(), plus: 0 };
  }
  function headsOf(items, counted) {
    var t = 0;
    items.forEach(function (i) { t += 1 + (counted ? plusOf(i).plus : 0); });
    return t;
  }
  function own(b) {
    var n = b.people.length;
    // A list that is counted: how many there are in all (each line, and those coming with
    // them), before how many people wrote them.
    var total = 0;
    b.people.forEach(function (p) { total += headsOf(p.items, b.count); });
    var box = card(b.heading, n ? (b.count ? total + " in all · " : "") + n + (n === 1 ? " person" : " people") : "");
    box.className += " own";
    var mine = null;
    b.people.forEach(function (p) {
      var my = isMine(p);
      if (my) mine = p;
      var part = el("div", null, "ownp" + (my ? " me" : ""));
      var top = el("div", null, "ownh");
      top.appendChild(el("span", initials(p.name), "av " + tint(p.name)));
      var who = el("div", null, "tx");
      who.appendChild(el("b", p.name));
      if (p.role) who.appendChild(el("small", p.role));
      top.appendChild(who);
      if (b.count) top.appendChild(el("span", String(headsOf(p.items, true)), "here"));
      if (b.can_add) {
        var edit = btn("Edit", "chip", function () { haptic("tap"); ownEdit(b, p, false); });
        edit.setAttribute("aria-label", "Edit " + (my ? "mine" : p.name + "'s") + " in " + b.heading);
        top.appendChild(edit);
      }
      part.appendChild(top);
      var list = el("ul");
      p.items.forEach(function (i) {
        var g = b.count ? plusOf(i) : { name: i, plus: 0 };
        var li = el("li", g.name);
        if (g.plus) li.appendChild(el("span", "+" + g.plus, "plus"));
        list.appendChild(li);
      });
      part.appendChild(list);
      box.appendChild(part);
    });
    if (!n) box.appendChild(el("p", b.can_add ? "Nobody has added theirs yet." : "Nothing here yet.", "by"));
    // One button: their own part first; once it is there, one for somebody else. (The sheet
    // itself moves between the two.)
    if (b.can_add) {
      var add = mine
        ? btn("Add for someone else", "cta ghost", function () { haptic("tap"); ownEdit(b, null, true); })
        : btn(b.add || "Add mine", "go", function () { haptic("tap"); ownEdit(b, null, false); });
      add.insertBefore(icon("plus"), add.firstChild);
      box.appendChild(add);
    }
    // The whole list as plain words, to paste somewhere else.
    if (b.count && n) {
      var copy = btn("Copy the list", "cta ghost", function () {
        var text = b.heading + " (" + total + ")\n" + b.people.map(function (p) {
          return "\n" + p.name + (p.role ? ", " + p.role : "") + " (" + headsOf(p.items, true) + ")\n" + p.items.map(function (i) { return "- " + i; }).join("\n");
        }).join("\n");
        try { navigator.clipboard.writeText(text).then(function () { oops("Copied."); }, function () { oops("Couldn't copy here."); }); } catch (e) { oops("Couldn't copy here."); }
      });
      copy.insertBefore(icon("copy"), copy.firstChild);
      box.appendChild(copy);
    }
    // Everyone's parts together, as one sheet to send on.
    if (b.pdf && n) {
      var save = btn("Everyone's in one PDF", "cta ghost", function () { pdfOf("#lines:" + viewNow); });
      save.insertBefore(icon("down"), save.firstChild);
      box.appendChild(save);
    }
    return box;
  }
  // Their own part (p theirs, or none yet), someone's that is there (p), or a new one for
  // someone they name (other).
  function ownEdit(b, p, other, kept) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet ownsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", b.heading);
    box.appendChild(el("h3", b.heading));
    var theirs = other || (!!p && !isMine(p));
    var name = null;
    // A new part, and none of their own yet: whose it is, picked here (what is written stays).
    if (!p && !b.people.some(isMine)) {
      var whose = el("div", null, "chips whose");
      [["Mine", false], ["Someone else's", true]].forEach(function (w) {
        var c = btn(w[0], "chip" + (w[1] === !!other ? " on" : ""), function () {
          if (w[1] === !!other) return;
          haptic("tap");
          ownEdit(b, null, w[1], { role: role.value, items: linesNow() });
        });
        c.setAttribute("aria-pressed", w[1] === !!other ? "true" : "false");
        whose.appendChild(c);
      });
      box.appendChild(whose);
    }
    if (other) {
      name = el("input", null, "clock");
      name.type = "text"; name.maxLength = 60;
      name.placeholder = "Whose it is";
      name.setAttribute("aria-label", "Whose it is");
      box.appendChild(name);
      if (b.names && b.names.length) {
        var chips = el("div", null, "chips");
        b.names.slice(0, 12).forEach(function (n) {
          chips.appendChild(btn(n, "chip", function () { haptic("tap"); name.value = n; }));
        });
        box.appendChild(chips);
      }
    } else if (theirs) box.appendChild(el("p", "For " + p.name, "by"));
    var role = el("input", null, "clock"), words = el("textarea", null, "clock");
    var hint = b.role_hint || (theirs ? "A word beside the name" : "A word beside your name");
    role.type = "text"; role.maxLength = 40; role.value = kept ? kept.role : p ? p.role : "";
    role.placeholder = hint;
    role.setAttribute("aria-label", hint);
    var first = kept ? kept.items : p ? p.items : [];
    words.rows = 6; words.value = first.join("\n");
    words.placeholder = "One on each line";
    words.setAttribute("aria-label", (theirs ? "Theirs" : "Yours") + ", one on each line");
    box.appendChild(role);
    // A counted list: a row for each name, with how many come with them beside it.
    var rows = null, sum = null;
    function clean(l) { return l.trim().replace(/\s+/g, " "); }
    function linesNow() {
      if (!rows) return words.value.split("\n").map(clean).filter(Boolean);
      var out = [];
      Array.prototype.forEach.call(rows.children, function (r) {
        var v = clean(r.firstChild.value);
        if (v) out.push(v + (r.plus ? " +" + r.plus : ""));
      });
      return out;
    }
    function tally() {
      if (!sum) return;
      var all = headsOf(linesNow(), true);
      sum.textContent = all ? all + " in all" : "";
    }
    function row(line) {
      var g = plusOf(line || ""), k = rows.children.length + 1;
      var r = el("div", null, "grow"), inp = el("input", null, "clock"), num = el("span", null, "num");
      r.plus = g.plus;
      inp.type = "text"; inp.maxLength = 190; inp.value = g.name;
      inp.placeholder = "Name";
      inp.setAttribute("aria-label", "Name " + k);
      inp.addEventListener("input", tally);
      function show() {
        num.textContent = "+" + r.plus;
        num.className = "num" + (r.plus ? " on" : "");
        less.disabled = r.plus <= 0; more.disabled = r.plus >= 20;
        tally();
      }
      var less = btn("\u2212", "step", function () { haptic("tap"); r.plus = Math.max(0, r.plus - 1); show(); });
      var more = btn("+", "step", function () { haptic("tap"); r.plus = Math.min(20, r.plus + 1); show(); });
      less.setAttribute("aria-label", "One fewer with name " + k);
      more.setAttribute("aria-label", "One more with name " + k);
      num.setAttribute("aria-label", "With name " + k);
      r.appendChild(inp); r.appendChild(less); r.appendChild(num); r.appendChild(more);
      rows.appendChild(r);
      show();
      return inp;
    }
    if (b.count) {
      rows = el("div", null, "grows");
      box.appendChild(rows);
      first.forEach(function (l) { row(l); });
      if (first.length < 40) row("");
      var another = btn("Another name", "cta ghost", function () {
        haptic("tap");
        if (rows.children.length >= 40) return oops("That's 40 names, the most one part holds.");
        row("").focus();
      });
      another.insertBefore(icon("plus"), another.firstChild);
      box.appendChild(another);
      sum = el("p", null, "by sum");
      box.appendChild(sum);
      tally();
    } else box.appendChild(words);
    function send(items) {
      var r = role.value.trim().replace(/\s+/g, " ");
      var to = null, part = p;
      if (other) {
        var who = name.value.trim().replace(/\s+/g, " ");
        if (!who) return oops("Write whose it is.");
        var there = b.people.filter(function (x) { return sameName(x.name, who); })[0];
        if (there) return oops(there.name + " already has a part here. Change it with Edit.");
        // Their own name: their own part.
        if (!sameName(who, me())) to = { name: who };
        part = { key: "n:" + who.toLowerCase(), name: who, role: r, items: items, mine: !to };
        b.people.push(part);
      } else if (theirs) to = { key: p.key, name: p.name };
      else if (!p) { part = { key: "", name: me() || "You", role: r, items: items, mine: true }; b.people.push(part); }
      pages(false);
      part.role = r; part.items = items;
      if (!items.length) b.people = b.people.filter(function (x) { return x !== part; });
      haptic("tap");
      seq = Math.max(seq + 1, Date.now());
      var m = { block: b.key, role: r, items: items, seq: seq };
      if (to) m.to = to;
      change("/own", m);
    }
    box.appendChild(btn("Save", "go", function () {
      var items = linesNow();
      if (!items.length) return oops(rows ? "Write at least one name." : "Write at least one line.");
      if (items.length > 40) return oops("That's more than 40 lines.");
      if (items.some(function (l) { return l.length > 200; })) return oops("One of the lines is too long.");
      send(items);
    }));
    if (p) {
      // Asked once more before it goes: it is gone for everyone.
      var off = btn(theirs ? "Take it off" : "Take mine off", "cta ghost", function () {
        haptic("tap");
        var sure = el("div", null, "sure");
        sure.appendChild(btn("Take off", "cta ghost yes", function () { send([]); }));
        sure.appendChild(btn("Keep", "cta ghost", function () { sure.replaceWith(off); }));
        off.replaceWith(sure);
      });
      box.appendChild(off);
    }
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // ---- Money: what comes in, what was spent, who shares it, and who sends what to whom.
  // The page only shows what the app worked out; every change is one more entry, sent with a
  // name of this phone's own so one sent twice is kept once.
  function rupees(text) {
    var t = String(text).replace(/[₹,\s]/g, "");
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
    var parts = t.split(".");
    var p = Number(parts[0]) * 100 + Number(((parts[1] || "") + "00").slice(0, 2));
    return p > 0 ? p : null;
  }
  function plainRupees(paise) { return paise % 100 ? (paise / 100).toFixed(2) : String(paise / 100); }
  function moneySend(b, m) {
    pages(false);
    haptic("tap");
    m.block = b.key; m.id = newId();
    change("/money", m);
  }
  function money(b) {
    if (b.closed) return [];
    var busy = waiting > 0;
    var ins = b.entries.filter(function (e) { return e.kind === "in"; });
    var outs = b.entries.filter(function (e) { return e.kind === "out"; });
    var sent = b.entries.filter(function (e) { return e.kind === "pay"; });
    var box = card(b.heading, busy ? "Saving…" : "");
    box.className += " money";
    if (ins.length || outs.length) {
      var sum = el("div", null, "msum");
      var cell = function (k, v, cls) {
        var c = el("div", null, "mc" + (cls ? " " + cls : ""));
        c.appendChild(el("small", k));
        c.appendChild(el("b", v));
        sum.appendChild(c);
      };
      if (ins.length) cell("Coming in", b.in.text);
      cell("Spent", b.out.text);
      if (ins.length && b.rough) cell("To share", b.left.text, "");
      else if (ins.length) cell(b.left.paise < 0 ? "Short by" : "To share", b.left.text.replace("-", ""), b.left.paise < 0 ? "bad" : "good");
      box.appendChild(sum);
      if (b.rough) box.appendChild(el("p", "Some amounts are not confirmed yet, so this is an estimate.", "by est"));
    }
    var list = function (title, rows, kind, addWords) {
      box.appendChild(el("h4", title));
      rows.forEach(function (e) {
        var under = kind === "in" ? (e.who ? "With " + e.who : "Still to come") : "Paid by " + e.who;
        var sumText = e.amount.text + (e.max ? " to " + e.max.text : "") + (e.each ? " each" : "");
        if (e.rough) under += " · Not confirmed" + (b.can_set ? ", tap to confirm" : "");
        // An amount given as from-to is long: it goes under the words, not beside them.
        var rowCls = "line mrow" + (e.max ? " long" : "");
        var r = b.can_set ? btn(null, rowCls, function () { haptic("tap"); moneyEntry(b, kind, e); }) : el("div", null, rowCls);
        var t = el("div", null, "tx");
        t.appendChild(el("b", e.what));
        t.appendChild(el("small", under));
        r.appendChild(t);
        r.appendChild(el("span", sumText, "amt" + (e.rough || (kind === "in" && !e.who) ? " wait" : "")));
        if (b.can_set) r.setAttribute("aria-label", "Change " + e.what + ", " + sumText + (e.rough ? ", not confirmed" : ""));
        box.appendChild(r);
      });
      if (!rows.length) box.appendChild(el("p", "Nothing yet.", "by"));
      if (b.can_set) {
        var add = btn(addWords, "cta ghost", function () { haptic("tap"); moneyEntry(b, kind, null); });
        add.insertBefore(icon("plus"), add.firstChild);
        box.appendChild(add);
      }
    };
    list("Spent", outs, "out", "Add something spent");
    list("Coming in", ins, "in", "Add money coming in");
    var sharers = b.people.filter(function (p) { return p.shares; });
    box.appendChild(el("h4", b.left.paise < 0 ? "Each one's part" : "Each one's share"));
    sharers.forEach(function (p) {
      var r = el("div", null, "line mrow");
      r.appendChild(el("span", initials(p.name), "av " + tint(p.name)));
      var t = el("div", null, "tx");
      t.appendChild(el("b", sameName(p.name, me()) ? p.name + " (you)" : p.name));
      t.appendChild(el("small", p.fixed ? "A set amount" : p.parts === 1 ? "One part" : p.parts + " parts"));
      r.appendChild(t);
      r.appendChild(el("span", !b.rough && p.share.paise < 0 ? p.share.text.replace("-", "") : p.share.text, "amt" + (b.rough ? " wait" : "")));
      box.appendChild(r);
    });
    if (!sharers.length) box.appendChild(el("p", "Nobody shares this yet.", "by"));
    if (b.can_set) {
      var who = btn(sharers.length ? "Change who shares it" : "Say who shares it", "cta ghost", function () { haptic("tap"); moneyPeople(b); });
      who.insertBefore(icon("people"), who.firstChild);
      box.appendChild(who);
    }
    if (b.entries.length) {
      box.appendChild(el("h4", "To be even"));
      if (b.why === "rough") box.appendChild(el("p", "Who sends what to whom shows once every amount is confirmed.", "by"));
      else if (b.why === "waiting") box.appendChild(el("p", "Who sends what to whom shows once all the money coming in is with someone.", "by"));
      else if (b.why === "nobody") box.appendChild(el("p", "Say who shares it first.", "by"));
      else if (!b.pay.length) box.appendChild(el("p", "Everyone is even.", "by"));
      b.pay.forEach(function (p) {
        var r = el("div", null, "line mrow");
        var t = el("div", null, "tx");
        t.appendChild(el("b", p.from));
        t.appendChild(el("small", "sends " + p.to));
        r.appendChild(t);
        r.appendChild(el("span", p.amount.text, "amt"));
        if (b.can_set && p.payable && sameName(p.from, me())) {
          var payIt = btn("Pay", "chip on", function () { moneyPay(b, p); });
          payIt.setAttribute("aria-label", "Pay " + p.to + " " + p.amount.text);
          payIt.disabled = busy;
          r.appendChild(payIt);
        }
        if (b.can_set) {
          var done = btn("Sent", "chip", function () {
            moneySend(b, { add: { kind: "pay", what: "", paise: p.amount.paise, who: p.from, to: p.to } });
          });
          done.setAttribute("aria-label", "Mark " + p.amount.text + " from " + p.from + " to " + p.to + " as sent");
          // While a change is on its way the row is as it was: a second tap would be a second payment.
          done.disabled = busy;
          r.appendChild(done);
        }
        box.appendChild(r);
      });
      sent.forEach(function (e) {
        var r = el("div", null, "line mrow done");
        var t = el("div", null, "tx");
        t.appendChild(el("b", e.who));
        t.appendChild(el("small", "sent " + e.to + " · marked by " + e.by));
        r.appendChild(t);
        r.appendChild(el("span", e.amount.text, "amt"));
        if (b.can_set) {
          var back = btn("Undo", "chip", function () { moneySend(b, { undo: e.id }); });
          back.setAttribute("aria-label", "Take back " + e.amount.text + " from " + e.who + " to " + e.to);
          back.disabled = busy;
          r.appendChild(back);
        }
        box.appendChild(r);
      });
      if (b.can_set) {
        var say = btn("Post this in the chat", "cta ghost", function () {
          var sure = el("div", null, "sure");
          sure.appendChild(btn("Post it", "cta", function () { moneySend(b, { say: true }); }));
          sure.appendChild(btn("Not now", "cta ghost", function () { sure.replaceWith(say); }));
          say.replaceWith(sure);
        });
        say.insertBefore(icon("up"), say.firstChild);
        box.appendChild(say);
      }
    }
    if (b.can_set) {
      var mine = btn(b.mine ? "How to pay me: change" : "Add how to pay me", "cta ghost", function () { haptic("tap"); moneyMine(b); });
      mine.insertBefore(icon("link"), mine.firstChild);
      box.appendChild(mine);
    }
    return [box];
  }
  // How the person looking likes to be paid: a UPI id, bank details in their own words, or both.
  function moneyMine(b) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (x) { if (x.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem ownsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "How to pay me");
    box.appendChild(el("h3", "How to pay me"));
    box.appendChild(el("p", "Shown only to someone this group's pages say should send you money.", "by"));
    var upi = el("input", null, "clock"), bank = el("textarea", null, "clock");
    upi.type = "text"; upi.maxLength = 320; upi.value = b.mine ? b.mine.upi : "";
    upi.autocapitalize = "off"; upi.spellcheck = false;
    upi.placeholder = "UPI ID, like name@bank";
    upi.setAttribute("aria-label", "UPI ID");
    bank.rows = 4; bank.maxLength = 300; bank.value = b.mine ? b.mine.bank : "";
    bank.placeholder = "Bank details, if you like";
    bank.setAttribute("aria-label", "Bank details");
    box.appendChild(upi);
    box.appendChild(bank);
    box.appendChild(btn("Save", "go", function () {
      var u = upi.value.trim(), k = bank.value.trim();
      if (!u && !k) return oops("Write a UPI ID or bank details.");
      if (u && !/^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/.test(u)) return oops("That doesn't look like a UPI ID. It reads like name@bank.");
      moneySend(b, { details: { upi: u, bank: k } });
    }));
    if (b.mine) {
      var off = btn("Take them off", "cta ghost", function () {
        haptic("tap");
        var sure = el("div", null, "sure");
        sure.appendChild(btn("Take off", "cta ghost yes", function () { moneySend(b, { details: { upi: "", bank: "" } }); }));
        sure.appendChild(btn("Keep", "cta ghost", function () { sure.replaceWith(off); }));
        off.replaceWith(sure);
      });
      box.appendChild(off);
    }
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // Paying someone the page says to: their details are asked for only now, and only for this.
  function copyBtn(words, text) {
    return btn(words, "cta ghost", function () {
      try { navigator.clipboard.writeText(text).then(function () { oops("Copied."); }, function () { oops("Couldn't copy here."); }); } catch (e) { oops("Couldn't copy here."); }
    });
  }
  function moneyPay(b, p) {
    haptic("tap");
    var on = cur;
    ask("/money/pay", { block: b.key, to: p.to }, 15000).then(function (r) {
      // Another page was opened meanwhile: nothing of this one is shown on it.
      if (cur !== on || sheet) return;
      if (!(r.status === 200 && r.body && r.body.pay)) return oops("Their details aren't there any more.");
      var d = r.body.pay;
      sheet = veil();
      sheet.addEventListener("click", function (x) { if (x.target === sheet) pages(false); });
      var box = el("div", null, "sheet rem ownsheet paysheet");
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-label", "Pay " + d.name);
      box.appendChild(el("h3", "Pay " + d.name));
      box.appendChild(el("p", d.text, "payamt"));
      if (d.upi) {
        box.appendChild(el("p", d.upi, "payid"));
        var q = new URLSearchParams();
        q.set("pa", d.upi); q.set("pn", d.name); q.set("am", plainRupees(d.paise)); q.set("tn", d.note);
        box.appendChild(btn("Open a UPI app", "go", function () { open(location.origin + base + "/pay#" + q.toString()); }));
        box.appendChild(copyBtn("Copy the UPI ID", d.upi));
      }
      if (d.bank) {
        box.appendChild(el("p", d.bank, "payid bank"));
        box.appendChild(copyBtn("Copy the bank details", d.bank));
      }
      box.appendChild(el("small", "Once it has gone, mark it as sent."));
      box.appendChild(btn("I've sent it", "go alt", function () {
        moneySend(b, { add: { kind: "pay", what: "", paise: d.paise, who: p.from, to: p.to } });
      }));
      sheet.appendChild(box);
      document.body.appendChild(sheet);
      back();
    }, function () { oops("Couldn't get their details. Check your connection."); });
  }
  // The names to pick from for an entry: those who share it, then anyone an entry names, then the rest of the group.
  function moneyNames(b) {
    var out = [];
    b.people.map(function (p) { return p.name; }).concat(b.names || []).forEach(function (n) {
      if (!out.some(function (x) { return sameName(x, n); })) out.push(n);
    });
    return out;
  }
  // Something that comes in or was spent: new (e null), or one that is there, changed or taken off.
  function moneyEntry(b, kind, e) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (x) { if (x.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem ownsheet");
    var title = e ? "Change " + e.what : kind === "in" ? "Money coming in" : "Something spent";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", title);
    box.appendChild(el("h3", title));
    var what = el("input", null, "clock"), amt = el("input", null, "clock"), other = el("input", null, "clock");
    what.type = "text"; what.maxLength = 80; what.value = e ? e.what : "";
    what.placeholder = kind === "in" ? "What it is for" : "What it was for";
    what.setAttribute("aria-label", what.placeholder);
    amt.type = "text"; amt.inputMode = "decimal"; amt.maxLength = 14; amt.value = e ? plainRupees(e.amount.paise) : "";
    amt.placeholder = "Rupees";
    amt.setAttribute("aria-label", "Rupees");
    box.appendChild(what);
    var amtWord = el("span", "Rupees", "fl");
    box.appendChild(amtWord);
    box.appendChild(amt);
    var uptoWord = el("span", "Up to, if it is a range", "fl");
    // Not settled yet: a guess, perhaps from one amount to another, and (coming in) for each person.
    var rough = !!(e && e.rough), each = !!(e && e.each);
    var upto = el("input", null, "clock");
    upto.type = "text"; upto.inputMode = "decimal"; upto.maxLength = 14; upto.value = e && e.max ? plainRupees(e.max.paise) : "";
    upto.placeholder = "Rupees";
    upto.setAttribute("aria-label", "Up to");
    var flags = el("div", null, "chips");
    function paintFlags() {
      flags.textContent = "";
      var r = btn("Not confirmed yet", "chip" + (rough ? " on" : ""), function () { haptic("tap"); rough = !rough; paintFlags(); });
      r.setAttribute("aria-pressed", rough ? "true" : "false");
      flags.appendChild(r);
      if (kind === "in") {
        var x = btn("For each person", "chip" + (each ? " on" : ""), function () { haptic("tap"); each = !each; paintFlags(); });
        x.setAttribute("aria-pressed", each ? "true" : "false");
        flags.appendChild(x);
      }
      upto.hidden = uptoWord.hidden = !rough;
      amtWord.textContent = rough ? "Rupees, or from" : "Rupees";
    }
    paintFlags();
    box.appendChild(flags);
    box.appendChild(uptoWord);
    box.appendChild(upto);
    var ask = kind === "in" ? "Who has it" : "Who paid";
    box.appendChild(el("span", ask, "fl"));
    var names = moneyNames(b), mine = names.filter(function (n) { return sameName(n, me()); })[0];
    var picked = e ? e.who : kind === "in" ? "" : (mine || me() || "");
    var chips = el("div", null, "chips");
    function paint() {
      chips.textContent = "";
      var opts = (kind === "in" ? [""] : []).concat(names);
      if (picked && !opts.some(function (n) { return sameName(n, picked); })) opts.push(picked);
      opts.forEach(function (n) {
        var c = btn(n || "Still to come", "chip" + (sameName(n, picked) ? " on" : ""), function () { haptic("tap"); picked = n; other.value = ""; paint(); });
        c.setAttribute("aria-pressed", sameName(n, picked) ? "true" : "false");
        chips.appendChild(c);
      });
    }
    paint();
    box.appendChild(chips);
    other.type = "text"; other.maxLength = 60;
    other.placeholder = "Or someone else";
    other.setAttribute("aria-label", ask + ": someone else");
    box.appendChild(other);
    if (e && e.rough) {
      // One tap when it was a single amount; a range needs the final one written first.
      var sure = btn(e.max ? "Confirm the amount above" : "Confirm " + e.amount.text + (e.each ? " each" : ""), "go", function () {
        var w = what.value.trim().replace(/\s+/g, " "), p = rupees(amt.value);
        if (!w) return oops("Write what it is for.");
        if (p === null) return oops("Write the final amount in rupees, like 1500.");
        var m = { add: { kind: kind, what: w, paise: p, who: other.value.trim().replace(/\s+/g, " ") || picked }, was: e.id };
        if (kind === "out" && !m.add.who) return oops("Say who paid.");
        if (each) m.add.each = true;
        moneySend(b, m);
      });
      box.appendChild(sure);
    }
    box.appendChild(btn(e && e.rough ? "Save changes" : "Save", e && e.rough ? "cta ghost" : "go", function () {
      var w = what.value.trim().replace(/\s+/g, " "), p = rupees(amt.value);
      var by = other.value.trim().replace(/\s+/g, " ") || picked;
      if (!w) return oops("Write what it is for.");
      if (p === null) return oops("Write the amount in rupees, like 1500.");
      if (kind === "out" && !by) return oops("Say who paid.");
      var m = { add: { kind: kind, what: w, paise: p, who: by } };
      if (rough) {
        if (kind === "in" && by) return oops("Money someone already has is confirmed. Pick Still to come, or turn Not confirmed off.");
        m.add.rough = true;
        if (upto.value.trim()) {
          var top = rupees(upto.value);
          if (top === null || top <= p) return oops("The second amount must be more than the first.");
          m.add.max_paise = top;
        }
      }
      if (each) m.add.each = true;
      if (e) m.was = e.id;
      moneySend(b, m);
    }));
    if (e) {
      var off = btn("Take it off", "cta ghost", function () {
        haptic("tap");
        var sure = el("div", null, "sure");
        sure.appendChild(btn("Take off", "cta ghost yes", function () { moneySend(b, { undo: e.id }); }));
        sure.appendChild(btn("Keep", "cta ghost", function () { sure.replaceWith(off); }));
        off.replaceWith(sure);
      });
      box.appendChild(off);
      box.appendChild(el("small", "Added by " + e.by));
    }
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // Who shares it, each by parts (one when nothing is said) or a set amount.
  function moneyPeople(b) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (x) { if (x.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem ownsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Who shares " + b.heading);
    box.appendChild(el("h3", "Who shares it"));
    box.appendChild(el("p", "Everyone has one part unless you say otherwise. A set amount is taken first.", "by"));
    var rows = b.people.filter(function (p) { return p.shares; }).map(function (p) {
      return { name: p.name, parts: p.fixed ? 1 : p.parts, fixed: p.fixed ? plainRupees(p.fixed.paise) : "" };
    });
    var list = el("div", null, "mpeople"), chips = el("div", null, "chips");
    function paint() {
      list.textContent = "";
      rows.forEach(function (r, i) {
        var line = el("div", null, "mperson");
        line.appendChild(el("b", r.name));
        var less = btn("−", "step", function () { if (r.parts > 0) r.parts--; paint(); });
        less.setAttribute("aria-label", "Fewer parts for " + r.name);
        var more = btn("+", "step", function () { if (r.parts < 100) r.parts++; paint(); });
        more.setAttribute("aria-label", "More parts for " + r.name);
        var n = el("span", r.fixed ? "set" : r.parts + (r.parts === 1 ? " part" : " parts"), "n");
        var fixed = el("input", null, "clock");
        fixed.type = "text"; fixed.inputMode = "decimal"; fixed.maxLength = 14; fixed.value = r.fixed;
        fixed.placeholder = "Or set ₹";
        fixed.setAttribute("aria-label", "A set amount for " + r.name + ", in rupees");
        fixed.addEventListener("input", function () { r.fixed = fixed.value.trim(); n.textContent = r.fixed ? "set" : r.parts + (r.parts === 1 ? " part" : " parts"); });
        var off = btn(null, "off", function () { rows.splice(i, 1); paint(); });
        off.appendChild(icon("x"));
        off.setAttribute("aria-label", "Take " + r.name + " out");
        var set = el("div", null, "mset");
        set.appendChild(less); set.appendChild(n); set.appendChild(more); set.appendChild(fixed); set.appendChild(off);
        line.appendChild(set);
        list.appendChild(line);
      });
      if (!rows.length) list.appendChild(el("p", "Nobody yet.", "by"));
      chips.textContent = "";
      var rest = moneyNames(b).filter(function (x) { return !rows.some(function (r) { return sameName(r.name, x); }); });
      if (me() && !rest.concat(rows.map(function (r) { return r.name; })).some(function (x) { return sameName(x, me()); })) rest.unshift(me());
      rest.slice(0, 16).forEach(function (x) {
        chips.appendChild(btn("+ " + x, "chip", function () { haptic("tap"); rows.push({ name: x, parts: 1, fixed: "" }); paint(); }));
      });
    }
    paint();
    box.appendChild(list);
    box.appendChild(chips);
    var name = el("input", null, "clock");
    name.type = "text"; name.maxLength = 60;
    name.placeholder = "Someone else's name";
    name.setAttribute("aria-label", "Someone else's name");
    var pair = el("div", null, "pair madd");
    pair.appendChild(name);
    pair.appendChild(btn("Add", "go alt", function () {
      var x = name.value.trim().replace(/\s+/g, " ");
      if (!x) return oops("Write a name.");
      if (rows.some(function (r) { return sameName(r.name, x); })) return oops(x + " is in already.");
      if (rows.length >= 30) return oops("That's as many as it takes.");
      rows.push({ name: x, parts: 1, fixed: "" });
      name.value = "";
      paint();
    }));
    box.appendChild(pair);
    box.appendChild(btn("Save", "go", function () {
      var out = [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (r.fixed) {
          var p = rupees(r.fixed);
          if (p === null) return oops("Write " + r.name + "'s set amount in rupees, like 1500.");
          out.push({ name: r.name, fixed_paise: p });
        } else out.push({ name: r.name, parts: r.parts });
      }
      moneySend(b, { people: out });
    }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  var pend = {}, labelNow = null, timeNow = null, factNow = {}, remNow = {}, editing = {};
  function pick(cls, on, what, under, n, state, tap) {
    var li = el("li");
    var b = btn(null, "pick " + cls, tap);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    // Just tapped (it is on its way to being saved): the mark lands with a small spring.
    b.appendChild(el("span", "✓", state === "saving" ? "box pop" : "box"));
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
      var set = i.reminders || [];
      var meta = [i.for ? "For " + i.for : "", i.due ? "Due " + dueWords(i.due) : ""].filter(Boolean);
      var under = i.done ? [i.by, ago(i.at)].filter(Boolean).join(" · ") : meta.concat(set.map(function (at) { return dayTime(new Date(at)); })).join(" · ");
      var li = pick("tick", i.done, i.text, under, 0, pend[b.key + "\n" + i.text], function () {
        i.done = !i.done;
        i.by = null;
        i.at = null;
        mark(b.key, i.text, i.done);
      });
      // On a list kept for the page, one way in to everything about a thing, for those who may
      // change it: its words, who it is for, its day, its place, its reminders, taking it off.
      if (b.can_add) {
        li.className = "todo" + (set.length ? " set" : "") + (!i.done && i.due && i.due < today() ? " late" : "");
        var more = btn(null, "bell", function () { haptic("tap"); todoItem(b, i); });
        more.setAttribute("aria-label", "Change: " + i.text);
        more.appendChild(icon("dots"));
        li.appendChild(more);
      } else if (!i.done && (b.can_remind || set.length)) {
        // A thing still to do: a reminder of it for the chat, set by those who may.
        li.className = "todo" + (set.length ? " set" : "");
        if (b.can_remind) {
          var bell = btn(null, "bell", function () { haptic("tap"); todoRem(b, i); });
          bell.setAttribute("aria-label", (set.length ? "Reminders of: " : "Remind the chat of: ") + i.text);
          bell.appendChild(icon("bell"));
          li.appendChild(bell);
        }
      }
      list.appendChild(li);
    });
    box.appendChild(list);
    // Things added from the page: by those who may, and taken off again by whoever added them.
    var theirs = b.items.filter(function (i) { return i.can_remove; }).length;
    if (b.can_add || theirs) {
      var add = btn(b.can_add ? "Add" : "Added here", "go todoadd", function () { haptic("tap"); todoAdd(b); });
      if (b.can_add) add.insertBefore(icon("plus"), add.firstChild);
      add.setAttribute("aria-label", (b.can_add ? "Add to " : "Added to ") + b.heading);
      box.appendChild(add);
    }
    return box;
  }
  // A day as it is said ("Sat, 19 Dec"), and today as days are written.
  function dueWords(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) : d;
  }
  function today() { var n = new Date(); return n.getFullYear() + "-" + two(n.getMonth() + 1) + "-" + two(n.getDate()); }
  // One thing on a list kept for the page: its words, who it is for, the day it is due, its
  // place on the list, the reminders of it, and taking it off.
  function todoItem(b, i) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem ownsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Thing to do");
    box.appendChild(el("h3", "Thing to do"));
    // The page may have been drawn afresh while the sheet is open: the thing as it now stands.
    function now() {
      var nb = ((shown && shown.blocks) || []).filter(function (x) { return x.type === "checklist" && x.key === b.key; })[0];
      var ni = nb && nb !== b ? nb.items.filter(function (x) { return x.text === i.text; })[0] : null;
      if (ni) { b = nb; i = ni; }
    }
    function put(path, body) {
      haptic("tap");
      seq = Math.max(seq + 1, Date.now());
      body.block = b.key; body.seq = seq;
      change(path, body);
    }
    var what = el("input", null, "clock");
    what.type = "text"; what.maxLength = 100; what.value = i.text;
    what.setAttribute("aria-label", "What needs doing");
    what.setAttribute("enterkeyhint", "done");
    box.appendChild(what);
    box.appendChild(el("span", "For", "fl"));
    var who = el("select", null, "clock");
    who.setAttribute("aria-label", "Who it is for");
    var people = (b.people || []).slice();
    if (i.for_id && !people.some(function (p) { return p.id === i.for_id; })) people.push({ id: i.for_id, name: i.for });
    [{ id: "", name: "Nobody in particular" }].concat(people).forEach(function (p) { var o = el("option", p.name); o.value = p.id; who.appendChild(o); });
    who.value = i.for_id || "";
    box.appendChild(who);
    box.appendChild(el("span", "Due", "fl"));
    var due = el("input", null, "clock");
    due.type = "date"; due.value = i.due || "";
    due.setAttribute("aria-label", "Due");
    box.appendChild(due);
    function save() {
      now();
      var text = what.value.trim().replace(/\s+/g, " ");
      if (!text) return oops("Write what needs doing.");
      if (b.items.some(function (x) { return x !== i && x.text.toLowerCase() === text.toLowerCase(); })) return oops("That is already on the list.");
      var body = { text: i.text }, any = false;
      if (text !== i.text) { body.to = text; any = true; }
      if ((who.value || null) !== (i.for_id || null)) {
        body.for = who.value || null; any = true;
        i.for_id = who.value || undefined;
        i.for = who.value ? who.options[who.selectedIndex].text : undefined;
      }
      if ((due.value || null) !== (i.due || null)) { body.due = due.value || null; i.due = due.value || undefined; any = true; }
      pages(false);
      if (!any) return;
      i.text = text;
      pend[b.key + "\n" + text] = "saving";
      put("/todo/set", body);
    }
    what.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); save(); } });
    box.appendChild(btn("Save", "go", save));
    // Its place: one up or one down at a time, the sheet staying open for the next.
    var mv = el("div", null, "pair");
    var up = btn("Move up", "go alt", function () { move(-1); }), down = btn("Move down", "go alt", function () { move(1); });
    function ends() { now(); var k = b.items.indexOf(i); up.disabled = k <= 0; down.disabled = k < 0 || k >= b.items.length - 1; }
    function move(d) {
      now();
      var k = b.items.indexOf(i), o = b.items[k + d];
      if (k < 0 || !o) return;
      b.items[k + d] = i; b.items[k] = o;
      ends();
      put("/todo/set", { text: i.text, move: d });
    }
    up.insertBefore(icon("up"), up.firstChild);
    down.insertBefore(icon("down"), down.firstChild);
    ends();
    mv.appendChild(up); mv.appendChild(down);
    if (b.items.length > 1) box.appendChild(mv);
    if (b.can_remind && !i.done) {
      var bell = btn((i.reminders || []).length ? "Reminders" : "Remind the chat", "go alt", function () { haptic("tap"); todoRem(b, i); });
      bell.insertBefore(icon("bell"), bell.firstChild);
      box.appendChild(bell);
    }
    if (i.can_remove) {
      var off = btn("Take it off the list", "go alt bad", function () {
        var pair = el("div", null, "pair");
        var yes = btn("Take off", "go alt bad", function () {
          now();
          b.items = b.items.filter(function (x) { return x !== i; });
          pages(false);
          pend[b.key + "\n" + i.text] = "saving";
          put("/todo", { text: i.text, on: false });
        });
        yes.setAttribute("aria-label", "Yes, take off: " + i.text);
        pair.appendChild(yes);
        pair.appendChild(btn("Keep", "go alt", function () { box.replaceChild(off, pair); }));
        box.replaceChild(pair, off);
      });
      box.appendChild(off);
    }
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // A thing added to a list of things to do, and the added ones this person may take off again.
  function todoAdd(b) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem ownsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", (b.can_add ? "Add to " : "Added to ") + b.heading);
    box.appendChild(el("h3", (b.can_add ? "Add to " : "Added to ") + b.heading));
    function send(text, on) {
      pages(false);
      haptic("tap");
      pend[b.key + "\n" + text] = "saving";
      seq = Math.max(seq + 1, Date.now());
      change("/todo", { block: b.key, text: text, on: on, seq: seq });
    }
    if (b.can_add) {
      var what = el("input", null, "clock");
      what.type = "text"; what.maxLength = 100;
      what.placeholder = "What needs doing";
      what.setAttribute("aria-label", "What needs doing");
      what.setAttribute("enterkeyhint", "done");
      var go = function () {
        var text = what.value.trim().replace(/\s+/g, " ");
        if (!text) return oops("Write what needs doing.");
        if (b.items.some(function (i) { return i.text.toLowerCase() === text.toLowerCase(); })) return oops("That is already on the list.");
        b.items.push({ text: text, done: false, by: null, at: null, reminders: [], added_by: me() || "You", can_remove: true });
        send(text, true);
      };
      what.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
      box.appendChild(what);
      box.appendChild(btn("Add", "go", go));
    }
    // (Where the list takes things, each is taken off from its own sheet.)
    b.items.filter(function (i) { return !b.can_add && i.can_remove; }).forEach(function (i) {
      var line = el("div", null, "line");
      line.appendChild(icon("check"));
      var t = el("div", null, "tx");
      t.appendChild(el("span", i.text));
      line.appendChild(t);
      line.appendChild(offBtn(i.text, function () {
        b.items = b.items.filter(function (x) { return x !== i; });
        send(i.text, false);
      }));
      box.appendChild(line);
    });
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
    if (b.can_add) tg(function () { what.focus(); });
  }
  function poll(p) {
    var total = p.answered + p.waiting.length + (p.waiting_me ? 1 : 0);
    var box = card(p.multiple ? "Pick any" : "Pick one", p.answered + " of " + total + " answered");
    box.appendChild(el("h3", p.question));
    if (p.pick) return answer(p, box, total);
    box.appendChild(stack(p, total));
    p.options.forEach(function (o, k) {
      var opt = el("div", null, "opt");
      var top = el("div", null, "top");
      top.appendChild(el("i", null, "sw o" + Math.min(k, 3)));
      top.appendChild(document.createTextNode(o.text));
      top.appendChild(el("span", String(o.people.length)));
      opt.appendChild(top);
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
  // One bar for a question: a piece for each answer as wide as its share, the rest still open.
  function stack(p, total) {
    var st = el("div", null, "stack");
    st.setAttribute("aria-hidden", "true");
    p.options.forEach(function (o, k) {
      if (!o.people.length) return;
      var seg = el("i", null, "o" + Math.min(k, 3));
      seg.style.flexGrow = String(o.people.length);
      st.appendChild(seg);
    });
    var open = Math.max(0, total - p.answered);
    if (open || !st.childNodes.length) {
      var rest = el("i", null, "open");
      rest.style.flexGrow = String(open || 1);
      st.appendChild(rest);
    }
    return st;
  }
  // Choices under a post in the chat: answered here or there, it is one answer, shown in both.
  function answer(p, box, total) {
    box.appendChild(stack(p, total));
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
  // The group's other pages, by themselves: the coming ones first (soonest on top), then the
  // ones with no day, and the ones gone by folded away. A tap moves to that page.
  // ---- What the page that lists the others adds above its list: what comes next, a month to
  // look through, and the numbers. All of it is worked out here from the other pages as they
  // stand, by this phone's own clock and calendar.
  function inr(paise) {
    var neg = paise < 0, p = Math.abs(paise), r = String(Math.floor(p / 100)), last = r.slice(-3), head = r.slice(0, -3);
    if (head) last = head.replace(/\B(?=(\d{2})+$)/g, ",") + "," + last;
    var rest = p % 100;
    return (neg ? "-" : "") + "₹" + last + (rest ? "." + two(rest) : "");
  }
  // Every dated thing of the other pages: a page's own moment (main), and the things on it.
  function moments(b) {
    var out = [];
    (b.pages || []).forEach(function (p) {
      var at = p.at ? new Date(p.at) : null;
      if (at && !isNaN(at)) out.push({ at: at, title: p.title, sub: "", place: p.place || "", page: p, main: true });
      (p.events || []).forEach(function (e) {
        var when = new Date(e.at);
        if (!isNaN(when)) out.push({ at: when, title: e.title, sub: p.title, place: e.place || "", page: p, main: false, minutes: e.minutes || 0 });
      });
    });
    return out.sort(function (a, c) { return a.at - c.at; });
  }
  var held = null;
  function upNext(b) {
    var now = Date.now();
    var soon = moments(b).filter(function (m) { return m.at.getTime() + (m.minutes ? m.minutes * 60000 : 6 * 3600000) > now; });
    // The next page with a day of its own, large: how long is left, and what waits on it.
    var lead = soon.filter(function (m) { return m.main; })[0] || null;
    var out = [];
    if (lead) {
      var p = lead.page, big = btn(null, "nextup", function () { haptic("tap"); go(p.id); });
      var hd = el("div", null, "nh");
      hd.appendChild(el("small", "Next"));
      if (p.label) hd.appendChild(el("span", p.label, "pill"));
      big.appendChild(hd);
      big.appendChild(el("b", p.title));
      var when = [lead.at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + ", " + clockOf(lead.at)];
      if (p.place) when.push(p.place);
      big.appendChild(el("span", when.join(" · "), "when"));
      var rest = until(lead.at), foot = el("div", null, "nf");
      foot.appendChild(el("span", rest ? rest.text : "Under way", "left"));
      var go2 = el("span", "Open", "open");
      go2.appendChild(icon("arrow"));
      foot.appendChild(go2);
      var nd = p.needs || null, asks = el("div", null, "needs");
      function need(text, hot) { var n = el("span", text, "need" + (hot ? " hot" : "")); asks.appendChild(n); }
      if (nd && nd.ask) need(nd.ask === 1 ? "Your answer is awaited" : nd.ask + " questions await your answer", true);
      if (nd && nd.todo) need(nd.todo + (nd.todo === 1 ? " thing to do" : " things to do"), true);
      if (nd && nd.waiting) need(nd.waiting + (nd.waiting === 1 ? " person hasn't answered" : " people haven't answered"), false);
      if (!asks.firstChild && nd === null) need("Nothing waits on you", false);
      big.appendChild(asks);
      big.appendChild(foot);
      out.push(big);
      soon = soon.filter(function (m) { return m !== lead; });
    }
    var box = card(lead ? "Coming up" : "Up next");
    box.className += " upnext";
    if (!soon.length) {
      if (lead) return out;
      box.appendChild(el("p", "Nothing coming up.", "by"));
      return [box];
    }
    out.push(box);
    soon.slice(0, lead ? 4 : 3).forEach(function (m, i) {
      var r = btn(null, "line" + (i || lead ? "" : " first"), function () { haptic("tap"); go(m.page.id); });
      var d = el("div", null, "date");
      d.appendChild(el("span", m.at.toLocaleDateString([], { month: "short" })));
      d.appendChild(el("b", String(m.at.getDate())));
      r.appendChild(d);
      var t = el("div", null, "tx");
      t.appendChild(el("b", m.title));
      var left = until(m.at);
      var bits = [m.at.toLocaleDateString([], { weekday: "short" }) + " " + clockOf(m.at)];
      if (m.sub) bits.push(m.sub);
      if (m.place) bits.push(m.place);
      t.appendChild(el("small", bits.join(" · ")));
      r.appendChild(t);
      if (left) r.appendChild(el("span", left.text, "here"));
      box.appendChild(r);
    });
    return out;
  }
  var calAt = null, calDay = "";
  function dayKey(d) { return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()); }
  function calendar(b) {
    var all = moments(b), nowDay = new Date();
    if (!calAt) calAt = new Date(nowDay.getFullYear(), nowDay.getMonth(), 1);
    var y = calAt.getFullYear(), mo = calAt.getMonth();
    var box = card(null);
    box.className += " cal";
    var top = el("div", null, "calh");
    var prev = btn(null, "step", function () { calAt = new Date(y, mo - 1, 1); calDay = ""; if (shown) draw(shown); });
    prev.appendChild(icon("chev")); prev.className += " prev"; prev.setAttribute("aria-label", "The month before");
    var next = btn(null, "step", function () { calAt = new Date(y, mo + 1, 1); calDay = ""; if (shown) draw(shown); });
    next.appendChild(icon("chev")); next.className += " next"; next.setAttribute("aria-label", "The month after");
    top.appendChild(prev);
    top.appendChild(el("h2", calAt.toLocaleDateString([], { month: "long", year: "numeric" })));
    top.appendChild(next);
    box.appendChild(top);
    var by = {};
    all.forEach(function (m) { var k = dayKey(m.at); (by[k] = by[k] || []).push(m); });
    var grid = el("div", null, "calg");
    // The week starts on Monday.
    for (var w = 0; w < 7; w++) grid.appendChild(el("span", new Date(2024, 0, 1 + w).toLocaleDateString([], { weekday: "narrow" }), "wd"));
    var lead = (new Date(y, mo, 1).getDay() + 6) % 7, days = new Date(y, mo + 1, 0).getDate();
    for (var i = 0; i < lead; i++) grid.appendChild(el("span", null, "pad"));
    for (var d = 1; d <= days; d++) (function (d) {
      var k = y + "-" + two(mo + 1) + "-" + two(d), has = by[k] || [];
      var cls = "day" + (k === dayKey(nowDay) ? " today" : "") + (k === calDay ? " on" : "") + (has.length ? " has" : "");
      var c = has.length ? btn(String(d), cls, function () { haptic("tap"); calDay = calDay === k ? "" : k; if (shown) draw(shown); }) : el("span", String(d), cls);
      if (has.length) {
        c.setAttribute("aria-label", new Date(y, mo, d).toLocaleDateString([], { day: "numeric", month: "long" }) + ": " + has.length + (has.length === 1 ? " thing" : " things"));
        c.setAttribute("aria-pressed", k === calDay ? "true" : "false");
        c.appendChild(el("i", null, has.some(function (m) { return m.main; }) ? "dot main" : "dot"));
      }
      grid.appendChild(c);
    })(d);
    box.appendChild(grid);
    var list = calDay && by[calDay] ? by[calDay] : null;
    if (list) list.forEach(function (m) {
      var r = btn(null, "line", function () { haptic("tap"); go(m.page.id); });
      var t = el("div", null, "tx");
      t.appendChild(el("b", m.title));
      t.appendChild(el("small", [clockOf(m.at), m.sub, m.place].filter(Boolean).join(" · ")));
      r.appendChild(t);
      box.appendChild(r);
    });
    else if (!Object.keys(by).some(function (k) { return k.slice(0, 7) === y + "-" + two(mo + 1); })) box.appendChild(el("p", "Nothing this month.", "by"));
    return box;
  }
  function numbers(b) {
    // Gone by counts for a year from its day: a calendar year would empty the numbers each January.
    var now = Date.now(), since = now - 365 * 86400000;
    var coming = 0, done = 0, money = false, ahead = 0, aheadTo = 0, guess = false, waitIn = 0, left = 0, leftTo = 0, leftGuess = false, months = {};
    // From one end to the other when they differ, the lesser first.
    var range = function (a, b) { return a === b ? inr(a) : inr(Math.min(a, b)) + " to " + inr(Math.max(a, b)); };
    (b.pages || []).forEach(function (p) {
      var at = p.at ? new Date(p.at) : null;
      if (!at || isNaN(at)) return;
      var gone = at.getTime() + 12 * 3600000 < now, m = p.money;
      if (gone && at.getTime() < since) return;
      if (gone) done++; else coming++;
      var k = at.getFullYear() + "-" + two(at.getMonth() + 1);
      var row = months[k] = months[k] || { at: new Date(at.getFullYear(), at.getMonth(), 1), n: 0, left: 0, leftTo: 0, guess: false, has: false };
      row.n++;
      if (!m) return;
      var mTo = m.left_to === undefined ? m.left : m.left_to;
      money = true; row.has = true; row.left += m.left; row.leftTo += mTo; if (m.rough) row.guess = true;
      if (gone) { left += m.left; leftTo += mTo; if (m.rough) leftGuess = true; } else { ahead += m.in; aheadTo += m.in_to === undefined ? m.in : m.in_to; if (m.rough) guess = true; }
      waitIn += m.in - m.got;
    });
    var box = card("Numbers");
    box.className += " nums money";
    var sum = el("div", null, "msum");
    var cell = function (k, v) {
      var c = el("div", null, "mc");
      c.appendChild(el("small", k));
      c.appendChild(el("b", v));
      sum.appendChild(c);
    };
    cell("Coming up", String(coming));
    cell("Done, last 12 months", String(done));
    if (money) {
      cell(leftGuess ? "Left, last 12 months, estimate" : "Left, last 12 months", range(left, leftTo));
      cell(guess ? "Coming in ahead, estimate" : "Coming in ahead", range(ahead, aheadTo));
      if (waitIn > 0) cell("Still to come in", inr(waitIn));
    }
    box.appendChild(sum);
    var keys = Object.keys(months).sort();
    if (keys.length) box.appendChild(el("h4", money ? "Left, month by month" : "Month by month"));
    keys.forEach(function (k) {
      var m = months[k], r = el("div", null, "line mrow");
      var t = el("div", null, "tx");
      t.appendChild(el("b", m.at.toLocaleDateString([], { month: "long", year: "numeric" })));
      t.appendChild(el("small", m.n + (m.n === 1 ? " page" : " pages")));
      r.appendChild(t);
      if (m.has) r.appendChild(el("span", range(m.left, m.leftTo), "amt" + (m.guess ? " wait" : "")));
      if (m.guess) t.lastChild.textContent += " · estimate";
      box.appendChild(r);
    });
    return box;
  }
  var oldOpen = false;
  // What the group's pages can do: each a tap away from its picture, its steps and a page to try it on.
  function tips(b) {
    var box = card("Tips", b.tips.length + " things you can do");
    box.className += " pgs tips";
    b.tips.forEach(function (t) {
      var row = btn(null, "line", function () { haptic("tap"); tipSheet(t); });
      var tx = el("div", null, "tx");
      tx.appendChild(el("b", t.name));
      row.appendChild(tx);
      row.appendChild(icon("chev"));
      box.appendChild(row);
    });
    return box;
  }
  function tipSheet(t) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (x) { if (x.target === sheet) pages(false); });
    var box = el("div", null, "sheet howto");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", t.name);
    box.appendChild(el("h3", t.name));
    box.appendChild(el("p", t.how, "how"));
    var img = el("img");
    img.alt = "An example page with the thing to tap ringed";
    img.loading = "lazy";
    // A picture that can't be had (no connection just now) leaves the words, which say it all.
    img.addEventListener("error", function () { img.remove(); });
    img.src = t.picture;
    box.appendChild(img);
    // Another page that has it, or another view of this one: where it is already in front, nothing to open.
    var here = !!shown && t.page === shown.id;
    if (t.page && shown && (!here || (t.view || "") !== (tabs[shown.id] || ""))) box.appendChild(btn("Show me", "go", function () {
      haptic("tap");
      if (!here && (waiting || owed.length)) return oops("Still saving. Try again in a moment.");
      pages(false);
      tabs[t.page] = t.view || "";
      if (!here) return go(t.page);
      draw(shown);
      window.scrollTo(0, 0);
    }));
    box.appendChild(btn("Close", "cta ghost", function () { pages(false); }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  function pagesList(b) {
    var box = card(b.heading);
    box.className += " pgs";
    var now = Date.now();
    var all = (b.pages || []).map(function (p) {
      var at = p.at ? new Date(p.at) : null;
      return { p: p, at: at && !isNaN(at) ? at : null };
    });
    function gone(x) { return !!x.at && x.at.getTime() + 12 * 3600000 < now; }
    var soon = all.filter(function (x) { return x.at && !gone(x); }).sort(function (a, c) { return a.at - c.at; });
    var open = all.filter(function (x) { return !x.at; });
    var past = all.filter(gone).sort(function (a, c) { return c.at - a.at; });
    function line(x) {
      var r = btn(null, "line", function () { go(x.p.id); });
      if (x.at) {
        var d = el("div", null, "date");
        d.appendChild(el("span", x.at.toLocaleDateString([], { month: "short" })));
        d.appendChild(el("b", String(x.at.getDate())));
        r.appendChild(d);
      }
      var t = el("div", null, "tx");
      t.appendChild(el("b", x.p.title));
      var bits = [];
      if (x.at) { var left = until(x.at); bits.push(left ? left.text : "Over"); }
      if (x.p.place) bits.push(x.p.place);
      if (bits.length) t.appendChild(el("small", bits.join(" · ")));
      r.appendChild(t);
      if (x.p.label) r.appendChild(el("span", x.p.label, "here"));
      return r;
    }
    if (!all.length) {
      box.appendChild(el("p", "No other pages yet. One put up for this group shows here on its own.", "by"));
      return box;
    }
    if (!soon.length && !open.length) box.appendChild(el("p", "Nothing coming up.", "by"));
    soon.concat(open).forEach(function (x) { box.appendChild(line(x)); });
    if (past.length) {
      var old = el("div", null, "old");
      var fold = btn("Earlier (" + past.length + ")", "fold", function () { oldOpen = !oldOpen; if (shown) draw(shown); });
      fold.setAttribute("aria-expanded", oldOpen ? "true" : "false");
      old.appendChild(fold);
      if (oldOpen) past.forEach(function (x) { old.appendChild(line(x)); });
      box.appendChild(old);
    }
    return box;
  }
  // Dated things as a line through time: each day named once, a mark for each thing, the next
  // one lit with how long is left. Where the block takes them, people add one from the page.
  function events(b) {
    var box = card(b.heading);
    box.className += " plan";
    var ekey = "events\n" + b.key, on = !!b.can_edit && !!editing[ekey];
    if (b.can_edit) acts(box).appendChild(editChip(ekey, b.heading));
    // Things of one name look alike, and unlike the others: the names offered first, then the rest by name.
    var kinds = (b.titles || []).map(function (t) { return t.toLowerCase(); });
    b.items.map(function (i) { return i.title.toLowerCase(); }).sort().forEach(function (t) { if (kinds.indexOf(t) < 0) kinds.push(t); });
    var now = Date.now(), flagged = false, day = "";
    var rail = el("div", null, "rail");
    b.items.forEach(function (i) {
      var at = new Date(i.at);
      if (isNaN(at)) return;
      var key = at.toDateString();
      if (key !== day) {
        day = key;
        rail.appendChild(el("div", at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }), "day"));
      }
      var r = el("div", null, "line k" + (kinds.indexOf(i.title.toLowerCase()) % 6));
      var past = at.getTime() + (i.minutes || 0) * 60000 < now;
      var next = !past && !flagged && at.getTime() > now;
      if (past) r.className += " past";
      else if (next) { flagged = true; r.className += " next"; }
      else if (at.getTime() <= now) r.className += " now";
      r.appendChild(el("i", null, "dot"));
      var t = el("div", null, "tx");
      t.appendChild(el("b", i.title));
      // From when to when, where it has a length.
      t.appendChild(el("small", clockOf(at) + (i.minutes ? " – " + clockOf(new Date(at.getTime() + i.minutes * 60000)) : "")));
      if (i.place) t.appendChild(placeBtn(i.place, i.place_url, "where", i.place_find));
      var marks = el("div", null, "marks");
      var left = next ? until(at) : null;
      if (left) marks.appendChild(el("span", left.text, "pill calm"));
      else if (!past && !next && at.getTime() <= now) marks.appendChild(el("span", "Under way", "pill calm"));
      if (i.answer) marks.appendChild(el("span", i.answer.answered ? i.answer.text + ": " + i.answer.n : "No answers", "tally" + (i.answer.answered ? "" : " none")));
      if (pend["#event\n" + i.id]) marks.appendChild(el("span", pend["#event\n" + i.id] === "saved" ? "Saved" : "Saving…", "state"));
      if (marks.childNodes.length) t.appendChild(marks);
      r.appendChild(t);
      if (on) r.appendChild(penBtn(i.title + ", " + dayTime(at), function () { eventAdd(b, i); }));
      rail.appendChild(r);
    });
    box.appendChild(rail);
    if (b.can_add) {
      var add = btn("Add", "go todoadd", function () { haptic("tap"); eventAdd(b); });
      add.insertBefore(icon("plus"), add.firstChild);
      add.setAttribute("aria-label", "Add to " + b.heading);
      box.appendChild(add);
    }
    return box;
  }
  function clockOf(d) { return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
  // A name for a thing that only this phone could have given, so one sent again is the same thing.
  function newId() {
    var a = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", out = "", r = new Uint8Array(20);
    crypto.getRandomValues(r);
    for (var k = 0; k < 20; k++) out += a[r[k] % 32];
    return out;
  }
  // A dated thing added to a block of them, or one of them changed (it): what, the day, when
  // it starts and ends, where, and (for a new one, where the block can) whether the chat is
  // asked about it. One being changed can also be taken off, asked once more.
  function eventAdd(b, it) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem ownsheet");
    var name = it ? "Change " + it.title : "Add to " + b.heading;
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", name);
    box.appendChild(el("h3", name));
    var what = el("input", null, "clock");
    what.type = "text"; what.maxLength = 80;
    what.placeholder = "What it is";
    what.setAttribute("aria-label", "What it is");
    var day = el("input", null, "clock"), time = el("input", null, "clock"), ends = el("input", null, "clock"), where = el("input", null, "clock");
    var first = it ? new Date(it.at) : new Date(Date.now() + 86400000);
    day.type = "date"; day.value = first.getFullYear() + "-" + two(first.getMonth() + 1) + "-" + two(first.getDate());
    day.setAttribute("aria-label", "Day");
    time.type = "time"; time.value = it ? two(first.getHours()) + ":" + two(first.getMinutes()) : "18:00";
    time.setAttribute("aria-label", "Starts");
    ends.type = "time";
    ends.setAttribute("aria-label", "Ends");
    where.type = "text"; where.maxLength = 120;
    where.placeholder = "Where (if it matters)";
    where.setAttribute("aria-label", "Where");
    // How long it lasts, in minutes (0: no set end). The end follows the start when that moves.
    var len = 0;
    function mins(v) { var m = /^(\d{2}):(\d{2})/.exec(v); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
    function showEnd() {
      var st = mins(time.value);
      ends.value = len && st !== null ? two(Math.floor(((st + len) % 1440) / 60)) + ":" + two((st + len) % 60) : "";
      noend.hidden = !len;
    }
    var noend = btn("No end time", "noend", function () { len = 0; showEnd(); });
    time.addEventListener("change", showEnd);
    ends.addEventListener("change", function () {
      var st = mins(time.value), en = mins(ends.value);
      len = st === null || en === null ? 0 : (en - st + 1440) % 1440;
      noend.hidden = !len;
    });
    // A name offered: tapped, it brings the time, length and place of the last thing of that name.
    function like(name) {
      what.value = name;
      var last = b.items.filter(function (i) { return i.title.toLowerCase() === name.toLowerCase(); }).pop();
      if (!last) return;
      var at = new Date(last.at);
      if (!isNaN(at)) time.value = two(at.getHours()) + ":" + two(at.getMinutes());
      len = last.minutes || 0;
      showEnd();
      where.value = last.place || "";
    }
    if (!it && (b.titles || []).length) {
      var chips = el("div", null, "chips");
      b.titles.forEach(function (name) { chips.appendChild(btn(name, "chipb", function () { haptic("tap"); like(name); })); });
      box.appendChild(chips);
    }
    if (it) { what.value = it.title; len = it.minutes || 0; where.value = it.place || ""; }
    showEnd();
    function lab(text, input) { var l = el("label", text, "lab"); l.appendChild(input); return l; }
    box.appendChild(what);
    box.appendChild(lab("Day", day));
    var pair = el("div", null, "pair");
    pair.appendChild(lab("Starts", time)); pair.appendChild(lab("Ends", ends));
    box.appendChild(pair);
    box.appendChild(noend);
    box.appendChild(where);
    var asks = null;
    if (!it && b.asks) {
      var asklab = el("label", null, "askrow");
      asks = el("input");
      asks.type = "checkbox"; asks.checked = true;
      asklab.appendChild(asks);
      asklab.appendChild(el("span", "Ask in the chat who is coming"));
      box.appendChild(asklab);
    }
    // One the page was written with has no id of its own: it is named by how it stood, and takes one now.
    function named(body) {
      if (it.id) body.id = it.id;
      else { body.id = newId(); body.was = { title: it.title, at: it.at }; }
      body.key = newId();
      return body;
    }
    function go() {
      var title = what.value.trim().replace(/\s+/g, " ");
      if (!title) return oops("Write what it is.");
      var d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.value), t = /^(\d{2}):(\d{2})/.exec(time.value);
      if (!d) return oops("Give a day.");
      if (!t) return oops("Give a time.");
      // On this phone's clock, written with how far it is from the world's.
      var when = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
      if (!it && !(when.getTime() > Date.now())) return oops("That time has passed.");
      var off = -when.getTimezoneOffset(), a = Math.abs(off);
      var at = d[0] + "T" + t[1] + ":" + t[2] + ":00" + (off < 0 ? "-" : "+") + two(Math.floor(a / 60)) + ":" + two(a % 60);
      // The same moment as before keeps the words it was written with.
      if (it && Date.parse(it.at) === when.getTime()) at = it.at;
      if (b.items.some(function (i) { return i !== it && i.title === title && Date.parse(i.at) === when.getTime(); })) return oops("That is already there.");
      var place = where.value.trim().replace(/\s+/g, " ");
      var sent = { title: title, at: at };
      if (len) sent.minutes = len;
      if (place) sent.place = place;
      var id;
      if (it) {
        if (it.title === title && it.at === at && (it.minutes || 0) === len && (it.place || "") === place) return pages(false);
        var body = named({ block: b.key, set: sent });
        id = it.id = body.id;
        if ((it.place || "") !== place) { delete it.place_url; delete it.place_find; }
        it.title = title; it.at = at;
        if (len) it.minutes = len; else delete it.minutes;
        if (place) it.place = place; else delete it.place;
        pend["#event\n" + id] = "saving";
        b.items.sort(function (x, y) { return Date.parse(x.at) - Date.parse(y.at); });
        pages(false);
        haptic("tap");
        return change("/event", body);
      }
      id = newId();
      var item = { title: title, at: at, id: id, added_by: me() || "You", can_remove: true };
      if (len) item.minutes = len;
      if (place) item.place = place;
      if (asks && asks.checked) sent.ask = true;
      b.items.push(item);
      b.items.sort(function (x, y) { return Date.parse(x.at) - Date.parse(y.at); });
      pages(false);
      haptic("tap");
      pend["#event\n" + id] = "saving";
      change("/event", { block: b.key, id: id, key: newId(), add: sent });
    }
    what.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
    box.appendChild(btn(it ? "Save" : "Add", "go", go));
    if (it) {
      var offb = btn("Take off", "go alt bad", function () {
        var sure = el("div", null, "sure");
        sure.appendChild(btn("Take off", "cta ghost yes", function () {
          b.items = b.items.filter(function (x) { return x !== it; });
          pages(false);
          haptic("tap");
          change("/event", named({ block: b.key }));
        }));
        sure.appendChild(btn("Keep", "cta ghost", function () { sure.replaceWith(offb); }));
        offb.replaceWith(sure);
      });
      box.appendChild(offb);
    }
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  var lists = PageList({
    el: el,
    app: app,
    oops: oops,
    haptic: haptic,
    icon: icon,
    // An answer that came while a form was open is drawn once the form is put away.
    redraw: function () {
      if (late && !lists.busy()) { var p = late; late = null; return draw(p); }
      if (shown) draw(shown);
    },
    open: open,
    send: function (block, key, edit) { change("/edit", { block: block, key: key, edit: edit }); },
    mark: function (block, item, on) { mark(block, item, on); },
    me: me,
    state: function () { return listState; },
    pdf: pdfOf,
  });
  // The view that is open: a sheet of plain lines is asked for by it.
  var viewNow = "";
  function pdfOf(block) {
    oops("Making the PDF…");
    ask("/pdf", { block: block }, 20000).then(function (r) {
      if (!(r.status === 200 && r.body && r.body.url)) return oops("Couldn't make the PDF. Try again.");
      try { app.downloadFile({ url: r.body.url, file_name: r.body.name }); } catch (e) { open(r.body.url); }
    }, function () { oops("Couldn't make the PDF. Check your connection."); });
  }
  // ---- Photos and videos. A file goes from here straight to where it is kept, at an address
  // the app gives for that one file; the app is then told, and checks for itself. What is
  // being sent belongs to the page it was added on, wherever the person has moved to since.
  var ups = [], upBusy = false, mediaKey = null, keyAsked = "", gone = {};
  function pageId() { return shown ? shown.id : ""; }
  function size(n) {
    return n >= 1073741824 ? (n / 1073741824).toFixed(1) + " GB" : n >= 1048576 ? Math.round(n / 1048576) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  }
  function repaint() { if (shown && !lists.busy() && !sheet) draw(shown); }
  // The key that shows this page's pictures, asked for once and again before it runs out.
  function keyFor(id) {
    if (mediaKey && mediaKey.page === id && mediaKey.until > Date.now() + 300000) return mediaKey.key;
    if (keyAsked !== id) {
      keyAsked = id;
      ask("/media/key", { page: id }, 15000).then(function (r) {
        keyAsked = "";
        if (r.status !== 200 || !r.body.key) return;
        mediaKey = { page: id, key: r.body.key, until: Date.now() + r.body.for_s * 1000 };
        if (pageId() === id) repaint();
      }, function () { keyAsked = ""; });
    }
    return mediaKey && mediaKey.page === id && mediaKey.until > Date.now() ? mediaKey.key : null;
  }
  function fileUrl(key, id, small) { return base + "/media/file/" + key + "/" + id + (small ? "?small=1" : ""); }
  function add(b, files) {
    var page = pageId();
    [].forEach.call(files, function (f) {
      if (!/^(image|video)\//.test(f.type)) return oops("Only photos and videos can be added here.");
      if (!f.size) return;
      ups.push({ page: page, block: b.key, file: f, name: f.name || "File", sent: 0, state: "wait", tries: 0, url: null, id: null });
    });
    repaint();
    pump();
  }
  function pump() {
    if (upBusy) return;
    var u = ups.filter(function (x) { return x.state === "wait"; })[0];
    if (!u) return;
    upBusy = true;
    u.state = "send";
    repaint();
    ask("/media/start", { page: u.page, block: u.block, name: u.name, mime: u.file.type }, 30000).then(function (r) {
      if (r.status !== 200 || !r.body.url) return lost(u, r.body && r.body.error && r.status !== 404 ? r.body.error.message : "That couldn't be added.");
      u.url = r.body.url;
      u.id = r.body.id;
      push(u, 0);
    }, function () { lost(u, "Check your connection."); });
  }
  function lost(u, why) {
    u.state = "bad";
    u.why = why;
    upBusy = false;
    haptic("error");
    repaint();
    pump();
  }
  // The file itself, from byte "from" on. When the line drops, the part that arrived is asked
  // for and the rest is sent: a long film is not started over.
  function push(u, from) {
    var x = new XMLHttpRequest();
    x.open("PUT", u.url);
    if (from) x.setRequestHeader("Content-Range", "bytes " + from + "-" + (u.file.size - 1) + "/" + u.file.size);
    var last = 0, quiet = null, let_go = false;
    // A line that goes silent without closing: after half a minute with nothing sent, the
    // request is dropped and the part that arrived is asked for, like any other break.
    function watch() {
      clearTimeout(quiet);
      quiet = setTimeout(function () { let_go = true; x.abort(); resume(u); }, 30000);
    }
    watch();
    x.upload.onprogress = function (e) {
      watch();
      u.sent = from + e.loaded;
      if (Date.now() - last > 500) { last = Date.now(); paint(u); }
    };
    x.onload = function () {
      clearTimeout(quiet);
      if (x.status === 200 || x.status === 201) {
        var id = null;
        try { id = JSON.parse(x.responseText).id; } catch (e) { id = null; }
        return id ? arrived(u, id, 0) : lost(u, "That couldn't be added.");
      }
      if (x.status >= 500 || x.status === 308) return resume(u);
      lost(u, "That couldn't be added.");
    };
    x.onerror = function () { clearTimeout(quiet); if (!let_go) resume(u); };
    x.send(from ? u.file.slice(from) : u.file);
  }
  function resume(u) {
    if (++u.tries > 8) return lost(u, "The connection kept dropping.");
    setTimeout(function () {
      var q = new XMLHttpRequest();
      q.open("PUT", u.url);
      q.setRequestHeader("Content-Range", "bytes */" + u.file.size);
      q.onload = function () {
        if (q.status === 200 || q.status === 201) {
          var id = null;
          try { id = JSON.parse(q.responseText).id; } catch (e) { id = null; }
          return id ? arrived(u, id, 0) : lost(u, "That couldn't be added.");
        }
        if (q.status !== 308) return lost(u, "That couldn't be added.");
        var got = /bytes=0-(\d+)/.exec(q.getResponseHeader("Range") || "");
        push(u, got ? Number(got[1]) + 1 : 0);
      };
      q.onerror = function () { resume(u); };
      q.timeout = 20000;
      q.ontimeout = function () { resume(u); };
      q.send();
    }, Math.min(2000 * u.tries, 15000));
  }
  // It is there: the app is told which file, and looks for itself.
  function arrived(u, file, tries) {
    u.sent = u.file.size;
    u.state = "check";
    paint(u);
    ask("/media/done", { page: u.page, id: u.id, file: file }, 30000).then(function (r) {
      if (r.status === 503 && tries < 4) return void setTimeout(function () { arrived(u, file, tries + 1); }, 1500 * (tries + 1));
      if (r.status !== 200) return lost(u, "That couldn't be added.");
      ups.splice(ups.indexOf(u), 1);
      upBusy = false;
      haptic("success");
      // Shown where it was added, if they are still there and nothing else is on its way.
      if (pageId() === u.page && !waiting && !owed.length && !lists.busy() && !sheet) answered(r.body.page);
      else if (pageId() === u.page) load(true);
      pump();
    }, function () {
      if (tries < 4) return void setTimeout(function () { arrived(u, file, tries + 1); }, 1500 * (tries + 1));
      lost(u, "Check your connection.");
    });
  }
  // Only the line of the one being sent is touched: the page is not drawn again for each part.
  function paint(u) {
    var row = document.querySelector('[data-up="' + ups.indexOf(u) + '"]');
    if (!row || pageId() !== u.page) return;
    row.replaceWith(upRow(u, ups.indexOf(u)));
  }
  function upRow(u, k) {
    var r = el("div", null, "up" + (u.state === "bad" ? " bad" : ""));
    r.setAttribute("data-up", String(k));
    var tx = el("div", null, "tx");
    tx.appendChild(el("span", u.name));
    tx.appendChild(el("em", u.state === "bad" ? (u.why || "Not added") : u.state === "wait" ? "Waiting" : u.state === "check" ? "Finishing" : size(u.sent) + " of " + size(u.file.size)));
    r.appendChild(tx);
    if (u.state === "bad") {
      var again = btn("Try again", null, function () { u.state = "wait"; u.tries = 0; u.sent = 0; repaint(); pump(); });
      var drop = btn("Leave it", null, function () { ups.splice(ups.indexOf(u), 1); repaint(); });
      var two = el("div", null, "tx");
      two.appendChild(again); two.appendChild(drop);
      r.appendChild(two);
    } else r.appendChild(bar(u.sent, u.file.size));
    return r;
  }
  function media(b) {
    var items = b.items.filter(function (i) { return !gone[i.id]; });
    var box = card(b.heading, items.length ? String(items.length) : "");
    box.className += " media";
    var page = pageId();
    if (b.can_add) {
      var inp = el("input");
      inp.type = "file";
      inp.accept = "image/*,video/*";
      inp.multiple = true;
      inp.hidden = true;
      inp.setAttribute("aria-label", "Photos or videos to add to " + b.heading);
      inp.addEventListener("change", function () { add(b, inp.files); inp.value = ""; });
      var go = btn(null, "go", function () { haptic("tap"); inp.click(); });
      go.appendChild(icon("plus"));
      go.appendChild(el("span", "Add photos or videos"));
      box.appendChild(inp);
      box.appendChild(go);
    }
    var mine = ups.filter(function (u) { return u.page === page && u.block === b.key; });
    if (mine.length) {
      var list = el("div", null, "ups");
      list.setAttribute("aria-live", "polite");
      mine.forEach(function (u) { list.appendChild(upRow(u, ups.indexOf(u))); });
      box.appendChild(list);
    }
    if (!items.length) {
      if (!mine.length) box.appendChild(el("p", b.can_add ? "Nothing here yet. What you add is for everyone in the group." : "Nothing here yet.", "none"));
      return box;
    }
    var key = keyFor(page);
    var st = libOf(page, b.key);
    // Which of them: all, the best, one kind, or one person's.
    var people = [];
    items.forEach(function (i) { if (people.indexOf(i.by) < 0) people.push(i.by); });
    if (st.f === "who" && people.indexOf(st.who) < 0) st.who = people[0];
    var seen = items.filter(function (i) {
      return st.f === "best" ? !!i.best : st.f === "photo" ? i.kind === "photo" : st.f === "video" ? i.kind === "video" : st.f === "who" ? i.by === st.who : true;
    });
    var bar = el("div", null, "chips libf");
    [["all", "All"], ["best", "Best of"], ["photo", "Photos"], ["video", "Videos"], ["who", "By person"]].forEach(function (f) {
      var c = btn(f[1], "chip", function () { haptic("tap"); st.f = f[0]; repaint(); });
      if (f[0] === "best") c.insertBefore(icon("star"), c.firstChild);
      c.setAttribute("aria-pressed", st.f === f[0] ? "true" : "false");
      bar.appendChild(c);
    });
    box.appendChild(bar);
    if (st.f === "who") {
      var whoBar = el("div", null, "chips libf");
      people.forEach(function (n) {
        var c = btn(n, "chip who", function () { haptic("tap"); st.who = n; repaint(); });
        c.setAttribute("aria-pressed", st.who === n ? "true" : "false");
        whoBar.appendChild(c);
      });
      box.appendChild(whoBar);
    }
    var picking = !!st.sel;
    if (picking) main.classList.add("picking");
    var pick = btn(picking ? "Done" : "Select", "chip libsel", function () { haptic("tap"); st.sel = picking ? null : {}; repaint(); });
    pick.setAttribute("aria-pressed", picking ? "true" : "false");
    // Beside the button that adds, or by itself where nothing may be added.
    var top = el("div", null, "libtop"), adder = box.querySelector(".go");
    if (adder) { box.insertBefore(top, adder); top.appendChild(adder); } else box.insertBefore(top, bar);
    top.appendChild(pick);
    if (!seen.length) {
      box.appendChild(el("p", st.f === "best" ? "None marked yet. Select some and tap Best of." : "None of these here.", "none"));
      if (picking) box.appendChild(libBar(b, st, items));
      return box;
    }
    // Together by the day they were added, and by what was on then, as the page's dated things say.
    var groups = [];
    seen.forEach(function (i) {
      var name = groupOf(i.at), g = groups[groups.length - 1];
      if (!g || g.name !== name) { g = { name: name, items: [] }; groups.push(g); }
      g.items.push(i);
    });
    groups.forEach(function (g) {
      var head = el("div", null, "libg");
      head.appendChild(el("b", g.name));
      head.appendChild(el("span", String(g.items.length)));
      if (picking) {
        var all = g.items.every(function (i) { return st.sel[i.id]; });
        head.appendChild(btn(all ? "Clear these" : "Select these", "chip", function () {
          haptic("tap");
          g.items.forEach(function (i) { if (all) delete st.sel[i.id]; else st.sel[i.id] = 1; });
          repaint();
        }));
      }
      box.appendChild(head);
      var grid = el("div", null, "shots");
      g.items.forEach(function (i) {
        var film = i.kind === "video", on = picking && !!st.sel[i.id];
        var t = btn(null, "shot" + (film ? " film" : "") + (on ? " on" : ""), function () {
          haptic("tap");
          if (!st.sel) return large(b, seen, seen.indexOf(i));
          if (st.sel[i.id]) delete st.sel[i.id]; else st.sel[i.id] = 1;
          repaint();
        });
        t.setAttribute("aria-label", (film ? "Video" : "Photo") + " from " + i.by + ", " + ago(i.at) + (i.best ? ", one of the best" : ""));
        if (picking) t.setAttribute("aria-pressed", on ? "true" : "false");
        if (key) {
          var img = el("img");
          img.alt = "";
          img.loading = "lazy";
          img.decoding = "async";
          img.addEventListener("error", function () { img.remove(); });
          img.src = fileUrl(key, i.id, true);
          t.appendChild(img);
        }
        if (film) t.appendChild(icon("play"));
        if (i.best) { var s1 = el("i", null, "bestm"); s1.appendChild(icon("star")); t.appendChild(s1); }
        if (picking) { var tk = el("i", null, "tick"); if (on) tk.appendChild(icon("check")); t.appendChild(tk); }
        grid.appendChild(t);
      });
      box.appendChild(grid);
    });
    if (picking) box.appendChild(libBar(b, st, items));
    return box;
  }
  // How a page's photos and videos are being looked through, a page and a block at a time.
  var libs = {};
  function libOf(page, key) {
    var k = page + "|" + key;
    return libs[k] || (libs[k] = { f: "all", who: "", sel: null, sure: false, busy: false });
  }
  // The name a photo goes under: its day, and what was on at that hour if the page says.
  function groupOf(iso) {
    var at = new Date(iso);
    if (isNaN(at)) return "Earlier";
    var day = at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
    var on = null;
    ((shown && shown.blocks) || []).forEach(function (x) {
      if (x.type !== "events") return;
      (x.items || []).forEach(function (e) {
        var from = new Date(e.at);
        if (isNaN(from) || dayKey(from) !== dayKey(at) || from > at) return;
        if (!on || from > on.from) on = { from: from, title: e.title };
      });
    });
    return on ? on.title + " · " + day : day;
  }
  // What is done with the ones picked: kept on the phone, sent on, marked as the best, taken off.
  function libBar(b, st, items) {
    var page = pageId(), key = keyFor(page);
    var picked = items.filter(function (i) { return st.sel && st.sel[i.id]; });
    var n = picked.length;
    var bar = el("div", null, "libbar");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "With the ones selected");
    bar.appendChild(el("span", n ? n + " selected" : "Tap to select", "n"));
    function act(text, ic, cls, tap) {
      var a = btn(null, "act" + (cls ? " " + cls : ""), tap);
      a.appendChild(icon(ic));
      a.appendChild(el("span", text));
      a.disabled = !n || st.busy;
      bar.appendChild(a);
      return a;
    }
    function done() { st.sel = null; st.sure = false; st.busy = false; }
    function link(i) { return location.origin + fileUrl(key, i.id, false); }
    act("Save", "down", null, function () {
      haptic("tap");
      if (!key) return oops("Not ready yet. Try again in a moment.");
      // One at a time: the phone asks about each as it comes.
      picked.forEach(function (i, k) {
        setTimeout(function () {
          try { app.downloadFile({ url: link(i), file_name: i.name }); } catch (e) { open(link(i)); }
        }, k * 700);
      });
      done(); repaint();
    });
    if (navigator.share && window.File) act("Share", "arrow", null, function () {
      haptic("tap");
      if (!key) return oops("Not ready yet. Try again in a moment.");
      if (n > 10) return oops("Share ten at a time, or fewer.");
      st.busy = true; repaint();
      Promise.all(picked.map(function (i) {
        return fetch(fileUrl(key, i.id, false)).then(function (r) {
          if (!r.ok) throw new Error("no");
          return r.blob();
        }).then(function (blob) { return new File([blob], i.name, { type: blob.type }); });
      })).then(function (files) {
        st.busy = false;
        if (navigator.canShare && !navigator.canShare({ files: files })) { oops("This phone can't share these from here. Save them instead."); return repaint(); }
        return navigator.share({ files: files }).then(function () { done(); repaint(); }, function () { repaint(); });
      }, function () { st.busy = false; oops("Those couldn't be fetched. Check your connection."); repaint(); });
    });
    if (b.can_add) {
      var allBest = n > 0 && picked.every(function (i) { return i.best; });
      act(allBest ? "Not best" : "Best of", "star", allBest ? "lit" : null, function () {
        haptic("tap");
        var ids = picked.map(function (i) { return i.id; }), on = !allBest;
        picked.forEach(function (i) { i.best = on; });
        done(); repaint();
        ask("/media/best", { ids: ids, on: on }, 20000).then(function (r) {
          if (pageId() !== page) return;
          if (r.status !== 200) { picked.forEach(function (i) { i.best = !on; }); oops("That didn't save. Try again."); return repaint(); }
          if (!waiting && !owed.length && !lists.busy() && !sheet && pageId() === r.body.page.id) answered(r.body.page); else load(true);
        }, function () { if (pageId() !== page) return; picked.forEach(function (i) { i.best = !on; }); oops("That didn't save. Check your connection."); repaint(); });
      });
    }
    var mine = picked.filter(function (i) { return i.can_remove; });
    if (items.some(function (i) { return i.can_remove; })) {
      var rm = act(st.sure ? "Remove " + mine.length + "?" : "Remove", "bin", "bad", function () {
        haptic("tap");
        if (!st.sure) { st.sure = true; return repaint(); }
        mine.forEach(function (i) { gone[i.id] = 1; });
        done(); repaint();
        // One after another; each that fails comes back and is said once.
        var failed = 0;
        mine.reduce(function (before, i) {
          return before.then(function () {
            return ask("/media/remove", { id: i.id }, 20000).then(function (r) { if (r.status !== 200) { failed++; delete gone[i.id]; } }, function () { failed++; delete gone[i.id]; });
          });
        }, Promise.resolve()).then(function () {
          if (pageId() !== page) return;
          if (failed) oops(failed === 1 ? "One wasn't removed. Try again." : failed + " weren't removed. Try again.");
          load(true);
        });
      });
      // Only their own (or anyone's, for whoever the group is linked to) can be taken off.
      rm.disabled = !mine.length || mine.length !== n || st.busy;
      if (n && mine.length !== n) rm.title = "Some of these were added by someone else";
    }
    return bar;
  }
  // One of them, large: the photo, or the film to play; the next and the one before; and, for
  // whoever may, taking it off the page.
  function large(b, items, k) {
    if (sheet) { unveil(false); }
    var i = items[k], key = keyFor(pageId());
    if (!i || !key) return back();
    sheet = el("div", null, "veil view");
    var box = el("div", null, "look");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", i.kind === "video" ? "Video" : "Photo");
    var top = el("div", null, "bar2");
    var shut = btn(null, null, function () { pages(false); });
    shut.setAttribute("aria-label", "Close");
    shut.appendChild(icon("x"));
    top.appendChild(shut);
    top.appendChild(el("span", (k + 1) + " of " + items.length));
    if (i.can_remove) {
      var sure = false;
      var bin = btn(null, null, function () {
        if (!sure) { sure = true; bin.replaceChildren(el("span", "Remove it?")); return; }
        gone[i.id] = 1;
        pages(false);
        repaint();
        ask("/media/remove", { id: i.id }, 20000).then(function (r) {
          if (r.status !== 200) { delete gone[i.id]; oops("That wasn't removed. Try again."); return repaint(); }
          if (!waiting && !owed.length && !lists.busy() && !sheet && pageId() === r.body.page.id) answered(r.body.page); else load(true);
        }, function () { delete gone[i.id]; oops("That wasn't removed. Check your connection."); repaint(); });
      });
      bin.setAttribute("aria-label", "Remove");
      bin.appendChild(icon("bin"));
      top.appendChild(bin);
    } else top.appendChild(el("span", ""));
    box.appendChild(top);
    var stage = el("div", null, "stage");
    var show;
    if (i.kind === "video") {
      show = el("video");
      show.controls = true;
      show.playsInline = true;
      show.preload = "metadata";
    } else {
      show = el("img");
      show.alt = i.name;
    }
    show.src = fileUrl(key, i.id, false);
    stage.appendChild(show);
    // A sweep to the side moves on; a tap on a photo does too.
    var x0 = null;
    stage.addEventListener("touchstart", function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    stage.addEventListener("touchend", function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 60) large(b, items, dx < 0 ? Math.min(k + 1, items.length - 1) : Math.max(k - 1, 0));
    });
    box.appendChild(stage);
    var nav = el("div", null, "bar2");
    var prev = btn("Back", null, function () { large(b, items, k - 1); });
    var next = btn("Next", null, function () { large(b, items, k + 1); });
    prev.disabled = k === 0;
    next.disabled = k === items.length - 1;
    nav.appendChild(prev);
    nav.appendChild(el("span", i.by + " · " + ago(i.at), "cap"));
    nav.appendChild(next);
    box.appendChild(nav);
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  function drawBlock(b) {
    if (b.type === "lines") return [lines(b)];
    if (b.type === "list") return [lists.draw(b)];
    if (b.type === "choices") return [choices(b)];
    if (b.type === "checklist") return [checklist(b)];
    if (b.type === "own") return [own(b)];
    if (b.type === "money") return money(b);
    if (b.type === "polls") return polls(b);
    if (b.type === "pages") return (b.next ? upNext(b) : []).concat(held ? [held] : []).concat(b.calendar ? [calendar(b)] : [], [pagesList(b)], b.numbers ? [numbers(b)] : [], b.tips && b.tips.length ? [tips(b)] : []);
    if (b.type === "events") return [events(b)];
    if (b.type === "media") return [media(b)];
    if (b.type === "button" && /^https:\/\//.test(b.url)) {
      var go = btn(b.text, "go", function () { open(b.url); });
      go.appendChild(icon("arrow"));
      return [go];
    }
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
  // The top: the whole of it on the first view; under a tab, only the name and how long is left.
  function hero(page, head, small, onSet) {
    var box = el("div", null, "hero" + (small ? " small" : ""));
    // The time of day as they just set it, until the app answers.
    var set = timeNow && head.at ? head.at.replace(/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?/, "T" + timeNow + ":00") : head.at;
    var at = set ? new Date(set) : null;
    if (at && isNaN(at)) at = null;
    var many = (page.others || []).length;
    var top = el("div", null, "topbar");
    // The way around: from any page, back to the one that lists them all; on that one the
    // name alone (its list is the page). A group with no such page keeps the list in a sheet.
    var home = page.home || null, lists = (page.blocks || []).some(function (b) { return b.type === "pages"; });
    var crumb = home ? btn(null, "crumb back", function () { haptic("tap"); go(home.id); })
      : many && !lists ? btn(null, "crumb", function () { haptic("tap"); pages(true); }) : el("div", null, "crumb");
    if (home) {
      crumb.appendChild(icon("chev"));
      crumb.setAttribute("aria-label", "Back to " + (page.group || home.title));
    }
    crumb.appendChild(el("i", initials(page.group || "?")));
    crumb.appendChild(el("span", (page.group || "") + (many && !home && !lists ? " · " + (many + 1) + " pages" : "")));
    if (many && !home && !lists) crumb.appendChild(icon("chev"));
    top.appendChild(crumb);
    if (small && at) {
      var eta = el("span", "", "eta");
      eta.setAttribute("data-at", at.toISOString());
      tell(eta);
      top.appendChild(eta);
    } else if (head.can_set && head.labels && head.labels.length) {
      // The label as they just set it, until the app answers.
      var lab = labelNow || head.label || "Set";
      var pill = btn(null, "pill", function () { haptic("tap"); labels(head, lab); });
      pill.appendChild(el("span", lab));
      pill.appendChild(icon("chev"));
      pill.setAttribute("aria-label", "Change: " + lab);
      top.appendChild(pill);
    } else if (head.label) top.appendChild(el("span", head.label, "pill"));
    // A picture behind the top, only for looks: under a deep shade, so the words read as before.
    // One that can't be had leaves the top as it is without it.
    // The one kept here (chosen from a phone by the group's linker) goes before one the page names.
    if (page.backdrop || (head.backdrop_url && /^https:\/\//.test(head.backdrop_url))) {
      var back = el("img", null, "back"), shade = el("i", null, "shade");
      var gone = function () { back.remove(); shade.remove(); };
      back.alt = "";
      back.setAttribute("aria-hidden", "true");
      back.referrerPolicy = "no-referrer";
      back.addEventListener("error", gone);
      if (!page.backdrop) back.src = head.backdrop_url;
      else if (backs[page.id + "/" + page.backdrop]) back.src = backs[page.id + "/" + page.backdrop];
      else {
        shade.hidden = true;
        backOf(page.id, page.backdrop).then(function (u) { shade.hidden = false; back.src = u; }, gone);
      }
      box.appendChild(back);
      box.appendChild(shade);
    }
    box.appendChild(top);
    if (!small && head.image_url && /^https:\/\//.test(head.image_url)) {
      var img = el("img");
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () { img.remove(); });
      img.src = head.image_url;
      box.appendChild(img);
    }
    box.appendChild(el("h1", page.title));
    if (small) return box;
    if (head.subtitle) box.appendChild(el("div", head.subtitle, "sub"));
    if (at || head.place) {
      var facts = el("div", null, "facts");
      if (at) {
        var f1 = head.can_time ? btn(null, "fact set", function () { haptic("tap"); times(set); }) : el("div", null, "fact");
        f1.appendChild(icon("cal"));
        f1.appendChild(el("span", dayTime(at)));
        if (head.tbc && !timeNow) f1.appendChild(el("span", "To be confirmed", "tbc"));
        if (head.can_time) { f1.appendChild(icon("chev")); f1.setAttribute("aria-label", "Set the time: " + dayTime(at)); }
        facts.appendChild(f1);
      }
      if (head.place) facts.appendChild(placeBtn(head.place, head.place_url, "fact where set", head.place_find));
      box.appendChild(facts);
    }
    // Short things worth knowing at a glance, each a badge; those who may change one tap it.
    if (head.facts && head.facts.length) {
      var bd = el("div", null, "badges");
      head.facts.forEach(function (f) {
        var slot = "#fact:" + f.label.trim().replace(/\s+/g, " ").toLowerCase();
        // Its words as they just set them, until the app answers.
        var txt = factNow[slot] || f.text;
        var b = head.can_fact ? btn(null, "badge", function () { haptic("tap"); factSheet(f, slot, txt); }) : el("div", null, "badge");
        if (f.icon && ICONS[f.icon]) b.appendChild(icon(f.icon));
        else b.appendChild(el("small", f.label));
        b.appendChild(el("span", txt));
        b.setAttribute("aria-label", (head.can_fact ? "Change " : "") + f.label + ": " + txt);
        bd.appendChild(b);
      });
      box.appendChild(bd);
    }
    // Who the page waits on, while it is still to come: who hasn't answered its questions, and
    // whose things to do are still open (decision "Waiting on, at the top of a page").
    if (!at || at.getTime() > Date.now() - 6 * 3600000) {
      var wo = waitingOn(page.blocks || []);
      if (wo) box.appendChild(wo);
    }
    if (at) box.appendChild(countdown(at, false));
    var next = nextEvent(page.blocks || [], at ? at.getTime() : 0);
    if (next) box.appendChild(countdown(new Date(next.t), true, next.item.title));
    if (onSet) {
      var bs = btn(null, "backset", onSet);
      bs.setAttribute("aria-label", "Settings");
      bs.appendChild(icon("gear"));
      bs.appendChild(el("span", "Settings"));
      box.appendChild(bs);
    }
    return box;
  }
  // "Waiting on" a few people, and for what: the questions they haven't answered, and their
  // things to do still open (those for nobody are counted). Nothing waits: no line.
  function waitingOn(blocks) {
    var who = [], what = [];
    function add(name) { if (who.indexOf(name) < 0) who.push(name); }
    blocks.forEach(function (b) {
      if (b.type === "polls")
        (b.polls || []).forEach(function (q) {
          // The person looking is not among those waiting (the page says so apart): they are "you".
          var w = (q.waiting_me ? ["you"] : []).concat(q.waiting || []);
          if (!w.length) return;
          w.forEach(add);
          what.push(q.question + ": " + names(w));
        });
      if (b.type === "checklist") {
        var open = (b.items || []).filter(function (i) { return !i.done; });
        if (!open.length) return;
        var mine = {}, nobody = 0;
        open.forEach(function (i) { if (i.for) { add(i.for); mine[i.for] = (mine[i.for] || 0) + 1; } else nobody++; });
        var bits = Object.keys(mine).map(function (n) { return n + (mine[n] > 1 ? " (" + mine[n] + ")" : ""); });
        if (nobody) bits.push(nobody + " for nobody yet");
        what.push((b.heading || "To do") + ": " + bits.join(", "));
      }
    });
    if (!what.length) return null;
    var box = el("div", null, "waiting");
    var tx = el("div");
    tx.appendChild(el("b", who.length ? "Waiting on " + names(who) : "Waiting on things to do"));
    tx.appendChild(el("small", what.join(" · ")));
    box.appendChild(tx);
    return box;
  }
  function names(list) {
    if (list.length <= 4) return list.length > 1 ? list.slice(0, -1).join(", ") + " and " + list[list.length - 1] : list[0] || "";
    return list.slice(0, 3).join(", ") + " and " + (list.length - 3) + " more";
  }
  // The picture kept here for behind the top: asked for with the same proof as the page, and
  // held while the page is open. One that can't be had now is asked for again at the next drawing.
  var backs = {}, backAsk = {};
  function backOf(id, v) {
    var k = id + "/" + v;
    if (!backAsk[k])
      backAsk[k] = fetch(base + "/backdrop/file", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ init_data: app.initData, page: id }),
      })
        .then(function (res) { if (!res.ok) throw new Error("none"); return res.blob(); })
        .then(function (b) { backs[k] = URL.createObjectURL(b); return backs[k]; })
        .catch(function (e) { delete backAsk[k]; throw e; });
    return backAsk[k];
  }
  // A picture from the phone, made small enough to keep: it is only ever shown blurred.
  function shrink(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        try {
          var k = Math.min(1, 1280 / Math.max(im.naturalWidth, im.naturalHeight, 1));
          var c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(im.naturalWidth * k));
          c.height = Math.max(1, Math.round(im.naturalHeight * k));
          c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
          var out = c.toDataURL("image/jpeg", 0.8);
          if (out.length > 600000) out = c.toDataURL("image/jpeg", 0.5);
          URL.revokeObjectURL(url);
          if (out.indexOf("data:image/jpeg") !== 0 || out.length > 800000) return no();
          ok(out.slice(out.indexOf(",") + 1));
        } catch (e) { URL.revokeObjectURL(url); no(); }
      };
      im.onerror = function () { URL.revokeObjectURL(url); no(); };
      im.src = url;
    });
  }
  // The group's linker chooses the picture behind the top, or takes it away.
  // online-only: a picture is sent whole and the page drawn from the answer.
  function backSet(page) {
    if (sheet) { unveil(false); }
    var mine = (sheet = el("div", null, "veil")), busy = false, at = page.id;
    sheet.addEventListener("click", function (e) { if (e.target === mine) pages(false); });
    var box = el("div", null, "sheet backsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Picture behind the top");
    box.appendChild(el("h3", "Picture behind the top"));
    box.appendChild(el("p", "Shown soft and dark behind the title, only for looks. Everyone in the group sees it.", "of"));
    var inp = el("input");
    inp.type = "file";
    inp.accept = "image/*";
    inp.hidden = true;
    inp.setAttribute("aria-label", "Picture");
    var words = page.backdrop ? "Choose another picture" : "Choose a picture";
    var go = btn(words, "go", function () { if (!busy) inp.click(); });
    function send(data) {
      busy = true;
      go.textContent = data === null ? words : "Saving…";
      seq = Math.max(seq + 1, Date.now());
      // Its own turn: a look at the page asked before it is no longer drawn over it.
      var turned = ++turn;
      var done = function (bad) {
        busy = false;
        go.textContent = words;
        if (bad) return oops(bad);
        if (sheet === mine) pages(false);
      };
      ask("/backdrop", { page: at, data: data, seq: seq }, 30000).then(
        function (r) {
          if (r.status !== 200) return done(r.status >= 500 ? "That didn't save. Try again." : "That didn't save.");
          done("");
          // Only onto the page it was chosen for, and never over something changed there since:
          // with changes still on their way the page is read afresh once they are in; with one
          // already answered it is read afresh now.
          if (!shown || shown.id !== at) return;
          if (waiting) mixed = true;
          else if (turned !== turn) load(true);
          else answered(r.body.page);
        },
        function () { done("That didn't save. Check your connection."); },
      );
    }
    inp.addEventListener("change", function () {
      var f = inp.files && inp.files[0];
      inp.value = "";
      if (!f || busy) return;
      busy = true;
      go.textContent = "Saving…";
      shrink(f).then(send, function () { busy = false; go.textContent = words; oops("That picture couldn't be read."); });
    });
    box.appendChild(inp);
    box.appendChild(go);
    if (page.backdrop) box.appendChild(btn("Take it off", "cta ghost", function () { if (!busy) send(null); }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // The labels the top may take, to pick another.
  function labels(head, now) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Change");
    box.appendChild(el("h3", "Change to"));
    head.labels.forEach(function (l) {
      var r = btn(null, "line pick", function () { pages(false); if (l !== now) { labelNow = l; mark("#label", l, true); } });
      r.appendChild(el("b", l));
      if (l === now) r.appendChild(el("span", "Now", "here"));
      box.appendChild(r);
    });
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // One of the short things at the top, to write its words afresh.
  function factSheet(f, slot, now) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet ownsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", f.label);
    box.appendChild(el("h3", f.label));
    var inp = el("input", null, "clock");
    inp.type = "text"; inp.maxLength = 80; inp.value = now;
    inp.setAttribute("aria-label", f.label);
    box.appendChild(inp);
    var save = function (v) {
      v = v.trim().replace(/\s+/g, " ");
      if (!v) return;
      pages(false);
      if (v === now) return;
      factNow[slot] = v;
      mark(slot, v, true);
    };
    if (f.usual && f.usual !== now) {
      var row = el("div", null, "chips");
      row.appendChild(btn("Back to " + f.usual, "chip", function () { save(f.usual); }));
      box.appendChild(row);
    }
    box.appendChild(btn("Save", "go", function () { save(inp.value); }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // The time of day at the top, to set another: on the page's own clock, the same day.
  function times(at) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Set the time");
    box.appendChild(el("h3", "Set the time"));
    var inp = el("input", null, "clock");
    inp.type = "time";
    inp.setAttribute("aria-label", "Time");
    inp.value = (/T(\d{2}:\d{2})/.exec(at) || [])[1] || "";
    box.appendChild(inp);
    box.appendChild(btn("Save", "go", function () {
      var v = inp.value.slice(0, 5);
      if (!/^\d{2}:\d{2}$/.test(v)) return;
      pages(false);
      timeNow = v;
      mark("#time", v, true);
    }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // A page's reminders: what the chat is told of its moments, and when. Those who may add
  // one and take one off, as many as they like.
  function remWords(r) {
    var m = /^m(\d+)$/.exec(r), d = /^d(\d+)@(\d{2}):(\d{2})$/.exec(r);
    if (m) {
      var n = Number(m[1]), h = Math.floor(n / 60), rest = n % 60;
      var span = n < 60 ? n + " min" : !rest ? (h % 24 === 0 ? h / 24 + (h === 24 ? " day" : " days") : h + (h === 1 ? " hour" : " hours")) : h + " h " + rest + " min";
      return span + " before";
    }
    if (!d) return r;
    var hh = Number(d[2]), day = d[1] === "0" ? "On the day" : d[1] === "1" ? "The day before" : Number(d[1]) + " days before";
    return day + " at " + (hh % 12 || 12) + ":" + d[3] + (hh < 12 ? " AM" : " PM");
  }
  // How long before the page's moment one comes, to put them in order (for a page with
  // no time of its own, as if it were in the evening).
  function remLead(r, start) {
    var m = /^m(\d+)$/.exec(r), d = /^d(\d+)@(\d{2}):(\d{2})$/.exec(r);
    return m ? Number(m[1]) : d ? Number(d[1]) * 1440 + start - Number(d[2]) * 60 - Number(d[3]) : 0;
  }
  // The places the group knows by a name of its own: written by that name on a page, a place
  // opens the map where it really is.
  function places(page) {
    var set = page.places;
    if (!set || (!set.items.length && !set.can_set)) return null;
    var box = card("Places", set.items.length ? String(set.items.length) : "");
    box.className += " rem";
    if (!set.items.length) box.appendChild(row("None yet", "A place added here opens the map at the right spot when a page names it."));
    set.items.forEach(function (p) {
      var line = el("div", null, "line");
      line.appendChild(icon("pin"));
      var t = el("div", null, "tx");
      t.appendChild(el("span", p.names.join(", ")));
      var under = [p.name, p.address].filter(Boolean).join(", ") || (p.url ? "A link to a map" : "");
      if (under) t.appendChild(el("small", under));
      line.appendChild(t);
      if (pend["#place\n" + p.id] === "saving") line.appendChild(el("span", "Saving…", "state"));
      else if (set.can_set) line.appendChild(offBtn(p.names[0], function () {
        set.items = set.items.filter(function (x) { return x !== p; });
        change("/place", { id: p.id });
      }));
      box.appendChild(line);
    });
    if (set.can_set) {
      var add = btn("Add a place", "go", function () { haptic("tap"); placeAdd(page); });
      add.insertBefore(icon("plus"), add.firstChild);
      box.appendChild(add);
    }
    return box;
  }
  function placeAdd(page) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet ownsheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Add a place");
    box.appendChild(el("h3", "Add a place"));
    function field(words, max) {
      var i = el("input", null, "clock");
      i.type = "text"; i.maxLength = max; i.placeholder = words;
      i.setAttribute("aria-label", words);
      box.appendChild(i);
      return i;
    }
    var nick = field("What you call it", 60), real = field("What it is really called", 100), addr = field("Address", 200), link = field("Link to it on a map (if you have one)", 500);
    link.inputMode = "url"; link.autocapitalize = "off";
    box.appendChild(btn("Add", "go", function () {
      var tidy = function (i) { return i.value.trim().replace(/\s+/g, " "); };
      var n = tidy(nick), r = tidy(real), a = tidy(addr), u = link.value.trim();
      if (!n) return oops("Write what you call it.");
      if (!r && !a && !u) return oops("Write what it is really called, its address or a link to it.");
      if (u && !/^https:\/\/\S+$/.test(u)) return oops("The link must start with https://");
      var taken = page.places.items.filter(function (p) { return p.names.some(function (x) { return x.toLowerCase() === n.toLowerCase(); }); })[0];
      if (taken) return oops("There is already a place by that name.");
      var p = { id: newId(), names: [n], name: r, address: a, url: u };
      page.places.items.push(p);
      pages(false);
      haptic("tap");
      pend["#place\n" + p.id] = "saving";
      change("/place", { id: p.id, set: { names: [n], name: r, address: a, url: u } });
    }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  function reminders(page) {
    var set = page.reminders;
    if (!set) return null;
    var items = set.items.filter(function (r) { return remNow[r] !== false; });
    Object.keys(remNow).forEach(function (r) { if (remNow[r] === true && items.indexOf(r) < 0) items.push(r); });
    var hm = /T(\d{2}):(\d{2})/.exec(headOf(page).at || ""), start = hm ? Number(hm[1]) * 60 + Number(hm[2]) : 1200;
    items.sort(function (a, b) { return remLead(b, start) - remLead(a, start) || (a < b ? -1 : 1); });
    if (!items.length && !set.can_set) return null;
    var box = card("Reminders", items.length ? String(items.length) : "");
    box.className += " rem";
    if (!items.length) box.appendChild(row("None", "The chat is not reminded of this."));
    items.forEach(function (r) {
      var line = el("div", null, "line");
      line.appendChild(icon("bell"));
      var t = el("div", null, "tx");
      t.appendChild(el("span", remWords(r)));
      line.appendChild(t);
      if (remNow[r] === true) line.appendChild(el("span", "Saving…", "state"));
      else if (set.can_set) {
        line.appendChild(offBtn(remWords(r), function () { remNow[r] = false; mark("#remind", r, false); }));
      }
      box.appendChild(line);
    });
    if (items.length) box.appendChild(el("small", "Said in the chat, for the day and for each dated thing."));
    if (set.can_set) {
      var add = btn("Add a reminder", "go", function () { haptic("tap"); remAdd(items); });
      add.insertBefore(icon("plus"), add.firstChild);
      box.appendChild(add);
    }
    return box;
  }
  function remAdd(have) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Add a reminder");
    box.appendChild(el("h3", "Add a reminder"));
    var mode = "m", seg = el("div", null, "seg"), body = el("div");
    var num = el("input", null, "clock"), unit = el("select", null, "clock");
    num.type = "number"; num.inputMode = "numeric"; num.min = "1"; num.value = "2";
    num.setAttribute("aria-label", "How long before");
    [["60", "hours before"], ["1", "minutes before"]].forEach(function (u) { var o = el("option", u[1]); o.value = u[0]; unit.appendChild(o); });
    unit.setAttribute("aria-label", "Hours or minutes");
    var days = el("select", null, "clock"), time = el("input", null, "clock");
    ["On the day", "The day before", "2 days before", "3 days before", "A week before"].forEach(function (w, i) { var o = el("option", w); o.value = String(i === 4 ? 7 : i); days.appendChild(o); });
    days.value = "1";
    days.setAttribute("aria-label", "Which day");
    time.type = "time"; time.value = "20:00";
    time.setAttribute("aria-label", "Time");
    function fill() {
      var pair = el("div", null, "pair");
      if (mode === "m") { pair.appendChild(num); pair.appendChild(unit); } else { pair.appendChild(days); pair.appendChild(time); }
      body.replaceChildren(pair);
      [].forEach.call(seg.childNodes, function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-m") === mode ? "true" : "false"); });
    }
    [["m", "Before the start"], ["d", "At a time of day"]].forEach(function (m) {
      var b = btn(m[1], null, function () { mode = m[0]; fill(); });
      b.setAttribute("data-m", m[0]);
      seg.appendChild(b);
    });
    box.appendChild(seg);
    box.appendChild(body);
    fill();
    box.appendChild(btn("Add", "go", function () {
      var r;
      if (mode === "m") {
        var n = Math.round(Number(num.value) * Number(unit.value));
        if (!(n >= 1 && n <= 99999)) return oops("Give a number of " + (unit.value === "60" ? "hours" : "minutes") + ".");
        r = "m" + n;
      } else {
        var v = time.value.slice(0, 5);
        if (!/^\d{2}:\d{2}$/.test(v)) return oops("Give a time.");
        r = "d" + days.value + "@" + v;
      }
      pages(false);
      if (have.indexOf(r) >= 0) return oops("That reminder is already there.");
      remNow[r] = true;
      mark("#remind", r, true);
    }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // The reminders of one thing to do: each a day and a time of the person's choosing, said in
  // the chat then unless the thing is ticked by then. As many as they like.
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function todoRem(b, i) {
    if (sheet) { unveil(false); }
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet rem");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Remind the chat");
    box.appendChild(el("h3", "Remind the chat"));
    box.appendChild(el("p", i.text, "of"));
    var slot = "#todo:" + b.key;
    (i.reminders || []).forEach(function (at) {
      var words = dayTime(new Date(at));
      var line = el("div", null, "line");
      line.appendChild(icon("bell"));
      var t = el("div", null, "tx");
      t.appendChild(el("span", words));
      line.appendChild(t);
      line.appendChild(offBtn(words, function () {
        i.reminders = i.reminders.filter(function (x) { return x !== at; });
        pages(false);
        mark(slot, at + "|" + i.text, false);
      }));
      box.appendChild(line);
    });
    var day = el("input", null, "clock"), time = el("input", null, "clock");
    var next = new Date(Date.now() + 86400000);
    day.type = "date"; day.value = next.getFullYear() + "-" + two(next.getMonth() + 1) + "-" + two(next.getDate());
    day.setAttribute("aria-label", "Day");
    time.type = "time"; time.value = "10:00";
    time.setAttribute("aria-label", "Time");
    var pair = el("div", null, "pair");
    pair.appendChild(day);
    pair.appendChild(time);
    box.appendChild(pair);
    box.appendChild(el("small", "Said in the chat then, unless it is ticked by then."));
    box.appendChild(btn("Add a reminder", "go", function () {
      var d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.value), t = /^(\d{2}):(\d{2})/.exec(time.value);
      if (!d) return oops("Give a day.");
      if (!t) return oops("Give a time.");
      // On this phone's clock, written with how far it is from the world's.
      var when = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
      if (!(when.getTime() > Date.now())) return oops("That time has passed.");
      var off = -when.getTimezoneOffset(), a = Math.abs(off);
      var at = d[0] + "T" + t[1] + ":" + t[2] + (off < 0 ? "-" : "+") + two(Math.floor(a / 60)) + ":" + two(a % 60);
      pages(false);
      if ((i.reminders || []).some(function (x) { return Date.parse(x) === when.getTime(); })) return oops("That reminder is already there.");
      i.reminders = (i.reminders || []).concat(at).sort(function (x, y) { return Date.parse(x) - Date.parse(y); });
      mark(slot, at + "|" + i.text, true);
    }));
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    back();
  }
  // The group's other pages, to move to one.
  var sheetOld = false;
  // A second tap of a double tap comes after the sheet has gone, and would land on whatever
  // lies under where its button was: a tap in the same spot right after the tap that closed a
  // sheet is dropped. (By the taps' own times: a sheet closed by an answer that came later, or
  // opened again a moment after, is no double tap.)
  // A sheet comes up from the foot and goes back down; one that makes way for the next goes
  // at once, and the next is there at once (the dark behind them does not blink).
  var swapped = -1000;
  function calm() { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
  function unveil(slow) {
    var was = sheet;
    sheet = null;
    if (!was) return;
    if (!slow || calm()) { was.remove(); swapped = Date.now(); return; }
    was.className += " out";
    was.setAttribute("aria-hidden", "true");
    setTimeout(function () { was.remove(); }, 200);
  }
  function veil() {
    var late = document.querySelectorAll(".veil.out"), at = Date.now() - swapped < 80 || late.length > 0;
    for (var i = 0; i < late.length; i++) late[i].remove();
    return el("div", null, at ? "veil swap" : "veil");
  }
  var shutAt = -1000, shutX = 0, shutY = 0;
  document.addEventListener("click", function (e) {
    var near = Math.abs(e.clientX - shutX) < 30 && Math.abs(e.clientY - shutY) < 30;
    if (e.timeStamp - shutAt < 400 && near && !(sheet && sheet.contains(e.target))) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
  function pages(on) {
    if (sheet) {
      unveil(true);
      var tap = window.event;
      if (tap && tap.type === "click") { shutAt = tap.timeStamp; shutX = tap.clientX; shutY = tap.clientY; }
    }
    back();
    if (!on || !shown) return;
    sheet = veil();
    sheet.addEventListener("click", function (e) { if (e.target === sheet) pages(false); });
    var box = el("div", null, "sheet");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Pages");
    box.appendChild(el("h3", shown.group || "Pages"));
    // The coming ones first, soonest on top; then the ones with no day; the ones gone by
    // (twelve hours past their moment) folded away under "Earlier".
    var now = Date.now();
    var all = [{ id: shown.id, title: shown.title, at: headOf(shown).at || null, here: true }].concat(shown.others || []).map(function (p) {
      var at = p.at ? new Date(p.at) : null;
      return { p: p, at: at && !isNaN(at) ? at : null };
    });
    function gone(x) { return !!x.at && x.at.getTime() + 12 * 3600000 < now; }
    var soon = all.filter(function (x) { return x.at && !gone(x); }).sort(function (a, c) { return a.at - c.at; });
    var open = all.filter(function (x) { return !x.at; });
    var past = all.filter(gone).sort(function (a, c) { return c.at - a.at; });
    function line(x) {
      var p = x.p, at = x.at;
      var r = btn(null, "line", function () { pages(false); if (!p.here) go(p.id); });
      if (at) {
        var d = el("div", null, "date");
        d.appendChild(el("span", at.toLocaleDateString([], { month: "short" })));
        d.appendChild(el("b", String(at.getDate())));
        r.appendChild(d);
      }
      var t = el("div", null, "tx");
      t.appendChild(el("b", p.title));
      var left = at ? until(at) : null;
      if (at) t.appendChild(el("small", left ? left.text : "Over"));
      r.appendChild(t);
      if (p.here) r.appendChild(el("span", "Open now", "here"));
      return r;
    }
    soon.concat(open).forEach(function (x) { box.appendChild(line(x)); });
    if (past.length) {
      var old = el("div", null, "old");
      var fold = btn("Earlier (" + past.length + ")", "fold", function () { sheetOld = !sheetOld; pages(true); });
      fold.setAttribute("aria-expanded", sheetOld ? "true" : "false");
      old.appendChild(fold);
      if (sheetOld) past.forEach(function (x) { old.appendChild(line(x)); });
      box.appendChild(old);
    }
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
    labelNow = null; timeNow = null; factNow = {}; remNow = {};
    lists.reset();
    window.scrollTo(0, 0);
    load(false);
  }
  // Telegram's own back button: out of a sheet, a large list, or a page moved to.
  var first = null;
  function back() {
    tg(function () {
      if (sheet || cur || (shown && (tabs[shown.id] || lists.big(shown.blocks || [])))) app.BackButton.show(); else app.BackButton.hide();
    });
  }
  tg(function () {
    app.BackButton.onClick(function () {
      if (sheet) return pages(false);
      var large = shown && lists.big(shown.blocks || []);
      if (large) return lists.close(large);
      // Out of a view, to the page's first one.
      if (shown && tabs[shown.id]) {
        tabs[shown.id] = "";
        tg(function () { sessionStorage.setItem("tab:" + shown.id, ""); });
        draw(shown);
        return void window.scrollTo(0, 0);
      }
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
  // What a view holds, said in a few short lines for its tile: the thing to know first on
  // top, then the rest. "n" (with "part" of "whole") is the number in its ring.
  function detail(mine) {
    var b = mine[0], d = { lines: [] };
    if (!b) return d;
    function some(a, most) { return a.length > most ? a.slice(0, most).join(", ") + " +" + (a.length - most) : a.join(", "); }
    if (b.type === "checklist") {
      var open = b.items.filter(function (i) { return !i.done; });
      d.whole = b.items.length; d.part = d.whole - open.length;
      if (d.whole) d.n = String(open.length || d.whole);
      d.lines.push(!d.whole ? "Nothing yet" : open.length ? "Next: " + open[0].text : "All " + d.whole + " done");
      if (open.length) d.lines.push(d.part + " of " + d.whole + " done");
    } else if (b.type === "polls") {
      var p = b.polls[0];
      if (p) {
        d.whole = p.answered + p.waiting.length + (p.waiting_me ? 1 : 0); d.part = p.answered; d.n = String(p.answered);
        if (p.waiting_me) d.lines.push("Waiting for your answer");
        p.options.forEach(function (o) { if (o.people.length) d.lines.push(o.text + ": " + some(o.people, 4)); });
        if (p.waiting.length) d.lines.push("Waiting for " + some(p.waiting, 4));
        if (!d.lines.length) d.lines.push("No answers yet");
      } else d.lines.push("Nothing yet");
    } else if (b.type === "choices") {
      var all = {};
      b.options.forEach(function (o) { o.people.forEach(function (x) { all[x] = 1; }); });
      var got = Object.keys(all).length;
      if (got) { d.n = String(got); d.part = d.whole = 1; d.cls = "blue"; }
      b.options.forEach(function (o) { if (o.people.length) d.lines.push(o.text + ": " + some(o.people, 4)); });
      if (!d.lines.length) d.lines.push("No answers yet");
    } else if (b.type === "list") {
      var rows = b.rows.filter(function (r) { return typeof r.divider !== "string" && !r.spare; });
      var gaps = b.rows.filter(function (r) { return typeof r.divider === "string" && !r.spare; }).length;
      d.n = String(rows.length); d.part = d.whole = 1; d.cls = "blue";
      d.lines.push(rows.length ? rows.length + (rows.length === 1 ? " row" : " rows") + (gaps ? " in " + (gaps + 1) + " parts" : "") : "Nothing added yet");
      if (rows.length > 1) d.lines.push("From " + rows[0].title + " to " + rows[rows.length - 1].title);
    } else if (b.type === "events") {
      var now = Date.now();
      var days = (b.items || []).map(function (i) { return { i: i, at: new Date(i.at) }; }).filter(function (x) { return !isNaN(x.at); }).sort(function (x, y) { return x.at - y.at; });
      var ahead = days.filter(function (x) { return x.at.getTime() > now; });
      if (days.length) { d.n = String(days.length); d.part = days.length - ahead.length; d.whole = days.length; d.cls = "blue"; }
      if (ahead[0]) {
        var left = until(ahead[0].at);
        d.lines.push("Next: " + ahead[0].i.title + (left ? " · " + left.text.toLowerCase() : ""));
        d.lines.push(ahead[0].at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + ", " + clockOf(ahead[0].at) + (ahead[0].i.place ? " · " + ahead[0].i.place : ""));
      } else d.lines.push(days.length ? "All " + days.length + " are over" : "Nothing yet");
    } else if (b.type === "own") {
      var ppl = b.people || [], total = 0;
      ppl.forEach(function (x) { total += headsOf(x.items, b.count); });
      if (ppl.length) {
        d.n = String(b.count ? total : ppl.length); d.part = d.whole = 1; d.cls = "blue";
        d.lines.push(b.count ? total + " in all" : ppl.length + (ppl.length === 1 ? " person has added" : " people have added"));
        d.lines.push("From " + some(ppl.map(function (x) { return x.name; }), 4));
      } else d.lines.push("Nothing added yet");
    } else if (b.type === "money") {
      if ((b.entries || []).length) {
        d.lines.push(b.left.text + " left to share");
        d.lines.push("In " + b.in.text + " · got " + b.got.text + " · out " + b.out.text);
      } else d.lines.push("Nothing entered yet");
      var sharing = (b.people || []).filter(function (x) { return x.shares; }).map(function (x) { return x.name; });
      if (sharing.length) d.lines.push("Shared by " + some(sharing, 5));
    } else if (b.type === "media") {
      d.n = String(b.items.length); d.part = d.whole = 1; d.cls = "blue";
      var films = b.items.filter(function (i) { return i.kind === "video"; }).length, stills = b.items.length - films;
      var kinds = [];
      if (stills) kinds.push(stills + (stills === 1 ? " photo" : " photos"));
      if (films) kinds.push(films + (films === 1 ? " video" : " videos"));
      d.lines.push(kinds.length ? kinds.join(" · ") : "Nothing added yet");
    } else if (b.type === "lines") {
      (b.items || []).slice(0, 2).forEach(function (t) { d.lines.push(t); });
      if ((b.items || []).length > 2) d.lines.push("+" + (b.items.length - 2) + " more");
    }
    return d;
  }
  var EMPTY = { "Nothing added yet": 1, "Nothing yet": 1, "Nothing entered yet": 1, "No answers yet": 1 };
  function tileEmpty(v) { var d = detail(v.mine); return !d.lines.length || (d.lines.length === 1 && !!EMPTY[d.lines[0]]); }
  function tile(v, open, wide) {
    var d = detail(v.mine);
    var none = tileEmpty(v) && !v.n;
    var t = btn(null, "tile c-" + v.mine[0].type + (v.n ? " due" : "") + (none ? " none" : wide ? " wide" : ""), open);
    var th = el("span", null, "th");
    var dial = el("span", null, "dial" + (d.n && !none ? "" : " plain"));
    if (d.n && !none) { dial.appendChild(ring(d.part, d.whole, d.cls || "")); dial.appendChild(el("b", d.n)); }
    else dial.appendChild(icon(v.kind));
    th.appendChild(dial);
    th.appendChild(el("span", v.name, "k"));
    t.appendChild(th);
    var val = el("span", null, "v");
    if (none) val.appendChild(el("small", "Empty", "top"));
    else d.lines.slice(0, 3).forEach(function (l, i) { val.appendChild(el("small", l, i ? "" : "top")); });
    t.appendChild(val);
    var go = icon("chev"); go.setAttribute("class", "ic tgo"); t.appendChild(go);
    if (v.n) {
      var due = el("i", String(v.n));
      due.setAttribute("aria-label", v.n + " waiting");
      t.appendChild(due);
    }
    return t;
  }
  // A page with views opens on a tile for each (decision "Tiles for a way in"), and every part
  // of it is in one: a part with no view named makes one by its heading, and one with no
  // heading goes with the part before it. Two kinds stay on the first view: a link out with
  // no heading (it is pressed, not read: it sits in the top, "#top") and the group's other
  // pages (the way between pages, "").
  function viewsOf(blocks) {
    var last = "", of = [];
    blocks.forEach(function (b, i) {
      if (b.type === "header") return void (of[i] = null);
      if (b.type === "pages" && !b.tab) return void (of[i] = "");
      if (b.type === "button" && !b.tab && !b.heading) return void (of[i] = "#top");
      last = b.tab || b.heading || last || "More";
      of[i] = last;
    });
    return of;
  }
  // The page's views by name, in the order its tiles are made.
  function viewNames(page) {
    if (!tabsOf(page).length) return [];
    var names = [];
    viewsOf(page.blocks || []).forEach(function (v) { if (v && v !== "#top" && names.indexOf(v) < 0) names.push(v); });
    return names;
  }
  // Opened by a link to one view: what is there is lit for a moment, once.
  var flash = false;
  var lastFront = null;
  function draw(page) {
    shown = page;
    main.className = "";
    main.removeAttribute("aria-busy");
    document.title = page.title;
    var blocks = page.blocks || [];
    var large = lists.big(blocks);
    back();
    // What is in front: this page, this view of it, or its large view. When that changes it
    // comes in once; a look for changes draws the same thing again and moves nothing.
    var front = page.id + "|" + (large ? "#large" : tabs[page.id] || "");
    var enter = front !== lastFront ? " enter" : "";
    lastFront = front;
    if (large) { main.className = "stage" + enter; return void main.replaceChildren(lists.draw(large)); }
    var whole = tabsOf(page).length > 0;
    var sec = whole ? viewsOf(blocks) : blocks.map(function (b) { return b.type === "header" ? null : ""; });
    var names = [];
    sec.forEach(function (n) { if (n && n !== "#top" && names.indexOf(n) < 0) names.push(n); });
    var sel = tabs[page.id] || "";
    // The page's settings (its reminders, the picture behind its top) are a view of their own,
    // away from what is read and ticked, opened from the top and never kept as the view to
    // come back to.
    var rem = reminders(page), SET = "#settings";
    var known = places(page);
    var hasSet = !!rem || !!page.can_backdrop || !!known;
    if (sel === SET ? !hasSet : names.indexOf(sel) < 0) sel = "";
    viewNow = sel === SET ? "" : sel;
    // (A view that is no longer on the page is not one to come back out of.)
    if (tabs[page.id] !== sel) { tabs[page.id] = sel; back(); }
    function pickTab(name) {
      haptic("move");
      tabs[page.id] = name;
      try { if (name !== SET) sessionStorage.setItem("tab:" + page.id, name); } catch (e) {}
      draw(shown);
      window.scrollTo(0, 0);
    }
    var out = [hero(page, headOf(page), !!sel, hasSet && sel !== SET ? function () { pickTab(SET); } : null)];
    // Each view has a drawing of its own: the one for what it starts with, or, when another
    // view has that one already, the next that none has.
    var drawn = { home: 1 }, spare = ["doc", "note", "flag", "star", "tag", "text", "link", "vote", "cal", "list", "check", "people", "image"];
    var views = names.map(function (name, at) {
      var mine = blocks.filter(function (b, i) { return sec[i] === name; });
      var kind = { polls: "people", checklist: "check", choices: "vote", list: "list", events: "cal", media: "image", lines: "doc", button: "link", own: "note", money: "tag" }[mine[0].type] || "doc";
      if (drawn[kind]) kind = spare.filter(function (k) { return !drawn[k]; })[0] || kind;
      drawn[kind] = 1;
      return { name: name, mine: mine, kind: kind, n: badge(mine), at: at };
    });
    var strip = null;
    if (sel && sel !== SET && !lists.busy()) {
      // The way back to the tiles: one button at the foot of the screen, under the thumb.
      // (Not while a row's form is open: it would sit on the form's own buttons.)
      strip = el("div", null, "tabs");
      var home = btn(null, "tab", function () { pickTab(""); });
      home.appendChild(icon("home"));
      home.appendChild(el("span", "All sections"));
      strip.appendChild(home);
    }
    if (whole && !sel) {
      // What is pressed, not read, sits in the top beside the way to the settings.
      var acts = el("div", null, "acts"), set0 = out[0].querySelector(".backset");
      blocks.forEach(function (b, i) { if (sec[i] === "#top") drawBlock(b).forEach(function (x) { acts.appendChild(x); }); });
      if (acts.childNodes.length) { if (set0) acts.appendChild(set0); out[0].appendChild(acts); }
    }
    var pane = el("div", null, "pane");
    if (!sel) {
      if (views.length) {
        // What wants something first: a view that waits for this person's answer, then one
        // with things still open, then one others have yet to answer, then a list once the
        // page's day is three days off or nearer; the rest as the page has them.
        var dayAt = headOf(page).at ? new Date(headOf(page).at).getTime() - Date.now() : NaN;
        var near = dayAt < 3 * 86400000 && dayAt > -12 * 3600000;
        var press = function (v) {
          var b0 = v.mine[0];
          if (v.n && b0.type === "polls") return 0;
          if (v.n) return 1;
          if (b0.type === "polls" && b0.polls[0] && b0.polls[0].waiting.length) return 2;
          if (b0.type === "list" && near) return 3;
          return 4;
        };
        var tiles = el("div", null, "tiles");
        // The ones with nothing in them go last, small; when that leaves an odd one out
        // among the rest, the first (the most pressing) takes the whole width.
        var order = views.slice().sort(function (x, y) { return (tileEmpty(x) && !x.n ? 1 : 0) - (tileEmpty(y) && !y.n ? 1 : 0) || press(x) - press(y) || x.at - y.at; });
        var full = order.filter(function (v) { return !(tileEmpty(v) && !v.n); }).length;
        order.forEach(function (v, vi) {
          tiles.appendChild(tile(v, function () {
            // A list with rows opens large at once: it is what is read from across a room.
            var b0 = v.mine[0];
            if (b0.type === "list" && b0.rows.length && v.mine.length === 1) { tabs[page.id] = v.name; try { sessionStorage.setItem("tab:" + page.id, v.name); } catch (e) {} haptic("move"); return lists.open(b0); }
            pickTab(v.name);
          }, vi === 0 && full % 2 === 1 && full > 1));
        });
        // On the page that lists the others, what is next comes before the tiles.
        if (blocks.some(function (b, i) { return b.type === "pages" && b.next && sec[i] === sel; })) held = tiles;
        else pane.appendChild(tiles);
      }
      (page.sections || []).forEach(function (s) { pane.appendChild(lines(s)); });
    }
    blocks.forEach(function (b, i) {
      if (b.type === "header" || sec[i] !== sel) return;
      drawBlock(b).forEach(function (x) { pane.appendChild(x); });
    });
    held = null;
    if (flash && sel && sel !== SET) {
      flash = false;
      var lit = pane.querySelector(".card, .list");
      if (lit) lit.className += " lit";
    }
    if (sel === SET) {
      var sh = el("div", null, "sethead");
      sh.appendChild(el("h2", "Settings"));
      sh.appendChild(btn("Done", null, function () { pickTab(""); }));
      pane.appendChild(sh);
      if (rem) pane.appendChild(rem);
      if (known) pane.appendChild(known);
      if (page.can_backdrop) {
        var pic = card("Picture behind the top");
        pic.className += " rem";
        pic.appendChild(el("small", "Only for looks. The words stay on top of it."));
        var pb = btn(page.backdrop ? "Change the picture" : "Choose a picture", "go", function () { haptic("tap"); backSet(page); });
        pb.setAttribute("aria-label", "Picture behind the top");
        pb.insertBefore(icon("image"), pb.firstChild);
        pic.appendChild(pb);
        pane.appendChild(pic);
      }
    }
    var foot = el("p", null, "foot");
    foot.appendChild(el("span", null, "dot" + (stale ? " off" : "")));
    foot.appendChild(document.createTextNode(stale ? "Couldn't look for changes. Showing what was last loaded." : "Up to date · looks again by itself"));
    pane.appendChild(foot);
    out.push(pane);
    if (strip) out.push(strip);
    if (enter) main.className = "enter";
    main.replaceChildren.apply(main, out);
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
  // (So do changes to a list of things to do: a thing moved twice must be moved in that order.)
  var line = [], sending = false;
  function queued(path) { return path === "/edit" || path === "/todo" || path === "/todo/set" || path === "/event" || path === "/place" || path === "/line" || path === "/money"; }
  function change(path, body) {
    // A change belongs to the page it was made on, wherever the person is by the time it is sent again.
    if (cur) body.page = cur;
    // (A tick or a reminder made while such changes are on their way waits its turn behind
    // them: it may be of a thing whose new words are not kept yet.)
    var job = { path: path, body: body, mine: ++turn, tries: 0, q: queued(path) || (path === "/mark" && sending) };
    late = null;
    if (waiting) mixed = true;
    waiting++;
    if (path === "/edit") listState = "saving";
    if (shown) draw(shown);
    if (job.q) {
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
      if (job.q) {
        waiting -= line.length;
        owed = owed.concat(line);
        line = [];
        sending = false;
      }
    } else {
      if (r.status === 404) failed = "gone";
      else if (r.status === 429) failed = "That's enough changes for one day.";
      else if (!(r.status === 200 && r.body && r.body.page)) failed = "That didn't save. Try again.";
      if (job.q) {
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
      labelNow = null; timeNow = null; factNow = {}; remNow = {};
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
    labelNow = null; timeNow = null; factNow = {}; remNow = {};
    if (listState) listState = "saved";
    clearTimeout(fade);
    fade = setTimeout(function () {
      if (waiting) return;
      pend = {};
      labelNow = null; timeNow = null; factNow = {}; remNow = {};
      listState = "";
      if (shown && !lists.busy()) draw(shown);
    }, 1800);
  }
  function load(quiet) {
    var mine = ++turn;
    if (!app || !app.initData) return note("Open this from its post in your Telegram group.");
    // In the open: the page's outline while there is nothing to show, else the page dimmed.
    if (!quiet) { if (shown && shown.id === (cur || first)) main.classList.add("busy"); else skeleton(); }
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
            if (!first) {
              first = r.body.page.id || null;
              // A link may name one of the page's views to open on ("_t" and its place among them).
              // ("_t", from links posted earlier, counts only the views that are named.)
              var asked = /_([tv])(\d{1,2})$/.exec(tg(function () { return app.initDataUnsafe.start_param; }) || "");
              var view = asked ? (asked[1] === "t" ? tabsOf(r.body.page) : viewNames(r.body.page))[Number(asked[2]) - 1] : "";
              if (view && first) { tabs[first] = view; flash = true; }
            }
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
  // While something is being typed the dock steps aside (a keyboard would push it over the box).
  document.addEventListener("focusin", function (e) { if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) main.classList.add("typing"); });
  document.addEventListener("focusout", function () { main.classList.remove("typing"); });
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
