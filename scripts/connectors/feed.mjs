// CSV-Produktfeed-Connector für Awin-Feeds (z. B. MediaMarkt, ManoMano), auch gzip-komprimiert (.csv.gz).
// Feeds stehen in config/feeds.json. Die Feed-URL enthält meist einen Schlüssel und gehört daher
// in ein GitHub-Secret (FEED_URL_<NAME>), nicht in die Datei. Für lokale Tests darf FEED_URL_<NAME>
// auch ein Dateipfad sein.
//
// Der Feed wird gestreamt: Download → (gzip) → Text → CSV-Zeilen. Im Speicher liegt immer nur ein
// Stück des Feeds plus die passenden Treffer, auch wenn der Feed mehrere Hundert MB groß ist.
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";

export const name = "Feeds";

// Standardspalten eines Awin-Produktfeeds. Ein Feed kann einzelne Spalten in config/feeds.json
// unter "spalten" überschreiben; ein Array bedeutet "erste nicht leere Spalte gewinnt".
export const AWIN_SPALTEN = {
  id: "merchant_product_id",
  ean: "ean",
  titel: "product_name",
  marke: "brand_name",
  preis: ["store_price", "search_price"],
  uvp: "rrp_price",
  versand: "delivery_cost",
  verfuegbar: "in_stock",
  bild: "merchant_image_url",
  url: "aw_deep_link",
  kategorie: "merchant_category",
};

async function ladeConfig() {
  try {
    return JSON.parse(await readFile(new URL("../../config/feeds.json", import.meta.url), "utf8")).feeds ?? [];
  } catch {
    return [];
  }
}

const quelleVon = (feed) => process.env[`FEED_URL_${feed.name.toUpperCase()}`];

export async function aktiveFeeds() {
  return (await ladeConfig()).filter((f) => quelleVon(f));
}

// ---------- Streaming ----------

// Liefert den Feed als Byte-Stream: per HTTP(S) oder, für lokale Tests, aus einer Datei.
async function oeffneQuelle(quelle) {
  if (!/^https?:\/\//i.test(quelle)) return createReadStream(quelle.replace(/^file:\/\//, ""));
  const res = await fetch(quelle, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!res.body) throw new Error("leere Antwort");
  return Readable.fromWeb(res.body);
}

// Entpackt gzip, wenn die ersten Bytes die gzip-Signatur (1f 8b) tragen. So funktionieren .csv und
// .csv.gz ohne Einstellung, auch wenn der Server die Datei schon selbst entpackt ausliefert.
async function* entpackeBeiBedarf(bytes) {
  const it = bytes[Symbol.asyncIterator]();
  const erstes = await it.next();
  if (erstes.done) return;
  const rest = (async function* () {
    yield erstes.value;
    for (let n = await it.next(); !n.done; n = await it.next()) yield n.value;
  })();
  const kopf = erstes.value;
  if (kopf.length >= 2 && kopf[0] === 0x1f && kopf[1] === 0x8b) yield* Readable.from(rest).pipe(createGunzip());
  else yield* rest;
}

// Zerlegt einen Text-Stream in CSV-Zeilen (Arrays). Unterstützt Felder in Anführungszeichen mit
// Trennzeichen, "" und Zeilenumbrüchen darin; der Zustand läuft über Chunk-Grenzen hinweg weiter.
export async function* csvZeilen(textChunks, trenner = ",") {
  let feld = "", zeile = [], inQ = false, quoteOffen = false, start = true;
  for await (let chunk of textChunks) {
    if (start) { chunk = chunk.replace(/^\uFEFF/, ""); start = false; }
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (quoteOffen) { // vorheriges Zeichen war ein " innerhalb eines Feldes
        quoteOffen = false;
        if (c === '"') { feld += '"'; continue; }
        inQ = false; // Feld zu Ende; c normal weiterverarbeiten
      }
      if (inQ) {
        if (c === '"') quoteOffen = true;
        else feld += c;
      } else if (c === '"' && feld === "") inQ = true;
      else if (c === trenner) { zeile.push(feld); feld = ""; }
      else if (c === "\n") {
        zeile.push(feld.endsWith("\r") ? feld.slice(0, -1) : feld);
        yield zeile; zeile = []; feld = "";
      } else feld += c;
    }
  }
  if (feld || zeile.length) { zeile.push(feld.endsWith("\r") ? feld.slice(0, -1) : feld); yield zeile; }
}

async function* alsText(bytes) {
  const dec = new TextDecoder("utf-8");
  for await (const b of bytes) yield dec.decode(b, { stream: true });
  const rest = dec.decode();
  if (rest) yield rest;
}

// Wie Pythons csv.DictReader: erste Zeile ist der Kopf, jede weitere Zeile wird zu { spalte: wert }.
export async function* csvDatensaetze(bytes, trenner = ",") {
  let kopf = null;
  for await (const z of csvZeilen(alsText(entpackeBeiBedarf(bytes)), trenner)) {
    if (!kopf) { kopf = z.map((s) => s.trim()); continue; }
    if (z.length === 1 && z[0] === "") continue; // Leerzeile
    const d = {};
    for (let i = 0; i < kopf.length; i++) d[kopf[i]] = z[i] ?? "";
    yield d;
  }
}

// ---------- Mapping ----------

