// Boot: Mini App (Telegram's init data as the header; no local state — Telegram's in-app storage is unreliable) or
// PWA (the signed link from `#l=`, stashed in localStorage because a home-screen app's storage is separate from
// Safari's). `?s=<id>` opens straight into that session; otherwise Lists. Nothing renders without auth. Inside Telegram on a phone
// the app is full screen, shows the pinned line as a strip that leads back to the chat, and offers the Home Screen shortcut once.
import { $, toast, setTheme } from "./ui.js";
import { api, apiUrl, call, Gone } from "./api.js";
import { renderRank } from "./rank.js?v=20261127";
import { renderLists } from "./lists.js";

/** Areal (Dinamo's free Are.na face) loads from the project's public-read `fonts` bucket, on the host the API lives on.
 *  What stays out of this public repo is the font file and the project host. Until it loads the system stack stands in. */
async function loadAreal(host) {
  try {
    if (!("FontFace" in window)) return;
    const f = new FontFace("ABC Areal", `url(https://${host}/storage/v1/object/public/fonts/areal.woff2) format("woff2")`, { weight: "400 700", display: "swap" });
    document.fonts.add(f);
    await f.load();
  } catch { /* the system stack stays */ }
}

const STASH = "tori-link";
const DIR = "/ce40a07247fbae/";
const tg = (window.Telegram && window.Telegram.WebApp) || null;
const mini = Boolean(tg && tg.initData);

/** Launch params from the query (`?s=&a=`, the bucket card's button) and the fragment (`#l=`, the app link).
 *  Telegram's own `#tgWebAppData=…&tgWebAppVersion=…` lives in the fragment too; it is parsed past and ignored. */
