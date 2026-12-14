// The document Telegram opens inside itself for a page link (decision "Telegram topics,
// buttons and pages"). One small self-contained page: it asks this app for the page its link
// names, proving who is asking with what Telegram signed, and draws the words it gets back.
// Words are only ever set as text (never as markup): what a page says is data.
// Colours come from Telegram's own theme, so it matches the chat in light and dark.

const STYLE = `
:root { color-scheme: light dark; --bg: #ffffff; --fg: #111418; --muted: #667085; --card: #f2f4f7; --line: #e4e7ec; --accent: #2e6fdb; }
@media (prefers-color-scheme: dark) { :root { --bg: #17191c; --fg: #f2f4f7; --muted: #98a2b3; --card: #22262b; --line: #2f343a; --accent: #7aa7f0; } }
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
h1 { margin: 0 0 16px; font-size: 24px; line-height: 1.2; text-wrap: balance; }
section { background: var(--tg-theme-secondary-bg-color, var(--card)); border-radius: 14px; padding: 14px 16px; margin: 0 0 12px; }
h2 { margin: 0 0 8px; font-size: 13px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--tg-theme-section-header-text-color, var(--tg-theme-hint-color, var(--muted))); }
ul { list-style: none; margin: 0; padding: 0; }
li { padding: 9px 0; border-top: 1px solid var(--tg-theme-section-separator-color, var(--line)); }
li:first-child { border-top: 0; padding-top: 0; }
li:last-child { padding-bottom: 0; }
.when { margin: 16px 0 0; font-size: 13px; color: var(--tg-theme-hint-color, var(--muted)); }
.note { margin: 30vh auto 0; max-width: 320px; text-align: center; color: var(--tg-theme-hint-color, var(--muted)); }
button { display: block; margin: 16px auto 0; min-height: 44px; padding: 0 20px; font: inherit; border: 0; border-radius: 10px; background: var(--tg-theme-button-color, var(--accent)); color: var(--tg-theme-button-text-color, #ffffff); }
`;

const SCRIPT = `
(function () {
  var app = window.Telegram && window.Telegram.WebApp;
  var main = document.getElementById("main");
  function el(tag, text, cls) {
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function note(text, retry) {
    main.replaceChildren(el("p", text, "note"));
    if (retry) {
      var b = el("button", "Try again");
      b.addEventListener("click", load);
      main.appendChild(b);
    }
  }
  function draw(page) {
    document.title = page.title;
    var out = [];
    if (page.group) out.push(el("p", page.group, "group"));
    out.push(el("h1", page.title));
    page.sections.forEach(function (s) {
      var box = el("section");
      if (s.heading) box.appendChild(el("h2", s.heading));
      var list = el("ul");
      s.items.forEach(function (item) { list.appendChild(el("li", item)); });
      box.appendChild(list);
      out.push(box);
    });
    var when = new Date(page.updated_at);
    if (!isNaN(when)) out.push(el("p", "Updated " + when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }), "when"));
    main.replaceChildren.apply(main, out);
  }
  var turn = 0;
  function load() {
    var mine = ++turn;
    if (!app || !app.initData) return note("Open this from its post in your Telegram group.");
    note("Loading…");
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, 15000);
    fetch(location.pathname.replace(/\\/$/, "") + "/page", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ init_data: app.initData }),
      signal: stop.signal,
    })
      .then(function (res) {
        return res.json().then(function (body) { return { status: res.status, body: body }; });
      })
      .then(function (r) {
        if (mine !== turn) return;
        if (r.status === 200 && r.body && r.body.page) return draw(r.body.page);
        if (r.status === 404) return note("This page isn't available. It may have been taken down, or it is for people in another group.");
        note("Couldn't load the page.", true);
      })
      .catch(function () { if (mine === turn) note("Couldn't load the page. Check your connection.", true); })
      .then(function () { clearTimeout(timer); });
  }
  if (app) { try { app.ready(); app.expand(); } catch (e) {} }
  load();
})();
`;

export const pageHtml = (nonce: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">` +
  `<meta name="robots" content="noindex"><title>Page</title>` +
  `<style nonce="${nonce}">${STYLE}</style>` +
  `<script nonce="${nonce}" src="https://telegram.org/js/telegram-web-app.js"></script></head>` +
  `<body><main id="main"></main><script nonce="${nonce}">${SCRIPT}</script></body></html>`;
