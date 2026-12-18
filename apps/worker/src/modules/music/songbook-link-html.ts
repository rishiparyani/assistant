// The page the bot's sign-in button opens (decision "A member's own key"). It holds one code,
// hands it to the app on this phone, or shows it to type in. No script, nothing loaded from
// anywhere, never stored by the browser.

const CODE = /^[0-9A-Z]{10}$/;

export function songbookLinkHtml(raw: string, nonce: string): string {
  const code = raw.trim().toUpperCase();
  const good = CODE.test(code);
  const shown = good ? `${code.slice(0, 5)} ${code.slice(5)}` : "";
  const body = good
    ? `<h1>Sign in to Songbook</h1>
<p>Open this on the phone that has the app.</p>
<a class="go" href="gigbook://link?code=${code}">Open the app</a>
<p class="or">Or type this code in the app:</p>
<p class="code" aria-label="Your code">${shown}</p>
<p class="small">It works once, for ten minutes. Don't pass it on: it signs in as you.</p>`
    : `<h1>This link isn't complete</h1>
<p>Ask the bot again: send it <b>/songbook</b> and tap the new button.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>Sign in</title>
<style nonce="${nonce}">
:root { --bg: #f6f5f2; --ink: #1c1b19; --soft: #6b6862; --card: #ffffff; --line: #e3e0d9; --go: #1f6f5c; --on: #ffffff; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #151412; --ink: #f1efea; --soft: #a5a199; --card: #1f1e1b; --line: #33312d; --go: #4fb89d; --on: #0d1f1a; }
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px;
  background: var(--bg); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { width: 100%; max-width: 380px; background: var(--card); border: 1px solid var(--line); border-radius: 16px;
  padding: 24px 20px; text-align: center; }
h1 { font-size: 22px; line-height: 1.25; margin: 0 0 8px; }
p { margin: 0 0 16px; color: var(--soft); overflow-wrap: anywhere; }
.go { display: block; min-height: 48px; line-height: 48px; border-radius: 12px; background: var(--go); color: var(--on);
  font-weight: 600; text-decoration: none; margin: 0 0 20px; }
.go:active { transform: scale(0.98); }
.or { margin-bottom: 6px; }
.code { font: 600 26px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: 0.08em; color: var(--ink);
  padding: 12px 8px; border: 1px dashed var(--line); border-radius: 12px; user-select: all; }
.small { font-size: 14px; margin: 0; }
b { color: var(--ink); }
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}
