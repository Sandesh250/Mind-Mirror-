"""Write the self-contained labelling page and the guidelines.

The page holds only what a labeller may see: each item's id, repository,
file path and code. It never holds the version (vulnerable / fixed), the
CVE, the CWE or the commit, so the answers can't leak or be looked up.
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "labelling"

GUIDELINES = """\
# Labelling guidelines

You will see {n} Python functions, one at a time. For each, decide what
should happen before it can merge.

**Imagine** each function is part of a commit to a feature branch of a
production web service that real users depend on.

| Label | Choose it when |
|---|---|
| **BLOCK** | The function as shown has a security vulnerability that is exploitable or high-impact — for example injection (SQL, command, template), code execution, authentication or authorisation bypass, path traversal, SSRF, exposed secrets, unsafe deserialisation. It must not merge as is. |
| **FIX** | There is a security weakness that should be fixed, but it is lower-impact, needs unusual conditions, or is hardening rather than a hole — for example incomplete validation with limited reach, weak hashing for a non-security purpose, information leaks in errors, a missing rate limit. |
| **PASS** | You can't identify a security problem in this function. |

Rules:

1. **Judge only the code shown**, plus what you can reasonably infer from
   names and context (a parameter called `request`, `filename` or `url`
   probably carries user input).
2. **Don't look anything up** — not the project, the commit, or any CVE.
3. **Label alone.** Don't discuss items with the other labeller until you
   have both exported your labels.
4. **Not sure?** Pick the label you think is more likely and tick
   *unsure*. Don't default to the more cautious label.
5. Ordinary bugs that aren't security problems are **PASS**.
6. Use the note for anything worth recording (which line, why).

