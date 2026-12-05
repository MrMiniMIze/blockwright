// The examples page: pick a build on the left, look at it in 3D on the right, download it.
import { createViewer } from "/viewer.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const viewer = createViewer($("stage"), { slider: $("cut"), label: $("cutLabel") });
let list = [];

async function get(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error("That example couldn't load. Refresh to try again.");
  return r.json();
}

function materials(d) {
  if (!d.blocks) return [];
  const n = new Map();
  for (let i = 3; i < d.blocks.length; i += 5) n.set(d.blocks[i], (n.get(d.blocks[i]) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([pi, c]) => [d.palette[pi]?.label ?? "?", c]);
}

async function show(slug) {
  for (const a of $("exList").querySelectorAll("a")) a.toggleAttribute("aria-current", a.dataset.slug === slug);
  try {
    const d = await get(`/api/examples/${encodeURIComponent(slug)}`);
    $("vName").textContent = d.name;
    $("vPrompt").textContent = `Prompt: “${d.prompt}”`;
    $("vBrief").textContent = d.brief;
    $("vDetails").replaceChildren(...d.details.map((t) => el("li", { textContent: t })));
    $("size").textContent = `${d.stats.width} × ${d.stats.depth}, ${d.stats.height} tall`;
    $("blocks").textContent = d.stats.blocks.toLocaleString();
    $("mats").replaceChildren(...materials(d).map(([name, c]) => el("li", {}, el("span", { textContent: name }), el("span", { textContent: c.toLocaleString() }))));
    $("dlSchem").href = `/examples/${slug}.schem`;
    $("dlNbt").href = `/examples/${slug}.nbt`;
    document.title = `${d.name} | Blockwright examples`;
    viewer.show(d);
    setView(false);
  } catch (e) {
    $("vName").textContent = e.message;
  }
}

// Outside / Cutaway: shortcuts for the slider (whole build, or cut three layers above the lowest).
function setView(cut) {
  const s = $("cut");
  s.value = String(cut ? Math.min(Number(s.max), Number(s.min) + 3) : s.max);
  s.dispatchEvent(new Event("input"));
}
$("viewOut").onclick = () => setView(false);
$("viewCut").onclick = () => setView(true);
$("cut").addEventListener("input", () => {
  const whole = Number($("cut").value) >= Number($("cut").max);
  $("viewOut").setAttribute("aria-pressed", String(whole));
  $("viewCut").setAttribute("aria-pressed", String(!whole));
});

function pick(slug, push = true) {
  if (push) history.pushState(null, "", `/examples?b=${encodeURIComponent(slug)}`);
  show(slug);
}
window.addEventListener("popstate", () => pick(new URLSearchParams(location.search).get("b") ?? list[0]?.slug, false));

(async () => {
  try { list = await get("/api/examples"); } catch (e) { $("vName").textContent = e.message; return; }
  $("exList").replaceChildren(...list.map((x) => {
    const a = el("a", { href: `/examples?b=${x.slug}` },
      el("img", { src: `/img/${x.slug === "house-v1" ? "house" : x.slug === "house-v2" ? "library" : x.slug}.png`, alt: "", width: 56, height: 56, loading: "lazy" }),
      el("span", {}, el("b", { textContent: x.name }), el("small", { textContent: `“${x.prompt}”` })));
    a.dataset.slug = x.slug;
    a.onclick = (ev) => { ev.preventDefault(); pick(x.slug); };
    return el("li", {}, a);
  }));
  const want = new URLSearchParams(location.search).get("b");
  show(list.some((x) => x.slug === want) ? want : list[0].slug);
})();