export function launchParams(search, hash) {
  const out = {};
  for (const raw of [String(hash || "").replace(/^#/, ""), String(search || "").replace(/^\?/, "")]) {
    for (const part of raw.split("&")) {
      const i = part.indexOf("=");
      if (i < 0) continue;
      try { out[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1)); } catch { /* a malformed pair is skipped */ }
    }
  }
  return out;
}

export const app = {
  state: { screen: "lists", home: null, session: null, last: null, highlight: null, listTab: null, kind: null, q: "", city: null, launched: null },
  mini, show, loadHome, open, start, fail, needLink,
  /** Leaves the Mini App for the chat. */
  close() { try { tg.close(); } catch { /* not inside Telegram */ } },
};

function fail(msg) { $("state").textContent = msg; $("state").hidden = false; $("screen").hidden = true; $("tabs").hidden = true; if (offer) offer.hidden = true; }
function needLink() {
  fail(mini ? "Open me from Tori's button again — this view has expired." : 'This link has expired or is incomplete. Send Tori "app" for a fresh one.');
}
function show(screen) {
  app.state.screen = screen;
  for (const b of $("tabs").querySelectorAll("button")) b.setAttribute("aria-selected", b.dataset.screen === screen ? "true" : "false");
  $("state").hidden = true; $("screen").hidden = false; $("tabs").hidden = false;
  if (offer) offer.hidden = screen !== "lists";
  if (screen === "lists") renderLists(app); else renderRank(app);
}
let homeAt = 0;   // when the home last started loading: a resumed app refreshes it once it is a minute old (stamped at the start, so a double event loads it once)
async function loadHome(city) {
  homeAt = Date.now();
  try { app.state.home = await call("GET", { view: "home", city: city ?? app.state.city }); return app.state.home; }
  catch (e) { if (e instanceof Gone) needLink(); else toast("Couldn't reach Tori. Check your connection."); return null; }
}
/** A session's current View: a `?s=` launch, a reload, or where a 409 says it really is. */
async function open(id) {
  try { app.state.session = await call("GET", { session: id }); app.state.last = null; show("rank"); }
  catch (e) { if (e instanceof Gone) needLink(); else toast("Couldn't reach Tori. Check your connection."); }
}
/** Start a rating: `{ query, domain }` from the add box, `{ domain, item, year, city }` from a list. */
async function start(body) {
  try { app.state.session = await call("POST", { op: "start" }, body); app.state.last = null; show("rank"); }
  catch (e) { if (e instanceof Gone) needLink(); else toast("Couldn't start that rating. Try again."); }
}

/** The Mini App frame takes the paper colour so the deck sits on one surface (hex colours need Bot API 6.9). */
function paintFrame() {
  try {
    if (!tg.isVersionAtLeast("6.9")) return;
    const paper = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim() || "#F4F1EA";
    tg.setHeaderColor(paper); tg.setBackgroundColor(paper);
  } catch { /* an older client */ }
}

/** Full screen and the Home Screen shortcut are for a phone on a client that has them: a desktop window would fill the monitor. */
function phone() {
  try { return mini && tg.isVersionAtLeast("8.0") && (tg.platform === "ios" || tg.platform === "android"); } catch { return false; }
}

/** The status strip: the pinned line as one button that leads back to the chat. A 200 with a line draws it; anything else (404, a null
 *  line, a failure) draws nothing and never reads as a dead credential. `stripAt` is when it last asked. */
let strip = null, stripAt = 0;
async function refreshStrip() {
  stripAt = Date.now();
  let line = null;
  try { const r = await call("GET", { view: "status" }); if (r && typeof r.line === "string" && r.line) line = r.line; } catch { /* no strip */ }
  if (line == null) { if (strip) { strip.remove(); strip = null; } return; }
  if (!strip) {
    strip = document.createElement("button");
    strip.type = "button"; strip.className = "strip";
    strip.append(document.createElement("span"), document.createElement("i"));
    strip.lastChild.className = "chev";
    strip.addEventListener("click", () => app.close());
    document.querySelector(".top").after(strip);
  }
  strip.firstChild.textContent = line;
  strip.setAttribute("aria-label", `Back to chat. ${line}`);
}

/** The Home Screen offer: once, on Lists, when the client can add the shortcut and has not. CloudStorage holds the answer, so a failed
 *  read means no offer (iOS reports `unknown` for an icon it cannot see, and the stored answer is all that stops a nag). */
const OFFER_KEY = "home_offer";
let offer = null;
async function offerHomeScreen() {
  try {
    if (!phone()) return;
    const [err, answered] = await new Promise((r) => tg.CloudStorage.getItem(OFFER_KEY, (...a) => r(a)));
    if (err || answered) return;
    const status = await new Promise((r) => tg.checkHomeScreenStatus(r));
    if (status !== "missed" && status !== "unknown") return;
    offer = document.createElement("section");
    offer.className = "sheet offer"; offer.setAttribute("aria-labelledby", "offer-text");
    offer.hidden = $("screen").hidden || app.state.screen !== "lists";   // the check can finish before the first screen: the next show("lists") reveals it
    offer.innerHTML = `<p id="offer-text">Add Tori to your Home Screen. It opens like an app.</p>
      <div class="row"><button type="button" class="pill fill" data-offer="add">Add to Home Screen</button><button type="button" class="pill" data-offer="no">Not now</button></div>`;
    // `focus`: a tap always moves focus to the selected tab (WebKit does not focus a button on click, so the card's removal would drop it on <body>);
    // the event path moves it only when the card held it
    const answer = (focus) => {
      if (!offer) return;
      const held = offer.contains(document.activeElement);
      offer.remove(); offer = null;
      tg.CloudStorage.setItem(OFFER_KEY, "1", () => {});
      if (focus || held) $("tabs").querySelector('[aria-selected="true"]').focus();
    };
    offer.addEventListener("click", (e) => {
      const b = e.target.closest("[data-offer]");
      if (!b) return;
      if (b.dataset.offer === "add") { try { tg.addToHomeScreen(); } catch { /* the client cannot */ } }
      answer(true);
    });
    tg.onEvent("homeScreenAdded", () => answer(false));
    $("screen").before(offer);
  } catch { /* an older client: no offer */ }
}

/** A return to the app (the DOM's visibilitychange, Telegram's `activated`): the strip and the home each ask again when their last ask is a minute old. */
function resumed() {
  if (mini && Date.now() - stripAt >= 60_000) refreshStrip();
  if (!app.state.home || Date.now() - homeAt < 60_000) return;
  loadHome().then((h) => { if (h && (app.state.screen === "lists" || !app.state.session)) show(app.state.screen); });
}

async function boot() {
  const p = launchParams(location.search, location.hash);
  if (mini) {
    document.documentElement.classList.add("mini");   // the prompt screen's full-screen spacing is for the Mini App only
    try {
      tg.ready(); tg.expand(); if (tg.isVersionAtLeast("7.7")) tg.disableVerticalSwipes();
      // Only with this version's stylesheet (an old cached one pads for no insets, and the header would sit under Telegram's controls).
      // A `fullscreenFailed` is ignored: the app is already expanded.
      if (phone() && getComputedStyle(document.documentElement).getPropertyValue("--inset-top").trim()) tg.requestFullscreen();
    } catch { /* an older client */ }
    setTheme(tg.colorScheme);
    try { tg.onEvent("themeChanged", () => { setTheme(tg.colorScheme); paintFrame(); }); } catch { /* an older client */ }
    paintFrame();
    const base = p.a ? await apiUrl(p.a) : null;
    if (!base) return needLink();
    api.base = base; api.initData = tg.initData;
    loadAreal(base.hostname);
    refreshStrip(); offerHomeScreen();
    try { tg.onEvent("activated", resumed); } catch { /* an older client */ }   // Telegram fires it on a restore from minimized; the DOM event is not documented to
  } else {
    let raw = p.l || null;
    if (raw) { try { localStorage.setItem(STASH, raw); } catch { /* private mode: the link lives for this open only */ } }
    else { try { raw = localStorage.getItem(STASH); } catch { /* same */ } }
    const base = raw ? await apiUrl(raw) : null;
    if (!base) return needLink();
    api.base = base;
    loadAreal(base.hostname);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register(`${DIR}sw.js`).catch(() => {});
  }
  $("tabs").addEventListener("click", (e) => { const b = e.target.closest("button[data-screen]"); if (b) show(b.dataset.screen); });
  // A home-screen app resumed by iOS, or a Mini App restored after minimizing, would otherwise show the ladders it opened with.
  // Reload them on return; redraw the queue or Lists with them, never an open deck.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resumed(); });
  if (p.s && /^[0-9a-f-]{36}$/i.test(p.s)) { app.state.launched = p.s; await open(p.s); if (app.state.session && !app.state.home) loadHome(); }
  else if (await loadHome()) show("lists");
  // a first load that failed without a 404 (a blip, a 5xx) only toasted: never leave "Opening…" up (a PWA has no reload)
  if ($("screen").hidden && $("state").textContent === "Opening…") fail("Couldn't reach Tori. Check your connection, then open me again.");
}
boot();
