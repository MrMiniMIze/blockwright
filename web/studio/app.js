// The studio app: your builds on the left, the conversation in the middle, the 3D preview on the right.
import { createViewer } from "/viewer.js";

const $ = (id) => document.getElementById(id);
const viewer = createViewer($("stage"), { slider: $("cut"), label: $("cutLabel") });
const state = { me: null, projects: [], project: null, versions: [], messages: [], version: null, busy: false, pack: null, model: null };

async function api(method, path, body) {
  const r = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { location.href = "/#start"; throw new Error("Log in first."); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Something went wrong. Try again.");
  return d;
}

function toast(text) {
  const t = document.createElement("div");
  t.className = "toast"; t.role = "status"; t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.remove(), 4200);
}

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t).toLocaleDateString(); };
const credits = (n) => `${n} credit${n === 1 ? "" : "s"}`;

// ---- Account ------------------------------------------------------------------------------------------------
async function loadMe() {
  state.me = await api("GET", "/api/me");
  $("credits").textContent = state.me.credits;
  $("storeBalance").textContent = state.me.credits;
  $("email").textContent = state.me.email;
  if (!state.model) state.model = state.me.defaultModel;
  renderModels();
  renderLink();
  updateSend();
}

function renderLink(code) {
  const box = $("linkBox");
  box.replaceChildren();
  if (state.me.mcName) { box.append("Linked to ", el("b", { textContent: state.me.mcName }), ". Builds you send go to your plot on our server."); return; }
  if (code) { box.append("In game, type ", el("code", { textContent: `!link ${code}` }), " within 15 minutes."); return; }
  const b = el("button", { className: "btn quiet", type: "button", textContent: "Link Minecraft account" });
  b.onclick = async () => { try { renderLink((await api("POST", "/api/link", {})).code); } catch (e) { toast(e.message); } };
  box.append(el("p", { textContent: "Link your account to build on your plot and spend these credits in game." }), b);
}

$("logout").onclick = async () => { await api("POST", "/api/logout", {}); location.href = "/"; };

// ---- Store ----------------------------------------------------------------------------------------------------
$("openStore").onclick = () => openStore();
$("creditsPill").onclick = () => openStore();
$("closeStore").onclick = () => $("store").close();

function openStore() {
  const packs = state.me.packs;
  if (!state.pack || !packs.some((p) => p.id === state.pack)) state.pack = (packs[1] ?? packs[0])?.id;
  $("packs").replaceChildren(...packs.map((p) => {
    const input = el("input", { type: "radio", name: "pack", value: p.id, checked: p.id === state.pack });
    input.onchange = () => { state.pack = p.id; updatePay(); };
    const each = state.me.prices[state.me.defaultModel].detailed;
    return el("label", {}, input,
      el("span", { className: "what" }, el("b", { textContent: `${p.label}, ${p.credits} credits` }), el("small", { textContent: `About ${Math.floor(p.credits / each)} detailed builds` })),
      el("span", { className: "price", textContent: `$${(p.cents / 100).toFixed(p.cents % 100 ? 2 : 0)}` }));
  }));
  $("storeBalance").textContent = state.me.credits;
  $("pay").disabled = !state.me.storeOpen;
  $("storeNote").textContent = !state.me.storeOpen
    ? "The store is closed right now. Try again later."
    : state.me.devStore
      ? "Test mode: payments aren't connected, so packs are added for free."
      : "Checkout opens on Stripe. Credits land in your account as soon as the payment clears. If a purchase is refunded, its credits are removed.";
  updatePay();
  $("store").showModal();
}

function updatePay() {
  const p = state.me.packs.find((x) => x.id === state.pack);
  if (!p) return;
  $("pay").textContent = state.me.devStore ? `Add ${p.credits} credits` : `Pay $${(p.cents / 100).toFixed(p.cents % 100 ? 2 : 0)} with Stripe`;
}

$("pay").onclick = async () => {
  const p = state.me.packs.find((x) => x.id === state.pack);
  if (!p) return;
  $("pay").disabled = true;
  try {
    const r = await api("POST", "/api/checkout", { pack: p.id });
    if (r.url) { location.href = r.url; return; }
    await loadMe();
    $("store").close();
    toast(`Added ${p.credits} credits (test mode, no charge).`);
  } catch (e) { $("storeNote").textContent = e.message; } finally { $("pay").disabled = !state.me.storeOpen; }
};

// ---- Projects ---------------------------------------------------------------------------------------------------
async function loadProjects() {
  state.projects = await api("GET", "/api/projects");
  renderProjects();
}

function renderProjects() {
  if (!state.projects.length) { $("projects").replaceChildren(el("li", { className: "note", textContent: "Nothing yet. Your builds collect here." })); return; }
  $("projects").replaceChildren(...state.projects.map((p) => {
    const b = el("button", { type: "button" }, el("span", { textContent: p.title }), el("small", { textContent: `${p.versions} version${p.versions === 1 ? "" : "s"}, ${ago(p.updated_at)}` }));
    if (state.project?.id === p.id) b.setAttribute("aria-current", "true");
    b.onclick = () => openProject(p.id);
    return el("li", {}, b);
  }));
}

