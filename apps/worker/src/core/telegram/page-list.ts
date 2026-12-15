// How a page draws a numbered list block (pages.ts, decision "Pages from blocks"): rows in a
// set order with a boxed tag at the right, who does what, parts, pauses and spare rows; chips
// to see one person's rows; a compact view and a large full-screen one that keeps the screen
// awake. People with the right change it here: drag to reorder, tap the tag, a small form to
// add, change or remove a row, and Undo. Every word is set as text, never as markup.

export const LIST_STYLE = String.raw`
.list { padding: 12px 0 0; }
.list h2 { margin-bottom: 4px; }
.lineup { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 12px; }
.member { display: inline-flex; align-items: baseline; gap: 6px; padding: 3px 9px; border: 1px solid var(--line); border-radius: 4px; background: var(--card); font-size: 13.5px; font-weight: 600; }
.member i { font-style: normal; font-weight: 500; font-size: 12.5px; color: var(--muted); }
.count { margin: 0 0 12px; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
.chips, .tools { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
.tools { margin-bottom: 14px; }
.saving { font-weight: 700; } .saving.ok { color: var(--good); }
.chip { min-height: 44px; padding: 0 15px; border-radius: 999px; border: 1px solid var(--line); background: var(--card); font-size: 14px; font-weight: 600; white-space: nowrap; }
.chip[aria-pressed="true"] { background: var(--fg); border-color: var(--fg); color: var(--bg); }
.chip.main { background: var(--accent); border-color: var(--accent); color: var(--on); }
.hint { margin: 0 0 10px; font-size: 13.5px; }
ol.rows { list-style: none; margin: 0; padding: 0; border-top: 2px solid var(--fg); }
.row { display: grid; grid-template-columns: auto 2.6ch minmax(0, 1fr) auto; gap: 2px 10px; align-items: center; padding: 10px 0; border-top: 0; border-bottom: 1px solid var(--line); background: var(--bg); }
.row.drag { position: relative; z-index: 5; background: var(--card); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22); border-radius: 6px; }
.rows .row:last-child { border-bottom: 0; }
/* Small things to tap (the handle, a link, a tag in the compact view) look their size and take 44 px: the ::after is the part that is tapped. */
.grip, .lnk, button.tag { position: relative; }
.grip::after, .lnk::after, .compact button.tag::after { content: ""; position: absolute; left: 50%; top: 50%; width: max(100%, 44px); height: max(100%, 44px); transform: translate(-50%, -50%); }
.grip { width: 30px; height: 44px; border: 0; background: none; color: var(--muted); font-size: 18px; line-height: 1; touch-action: none; cursor: grab; }
.num { white-space: nowrap; text-align: right; font-family: var(--display); font-weight: 700; font-size: 22px; color: var(--muted); font-variant-numeric: tabular-nums; }
.what { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.t { font-family: var(--display); font-weight: 700; font-size: 23px; line-height: 1.05; letter-spacing: 0.01em; }
.s, .nt { font-size: 13px; color: var(--muted); }
.s { font-size: 13.5px; font-style: italic; }
.nt { font-size: 12.5px; font-style: italic; }
.meta { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; font-size: 13px; }
.role { font-weight: 600; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
.role i { font-style: normal; font-size: 10px; font-weight: 700; letter-spacing: 0.1em; margin-right: 5px; color: var(--muted); }
.p0 { color: #b4471f; } .p1 { color: #1f7a52; } .p2 { color: #6a3fb0; } .p3 { color: #0f6f86; } .p4 { color: #b0356b; } .p5 { color: #8a6500; }
.dark .p0 { color: #f08a5d; } .dark .p1 { color: #5fcf9a; } .dark .p2 { color: #b896f5; } .dark .p3 { color: #74cfe6; } .dark .p4 { color: #f29cc3; } .dark .p5 { color: #e2b44a; }
.lnk { border: 0; background: none; padding: 6px 0; font-size: 13px; font-weight: 600; color: var(--link); }
.side { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
.tag { min-width: 52px; min-height: 36px; padding: 5px 8px; border: 2px solid var(--fg); border-radius: 4px; background: var(--card); font: 700 17px var(--mono); text-align: center; color: inherit; }
button.tag { min-height: 44px; }
input.tag { width: 76px; }
.mark { font-size: 10.5px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--link); }
.parts { display: flex; flex-direction: column; gap: 9px; margin: 5px 0 7px; padding-left: 11px; border-left: 3px solid var(--fg); }
.part { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; align-items: center; }
.part .t { font-size: 21px; }
.pause { grid-template-columns: auto minmax(0, 1fr) auto; background: var(--tape); color: var(--tapeink); border-bottom-color: var(--tape); padding: 4px 8px 4px 0; }
.pause > .gap { width: 8px; }
.pause .t { font-weight: 800; font-size: 20px; letter-spacing: 0.14em; text-transform: uppercase; }
.pause .grip, .pause .lnk { color: var(--tapeink); }
.head { display: flex; justify-content: space-between; align-items: baseline; margin-top: 22px; padding: 8px 0 6px; border-top: 0; border-bottom: 2px solid var(--fg); color: var(--warn); font-family: var(--display); font-weight: 800; font-size: 20px; letter-spacing: 0.12em; text-transform: uppercase; }
.sp .t { color: var(--muted); }
.none { padding: 24px 0; color: var(--muted); }
.ed { display: block; padding: 14px 12px; border: 2px solid var(--accent); border-radius: 8px; margin: 6px 0; background: var(--card); }
.ed label { display: flex; flex-direction: column; gap: 4px; margin: 0 0 10px; font-size: 12px; font-weight: 600; letter-spacing: 0.04em; color: var(--muted); }
.ed input[type="text"], .ed input[type="url"], .ed textarea { font: inherit; font-size: 16px; padding: 9px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: inherit; width: 100%; }
.ed .chk { flex-direction: row; align-items: center; gap: 8px; font-size: 15px; letter-spacing: 0; color: inherit; min-height: 44px; }
.ed .chk input { width: 22px; height: 22px; }
.btns { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.chip.warn { color: var(--bad); border-color: var(--bad); background: none; }
.compact .row { padding: 2px 0; }
.compact .s, .compact .nt, .compact .meta, .compact .parts, .compact .mark, .compact .lineup { display: none; }
.tags { display: none; }
.compact .tags { display: block; max-width: 44vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.compact .t { font-size: 18px; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.compact .num { font-size: 16px; }
.compact .tag { min-width: 42px; min-height: 28px; padding: 1px 5px; font-size: 13px; border-width: 1.5px; }
.compact .grip { height: 32px; }
.compact .pause .t { font-size: 15px; }
.bigview .row { grid-template-columns: 2.6ch minmax(0, 1fr) auto; padding: 12px 0; }
.bigview .t { font-size: clamp(26px, 6.8vw, 46px); line-height: 1.05; }
.bigview .part .t { font-size: clamp(23px, 5.8vw, 40px); }
.bigview .num { font-size: clamp(24px, 5.6vw, 36px); text-align: left; }
.bigview .tag { font-size: clamp(20px, 5.4vw, 32px); min-width: clamp(64px, 16vw, 96px); }
.bigview { margin: 0; border: 0; min-height: 100vh; padding: calc(8px + var(--top)) 16px 0; }
.bigview .s, .bigview .nt, .bigview .lnk, .bigview .mark, .bigview .count, .bigview .hint { display: none; }
.bigview .role { font-size: clamp(13px, 3.4vw, 18px); font-weight: 700; letter-spacing: 0.12em; }
.bigview .role i { display: none; }
.bigview .sp { opacity: 0.5; }
.bigview .pause { grid-template-columns: minmax(0, 1fr); text-align: center; padding: 10px 14px; margin: 4px 0; border-radius: 4px; }
.bigview .pause .t { font-size: 26px; }
.bigtop { position: sticky; top: var(--top); z-index: 10; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 8px 0; background: var(--bg); border-bottom: 2px solid var(--fg); }
.bigview ol.rows { border-top: 0; }
.bigtop h2 { margin: 0; }
`;

