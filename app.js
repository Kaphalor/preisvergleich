"use strict";

const $ = (id) => document.getElementById(id);
const eur = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
let angebote = [];

function vorVielZeit(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  if (min < 1440) return `vor ${Math.round(min / 60)} Std.`;
  return `vor ${Math.round(min / 1440)} Tg.`;
}

const gesamt = (a) => a.preis + (a.versand ?? 0);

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
  const minGesamt = treffer.length ? Math.min(...treffer.map(gesamt)) : null;

  for (const a of treffer.slice(0, 300)) {
    const tr = document.createElement("tr");
    if (gesamt(a) === minGesamt) tr.className = "best";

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
      zelle(a.shop),
      zelle(eur.format(a.preis), "num"),
      zelle(a.versand == null ? "?" : a.versand === 0 ? "kostenlos" : eur.format(a.versand), "num"),
      zelle(eur.format(gesamt(a)), "num"),
      zelle(vorVielZeit(a.stand))
    );
    tbody.append(tr);
  }

  $("liste").hidden = treffer.length === 0;
  $("hinweis").textContent = treffer.length
    ? `${treffer.length} Angebote${treffer.length > 300 ? " (erste 300 angezeigt)" : ""}`
    : "Keine Treffer. Es lassen sich nur Artikel finden, die in config/suchbegriffe.json beobachtet werden.";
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
  render();
}

$("suche").addEventListener("submit", (e) => e.preventDefault());
["input", "change"].forEach((ev) => $("suche").addEventListener(ev, render));
init();
