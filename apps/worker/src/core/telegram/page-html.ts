// The document Telegram opens inside itself for a page link (decision "Telegram topics,
// buttons and pages"). One small self-contained page: it asks this app for the page its link
// names, proving who is asking with what Telegram signed, and draws the blocks it gets back
// (pages.ts): each kind of block has one well-made drawing here, so a page is a short list.
// Words are only ever set as text (never as markup): what a page says is data.
// Colours come from Telegram's own theme, so it matches the chat in light and dark.

import { LIST_SCRIPT, LIST_STYLE } from "./page-list.ts";

const STYLE = `
:root { color-scheme: light dark; --bg: #ffffff; --fg: #111418; --muted: #667085; --card: #f2f4f7; --line: #e4e7ec; --accent: #2e6fdb; --on: #ffffff; }
@media (prefers-color-scheme: dark) { :root { --bg: #17191c; --fg: #f2f4f7; --muted: #98a2b3; --card: #22262b; --line: #2f343a; --accent: #7aa7f0; --on: #10131a; } }
* { box-sizing: border-box; }
html, body { margin: 0; }
body {
  background: var(--tg-theme-bg-color, var(--bg));
  color: var(--tg-theme-text-color, var(--fg));
  font: 16px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  padding: 20px 16px calc(28px + env(safe-area-inset-bottom, 0px));
  overflow-wrap: anywhere;
}
main { max-width: 640px; margin: 0 auto; }
.group { margin: 0 0 4px; font-size: 13px; color: var(--tg-theme-hint-color, var(--muted)); }
h1 { margin: 0 0 16px; font-size: 26px; line-height: 1.15; text-wrap: balance; }
section { background: var(--tg-theme-secondary-bg-color, var(--card)); border-radius: 14px; padding: 14px 16px; margin: 0 0 12px; }
h2 { margin: 0 0 8px; font-size: 13px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--tg-theme-section-header-text-color, var(--tg-theme-hint-color, var(--muted))); }
ul { list-style: none; margin: 0; padding: 0; }
li { padding: 9px 0; border-top: 1px solid var(--tg-theme-section-separator-color, var(--line)); }
li:first-child { border-top: 0; padding-top: 0; }
li:last-child { padding-bottom: 0; }
.when { margin: 16px 0 0; font-size: 13px; color: var(--tg-theme-hint-color, var(--muted)); }
.note { margin: 30vh auto 0; max-width: 320px; text-align: center; color: var(--tg-theme-hint-color, var(--muted)); }
button { font: inherit; color: inherit; }
.go { display: block; width: 100%; margin: 0 0 12px; min-height: 48px; padding: 0 20px; border: 0; border-radius: 12px; font-weight: 600; background: var(--tg-theme-button-color, var(--accent)); color: var(--tg-theme-button-text-color, var(--on)); }
.retry { width: auto; margin: 16px auto 0; }
.hero { margin: 0 0 16px; }
.hero img { display: block; width: 100%; max-height: 220px; object-fit: cover; border-radius: 14px; margin: 0 0 14px; }
.hero h1 { margin: 0 0 6px; }
.sub { margin: 0 0 10px; color: var(--tg-theme-hint-color, var(--muted)); }
.facts { display: flex; flex-wrap: wrap; gap: 8px; }
.fact { display: inline-flex; flex-direction: column; padding: 8px 12px; border-radius: 12px; background: var(--tg-theme-secondary-bg-color, var(--card)); min-width: 0; }
.fact b { font-size: 12px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--tg-theme-hint-color, var(--muted)); }
.fact.soon { background: var(--tg-theme-button-color, var(--accent)); color: var(--tg-theme-button-text-color, var(--on)); }
.fact.soon b { color: inherit; opacity: 0.85; }
.fact span { font-variant-numeric: tabular-nums; }
.pick { display: flex; align-items: flex-start; gap: 12px; width: 100%; min-height: 44px; padding: 10px 0; border: 0; background: none; text-align: left; }
.box { flex: 0 0 24px; height: 24px; margin-top: 1px; border: 2px solid var(--tg-theme-hint-color, var(--muted)); border-radius: 50%; display: grid; place-items: center; font-size: 14px; line-height: 1; color: transparent; }
.tick .box, .many .box { border-radius: 7px; }
.pick[aria-pressed="true"] .box { background: var(--tg-theme-button-color, var(--accent)); border-color: var(--tg-theme-button-color, var(--accent)); color: var(--tg-theme-button-text-color, var(--on)); }
.words { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.who { font-size: 13px; color: var(--tg-theme-hint-color, var(--muted)); }
.n { flex: 0 0 auto; font-variant-numeric: tabular-nums; font-weight: 600; color: var(--tg-theme-hint-color, var(--muted)); }
.tick[aria-pressed="true"] .what { text-decoration: line-through; color: var(--tg-theme-hint-color, var(--muted)); }
li.tap { padding: 0; }
.left { margin: 0 0 8px; font-size: 13px; color: var(--tg-theme-hint-color, var(--muted)); }
.oops { position: fixed; left: 16px; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); padding: 12px 14px; border-radius: 12px; background: var(--tg-theme-text-color, var(--fg)); color: var(--tg-theme-bg-color, var(--bg)); text-align: center; }
`;