export const LIST_SCRIPT = String.raw`
function PageList(h) {
  var el = h.el;
  var ui = {};
  var lock = null;
  var compact = false;
  try { compact = localStorage.getItem("list-compact") === "1"; } catch (e) {}
  function st(key) { return ui[key] || (ui[key] = { filter: "all", big: false, editing: null, tag: null, sure: false }); }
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
          if (old) { if (old.sub) p.sub = old.sub; if (old.note) p.note = old.note; if (old.url) p.url = old.url; if (old.links) p.links = old.links; }
          return p;
        }).filter(Boolean).slice(0, 12);
        if (ps.length) row.parts = ps;
        if (spare.checked) row.spare = true;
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
    if (s.big) {
      var top = el("div", null, "bigtop");
      top.appendChild(el("h2", b.heading));
      top.appendChild(btn("Close", "chip", function () { big(b, false); }));
      box.appendChild(top);
    } else box.appendChild(el("h2", b.heading));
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
    box.appendChild(count);
    var people = b.people || [];
    if (!s.big && people.some(function (p) { return p.role; })) {
      var lineup = el("div", null, "lineup");
      people.forEach(function (p) {
        var m = el("span", p.name, "member");
        if (p.role) m.appendChild(el("i", p.role));
        lineup.appendChild(m);
      });
      box.appendChild(lineup);
    }
    if (people.length && !s.big) {
      if (s.filter !== "all" && !people.some(function (p) { return p.name === s.filter; })) s.filter = "all";
      var chips = el("div", null, "chips");
      [{ name: "all" }].concat(people).forEach(function (p) {
        var c = btn(p.name === "all" ? "All" : p.name, "chip", function () { s.filter = p.name; h.redraw(); });
        c.setAttribute("aria-pressed", s.filter === p.name ? "true" : "false");
        chips.appendChild(c);
      });
      box.appendChild(chips);
      if (s.filter !== "all") {
        var mine = real.filter(function (r) { return names(r).indexOf(s.filter) >= 0; }).length;
        var me = people.filter(function (p) { return p.name === s.filter; })[0];
        box.appendChild(el("p", s.filter + (me.role ? " (" + me.role + ")" : "") + ": " + (mine && !me.every ? "named on " + mine + ". Showing those." : "on every row. Showing all."), "hint"));
      }
    }
    if (!s.big) {
      var tools = el("div", null, "tools");
      if (edits) {
        tools.appendChild(btn("+ Add row", "chip main", function () { s.editing = "new"; s.sure = false; h.redraw(); }));
        tools.appendChild(btn("+ Add pause", "chip", function () { s.editing = "pause"; s.sure = false; h.redraw(); }));
        if (b.undo) tools.appendChild(btn("Undo (" + b.undo.by + ")", "chip", function () { change(b, { kind: "undo" }); }));
      }
      var cb = btn("Compact", "chip", function () {
        compact = !compact;
        try { localStorage.setItem("list-compact", compact ? "1" : "0"); } catch (e) {}
        h.redraw();
      });
      cb.setAttribute("aria-pressed", compact ? "true" : "false");
      tools.appendChild(cb);
      tools.appendChild(btn("Copy", "chip", function () {
        var n = 0;
        var text = b.rows.map(function (r) {
          if (isPause(r)) return "-- " + r.divider + " --";
          return (r.spare ? spareMark : ++n) + ". " + r.title + (r.tag ? "  [" + r.tag + "]" : "") + (r.parts ? "\n" + r.parts.map(function (p) { return "     " + p.title + (p.tag ? "  [" + p.tag + "]" : ""); }).join("\n") : "");
        }).join("\n");
        try { navigator.clipboard.writeText(text).then(function () { h.oops("Copied."); }, function () { h.oops("Couldn't copy here."); }); } catch (e) { h.oops("Couldn't copy here."); }
      }));
      if (h.pdf) tools.appendChild(btn("PDF", "chip", function () { h.pdf(b.key); }));
      tools.appendChild(btn("Big view", "chip", function () { big(b, true); }));
      box.appendChild(tools);
    }
    var list = el("ol", null, "rows");
    if (edits && (s.editing === "new" || s.editing === "pause")) list.appendChild(form(b, s, null));
    if (!b.rows.length) list.appendChild(el("li", edits ? "Nothing here yet. Add the first row." : "Nothing here yet.", "none"));
    var n = 0, sp = 0;
    var order = b.rows.filter(function (r) { return isPause(r) || !r.spare; });
    if (spares.length) order = order.concat([{ head: true }], spares);
    order.forEach(function (r) {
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
      if (!s.big && !shows(b, r, s.filter)) li.hidden = true;
      if (!s.big) {
        if (edits && s.filter === "all") {
          var g = el("button", "≡", "grip");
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
        r.parts.forEach(function (p) {
          var one = el("div", null, "part");
          var w = el("div", null, "what");
          w.appendChild(el("span", p.title, "t"));
          var under = [p.sub, p.note].filter(Boolean).join(" · ");
          if (under) w.appendChild(el("span", under, "s"));
          var plinks = (p.url ? [{ text: "Open", url: p.url }] : []).concat(p.links || []);
          if (plinks.length) {
            var pm = el("div", null, "meta");
            plinks.forEach(function (l) {
              if (l.url.indexOf("https://") === 0) pm.appendChild(btn(l.text, "lnk", function () { h.open(l.url); }));
            });
            w.appendChild(pm);
          }
          one.appendChild(w);
          one.appendChild(el("span", p.tag || "—", "tag"));
          parts.appendChild(one);
        });
        what.appendChild(parts);
      }
      var meta = el("div", null, "meta");
      (r.people || []).forEach(function (p) {
        var role = el("span", null, "role" + colour(b, p.name));
        role.appendChild(el("i", p.role));
        role.appendChild(document.createTextNode(p.name));
        meta.appendChild(role);
      });
      (r.links || []).forEach(function (l) {
        if (l.url.indexOf("https://") === 0) meta.appendChild(btn(l.text, "lnk", function () { h.open(l.url); }));
      });
      if (edits) meta.appendChild(btn("Edit", "lnk", function () { s.editing = r.id; s.sure = false; h.redraw(); }));
      if (meta.childNodes.length) what.appendChild(meta);
      if (r.note) what.appendChild(el("span", r.note, "nt"));
      li.appendChild(what);
      var side = el("div", null, "side");
      // A row made of parts shows their tags on its one line in the compact view.
      if (r.parts && r.parts.length) side.appendChild(el("span", r.parts.map(function (p) { return p.tag || "—"; }).join(" · "), "tag tags"));
      if (!(r.parts && r.parts.length)) {
        if (edits && s.tag === r.id) {
          var inp = el("input", null, "tag");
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
        } else if (edits) side.appendChild(btn(r.tag || "—", "tag", function () { s.tag = r.id; h.redraw(); }));
        else side.appendChild(el("span", r.tag || "—", "tag"));
        if (r.tag_mark) side.appendChild(el("span", r.tag_mark, "mark"));
      }
      li.appendChild(side);
      list.appendChild(li);
    });
    box.appendChild(list);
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
    /** Puts the large view away. */
    close: function (b) { big(b, false); },
    /** The list shown large, if one is: the page then shows only it. */
    big: function (blocks) { return blocks.filter(function (b) { return b.type === "list" && st(b.key).big; })[0] || null; },
  };
}
`;