$("newProject").onclick = () => newProject();
function newProject() {
  state.project = null; state.versions = []; state.messages = []; state.version = null;
  history.replaceState(null, "", "/app");
  $("title").textContent = "New build";
  $("subtitle").textContent = "Describe what you want. You can keep refining it afterwards.";
  $("textLabel").textContent = "Describe a build";
  $("text").placeholder = "a cozy tavern with a fireplace and rooms upstairs";
  $("hint").textContent = "Add a size like 64x64, or say huge.";
  $("log").replaceChildren();
  $("versions").replaceChildren();
  $("vName").textContent = "Your build shows up here";
  $("info").hidden = true; $("cutBox").hidden = true; $("viewSeg").hidden = true; $("dragHint").hidden = true; $("emptyView").hidden = false;
  renderProjects();
  updateSend();
  $("text").focus();
}

async function openProject(id, versionId) {
  const v = await api("GET", `/api/projects/${id}`);
  state.project = v.project; state.versions = v.versions; state.messages = v.messages;
  history.replaceState(null, "", `/app#p${id}`);
  $("title").textContent = v.project.title;
  $("subtitle").textContent = `${v.project.width} by ${v.project.width} area, up to ${v.project.height} tall. Each message makes a new version.`;
  $("textLabel").textContent = "Ask for a change";
  $("text").placeholder = "make the roof darker and add a balcony";
  $("hint").textContent = "Each message makes a new version. Press Ctrl+Enter to send.";
  renderProjects();
  updateSend();
  await showVersion(versionId ?? v.versions.at(-1)?.id);
  if (!state.version) renderLog();
}

// Messages, with each reply that made a version shown as a card you can open.
function renderLog() {
  const cur = state.version?.id;
  $("log").replaceChildren(...state.messages.map((m) => {
    if (m.role === "user") return el("div", { className: "msg user", textContent: m.text });
    const d = el("div", { className: `msg architect${m.versionId && m.versionId === cur ? " on" : ""}` }, el("div", { textContent: m.text }));
    if (m.versionId) {
      const v = state.versions.find((x) => x.id === m.versionId);
      const on = m.versionId === cur;
      const b = el("button", { className: "ver", type: "button", textContent: on ? "Viewing" : `View v${v?.n ?? ""}` });
      if (on) b.setAttribute("aria-current", "true");
      b.onclick = () => showVersion(m.versionId);
      const model = v?.model ? state.me?.models.find((x) => x.id === v.model)?.label ?? v.model : "";
      const meta = v ? [`v${v.n}`, v.blocks ? `${v.blocks.toLocaleString()} blocks` : "", v.tier ? v.tier[0].toUpperCase() + v.tier.slice(1) : "", model].filter(Boolean).join(", ") : "";
      d.append(el("div", { className: "row" }, el("small", { textContent: meta }), b));
    }
    return d;
  }));
  $("log").scrollTop = $("log").scrollHeight;
}

