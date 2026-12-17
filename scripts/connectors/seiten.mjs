// Liest den Preis einzelner Produktseiten (config/produkte.json) aus JSON-LD bzw. Meta-Tags.
// Ohne API-Key nutzbar. Es wird bewusst nur je Seite ein normaler GET gemacht, ohne Umgehung
// von Bot-Schutz: bei Captcha/Sperre schlägt der Abruf einfach fehl und der alte Preis bleibt.
import { readFile } from "node:fs/promises";

export const name = "Seiten";

export async function ladeWatchlist() {
  try {
    return JSON.parse(await readFile(new URL("../../config/produkte.json", import.meta.url), "utf8")).seiten ?? [];
  } catch {
    return [];
  }
}

function zahl(v) {
  if (v == null) return NaN;
  let s = String(v).trim().replace(/[^\d.,]/g, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else s = s.replace(",", ".");
  return Number(s);
}

// Produktbild: nur absolute https-Adressen übernehmen (die Seite zeigt sie als <img>).
export function bildUrl(v, basis) {
  if (!v) return null;
  if (Array.isArray(v)) { for (const x of v) { const r = bildUrl(x, basis); if (r) return r; } return null; }
  if (typeof v === "object") return bildUrl(v.contentUrl ?? v.url, basis);
  try {
    const u = new URL(String(v).trim(), basis);
    return u.protocol === "https:" ? u.href : null;
  } catch { return null; }
}

function metaWert(html, prop) {
  return html.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i"))?.[1]
    ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["']${prop}["']`, "i"))?.[1];
}

// Sucht rekursiv ein Objekt vom Typ Product in JSON-LD.
function findeProdukt(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findeProdukt(n); if (r) return r; } return null; }
  const typ = [].concat(node["@type"] ?? []);
  if (typ.includes("Product") && node.offers) return node;
  for (const k of ["@graph", "mainEntity", "itemListElement"]) {
    const r = findeProdukt(node[k]);
    if (r) return r;
  }
  return null;
}

export function extrahiere(html, basis) {
  const ogBild = bildUrl(metaWert(html, "og:image")?.replace(/&amp;/g, "&"), basis);
  // 1) JSON-LD
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let json;
    try { json = JSON.parse(m[1]); } catch { continue; }
    const produkt = findeProdukt(json);
    if (!produkt) continue;
    const angebote = [].concat(produkt.offers);
    const kandidaten = angebote.flatMap((o) => (o.offers ? [].concat(o.offers) : [o]));
    const preise = kandidaten
      .map((o) => ({
        preis: zahl(o.price ?? o.lowPrice ?? o.priceSpecification?.price),
        waehrung: o.priceCurrency ?? o.priceSpecification?.priceCurrency ?? null,
        verfuegbar: o.availability ? !/OutOfStock|SoldOut|Discontinued/i.test(String(o.availability)) : null,
      }))
      .filter((p) => Number.isFinite(p.preis));
    if (preise.length) return { ...preise.sort((a, b) => a.preis - b.preis)[0], bild: bildUrl(produkt.image, basis) ?? ogBild };
  }
  // 2) Meta-Tags (Open Graph / Shopify)
  const meta = (prop) => metaWert(html, prop);
  const preis = zahl(meta("product:price:amount") ?? meta("og:price:amount") ?? meta("price"));
  if (Number.isFinite(preis)) {
    const verf = meta("product:availability") ?? meta("og:availability");
    return {
      preis,
      waehrung: meta("product:price:currency") ?? meta("og:price:currency") ?? null,
      verfuegbar: verf ? !/out of stock|oos|sold/i.test(verf) : null,
      bild: ogBild,
    };
  }
  return null;
}

export async function ladeSeite(eintrag) {
  const res = await fetch(eintrag.url, {
    headers: { "User-Agent": "preisvergleich-privat/1.0 (persönliche Preisbeobachtung)", "Accept-Language": "de-DE,de;q=0.9" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`${eintrag.shop}: HTTP ${res.status}`);
  const daten = extrahiere(await res.text(), eintrag.url);
  if (!daten) throw new Error(`${eintrag.shop}: kein Preis gefunden (Seitenstruktur oder Bot-Schutz)`);
  if (daten.waehrung && daten.waehrung !== "EUR") throw new Error(`${eintrag.shop}: Währung ${daten.waehrung} statt EUR`);
  return {
    id: eintrag.id,
    shop: eintrag.shop,
    titel: eintrag.titel,
    preis: daten.preis,
    versand: eintrag.versand ?? null,
    url: eintrag.url,
    suchbegriff: eintrag.suchbegriff,
    verfuegbar: daten.verfuegbar,
    bild: eintrag.bild ?? daten.bild ?? null,
  };
}
