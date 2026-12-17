"use strict";

const $ = (id) => document.getElementById(id);
const eur = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
let angebote = [];
let weitereLinks = [];
let verlauf = {};

function vorVielZeit(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  if (min < 1440) return `vor ${Math.round(min / 60)} Std.`;
  return `vor ${Math.round(min / 1440)} Tg.`;
}

const gesamt = (a) => a.preis + (a.versand ?? 0);

// Kleine Verlaufskurve (SVG) plus Tiefstpreis für ein Angebot. Gibt null zurück, wenn es keinen Verlauf gibt.
function verlaufZelle(id) {
  const reihe = verlauf[id];
  if (!reihe?.length) return null;
  const preise = reihe.map((p) => p.preis);
  const min = Math.min(...preise), max = Math.max(...preise);
  const wrap = document.createElement("span");
  wrap.className = "verlauf";
  wrap.title = reihe.map((p) => `${new Date(p.t).toLocaleDateString("de-DE")}: ${eur.format(p.preis)}`).join("\n");

  if (reihe.length > 1) {
    const ns = "http://www.w3.org/2000/svg";
    const b = 80, h = 20;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${b} ${h}`);
    svg.setAttribute("width", b);
    svg.setAttribute("height", h);
    svg.setAttribute("aria-hidden", "true");
    const t0 = new Date(reihe[0].t).getTime();
    const dt = Math.max(Date.now() - t0, 1);
    const y = (p) => (max === min ? h / 2 : h - 2 - ((p - min) / (max - min)) * (h - 4));
    // Stufenlinie: ein Preis gilt bis zur nächsten Änderung, der letzte bis heute.
    let d = "";
    reihe.forEach((p, i) => {
      const x = ((new Date(p.t).getTime() - t0) / dt) * b;
      d += i === 0 ? `M${x.toFixed(1)},${y(p.preis).toFixed(1)}` : `H${x.toFixed(1)}V${y(p.preis).toFixed(1)}`;
    });
    d += `H${b}`;
    const pfad = document.createElementNS(ns, "path");
    pfad.setAttribute("d", d);
    svg.append(pfad);
    wrap.append(svg);
  }
  const text = document.createElement("span");
  text.textContent = `Tiefst ${eur.format(min)}`;
  wrap.append(text);
  return wrap;
}

function render() {
  const q = $("q").value.trim().toLowerCase();
  const shop = $("shop").value;
  const sort = $("sort").value;
  const woerter = q.split(/\s+/).filter(Boolean);

  const treffer = angebote.filter((a) =>
    (!shop || a.shop === shop) &&
    woerter.every((w) => a.titel.toLowerCase().includes(w) || (a.suchbegriff ?? "").toLowerCase().includes(w))
  );

  treffer.sort((a, b) =>
    sort === "preis" ? a.preis - b.preis :
    sort === "neu" ? new Date(b.stand) - new Date(a.stand) :
    gesamt(a) - gesamt(b));

  const tbody = document.querySelector("#liste tbody");
  tbody.replaceChildren();
  // Günstigstes Angebot markieren, aber nur unter den lieferbaren (verfuegbar === false zählt nicht).
  const lieferbar = treffer.filter((a) => a.verfuegbar !== false);
  const minGesamt = lieferbar.length ? Math.min(...lieferbar.map(gesamt)) : null;

  for (const a of treffer.slice(0, 300)) {
    const tr = document.createElement("tr");
    if (a.verfuegbar !== false && gesamt(a) === minGesamt) tr.className = "best";

    const tdTitel = document.createElement("td");
    const link = document.createElement("a");
    link.textContent = a.titel;
    // Nur http(s)-Links zulassen
    link.href = /^https?:\/\//i.test(a.url) ? a.url : "#";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    tdTitel.append(link);

    const zelle = (text, cls) => {
      const td = document.createElement("td");
      td.textContent = text;
      if (cls) td.className = cls;
      return td;
    };
    tr.append(
      tdTitel,
      zelle(a.shop + (a.verfuegbar === false ? " (nicht lieferbar)" : "")),
      zelle(eur.format(a.preis), "num"),
      zelle(a.versand == null ? "?" : a.versand === 0 ? "kostenlos" : eur.format(a.versand), "num"),
      zelle(eur.format(gesamt(a)), "num"),
      zelle(vorVielZeit(a.stand))
    );
    const tdVerlauf = zelle("", "verlauf-zelle");
    const kurve = verlaufZelle(a.id);
    if (kurve) tdVerlauf.append(kurve);
    tr.append(tdVerlauf);
    tbody.append(tr);
  }

  // Weitere Quellen (nicht automatisch abrufbar), gefiltert nach Suchtext
  const ul = document.querySelector("#links ul");
  ul.replaceChildren();
  const linkTreffer = weitereLinks.filter((l) => woerter.length && woerter.every((w) => l.suchbegriff.toLowerCase().includes(w) || l.name.toLowerCase().includes(w)));
  for (const l of linkTreffer) {
    if (!/^https?:\/\//i.test(l.url)) continue;
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.textContent = l.name;
    a.href = l.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    li.append(a);
    ul.append(li);
  }
  $("links").hidden = linkTreffer.length === 0;

  $("liste").hidden = treffer.length === 0;
  $("hinweis").textContent = treffer.length
    ? `${treffer.length} Angebote${treffer.length > 300 ? " (erste 300 angezeigt)" : ""}`
    : "Keine Treffer. Es lassen sich nur Artikel finden, die in config/suchbegriffe.json oder config/produkte.json beobachtet werden.";
}

async function init() {
  try {
    const res = await fetch("data/preise.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    const daten = await res.json();
    angebote = daten.angebote;
    $("stand").textContent = `Letzte Aktualisierung: ${new Date(daten.aktualisiert).toLocaleString("de-DE")} (${vorVielZeit(daten.aktualisiert)})`;
    for (const s of [...new Set(angebote.map((a) => a.shop))].sort()) {
      $("shop").append(new Option(s, s));
    }
  } catch (e) {
    $("stand").textContent = "Daten konnten nicht geladen werden (data/preise.json). Seite über einen Webserver öffnen, nicht per file://.";
  }
  try {
    const res = await fetch("data/verlauf.json", { cache: "no-cache" });
    if (res.ok) verlauf = await res.json();
  } catch { /* Verlauf ist optional */ }
  try {
    const res = await fetch("config/links.json", { cache: "no-cache" });
    if (res.ok) weitereLinks = (await res.json()).links ?? [];
  } catch { /* Links sind optional */ }
  $("q").value = new URLSearchParams(location.search).get("q") ?? "";
  render();
}

$("suche").addEventListener("submit", (e) => e.preventDefault());
["input", "change"].forEach((ev) => $("suche").addEventListener(ev, render));
init();