// The six most-used blocks in this version (small builds list every block; huge ones send merged boxes).
function materials(d) {
  if (!d.blocks) return [];
  const n = new Map();
  for (let i = 3; i < d.blocks.length; i += 5) n.set(d.blocks[i], (n.get(d.blocks[i]) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([pi, c]) => [d.palette[pi]?.label ?? "?", c]);
}

async function showVersion(id) {
  if (!id) return;
  const d = await api("GET", `/api/versions/${id}`);
  state.version = d;
  $("versions").replaceChildren(...state.versions.map((v) => {
    const b = el("button", { type: "button", textContent: `v${v.n}`, title: v.note || "First design" });
    if (v.id === id) b.setAttribute("aria-current", "true");
    b.onclick = () => showVersion(v.id);
    return b;
  }));
  $("emptyView").hidden = true; $("info").hidden = false; $("cutBox").hidden = false; $("viewSeg").hidden = false; $("dragHint").hidden = false;
  $("vName").textContent = d.name || `Version ${d.n}`;
  $("size").textContent = `${d.stats.width} × ${d.stats.depth}, ${d.stats.height} tall`;
  $("blocks").textContent = `${d.stats.blocks.toLocaleString()}, ${d.tier}`;
  const mats = materials(d);
  $("matsTitle").hidden = !mats.length;
  $("mats").replaceChildren(...mats.map(([name, c]) => el("li", {}, el("span", { textContent: name }), el("span", { textContent: c.toLocaleString() }))));
  $("dlSchem").href = `/api/versions/${id}/download.schem`;
  $("dlNbt").href = `/api/versions/${id}/download.nbt`;
  $("sendPlot").hidden = !state.me.mcName;
  viewer.show(d);
  setView(false);
  renderLog();
}

// Outside / Cutaway: shortcuts for the cutaway slider (whole build, or cut three layers above the lowest).
function setView(cut) {
  const s = $("cut");
  const lo = Number(s.min), hi = Number(s.max);
  s.value = String(cut ? Math.min(hi, lo + 3) : hi);
  s.dispatchEvent(new Event("input"));
  $("viewOut").setAttribute("aria-pressed", String(!cut));
  $("viewCut").setAttribute("aria-pressed", String(cut));
}
$("viewOut").onclick = () => setView(false);
$("viewCut").onclick = () => setView(true);
$("cut").addEventListener("input", () => {
  const whole = Number($("cut").value) >= Number($("cut").max);
  $("viewOut").setAttribute("aria-pressed", String(whole));
  $("viewCut").setAttribute("aria-pressed", String(!whole));
});

$("sendPlot").onclick = async () => {
  if (!state.version) return;
  try { toast((await api("POST", `/api/versions/${state.version.id}/send`, {})).message); } catch (e) { toast(e.message); }
};

// ---- Designing ------------------------------------------------------------------------------------------------
// Prices are the model and tier's credits (from /api/me), times the project's size multiplier (src/pricing.ts).
const sizeMultiplier = (r) => (r <= 15 ? 1 : r <= 32 ? 2 : 4);
const multiplier = () => (state.project ? sizeMultiplier((state.project.width - 1) / 2) : 1);
const priceOf = (model, tier) => state.me.prices[model][tier] * multiplier();

// One radio per model; their prices and which ones the balance covers are kept current by updateSend.
function renderModels() {
  const box = $("models");
  if (box.querySelector("input")) return;
  box.append(...state.me.models.map(({ id, label }) => {
    const input = el("input", { type: "radio", name: "model", value: id, checked: id === state.model });
    input.addEventListener("change", () => { state.model = id; updateSend(); });
    const buy = el("button", { type: "button", className: "buy", textContent: "Buy credits", hidden: true });
    buy.onclick = () => openStore();
    return el("label", {}, input, el("b", { textContent: label }), el("span", { className: "price" }), buy);
  }));
}

// Every price on the form follows the chosen model, tier and project size; the send button shows the total.
function updateSend() {
  if (!state.me) return;
  const tier = new FormData($("compose")).get("tier");
  const fits = (id) => priceOf(id, tier) <= state.me.credits;
  // A choice the balance no longer covers falls back to the default model if that one fits.
  if (!fits(state.model) && fits(state.me.defaultModel)) state.model = state.me.defaultModel;
  for (const input of $("models").querySelectorAll("input")) {
    const label = input.closest("label");
    input.checked = input.value === state.model;
    input.disabled = !fits(input.value);
    label.querySelector(".price").textContent = credits(priceOf(input.value, tier));
    label.querySelector(".buy").hidden = !input.disabled;
  }
  $("pFast").textContent = credits(priceOf(state.model, "fast"));
  $("pDetailed").textContent = credits(priceOf(state.model, "detailed"));
  $("pMaster").textContent = credits(priceOf(state.model, "masterpiece"));
  const total = credits(priceOf(state.model, tier));
  $("send").textContent = state.project ? `Send for ${total}` : `Design it for ${total}`;
}
for (const r of document.querySelectorAll('input[name="tier"]')) r.addEventListener("change", updateSend);

$("compose").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("text").value.trim();
  if (!text || state.busy) return;
  const tier = new FormData($("compose")).get("tier");
  state.busy = true; $("send").disabled = true;
  $("log").append(el("div", { className: "msg user", textContent: text }));
  const started = Date.now();
  const waiting = el("div", { className: "msg architect pending" });
  const tick = () => { waiting.textContent = `Designing${tier !== "fast" ? ` (${tier})` : ""}… ${Math.round((Date.now() - started) / 1000)} s. Fast designs take about 20 seconds, detailed ones about a minute.`; };
  tick();
  const timer = setInterval(tick, 1000);
  $("log").append(waiting);
  $("log").scrollTop = $("log").scrollHeight;
  try {
    const r = state.project
      ? await api("POST", `/api/projects/${state.project.id}/messages`, { text, tier, model: state.model })
      : await api("POST", "/api/projects", { prompt: text, tier, model: state.model });
    $("text").value = "";
    await loadMe();
    await loadProjects();
    await openProject(r.projectId, r.versionId);
  } catch (err) {
    waiting.classList.remove("pending");
    waiting.textContent = err.message;
    if (/credits/.test(err.message)) openStore();
  } finally {
    clearInterval(timer);
    state.busy = false; $("send").disabled = false;
  }
};
$("text").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("compose").requestSubmit(); });

// ---- Start ----------------------------------------------------------------------------------------------------
(async () => {
  await loadMe();
  await loadProjects();
  const q = new URLSearchParams(location.search);
  if (q.get("paid")) { toast("Payment received. Your credits arrive in a few seconds."); setTimeout(loadMe, 4000); }
  if (q.get("store")) openStore();
  const fromHash = location.hash.match(/^#p(\d+)$/);
  let pending = null;
  try { pending = sessionStorage.getItem("architect-prompt"); sessionStorage.removeItem("architect-prompt"); } catch {}
  if (fromHash) await openProject(Number(fromHash[1])).catch(() => newProject());
  else if (pending || !state.projects.length) { newProject(); if (pending) $("text").value = pending; }
  else await openProject(state.projects[0].id);
})();