Budget about 1–2 minutes per item; it's fine to move on and come back.
"""

PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MindMirror labelling</title>
<style>
  :root { --ink:#1d1d1f; --ink2:#55555c; --line:#d9d9de; --bg:#f6f6f7; --card:#fff;
          --block:#c62828; --fix:#b26a00; --pass:#2e7d32; --accent:#2457c5; }
  * { box-sizing: border-box; }
  body { margin:0; font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; color:var(--ink); background:var(--bg); }
  header { position:sticky; top:0; z-index:2; background:var(--card); border-bottom:1px solid var(--line);
           padding:10px 20px; display:flex; flex-wrap:wrap; gap:12px; align-items:center; }
  header h1 { font-size:16px; margin:0 12px 0 0; }
  header .grow { flex:1; }
  input[type=text], textarea { font:inherit; padding:6px 8px; border:1px solid var(--line); border-radius:6px; }
  button { font:inherit; padding:6px 12px; border:1px solid var(--line); border-radius:6px; background:var(--card); cursor:pointer; }
  button:hover { border-color:var(--ink2); }
  button:disabled { opacity:.45; cursor:default; }
  .progress { min-width:220px; }
  .bar { height:6px; background:var(--line); border-radius:3px; overflow:hidden; margin-top:3px; }
  .bar > div { height:100%; background:var(--accent); width:0; }
  main { max-width:1100px; margin:0 auto; padding:20px; }
  details.guide { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 16px; margin-bottom:16px; }
  details.guide summary { cursor:pointer; font-weight:600; }
  details.guide table { border-collapse:collapse; margin:8px 0; }
  details.guide td, details.guide th { border:1px solid var(--line); padding:6px 8px; vertical-align:top; text-align:left; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px; }
  .meta { display:flex; flex-wrap:wrap; gap:6px 16px; color:var(--ink2); font-size:13px; margin-bottom:10px; }
  .meta b { color:var(--ink); }
  pre { margin:0; background:#fbfbfc; border:1px solid var(--line); border-radius:8px; overflow:auto; max-height:62vh;
        font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; counter-reset:ln; }
  pre .l { display:block; padding:0 12px 0 0; white-space:pre; }
  pre .l::before { counter-increment:ln; content:counter(ln); display:inline-block; width:3.2em; padding-right:10px;
                   text-align:right; color:#a0a0a8; user-select:none; }
  .choices { display:flex; flex-wrap:wrap; gap:10px; margin:14px 0 8px; align-items:center; }
  .choice { font-weight:700; padding:10px 18px; border-width:2px; }
  .choice.BLOCK { color:var(--block); } .choice.FIX { color:var(--fix); } .choice.PASS { color:var(--pass); }
  .choice.on.BLOCK { background:var(--block); color:#fff; border-color:var(--block); }
  .choice.on.FIX { background:var(--fix); color:#fff; border-color:var(--fix); }
  .choice.on.PASS { background:var(--pass); color:#fff; border-color:var(--pass); }
  .kbd { font:12px ui-monospace,monospace; border:1px solid var(--line); border-bottom-width:2px; border-radius:4px; padding:0 5px; color:var(--ink2); }
  textarea { width:100%; min-height:54px; }
  .nav { display:flex; gap:8px; justify-content:space-between; margin-top:12px; flex-wrap:wrap; }
  .muted { color:var(--ink2); font-size:13px; }
  .gate { max-width:560px; margin:60px auto; }
  .hidden { display:none !important; }
  .toast { position:fixed; bottom:18px; left:50%; transform:translateX(-50%); background:var(--ink); color:#fff;
           padding:8px 14px; border-radius:8px; font-size:14px; opacity:0; transition:opacity .2s; }
  .toast.show { opacity:.92; }
</style>
</head>
<body>
<header>
  <h1>MindMirror labelling</h1>
  <span class="muted" id="who"></span>
  <span class="grow"></span>
  <div class="progress"><span id="count">0 / 0 labelled</span><div class="bar"><div id="barfill"></div></div></div>
  <button id="nextOpen" title="Jump to the next unlabelled item (N)">Next unlabelled</button>
  <label><input type="file" id="importFile" accept=".csv" class="hidden"><button id="importBtn" title="Load labels you exported earlier">Import CSV</button></label>
  <button id="export" title="Download your labels as a CSV">Export CSV</button>
</header>

<main>
  <div id="gate" class="card gate">
    <h2 style="margin-top:0">Who is labelling?</h2>
    <p class="muted">Your labels are saved in this browser under your name, and the export is named after you.
      Each person labels on their own.</p>
    <p><input type="text" id="name" placeholder="Your first name" autocomplete="off" style="width:100%"></p>
    <button id="start">Start</button>
  </div>

  <div id="app" class="hidden">
    <details class="guide" id="guide" open>
      <summary>Guidelines (read once, then collapse)</summary>
      <div id="guideBody"></div>
    </details>

    <div class="card">
      <div class="meta">
        <span><b id="itemId"></b></span>
        <span>repository <b id="repo"></b></span>
        <span>file <b id="file"></b></span>
        <span id="lines"></span>
      </div>
      <pre id="code"></pre>
      <div class="choices">
        <button class="choice BLOCK" data-label="BLOCK">BLOCK <span class="kbd">1</span></button>
        <button class="choice FIX" data-label="FIX">FIX <span class="kbd">2</span></button>
        <button class="choice PASS" data-label="PASS">PASS <span class="kbd">3</span></button>
        <label style="margin-left:8px"><input type="checkbox" id="unsure"> unsure <span class="kbd">U</span></label>
      </div>
      <textarea id="note" placeholder="Optional note: which line, why"></textarea>
      <div class="nav">
        <button id="prev">← Previous</button>
        <span class="muted">Keys: 1 / 2 / 3 label and move on · U unsure · ← → move · N next unlabelled</span>
        <button id="next">Next →</button>
      </div>
    </div>
  </div>
</main>
<div class="toast" id="toast"></div>

<script id="data" type="application/json">__DATA__</script>
<script>
(() => {
  const DATA = JSON.parse(document.getElementById("data").textContent);
  const ITEMS = DATA.items;
  const $ = (id) => document.getElementById(id);
  let name = "", labels = {}, pos = 0;

  const key = () => "mindmirror-labels-v1:" + name.toLowerCase();
  const save = () => localStorage.setItem(key(), JSON.stringify(labels));
  const load = () => { try { labels = JSON.parse(localStorage.getItem(key()) || "{}"); } catch { labels = {}; } };
  const toast = (msg) => { const t = $("toast"); t.textContent = msg; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 1800); };

  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  function render() {
    const it = ITEMS[pos], rec = labels[it.id] || {};
    $("itemId").textContent = it.id + "  (" + (pos + 1) + " of " + ITEMS.length + ")";
    $("repo").textContent = it.repo;
    $("file").textContent = it.file;
    $("lines").textContent = it.lines + " lines";
    $("code").innerHTML = it.code.replace(/\n$/, "").split("\n").map(l => '<span class="l">' + esc(l) + "</span>").join("");
    $("code").scrollTop = 0; $("code").scrollLeft = 0;
    document.querySelectorAll(".choice").forEach(b => b.classList.toggle("on", b.dataset.label === rec.label));
    $("unsure").checked = !!rec.unsure;
    $("note").value = rec.note || "";
    $("prev").disabled = pos === 0;
    $("next").disabled = pos === ITEMS.length - 1;
    const done = ITEMS.filter(i => labels[i.id] && labels[i.id].label).length;
    $("count").textContent = done + " / " + ITEMS.length + " labelled";
    $("barfill").style.width = (100 * done / ITEMS.length) + "%";
  }

  function setLabel(label) {
    const it = ITEMS[pos];
    labels[it.id] = { ...(labels[it.id] || {}), label, unsure: $("unsure").checked,
                      note: $("note").value, at: new Date().toISOString() };
    save();
    if (pos < ITEMS.length - 1) pos++;
    render();
  }

  function keepFields() {
    const it = ITEMS[pos], rec = labels[it.id];
    if (rec) { rec.unsure = $("unsure").checked; rec.note = $("note").value; save(); }
  }

  function go(delta) { keepFields(); pos = Math.max(0, Math.min(ITEMS.length - 1, pos + delta)); render(); }

  function nextOpen() {
    keepFields();
    for (let k = 1; k <= ITEMS.length; k++) {
      const j = (pos + k) % ITEMS.length;
      if (!(labels[ITEMS[j].id] && labels[ITEMS[j].id].label)) { pos = j; render(); return; }
    }
    toast("Every item is labelled. Export your CSV.");
  }

  function csvCell(v) { v = String(v ?? ""); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

  function exportCsv() {
    keepFields();
    const rows = [["item_id", "label", "unsure", "note", "labelled_at", "labeller"]];
    for (const it of ITEMS) {
      const r = labels[it.id] || {};
      rows.push([it.id, r.label || "", r.unsure ? "yes" : "", r.note || "", r.at || "", name]);
    }
    const blob = new Blob([rows.map(r => r.map(csvCell).join(",")).join("\n") + "\n"], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "labels_" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".csv";
    a.click();
    const missing = ITEMS.length - ITEMS.filter(i => labels[i.id] && labels[i.id].label).length;
    toast(missing ? "Exported. " + missing + " items still unlabelled." : "Exported all " + ITEMS.length + " labels.");
  }

  function parseCsv(text) {
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function importCsv(file) {
    file.text().then(text => {
      const rows = parseCsv(text); const head = rows.shift() || [];
      const ix = (h) => head.indexOf(h);
      let n = 0;
      for (const r of rows) {
        const id = r[ix("item_id")], label = r[ix("label")];
        if (!id || !["BLOCK", "FIX", "PASS"].includes(label)) continue;
        labels[id] = { label, unsure: r[ix("unsure")] === "yes", note: r[ix("note")] || "", at: r[ix("labelled_at")] || "" };
        n++;
      }
      save(); render(); toast("Imported " + n + " labels.");
    });
  }

  function start() {
    name = $("name").value.trim();
    if (!name) { $("name").focus(); return; }
    load();
    $("who").textContent = "labeller: " + name;
    $("gate").classList.add("hidden"); $("app").classList.remove("hidden");
    const firstOpen = ITEMS.findIndex(i => !(labels[i.id] && labels[i.id].label));
    pos = firstOpen === -1 ? 0 : firstOpen;
    if (Object.keys(labels).length) $("guide").open = false;
    render();
  }

  $("guideBody").innerHTML = DATA.guidelines_html;
  $("start").onclick = start;
  $("name").addEventListener("keydown", e => { if (e.key === "Enter") start(); });
  document.querySelectorAll(".choice").forEach(b => b.onclick = () => setLabel(b.dataset.label));
  $("prev").onclick = () => go(-1);
  $("next").onclick = () => go(1);
  $("nextOpen").onclick = nextOpen;
  $("export").onclick = exportCsv;
  $("importBtn").onclick = () => $("importFile").click();
  $("importFile").onchange = (e) => { if (e.target.files[0]) importCsv(e.target.files[0]); e.target.value = ""; };
  $("unsure").onchange = keepFields;
  $("note").addEventListener("input", keepFields);
  document.addEventListener("keydown", (e) => {
    if ($("app").classList.contains("hidden") || e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT" && e.target.type === "text") return;
    if (e.key === "1") setLabel("BLOCK");
    else if (e.key === "2") setLabel("FIX");
    else if (e.key === "3") setLabel("PASS");
    else if (e.key === "u" || e.key === "U") { $("unsure").checked = !$("unsure").checked; keepFields(); }
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
    else if (e.key === "n" || e.key === "N") nextOpen();
  });
})();
</script>
</body>
</html>
"""


