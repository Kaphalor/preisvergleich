"use strict";

const $ = (id) => document.getElementById(id);
const eur = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const datum = (t) => new Date(t).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
const NS = "http://www.w3.org/2000/svg";
const FARBEN = ["#4fd1c5", "#f5a524", "#a78bfa", "#f472b6", "#60a5fa", "#a3e635"];
const MAX_GERAETE = 200;

let angebote = [];
let gruppen = [];
let weitereLinks = [];
let verlauf = {};
const abgewaehlt = new Set(); // Shops, die im Filter abgewählt sind
let detailPerKlick = false; // true, wenn die Detailansicht per Klick (pushState) geöffnet wurde
let ansicht = localStorage.getItem("ansicht") === "watchlist" ? "watchlist" : "liste";

// ---------- Hilfen ----------

function vorVielZeit(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  if (min < 1440) return `vor ${Math.round(min / 60)} Std.`;
  return `vor ${Math.round(min / 1440)} Tg.`;
}

const gesamt = (a) => a.preis + (a.versand ?? 0);
const lieferbar = (a) => a.verfuegbar !== false;
const sichereUrl = (u) => (/^https?:\/\//i.test(u ?? "") ? u : "#");

function el(tag, attrs = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") e.textContent = v;
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kinder.filter((k) => k != null));
  return e;
}

function svg(tag, attrs = {}) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function shopLink(a, kind) {
  return el("a", { href: sichereUrl(a.url), target: "_blank", rel: "noopener noreferrer" }, kind ?? a.shop);
}

