// The approval page served by preview.ts. One static page; it reads its data from ./data and polls ./status.
export const PREVIEW_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blockwright Preview</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>
  :root {
    --bg: #0f1418; --panel: #161d23; --line: #26313a; --text: #e8edf1; --muted: #8f9ca7;
    --gold: #f2b84b; --gold-ink: #241a06; --green: #5fd38d; --red: #ff7a6b; --sky1: #7fb4e6; --sky2: #f3dcb6;
  }
  @media (prefers-color-scheme: light) {
    :root:not([data-theme="dark"]) { --bg: #eef2f5; --panel: #ffffff; --line: #dde3e8; --text: #172028; --muted: #5d6a75; --gold-ink: #241a06; }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font-family: "Space Grotesk", system-ui, sans-serif; }
  .app { display: grid; grid-template-columns: minmax(0, 1fr) 380px; height: 100vh; }
  .stage { position: relative; background: linear-gradient(180deg, var(--sky1), var(--sky2)); overflow: hidden; }
  canvas { display: block; width: 100%; height: 100%; }
  .hint { position: absolute; left: 16px; right: 16px; width: fit-content; max-width: calc(100% - 32px); bottom: 14px; font: 500 12px/1.4 "JetBrains Mono", monospace; color: #17324a; background: #ffffffb0; padding: 6px 10px; border-radius: 8px; }
  .cut { position: absolute; right: 16px; top: 14px; display: grid; gap: 4px; background: #ffffffc8; padding: 8px 10px; border-radius: 10px; font: 500 12px/1.2 "JetBrains Mono", monospace; color: #17324a; }
  .cut input { width: 160px; accent-color: #b07a12; }
  .loading { position: absolute; inset: 0; display: grid; place-items: center; font-weight: 600; color: #17324a; }
  aside { background: var(--panel); border-left: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; min-width: 0; }
  .info { padding: 26px 24px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 18px; flex: 1; min-height: 0; }
  .decide { padding: 16px 24px 20px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 10px; background: var(--panel); }
  .eyebrow { font: 600 11px/1 "JetBrains Mono", monospace; letter-spacing: .14em; text-transform: uppercase; color: var(--gold); }
  h1 { margin: 6px 0 0; font-size: 28px; line-height: 1.1; letter-spacing: -.01em; }
  .who { color: var(--muted); font-size: 14px; }
  .who code { display: block; margin-top: 6px; color: var(--text); background: var(--bg); border: 1px solid var(--line); padding: 8px 10px; border-radius: 8px; font: 13px/1.4 "JetBrains Mono", monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
  .brief { margin: 0; line-height: 1.5; }
  ul { margin: 0; padding-left: 18px; color: var(--muted); line-height: 1.55; font-size: 14px; }
  .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .stat { background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
  .stat b { display: block; font-size: 18px; }
  .stat span { color: var(--muted); font-size: 12px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 4px 8px; border: 1px solid var(--line); border-radius: 999px; }
  .chip i { width: 12px; height: 12px; border-radius: 3px; box-shadow: inset 0 0 0 1px #0003; }
  .status { border-radius: 10px; padding: 10px 12px; font-weight: 600; font-size: 14px; border: 1px solid var(--line); }
  .status.pending { border-color: var(--gold); }
  .status.building, .status.done { border-color: var(--green); color: var(--green); }
  .status.rejected, .status.expired { border-color: var(--red); color: var(--red); }
  .actions { display: flex; flex-direction: column; gap: 8px; }
  button { font: 600 15px/1 "Space Grotesk", sans-serif; border-radius: 10px; padding: 13px 14px; cursor: pointer; border: 1px solid var(--line); background: var(--bg); color: var(--text); }
  button.primary { background: var(--gold); color: var(--gold-ink); border-color: var(--gold); font-size: 16px; }
  button.link { background: none; border: none; color: var(--muted); padding: 6px; text-decoration: underline; }
  button:disabled { opacity: .45; cursor: default; }
  textarea { width: 100%; min-height: 48px; resize: vertical; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); color: var(--text); padding: 10px; font: 14px/1.4 "Space Grotesk", sans-serif; }
  .row { display: flex; gap: 8px; }
  .row button { flex: 0 0 auto; }
  h2 { margin: 0 0 8px; font-size: 12px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
  @media (max-width: 860px) {
    .app { grid-template-columns: minmax(0, 1fr); grid-template-rows: 55vh auto; height: auto; }
    aside { border-left: none; border-top: 1px solid var(--line); }
    .decide { position: sticky; bottom: 0; box-shadow: 0 -8px 24px #0004; }
    .info, .decide { padding-left: 16px; padding-right: 16px; }
  }
</style>
</head>
<body>
<div class="app">
  <div class="stage" id="stage"><div class="loading" id="loading">Loading design…</div><div class="hint">Drag to orbit · scroll to zoom · the front faces you</div><div class="cut"><label for="cut" id="cutLabel">Whole build</label><input type="range" id="cut" min="1" max="2" step="1"></div></div>
  <aside>
   <div class="info">
    <div>
      <div class="eyebrow">Blockwright · design preview</div>
      <h1 id="name">…</h1>
    </div>
    <div class="who" id="who"></div>
    <p class="brief" id="brief"></p>
    <ul id="details"></ul>
    <div class="stats" id="stats"></div>
    <div><h2>Materials</h2><div class="chips" id="chips"></div></div>
   </div>
   <div class="decide">
    <div class="status pending" id="status">Waiting for you</div>
    <div class="actions">
      <button class="primary" id="approve">Build it</button>
      <textarea id="note" maxlength="300" placeholder="Want changes? e.g. make the towers taller and add a moat"></textarea>
      <div class="row"><button id="revise">Revise design</button><button class="link" id="reject">Cancel this build</button></div>
    </div>
   </div>
  </aside>
</div>
<script type="importmap">
{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
               "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/" } }
</script>
<script type="module">
import { createViewer } from "/viewer.js";

const base = location.pathname.replace(/\\/$/, "");
const $ = (id) => document.getElementById(id);
const viewer = createViewer($("stage"), { slider: $("cut"), label: $("cutLabel"), loading: $("loading"), front: true });
const render = (d) => viewer.show(d);

function fill(d) {
  document.title = d.name + " · Blockwright Preview";
  $("name").textContent = d.name;
  $("who").innerHTML = "";
  $("who").append("Requested by " + d.player);
  const code = document.createElement("code"); code.textContent = "!build " + d.want; $("who").append(code);
  $("brief").textContent = d.brief ?? "";
  $("details").replaceChildren(...(d.details ?? []).map((t) => { const li = document.createElement("li"); li.textContent = t; return li; }));
  const s = d.stats;
  const time = s.seconds >= 60 ? Math.round(s.seconds / 60) + " min" : Math.max(1, Math.round(s.seconds)) + " s";
  const stats = [[s.width + " × " + s.depth, "footprint"], [s.height + " tall", "height"], [s.blocks.toLocaleString(), "blocks"], ["~" + time, s.commands.toLocaleString() + " commands"]];
  $("stats").replaceChildren(...stats.map(([b, t]) => { const el = document.createElement("div"); el.className = "stat"; el.innerHTML = "<b></b><span></span>"; el.querySelector("b").textContent = b; el.querySelector("span").textContent = t; return el; }));
  $("chips").replaceChildren(...d.palette.map((p) => { const el = document.createElement("span"); el.className = "chip"; el.innerHTML = "<i></i>"; el.querySelector("i").style.background = p.color; el.append(p.label); return el; }));
}

let version = 0, status = "pending";
async function load() {
  const d = await (await fetch(base + "/data")).json();
  version = d.version;
  fill(d);
  render(d);
}
function setStatus(st) {
  status = st.status;
  const el = $("status");
  el.className = "status " + st.status;
  el.textContent = st.message;
  const open = st.status === "pending";
  for (const id of ["approve", "revise", "reject", "note"]) $(id).disabled = !open;
}
async function poll() {
  try {
    const st = await (await fetch(base + "/status")).json();
    setStatus(st);
    if (st.version !== version) await load();
  } catch {}
  setTimeout(poll, 2000);
}
async function decide(action, note) {
  setStatus({ status: "revising", message: action === "approve" ? "Starting the build…" : action === "reject" ? "Cancelling…" : "Sending your changes…" });
  const r = await fetch(base + "/decide", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, note }) });
  if (!r.ok) setStatus({ status: "expired", message: "That didn't go through: this preview is no longer waiting for a decision." });
}
$("approve").onclick = () => decide("approve");
$("reject").onclick = () => decide("reject");
$("revise").onclick = () => { const n = $("note").value.trim(); if (n) decide("changes", n); else $("note").focus(); };

load().then(poll).catch(() => { $("loading").textContent = "This preview doesn't exist or has expired."; });
</script>
</body>
</html>`;