// "1.299,00", "1299.00", "EUR 12,99", "12.99 EUR" → Zahl; leer oder unlesbar → null.
export function zahl(wert) {
  let s = String(wert ?? "").replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const komma = s.lastIndexOf(","), punkt = s.lastIndexOf(".");
  if (komma > punkt) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Awin in_stock: 1/0, yes/no, true/false, "in stock"/"out of stock". Leer → unbekannt (null).
export function lieferbar(wert) {
  const s = String(wert ?? "").trim().toLowerCase();
  if (!s) return null;
  if (["1", "yes", "y", "true", "ja", "in stock", "instock", "available"].includes(s)) return true;
  if (["0", "no", "n", "false", "nein", "out of stock", "outofstock", "unavailable"].includes(s)) return false;
  const n = Number(s);
  return Number.isFinite(n) ? n > 0 : null;
}

function spalte(d, name) {
  for (const n of [].concat(name ?? [])) {
    const v = d[n];
    if (v != null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}

// Ein Feed-Datensatz → Angebot im Format von data/preise.json (ohne suchbegriff und stand).
export function mappe(d, feed) {
  const sp = { ...AWIN_SPALTEN, ...(feed.spalten ?? {}) };
  const titel = spalte(d, sp.titel);
  const preis = zahl(spalte(d, sp.preis));
  const ean = spalte(d, sp.ean) || null;
  const artikel = spalte(d, sp.id) || ean;
  if (!titel || preis == null || !artikel) return null;
  const url = spalte(d, sp.url);
  const bild = spalte(d, sp.bild);
  return {
    id: `${feed.name}:${artikel}`,
    shop: feed.shop ?? feed.name,
    titel,
    marke: spalte(d, sp.marke) || null,
    preis,
    uvp: zahl(spalte(d, sp.uvp)),
    versand: zahl(spalte(d, sp.versand)),
    url: /^https?:\/\//i.test(url) ? url : null,
    ean,
    verfuegbar: lieferbar(spalte(d, sp.verfuegbar)),
    bild: /^https:\/\//i.test(bild) ? bild : null,
    kategorie: spalte(d, sp.kategorie) || null,
  };
}

// ---------- Filter ----------

// filter in config/feeds.json: { nurLieferbar, minPreis, maxPreis, kategorien: [..] }.
// kategorien: Teiltext ohne Groß-/Kleinschreibung, z. B. "Smartphones" passt auf
// "Elektronik > Handys & Smartphones". Leer oder fehlend = alle Kategorien.
export function passtFilter(a, filter = {}) {
  if (filter.nurLieferbar && a.verfuegbar !== true) return false;
  if (filter.minPreis != null && a.preis < filter.minPreis) return false;
  if (filter.maxPreis != null && a.preis > filter.maxPreis) return false;
  const kat = (filter.kategorien ?? []).map((k) => k.toLowerCase());
  if (kat.length && !kat.some((k) => (a.kategorie ?? "").toLowerCase().includes(k))) return false;
  return true;
}

// Ein Produkt passt zu einem Suchbegriff, wenn alle Wörter im Titel (oder in Marke + Titel)
// vorkommen und der Preis mindestens minPreis beträgt. Es zählt der erste passende Begriff.
export function findeBegriff(a, begriffe) {
  const text = `${a.marke ?? ""} ${a.titel}`.toLowerCase();
  return begriffe.find(({ begriff, minPreis }) =>
    a.preis >= (minPreis ?? 0) && begriff.toLowerCase().split(/\s+/).every((w) => text.includes(w)));
}

// ---------- Import ----------

// Bricht ab, wenn Pflichtspalten fehlen (falsches Trennzeichen, anderes Feed-Format), statt still
// null Treffer zu liefern.
function pruefeKopf(d, feed) {
  const sp = { ...AWIN_SPALTEN, ...(feed.spalten ?? {}) };
  const fehlt = ["titel", "preis"].filter((k) => ![].concat(sp[k]).some((n) => n in d));
  if (!sp.id || (![].concat(sp.id).some((n) => n in d) && ![].concat(sp.ean).some((n) => n in d))) fehlt.push("id");
  if (fehlt.length) throw new Error(`Spalten fehlen: ${fehlt.map((k) => [].concat(sp[k]).join("/")).join(", ")} (Trennzeichen "${feed.trenner ?? ","}" richtig?)`);
}

// Liest einen Feed vollständig und gibt alle Angebote zurück, die die Filter passieren und zu einem
// Suchbegriff passen (begriffe: [{ begriff, minPreis }]). Nur Suchbegriff-Treffer kommen in
// data/preise.json, damit die Datei klein bleibt, die der Browser lädt.
// Gleiche ID mehrfach im Feed → der letzte Eintrag gewinnt (keine Duplikate).
export async function ladeFeed(feed, begriffe, quelle = quelleVon(feed)) {
  if (!quelle) throw new Error(`Feed ${feed.name}: keine Quelle (FEED_URL_${feed.name.toUpperCase()})`);
  const treffer = new Map();
  let gelesen = 0;
  try {
    for await (const d of csvDatensaetze(await oeffneQuelle(quelle), feed.trenner ?? ",")) {
      if (!gelesen++) pruefeKopf(d, feed);
      const a = mappe(d, feed);
      if (!a || !passtFilter(a, feed.filter)) continue;
      const b = findeBegriff(a, begriffe);
      if (b) treffer.set(a.id, { ...a, suchbegriff: b.begriff });
    }
  } catch (e) {
    throw new Error(`Feed ${feed.name}: ${e.message}`);
  }
  if (!gelesen) throw new Error(`Feed ${feed.name}: keine Produkte im Feed`);
  console.log(`       Feed ${feed.name}: ${gelesen} Zeilen gelesen, ${treffer.size} Treffer`);
  return [...treffer.values()];
}
