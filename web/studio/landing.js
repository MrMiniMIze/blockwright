// The landing page: the hero's version and cutaway toggles, the prompt box, and sign up / log in.
const $ = (id) => document.getElementById(id);

// ---- Hero preview: two versions of one conversation, each seen whole or cut away ----------------------------
const HERO = {
  1: { out: "/img/house.png", cut: "/img/house-cut.png", blocks: "3,436 blocks", alt: "A two-storey family house with a stone ground floor, dark timber upper storey, red roofs and a front porch" },
  2: { out: "/img/library.png", cut: "/img/library-cut.png", blocks: "3,147 blocks", alt: "A brick library with a slate roof, a glowing copper cupola and a columned portico" },
};
const hero = { ver: 2, cut: false };
function drawHero() {
  const v = HERO[hero.ver];
  $("heroImg").src = hero.cut ? v.cut : v.out;
  $("heroImg").alt = hero.cut ? `${v.alt}, cut away to show the furnished ground floor` : v.alt;
  $("heroCount").textContent = v.blocks;
  $("heroOut").setAttribute("aria-pressed", String(!hero.cut));
  $("heroCut").setAttribute("aria-pressed", String(hero.cut));
  $("heroV1").setAttribute("aria-pressed", String(hero.ver === 1));
  $("heroV2").setAttribute("aria-pressed", String(hero.ver === 2));
}
$("heroOut").onclick = () => { hero.cut = false; drawHero(); };
$("heroCut").onclick = () => { hero.cut = true; drawHero(); };
$("heroV1").onclick = () => { hero.ver = 1; drawHero(); };
$("heroV2").onclick = () => { hero.ver = 2; drawHero(); };
for (const v of Object.values(HERO)) for (const src of [v.out, v.cut]) new Image().src = src; // no flash on toggle

// ---- Account --------------------------------------------------------------------------------------------------
let loggedIn = false;
fetch("/api/me").then((r) => {
  if (!r.ok) return;
  loggedIn = true;
  $("topLogin").hidden = true;
  Object.assign($("topStart"), { textContent: "Open studio", href: "/app" });
  for (const a of document.querySelectorAll(".pack .btn")) a.href = "/app?store=1";
}).catch(() => {});

let mode = "signup";
const setMode = (m) => {
  mode = m;
  $("tabSignup").setAttribute("aria-selected", String(m === "signup"));
  $("tabLogin").setAttribute("aria-selected", String(m === "login"));
  $("authSubmit").textContent = m === "signup" ? "Create account" : "Log in";
  $("password").autocomplete = m === "signup" ? "new-password" : "current-password";
  $("authError").textContent = "";
};
$("tabSignup").onclick = () => setMode("signup");
$("tabLogin").onclick = () => setMode("login");
$("topLogin").addEventListener("click", () => setMode("login"));
$("topStart").addEventListener("click", () => { if (!loggedIn) setMode("signup"); });

const goToForm = () => {
  $("start").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  $("email").focus({ preventScroll: true });
};

// The prompt rides along into the studio, which picks it up after sign up or log in.
$("heroForm").onsubmit = (e) => {
  e.preventDefault();
  const p = $("heroPrompt").value.trim();
  try { if (p) sessionStorage.setItem("architect-prompt", p); } catch {}
  if (loggedIn) location.href = "/app";
  else goToForm();
};

$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  $("authSubmit").disabled = true;
  $("authError").textContent = "";
  try {
    const r = await fetch(`/api/${mode}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: $("email").value, password: $("password").value }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "That didn't work. Try again.");
    location.href = "/app";
  } catch (err) {
    $("authError").textContent = err.message;
  } finally {
    $("authSubmit").disabled = false;
  }
};
