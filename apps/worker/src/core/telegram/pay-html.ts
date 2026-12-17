// The page a "Pay" button opens in the phone's own browser (decision "Paying from the page"):
// Telegram's own window does not open a payment app, a browser does. Everything it shows comes
// from the part of its address after the #, which is never sent to the app: who, their UPI id,
// how much, and a note. It asks nothing of the app and keeps nothing.
export const payHtml = (nonce: string) =>
  String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Pay</title>
<style nonce="${nonce}">
:root { color-scheme: light dark; --bg: #f5f2ec; --card: #ffffff; --fg: #1b1524; --muted: #6f677e; --soft: #f1ece4; }
@media (prefers-color-scheme: dark) { :root { --bg: #0d0a13; --card: #18141f; --fg: #f4f1f9; --muted: #9c95ad; --soft: #211b2b; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--fg); font: 16px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere; }
main { max-width: 480px; margin: 0 auto; padding: 22px 18px; border-radius: 24px; background: var(--card); }
h1 { margin: 0; font-size: 22px; line-height: 1.2; }
.amt { margin: 6px 0 0; font-size: 34px; font-weight: 800; letter-spacing: -0.02em; }
.id { margin: 16px 0 0; padding: 12px 14px; border-radius: 16px; background: var(--soft); font-family: ui-monospace, Menlo, Consolas, monospace; }
p { margin: 14px 0 0; color: var(--muted); font-size: 14px; }
a.go, button { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 50px; margin: 14px 0 0; padding: 8px 18px; border: 0; border-radius: 25px; font: 600 16px/1.2 inherit; font-family: inherit; text-decoration: none; cursor: pointer; }
a.go { background: var(--fg); color: var(--bg); }
button { background: var(--soft); color: var(--fg); }
[hidden] { display: none !important; }
@keyframes rise { from { opacity: 0; transform: translateY(10px); } }
main { animation: rise 0.32s cubic-bezier(0.2, 0.8, 0.25, 1) both; }
a.go, button { transition: transform 0.12s ease-out, opacity 0.18s; }
a.go:active, button:active { transform: scale(0.97); }
@media (prefers-reduced-motion: reduce) { main { animation: none; } a.go, button { transition: none; } }
</style>
</head>
<body>
<main>
<h1 id="who">Pay</h1>
<div class="amt" id="amt" hidden></div>
<div class="id" id="id" hidden></div>
<a class="go" id="go" hidden>Open a UPI app</a>
<button type="button" id="copy" hidden>Copy the UPI ID</button>
<p id="say">This link isn't complete. Go back to the page and tap Pay again.</p>
</main>
<script nonce="${nonce}">
(function () {
  var q = new URLSearchParams(location.hash.slice(1));
  var pa = q.get("pa") || "", pn = (q.get("pn") || "").slice(0, 80), am = q.get("am") || "", tn = (q.get("tn") || "").slice(0, 60);
  if (!/^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/.test(pa) || !/^\d{1,9}(\.\d{1,2})?$/.test(am) || !(Number(am) > 0)) return;
  var by = function (id) { return document.getElementById(id); };
  by("who").textContent = pn ? "Pay " + pn : "Pay";
  by("amt").textContent = "₹" + Number(am).toLocaleString("en-IN", { minimumFractionDigits: am.indexOf(".") < 0 ? 0 : 2 });
  by("id").textContent = pa;
  var link = new URLSearchParams();
  link.set("pa", pa);
  if (pn) link.set("pn", pn);
  link.set("am", am);
  link.set("cu", "INR");
  if (tn) link.set("tn", tn);
  by("go").href = "upi://pay?" + link.toString();
  by("copy").addEventListener("click", function () {
    var done = function (ok) { by("copy").textContent = ok ? "Copied" : "Couldn't copy here"; };
    try { navigator.clipboard.writeText(pa).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
  });
  by("say").textContent = "If no app opens, copy the UPI ID into your payment app. Once it has gone, go back to the page and mark it as sent.";
  ["amt", "id", "go", "copy"].forEach(function (id) { by(id).hidden = false; });
})();
</script>
</body>
</html>`;