const SCRIPT = `
(function () {
  var app = window.Telegram && window.Telegram.WebApp;
  var main = document.getElementById("main");
  var base = location.pathname.replace(/\\/$/, "");
  var shown = null, clock = null;
  function el(tag, text, cls) {
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function note(text, retry) {
    shown = null;
    main.replaceChildren(el("p", text, "note"));
    if (retry) {
      var b = el("button", "Try again", "go retry");
      b.addEventListener("click", function () { load(false); });
      main.appendChild(b);
    }
  }
  function oops(text) {
    var o = el("div", text, "oops");
    o.setAttribute("role", "status");
    document.body.appendChild(o);
    setTimeout(function () { o.remove(); }, 3500);
  }
  function until(at) {
    var ms = at.getTime() - Date.now();
    if (ms <= 0) return ms > -6 * 3600000 ? "Now" : null;
    var m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 2) return "In " + d + " days";
    if (d === 1) return "In 1 day, " + (h - 24) + " h";
    if (h >= 1) return "In " + h + " h " + (m % 60) + " min";
    return "In " + Math.max(m, 1) + " min";
  }
  function fact(label, text, cls) {
    var f = el("div", null, "fact" + (cls ? " " + cls : ""));
    f.appendChild(el("b", label));
    f.appendChild(el("span", text));
    return f;
  }
  function header(b, title) {
    var box = el("div", null, "hero");
    if (b.image_url && /^https:\\/\\//.test(b.image_url)) {
      var img = el("img");
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () { img.remove(); });
      img.src = b.image_url;
      box.appendChild(img);
    }
    box.appendChild(el("h1", title));
    if (b.subtitle) box.appendChild(el("p", b.subtitle, "sub"));
    var facts = el("div", null, "facts");
    var at = b.at ? new Date(b.at) : null;
    if (at && !isNaN(at)) {
      var left = until(at);
      if (left) { var soon = fact("Starts", left, "soon"); soon.setAttribute("data-at", b.at); facts.appendChild(soon); }
      facts.appendChild(fact("When", at.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })));
    }
    if (b.place) facts.appendChild(fact("Where", b.place));
    if (facts.childNodes.length) box.appendChild(facts);
    return box;
  }
  function pick(cls, on, what, who, n, tap) {
    var li = el("li", null, "tap");
    var b = el("button", null, "pick " + cls);
    b.type = "button";
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.appendChild(el("span", "\\u2713", "box"));
    var words = el("span", null, "words");
    words.appendChild(el("span", what, "what"));
    if (who) words.appendChild(el("span", who, "who"));
    b.appendChild(words);
    if (n) b.appendChild(el("span", String(n), "n"));
    b.addEventListener("click", tap);
    li.appendChild(b);
    return li;
  }
  var lists = PageList({
    el: el,
    app: app,
    oops: oops,
    // An answer that came while a form was open is drawn once the form is put away.
    redraw: function () {
      if (late && !lists.busy()) { var p = late; late = null; return draw(p); }
      if (shown) draw(shown);
    },
    open: function (url) { try { app.openLink(url); } catch (e) { window.open(url, "_blank", "noopener"); } },
    send: function (block, key, edit) { change("/edit", { block: block, key: key, edit: edit }); },
  });
  function draw(page) {
    shown = page;
    document.title = page.title;
    var out = [];
    var blocks = page.blocks || [];
    var large = lists.big(blocks);
    if (large) return void main.replaceChildren(lists.draw(large));
    if (page.group) out.push(el("p", page.group, "group"));
    var titled = blocks.some(function (b) { return b.type === "header"; });
    if (!titled) out.push(el("h1", page.title));
    function lines(s) {
      var box = el("section");
      if (s.heading) box.appendChild(el("h2", s.heading));
      var list = el("ul");
      s.items.forEach(function (item) { list.appendChild(el("li", item)); });
      box.appendChild(list);
      out.push(box);
    }
    (page.sections || []).forEach(lines);
    blocks.forEach(function (b) {
      if (b.type === "lines") return lines(b);
      if (b.type === "header") return void out.push(header(b, page.title));
      if (b.type === "list") return void out.push(lists.draw(b));
      if (b.type === "button") {
        if (!/^https:\\/\\//.test(b.url)) return;
        var go = el("button", b.text, "go");
        go.type = "button";
        go.addEventListener("click", function () {
          try { app.openLink(b.url); } catch (e) { window.open(b.url, "_blank", "noopener"); }
        });
        return void out.push(go);
      }
      var box = el("section");
      box.appendChild(el("h2", b.heading));
      var list = el("ul");
      if (b.type === "choices") {
        b.options.forEach(function (o) {
          list.appendChild(pick(b.multiple ? "many" : "one", o.mine, o.text, o.people.join(", "), o.people.length, function () {
            if (!b.multiple && !o.mine) b.options.forEach(function (x) { if (x.mine) x.mine = false; });
            o.mine = !o.mine;
            mark(b.key, o.text, o.mine);
          }));
        });
      } else if (b.type === "checklist") {
        var left = b.items.filter(function (i) { return !i.done; }).length;
        box.appendChild(el("p", left ? left + " of " + b.items.length + " to go" : "All done", "left"));
        b.items.forEach(function (i) {
          list.appendChild(pick("tick", i.done, i.text, i.done && i.by ? i.by : "", 0, function () {
            i.done = !i.done;
            i.by = null;
            mark(b.key, i.text, i.done);
          }));
        });
      }
      box.appendChild(list);
      out.push(box);
    });
    var when = new Date(page.updated_at);
    if (!isNaN(when)) out.push(el("p", "Updated " + when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }), "when"));
    main.replaceChildren.apply(main, out);
  }
  function ask(path, body, ms) {
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, ms);
    body.init_data = app.initData;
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
  // number, before the page is read, so what is then shown is what came of it.
  // The numbers start above the newest the app holds for this person ("seq" in its answers),
  // so a phone whose clock is behind another of theirs is still heard.
  var turn = 0, seq = 0, waiting = 0, mixed = false, failed = "", owed = [];
  // While someone is typing in a list's form, an answer is held back ("late") rather than
  // drawn over what they typed; a change of their own after that makes it stale.
  var late = null;
  function answered(page) {
    if (page.seq > seq) seq = page.seq;
    if (shown && lists.busy()) return void (late = page);
    late = null;
    draw(page);
  }
  function mark(block, item, on) {
    seq = Math.max(seq + 1, Date.now());
    change("/mark", { block: block, item: item, on: on, seq: seq });
  }
  // Changes to a list go one at a time, in the order they were made: the next is sent when
  // the one before it is answered. When one's answer never comes, it and those waiting
  // behind it are owed together, in that order.
  var line = [], sending = false;
  function change(path, body) {
    var job = { path: path, body: body, mine: ++turn };
    late = null;
    if (waiting) mixed = true;
    waiting++;
    if (shown) draw(shown);
    if (path === "/edit") {
      if (sending) return void line.push(job);
      sending = true;
    }
    send(job);
  }
  function send(job) {
    ask(job.path, job.body, 15000).then(
      function (r) { settle(job, r, ""); },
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
    if (bad === "gone") { oops("That didn't save."); return load(false); }
    if (bad) {
      oops(bad);
      return load(false);
    }
    if (again) return load(true);
    answered(r.body.page);
  }
  function load(quiet) {
    var mine = ++turn;
    if (!app || !app.initData) return note("Open this from its post in your Telegram group.");
    if (!quiet) note("Loading…");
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
          if (r.status === 200 && r.body && r.body.page) return answered(r.body.page);
          if (next) return step();
          if (!quiet || !shown) note("Couldn't load the page.", true);
        },
        function () { if (mine === turn && (!quiet || !shown)) note("Couldn't load the page. Check your connection.", true); },
      );
    }
    step();
  }
  // Brought back after a while: what others marked meanwhile is fetched, and the countdown moves.
  document.addEventListener("visibilitychange", function () { if (!document.hidden && shown) load(true); });
  // Back on a connection: the same.
  window.addEventListener("online", function () {
    if (owed.length && !waiting) load(false);
    else if (shown && !waiting) load(true);
  });
  clock = setInterval(function () {
    document.querySelectorAll("[data-at]").forEach(function (f) {
      var left = until(new Date(f.getAttribute("data-at")));
      if (left) f.lastChild.textContent = left; else f.remove();
    });
  }, 30000);
  if (app) { try { app.ready(); app.expand(); } catch (e) {} }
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
