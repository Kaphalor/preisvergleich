// Generischer CSV-Produktfeed-Connector (z. B. Awin-Feeds für MediaMarkt, ManoMano, AliExpress).
// Feeds stehen in config/feeds.json. Die Feed-URL enthält meist einen Schlüssel und gehört daher
// in ein GitHub-Secret (FEED_URL_<NAME>), nicht in die Datei.
import { readFile } from "node:fs/promises";

export const name = "Feeds";

async function ladeConfig() {
  try {
    return JSON.parse(await readFile(new URL("../../config/feeds.json", import.meta.url), "utf8")).feeds ?? [];
  } catch {
    return [];
  }
}

// Minimaler CSV-Parser mit Anführungszeichen-Unterstützung.
function parseCsv(text, trenner) {
  const zeilen = [];
  let feld = "", zeile = [], inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { feld += '"'; i++; }
      else if (c === '"') inQ = false;
      else feld += c;
    } else if (c === '"') inQ = true;
    else if (c === trenner) { zeile.push(feld); feld = ""; }
    else if (c === "\n") { zeile.push(feld.replace(/\r$/, "")); zeilen.push(zeile); zeile = []; feld = ""; }
    else feld += c;
  }
  if (feld || zeile.length) { zeile.push(feld); zeilen.push(zeile); }
  return zeilen;
}

export async function aktiveFeeds() {
  return (await ladeConfig()).filter((f) => process.env[`FEED_URL_${f.name.toUpperCase()}`]);
}

// Gibt alle Feed-Produkte zurück, die zu einem Suchbegriff passen (begriffe: [{ begriff, minPreis }]).
export async function ladeFeed(feed, begriffe) {
  const res = await fetch(process.env[`FEED_URL_${feed.name.toUpperCase()}`]);
  if (!res.ok) throw new Error(`Feed ${feed.name}: HTTP ${res.status}`);
  const [kopf, ...zeilen] = parseCsv(await res.text(), feed.trenner ?? ",");
  const idx = Object.fromEntries(Object.entries(feed.spalten).map(([k, v]) => [k, kopf.indexOf(v)]));

  const ergebnis = [];
  for (const z of zeilen) {
    const titel = z[idx.titel];
    if (!titel) continue;
    const preis = Number(String(z[idx.preis]).replace(",", "."));
    if (!Number.isFinite(preis)) continue;
    const treffer = begriffe.find(({ begriff, minPreis }) =>
      preis >= (minPreis ?? 0) && begriff.toLowerCase().split(/\s+/).every((w) => titel.toLowerCase().includes(w)));
    if (!treffer) continue;
    const versand = idx.versand >= 0 && z[idx.versand] !== "" ? Number(String(z[idx.versand]).replace(",", ".")) : null;
    ergebnis.push({
      id: `${feed.name}:${z[idx.id] ?? titel}`,
      shop: feed.shop ?? feed.name,
      titel,
      preis,
      versand: Number.isFinite(versand) ? versand : null,
      url: z[idx.url],
      ean: idx.ean >= 0 ? z[idx.ean] || null : null,
      bild: idx.bild >= 0 ? z[idx.bild] || null : null,
      suchbegriff: treffer.begriff,
    });
  }
  return ergebnis;
}
