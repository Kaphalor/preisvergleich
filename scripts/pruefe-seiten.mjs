// Prüft, ob sich auf Produktseiten ein Preis auslesen lässt (gleiche Logik wie der Abruf).
// Aufruf: node scripts/pruefe-seiten.mjs              -> alle Seiten aus config/produkte.json
//         node scripts/pruefe-seiten.mjs datei.txt    -> eine URL je Zeile
import { readFile } from "node:fs/promises";
import { extrahiere, ladeWatchlist } from "./connectors/seiten.mjs";

const datei = process.argv[2];
const eintraege = datei
  ? (await readFile(datei, "utf8")).split("\n").map((z) => z.trim()).filter((z) => z && !z.startsWith("#")).map((url) => ({ url, shop: new URL(url).hostname }))
  : await ladeWatchlist();

let ok = 0;
for (const e of eintraege) {
  let zeile;
  try {
    const res = await fetch(e.url, {
      headers: { "User-Agent": "preisvergleich-privat/1.0 (persönliche Preisbeobachtung)", "Accept-Language": "de-DE,de;q=0.9" },
      signal: AbortSignal.timeout(20000),
    });
    const html = await res.text();
    const d = res.ok ? extrahiere(html) : null;
    if (d) ok++;
    zeile = `${res.ok && d ? "OK    " : "FEHLER"} HTTP ${res.status} ${d ? `${d.preis} ${d.waehrung ?? "?"} verfügbar=${d.verfuegbar}` : "kein Preis"}`;
  } catch (err) {
    zeile = `FEHLER ${err.message}`;
  }
  console.log(`${zeile}  ${e.id ?? ""} ${e.url}`);
}
console.log(`${ok} von ${eintraege.length} Seiten liefern einen Preis`);
