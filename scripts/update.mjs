// Holt Preise von allen aktiven Connectors und schreibt data/preise.json + data/verlauf.json.
import { readFile, writeFile } from "node:fs/promises";
import * as ebay from "./connectors/ebay.mjs";
import * as feed from "./connectors/feed.mjs";
import * as seiten from "./connectors/seiten.mjs";

const root = new URL("../", import.meta.url);
const cfg = JSON.parse(await readFile(new URL("config/suchbegriffe.json", root), "utf8"));
const jetzt = new Date().toISOString();
const neu = [];
const fehler = [];

async function versuche(label, fn) {
  try { neu.push(...(await fn())); console.log(`OK     ${label}`); }
  catch (e) { fehler.push(`${label}: ${e.message}`); console.error(`FEHLER ${label}: ${e.message}`); }
}

if (ebay.aktiv()) {
  for (const b of cfg.suchbegriffe) {
    await versuche(`eBay "${b}"`, async () =>
      (await ebay.suche(b, cfg.maxProSuche ?? 20)).map((a) => ({ ...a, suchbegriff: b })));
  }
} else console.log("eBay übersprungen (EBAY_CLIENT_ID/SECRET fehlen)");

for (const f of await feed.aktiveFeeds()) {
  await versuche(`Feed ${f.name}`, () => feed.ladeFeed(f, cfg.suchbegriffe));
}

for (const s of await seiten.ladeWatchlist()) {
  await versuche(`Seite ${s.shop}`, async () => [await seiten.ladeSeite(s)]);
}

// Alte Daten laden: fällt eine Quelle aus, bleiben deren letzte Angebote (mit altem Stand) erhalten.
let alt = { angebote: [] };
try { alt = JSON.parse(await readFile(new URL("data/preise.json", root), "utf8")); } catch {}
const grenze = Date.now() - 14 * 864e5;
const map = new Map(alt.angebote.filter((a) => !a.id.startsWith("demo:") && new Date(a.stand) > grenze).map((a) => [a.id, a]));
for (const a of neu) map.set(a.id, { ...a, stand: jetzt });

const angebote = [...map.values()];
await writeFile(new URL("data/preise.json", root), JSON.stringify({ aktualisiert: jetzt, angebote }, null, 1));

// Preisverlauf: nur bei Änderung einen Punkt anhängen.
let verlauf = {};
try { verlauf = JSON.parse(await readFile(new URL("data/verlauf.json", root), "utf8")); } catch {}
for (const a of neu) {
  const reihe = (verlauf[a.id] ??= []);
  if (reihe.at(-1)?.preis !== a.preis) reihe.push({ t: jetzt, preis: a.preis });
}
// Aufräumen: nur Angebote behalten, die noch in preise.json stehen, und je Angebot höchstens 500 Punkte.
const aktiveIds = new Set(angebote.map((a) => a.id));
for (const id of Object.keys(verlauf)) {
  if (!aktiveIds.has(id)) delete verlauf[id];
  else if (verlauf[id].length > 500) verlauf[id] = verlauf[id].slice(-500);
}
await writeFile(new URL("data/verlauf.json", root), JSON.stringify(verlauf));

console.log(`${neu.length} Angebote aktualisiert, ${angebote.length} gesamt, ${fehler.length} Fehler`);
if (!neu.length && fehler.length) process.exit(1);