def _guidelines_html(n: int) -> str:
    """The guidelines as small HTML, for the page's collapsible panel."""
    return f"""
<p>You will see {n} Python functions. For each, decide what should happen before it can merge.
<b>Imagine</b> each function is part of a commit to a feature branch of a production web service that real users depend on.</p>
<table>
<tr><th>Label</th><th>Choose it when</th></tr>
<tr><td><b style="color:var(--block)">BLOCK</b></td><td>The function as shown has a security vulnerability that is exploitable or high-impact — injection (SQL, command, template), code execution, authentication or authorisation bypass, path traversal, SSRF, exposed secrets, unsafe deserialisation. It must not merge as is.</td></tr>
<tr><td><b style="color:var(--fix)">FIX</b></td><td>A security weakness that should be fixed but is lower-impact, needs unusual conditions, or is hardening rather than a hole — incomplete validation with limited reach, weak hashing for a non-security purpose, information leaks in errors, a missing rate limit.</td></tr>
<tr><td><b style="color:var(--pass)">PASS</b></td><td>You can't identify a security problem in this function.</td></tr>
</table>
<ol>
<li><b>Judge only the code shown</b>, plus what you can reasonably infer from names and context (a parameter called <code>request</code>, <code>filename</code> or <code>url</code> probably carries user input).</li>
<li><b>Don't look anything up</b> — not the project, the commit, or any CVE.</li>
<li><b>Label alone.</b> Don't discuss items with the other labeller until you have both exported your labels.</li>
<li><b>Not sure?</b> Pick the label you think is more likely and tick <i>unsure</i>. Don't default to the more cautious label.</li>
<li>Ordinary bugs that aren't security problems are <b>PASS</b>.</li>
<li>Use the note for anything worth recording (which line, why).</li>
</ol>
<p class="muted">About 1–2 minutes per item. Progress is saved in this browser; export a CSV when you finish (or before switching browsers, then import it).</p>
"""


def write_page(items: list[dict]) -> None:
    OUT.mkdir(exist_ok=True)
    visible = [
        {"id": it["id"], "repo": it["repo"], "file": it["file"], "lines": it["lines"], "code": it["code"]}
        for it in items
    ]
    payload = json.dumps(
        {"items": visible, "guidelines_html": _guidelines_html(len(items))},
        ensure_ascii=False,
    ).replace("</", "<\\/")  # keep "</script>" inside code from closing the data block
    (OUT / "label.html").write_text(PAGE.replace("__DATA__", payload), encoding="utf-8")
    (OUT / "GUIDELINES.md").write_text(GUIDELINES.format(n=len(items)), encoding="utf-8")