// Produktbild oder neutrales Platzhalter-Symbol. Nur https-Bilder, Fehler fallen auf das Symbol zurück.
function bildBox(gruppe, extraClass = "") {
  const box = el("div", { class: `bild ${extraClass}`.trim() });
  const platzhalter = () => {
    const s = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
    s.append(svg("rect", { x: 3, y: 4, width: 18, height: 14, rx: 2 }), svg("path", { d: "M3 15l5-5 4 4 3-3 6 6" }));
    box.replaceChildren(s);
  };
  if (gruppe.bild && /^https:\/\//i.test(gruppe.bild)) {
    const img = el("img", { src: gruppe.bild, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
    img.addEventListener("error", platzhalter, { once: true });
    box.append(img);
  } else platzhalter();
  return box;
}

// ---------- Daten aufbereiten ----------

// Anzeigename einer Gruppe: kürzester Titel einer Watchlist-Seite, sonst der Suchbegriff.
function gruppenName(liste, key) {
  const seiten = liste.filter((a) => a.id.startsWith("seite:")).map((a) => a.titel.replace(/\s*\(ab-Preis[^)]*\)/i, "").trim());
  if (seiten.length) return seiten.sort((a, b) => a.length - b.length)[0];
  return key;
}

function reiheVon(a) {
  const r = verlauf[a.id];
  return r?.length ? r : [{ t: a.stand, preis: a.preis }];
}

function baueGruppen() {
  const map = new Map();
  for (const a of angebote) {
    const key = a.suchbegriff || a.titel;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(a);
  }
  gruppen = [...map].map(([key, liste]) => {
    liste.sort((a, b) => (lieferbar(b) - lieferbar(a)) || gesamt(a) - gesamt(b));
    const bildQuelle = liste.find((a) => a.bild && /^https:\/\//i.test(a.bild));
    const letzteAenderung = Math.max(...liste.map((a) => new Date(reiheVon(a).at(-1).t).getTime()));
    return {
      key,
      name: gruppenName(liste, key),
      angebote: liste,
      bild: bildQuelle?.bild ?? null,
      hatVerlauf: liste.some((a) => (verlauf[a.id]?.length ?? 0) > 1),
      letzteAenderung,
      suchtext: [key, ...liste.map((a) => a.titel)].join(" ").toLowerCase(),
    };
  });
}

// Kennzahlen einer Gruppe für eine (gefilterte) Angebotsliste.
function kennzahlen(liste) {
  const lief = liste.filter(lieferbar);
  const best = (lief.length ? lief : liste).reduce((m, a) => (gesamt(a) < gesamt(m) ? a : m), liste[0]);
  const teuerste = lief.length > 1 ? lief.reduce((m, a) => (gesamt(a) > gesamt(m) ? a : m)) : null;
  return { best, bestLieferbar: lieferbar(best), teuerste, ersparnis: teuerste ? gesamt(teuerste) - gesamt(best) : 0 };
}

// ---------- Filter ----------

function filterZustand() {
  const slider = $("maxpreis");
  return {
    woerter: $("q").value.trim().toLowerCase().split(/\s+/).filter(Boolean),
    nurLieferbar: $("lieferbar").checked,
    mitVerlauf: $("mitverlauf").checked,
    maxPreis: Number(slider.value) >= Number(slider.max) ? Infinity : Number(slider.value),
    sort: $("sort").value,
  };
}

function gefilterteGruppen() {
  const f = filterZustand();
  const ergebnis = [];
  for (const g of gruppen) {
    if (!f.woerter.every((w) => g.suchtext.includes(w))) continue;
    if (f.mitVerlauf && !g.hatVerlauf) continue;
    const liste = g.angebote.filter((a) => !abgewaehlt.has(a.shop) && (!f.nurLieferbar || lieferbar(a)));
    if (!liste.length) continue;
    const k = kennzahlen(liste);
    if (gesamt(k.best) > f.maxPreis) continue;
    ergebnis.push({ ...g, sichtbar: liste, ...k });
  }
  const nachPreis = (a, b) => (b.bestLieferbar - a.bestLieferbar) || gesamt(a.best) - gesamt(b.best);
  ergebnis.sort(
    f.sort === "ersparnis" ? (a, b) => b.ersparnis - a.ersparnis || nachPreis(a, b) :
    f.sort === "name" ? (a, b) => a.name.localeCompare(b.name, "de") :
    f.sort === "neu" ? (a, b) => b.letzteAenderung - a.letzteAenderung :
    nachPreis);
  return ergebnis;
}

// ---------- Listenansicht ----------

function preisKachel(a, istBest) {
  const k = el("a", {
    class: `kachel${istBest ? " best" : ""}${lieferbar(a) ? "" : " aus"}`,
    href: sichereUrl(a.url), target: "_blank", rel: "noopener noreferrer",
    title: `${a.titel}\nStand: ${vorVielZeit(a.stand)}`,
  });
  const versand = a.versand == null ? "" : a.versand === 0 ? " · versandfrei" : ` · + ${eur.format(a.versand)} Versand`;
  k.append(el("span", { text: a.shop + (lieferbar(a) ? "" : " · nicht lieferbar") + versand }), el("b", { text: eur.format(a.preis) }));
  return k;
}

function renderListe(liste) {
  const tpl = $("t-geraet");
  const frag = document.createDocumentFragment();
  for (const g of liste) {
    const knoten = tpl.content.firstElementChild.cloneNode(true);
    const oeffnen = () => zeigeDetail(g.key);
    const bildPlatz = knoten.querySelector(".geraet-bild");
    bildPlatz.replaceWith(Object.assign(bildBox(g, "geraet-bild"), { onclick: oeffnen }));
    const name = knoten.querySelector(".geraet-name");
    name.textContent = g.name;
    name.addEventListener("click", oeffnen);
    const kacheln = knoten.querySelector(".kacheln");
    for (const a of g.sichtbar.slice(0, 4)) kacheln.append(preisKachel(a, a === g.best && g.bestLieferbar));
    if (g.sichtbar.length > 4) kacheln.append(el("span", { class: "mehr", text: `+ ${g.sichtbar.length - 4} weitere` }));
    const best = knoten.querySelector(".geraet-best");
    if (!g.bestLieferbar) best.classList.add("aus");
    best.querySelector("b").textContent = eur.format(gesamt(g.best));
    best.querySelector("small").textContent = g.bestLieferbar
      ? (g.ersparnis > 0 ? `${eur.format(g.ersparnis)} unter ${g.teuerste.shop}` : g.best.shop)
      : "nicht lieferbar";
    frag.append(knoten);
  }
  $("liste").replaceChildren(frag);
}

// ---------- Watchlist (gruppierte Tabelle) ----------

function miniVerlauf(a) {
  const reihe = verlauf[a.id];
  const wrap = el("span", { class: "verlauf" });
  const b = 80, h = 18;
  const s = svg("svg", { viewBox: `0 0 ${b} ${h}`, width: b, height: h, "aria-hidden": "true" });
  if (reihe?.length > 1) {
    const preise = reihe.map((p) => p.preis);
    const min = Math.min(...preise), max = Math.max(...preise);
    const t0 = new Date(reihe[0].t).getTime();
    const dt = Math.max(Date.now() - t0, 1);
    const y = (p) => (max === min ? h / 2 : h - 2 - ((p - min) / (max - min)) * (h - 4));
    let d = "";
    reihe.forEach((p, i) => {
      const x = ((new Date(p.t).getTime() - t0) / dt) * b;
      d += i === 0 ? `M${x.toFixed(1)},${y(p.preis).toFixed(1)}` : `H${x.toFixed(1)}V${y(p.preis).toFixed(1)}`;
    });
    s.append(svg("path", { d: d + `H${b}` }));
    wrap.title = reihe.map((p) => `${new Date(p.t).toLocaleDateString("de-DE")}: ${eur.format(p.preis)}`).join("\n");
    wrap.append(s, el("span", { text: `Tiefst ${eur.format(min)}` }));
  } else {
    s.append(svg("path", { d: `M0,${h / 2}H${b}`, class: "flach" }));
    wrap.title = "Noch keine Preisänderung erfasst";
    wrap.append(s);
  }
  return wrap;
}

function renderWatchlist(liste) {
  const tbody = document.querySelector("#watchlist tbody");
  const frag = document.createDocumentFragment();
  for (const g of liste) {
    const kopf = el("div", { class: "gruppe-kopf" }, bildBox(g));
    const btn = el("button", { type: "button", text: g.name });
    btn.addEventListener("click", () => zeigeDetail(g.key));
    kopf.append(btn, el("b", { text: g.bestLieferbar ? eur.format(gesamt(g.best)) : "nicht lieferbar" }));
    frag.append(el("tr", { class: "gruppe" }, el("td", { colspan: 6 }, kopf)));
    for (const a of g.sichtbar) {
      const istBest = a === g.best && g.bestLieferbar;
      const diff = gesamt(a) - gesamt(g.best);
      frag.append(el("tr", { class: istBest ? "best" : null },
        el("td", { class: "shop" }, shopLink(a)),
        el("td", { class: "num preis", text: eur.format(gesamt(a)), title: a.versand ? `${eur.format(a.preis)} + ${eur.format(a.versand)} Versand` : null }),
        el("td", { class: "num leise", text: istBest || diff === 0 ? "–" : (diff > 0 ? "+" : "−") + eur.format(Math.abs(diff)) }),
        el("td", { class: a.verfuegbar === false ? "status-aus" : "leise", text: a.verfuegbar === false ? "nicht lieferbar" : a.verfuegbar ? "lieferbar" : "unbekannt" }),
        el("td", {}, miniVerlauf(a)),
        el("td", { class: "leise", text: vorVielZeit(a.stand) })));
    }
  }
  tbody.replaceChildren(frag);
}

// ---------- Detailansicht ----------

function diagramm(g) {
  const W = Math.max(320, Math.min(900, $("inhalt").clientWidth - 46)), H = W < 500 ? 200 : 220, L = 64, R = 12, T = 10, U = 28;
  const reihen = g.angebote.map((a, i) => ({ a, farbe: FARBEN[i % FARBEN.length], punkte: reiheVon(a) }));
  const alle = reihen.flatMap((r) => r.punkte);
  const t0 = Math.min(...alle.map((p) => new Date(p.t).getTime()));
  const t1 = Date.now();
  let min = Math.min(...alle.map((p) => p.preis)), max = Math.max(...alle.map((p) => p.preis));
  const pad = max === min ? Math.max(1, max * 0.02) : (max - min) * 0.1;
  min -= pad; max += pad;
  const x = (t) => L + ((new Date(t).getTime() - t0) / Math.max(t1 - t0, 1)) * (W - L - R);
  const y = (p) => T + (1 - (p - min) / (max - min)) * (H - T - U);

  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
  s.setAttribute("aria-label", `Preisverlauf ${g.name} seit ${datum(t0)}`);
  for (let i = 0; i <= 3; i++) {
    const p = min + ((max - min) * i) / 3;
    s.append(svg("line", { class: "gitter", x1: L, x2: W - R, y1: y(p), y2: y(p) }));
    const txt = svg("text", { x: L - 8, y: y(p) + 4, "text-anchor": "end" });
    txt.textContent = eur.format(p);
    s.append(txt);
  }
  const links = svg("text", { x: L, y: H - 8 }); links.textContent = datum(t0);
  const rechts = svg("text", { x: W - R, y: H - 8, "text-anchor": "end" }); rechts.textContent = "heute";
  s.append(links, rechts);
  for (const r of reihen) {
    let d = "";
    r.punkte.forEach((p, i) => {
      d += i === 0 ? `M${x(p.t).toFixed(1)},${y(p.preis).toFixed(1)}` : `H${x(p.t).toFixed(1)}V${y(p.preis).toFixed(1)}`;
    });
    const pfad = svg("path", { class: "linie", d: d + `H${W - R}`, stroke: r.farbe });
    if (!lieferbar(r.a)) pfad.setAttribute("stroke-dasharray", "5 4");
    s.append(pfad);
  }
  const legende = el("div", { class: "legende" });
  for (const r of reihen) {
    const i = el("i"); i.style.background = r.farbe;
    legende.append(el("span", {}, i, r.a.shop + (lieferbar(r.a) ? "" : " (nicht lieferbar)")));
  }
  return el("section", { class: "karte diagramm" }, el("h3", { text: "Preisverlauf" }), s, legende);
}

function zeigeDetail(key, ausHash = false) {
  const g = gruppen.find((x) => x.key === key);
  if (!g) { schliesseDetail(true); return; }
  document.querySelector(".rumpf").classList.add("im-detail"); // vor dem Diagramm, damit die Breite stimmt
  if (!ausHash) { history.pushState(null, "", `#geraet=${encodeURIComponent(key)}`); detailPerKlick = true; }
  const k = kennzahlen(g.angebote);
  const punkte = g.angebote.flatMap((a) => reiheVon(a).map((p) => ({ ...p, shop: a.shop })));
  const tief = punkte.reduce((m, p) => (p.preis < m.preis ? p : m));
  const hoch = punkte.reduce((m, p) => (p.preis > m.preis ? p : m));

  const zurueck = el("button", { type: "button", class: "zurueck" }, "← Zur Übersicht");
  zurueck.addEventListener("click", zurUebersicht);

  const text = el("div", { class: "detail-text" },
    el("h2", { text: g.name }),
    el("div", { class: "detail-preis" },
      el("b", { text: eur.format(gesamt(k.best)) }),
      el("span", { class: "leise", text: k.bestLieferbar ? `bester lieferbarer Preis bei ${k.best.shop}` : `günstigster Preis bei ${k.best.shop}, derzeit nicht lieferbar` })),
    el("div", { class: "chips" },
      el("span", { text: `${g.angebote.length} ${g.angebote.length === 1 ? "Shop" : "Shops"}` }),
      el("span", { text: `Tiefst ${eur.format(tief.preis)} (${datum(tief.t)}, ${tief.shop})` }),
      el("span", { text: `Höchst ${eur.format(hoch.preis)} (${datum(hoch.t)}, ${hoch.shop})` })),
    el("div", {}, shopLink(k.best, `Zum günstigsten Angebot bei ${k.best.shop} ↗`)));

  const zeilen = g.angebote.map((a) => {
    const reihe = reiheVon(a);
    return el("tr", { class: a === k.best && k.bestLieferbar ? "best" : null },
      el("td", {}, a.shop),
      el("td", { class: a.verfuegbar === false ? "status-aus" : "leise", text: a.verfuegbar === false ? "nicht lieferbar" : a.verfuegbar ? "lieferbar" : "unbekannt" }),
      el("td", { class: "num leise", text: a.versand == null ? "?" : a.versand === 0 ? "kostenlos" : eur.format(a.versand) }),
      el("td", { class: "num leise", text: eur.format(Math.min(...reihe.map((p) => p.preis))) }),
      el("td", { class: "num preis", text: eur.format(gesamt(a)) }),
      el("td", { class: "leise", text: vorVielZeit(a.stand) }),
      el("td", { class: "num" }, shopLink(a, "Zum Shop ↗")));
  });
  const tabelle = el("section", { class: "karte tabelle-rahmen" },
    el("table", {},
      el("thead", {}, el("tr", {}, ...["Shop", "Status", "Versand", "Tiefst", "Gesamt", "Stand", ""].map((t, i) => el("th", { class: i >= 2 && i <= 4 ? "num" : null, text: t })))),
      el("tbody", {}, ...zeilen)));

  $("detail").replaceChildren(zurueck, el("section", { class: "karte detail-kopf" }, bildBox(g), text), diagramm(g), tabelle);
  $("uebersicht").hidden = true;
  $("detail").hidden = false;
  document.title = `${g.name} – Preisvergleich`;
  window.scrollTo({ top: 0 });
  zurueck.focus({ preventScroll: true });
}

// Zurück zur Übersicht: per Browser-Zurück, wenn die Detailansicht per Klick kam, sonst Hash entfernen.
function zurUebersicht() {
  if (detailPerKlick) history.back();
  else schliesseDetail(true);
}

function schliesseDetail(ersetzen = false) {
  detailPerKlick = false;
  if (ersetzen && location.hash) history.replaceState(null, "", location.pathname + location.search);
  $("detail").hidden = true;
  $("detail").replaceChildren();
  $("uebersicht").hidden = false;
  document.querySelector(".rumpf").classList.remove("im-detail");
  document.title = "Preisvergleich";
}

function nachHash() {
  const m = location.hash.match(/^#geraet=(.+)$/);
  if (m) zeigeDetail(decodeURIComponent(m[1]), true);
  else schliesseDetail();
}

// ---------- Gesamtdarstellung ----------

function render() {
  const liste = gefilterteGruppen();
  const gezeigt = liste.slice(0, MAX_GERAETE);
  const zahlAngebote = liste.reduce((n, g) => n + g.sichtbar.length, 0);

  $("liste").hidden = ansicht !== "liste";
  $("watchlist").hidden = ansicht !== "watchlist" || !gezeigt.length;
  if (ansicht === "liste") { renderListe(gezeigt); document.querySelector("#watchlist tbody").replaceChildren(); }
  else { renderWatchlist(gezeigt); $("liste").replaceChildren(); }
  document.querySelectorAll("[data-ansicht]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ansicht === ansicht)));

  $("hinweis").textContent = liste.length
    ? `${liste.length} ${liste.length === 1 ? "Gerät" : "Geräte"} · ${zahlAngebote} Angebote${liste.length > MAX_GERAETE ? ` (erste ${MAX_GERAETE} angezeigt)` : ""}`
    : "Keine Treffer. Gefunden wird nur, was in config/suchbegriffe.json oder config/produkte.json beobachtet wird.";

  // Weitere Quellen (nicht automatisch abrufbar), gefiltert nach Suchtext
  const { woerter } = filterZustand();
  const linkTreffer = weitereLinks.filter((l) => woerter.length && /^https?:\/\//i.test(l.url) &&
    woerter.every((w) => l.suchbegriff.toLowerCase().includes(w) || l.name.toLowerCase().includes(w)));
  document.querySelector("#links ul").replaceChildren(...linkTreffer.map((l) => el("li", {}, shopLink(l, l.name))));
  $("links").hidden = linkTreffer.length === 0;
}

function renderKennzahlen() {
  $("k-geraete").textContent = gruppen.length;
  $("k-angebote").textContent = angebote.length;
  $("k-shops").textContent = new Set(angebote.map((a) => a.shop)).size;
  const max = Math.max(0, ...gruppen.map((g) => kennzahlen(g.angebote).ersparnis));
  $("k-ersparnis").textContent = max > 0 ? eur.format(max) : "–";
}

function renderShopFilter() {
  const zaehler = {};
  for (const a of angebote) zaehler[a.shop] = (zaehler[a.shop] ?? 0) + 1;
  const kn = Object.keys(zaehler).sort((a, b) => zaehler[b] - zaehler[a] || a.localeCompare(b, "de")).map((shop) => {
    const cb = el("input", { type: "checkbox", checked: !abgewaehlt.has(shop) });
    cb.addEventListener("change", () => { cb.checked ? abgewaehlt.delete(shop) : abgewaehlt.add(shop); render(); });
    return el("label", {}, cb, shop, el("small", { text: zaehler[shop] }));
  });
  $("shops").replaceChildren(...kn);
}

function setzeSlider() {
  const s = $("maxpreis");
  const max = Math.max(100, ...gruppen.map((g) => gesamt(kennzahlen(g.angebote).best)));
  s.max = String(Math.ceil(max / 50) * 50);
  s.step = "10";
  s.value = s.max;
  zeigeSliderWert();
}

function zeigeSliderWert() {
  const s = $("maxpreis");
  $("maxpreis-wert").textContent = Number(s.value) >= Number(s.max) ? "alle" : `bis ${eur.format(Number(s.value))}`;
}

async function ladeJson(pfad) {
  const res = await fetch(pfad, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${pfad}: HTTP ${res.status}`);
  return res.json();
}

async function init() {
  try {
    const daten = await ladeJson("data/preise.json");
    angebote = daten.angebote.filter((a) => Number.isFinite(a.preis));
    $("stand").textContent = `Aktualisiert ${vorVielZeit(daten.aktualisiert)} (${new Date(daten.aktualisiert).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })})`;
  } catch {
    $("stand").textContent = "Daten konnten nicht geladen werden (data/preise.json). Seite über einen Webserver öffnen, nicht per file://.";
  }
  try { verlauf = await ladeJson("data/verlauf.json"); } catch { /* Verlauf ist optional */ }
  try { weitereLinks = (await ladeJson("config/links.json")).links ?? []; } catch { /* Links sind optional */ }

  baueGruppen();
  renderKennzahlen();
  renderShopFilter();
  setzeSlider();
  $("q").value = new URLSearchParams(location.search).get("q") ?? "";
  if (matchMedia("(max-width: 760px)").matches) $("filter").open = false; // auf dem Handy eingeklappt
  render();
  nachHash();
}

$("suche").addEventListener("submit", (e) => e.preventDefault());
$("q").addEventListener("input", () => { if (!$("detail").hidden) zurUebersicht(); render(); });
["sort", "lieferbar", "mitverlauf"].forEach((id) => $(id).addEventListener("change", render));
$("maxpreis").addEventListener("input", () => { zeigeSliderWert(); render(); });
document.querySelectorAll("[data-ansicht]").forEach((b) => b.addEventListener("click", () => {
  ansicht = b.dataset.ansicht;
  localStorage.setItem("ansicht", ansicht);
  render();
}));
window.addEventListener("popstate", nachHash);
init();
