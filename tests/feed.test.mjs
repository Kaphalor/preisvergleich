// Tests für den Feed-Connector:  node --test tests/
// Die Testdaten stehen hier im Test (klein, von Hand geschrieben), nicht aus scripts/beispiel-feed.mjs.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { csvDatensaetze, csvZeilen, ladeFeed, lieferbar, zahl } from "../scripts/connectors/feed.mjs";

const KOPF = "merchant_product_id,ean,product_name,brand_name,store_price,search_price,rrp_price,delivery_cost,in_stock,merchant_image_url,aw_deep_link,merchant_category,description";
const CSV = "\uFEFF" + [
  KOPF,
  'A1,4006381333931,Galaxy S26 256GB Schwarz,Samsung,849.00,,999.00,0.00,1,https://img.example/a1.jpg,https://www.awin1.com/a1,Handys > Smartphones,"Text mit ""Zitat"", Komma und\nUmbruch"',
  "A2,4006381333948,Galaxy S26 256GB Hülle,Samsung,19.99,,,4.99,1,https://img.example/a2.jpg,https://www.awin1.com/a2,Zubehör > Hüllen,",
  "A3,,iPhone 17 256GB Blau,Apple,,979.00,1049.00,,0,http://unsicher.example/a3.jpg,https://www.awin1.com/a3,Handys > Smartphones,",
  "A4,,Xbox Series X Konsole,Microsoft,449.00,,,,1,,https://www.awin1.com/a4,Gaming > Konsolen,",
  "A1,4006381333931,Galaxy S26 256GB Schwarz,Samsung,829.00,,999.00,0.00,1,https://img.example/a1.jpg,https://www.awin1.com/a1,Handys > Smartphones,",
].join("\r\n") + "\r\n";

const BEGRIFFE = [
  { begriff: "Samsung Galaxy S26 256GB", minPreis: 450 },
  { begriff: "iPhone 17 256GB", minPreis: 600 },
  { begriff: "Xbox Series X Konsole", minPreis: 300 },
];

async function tmpDatei(name, inhalt) {
  const p = join(await mkdtemp(join(tmpdir(), "feedtest-")), name);
  await writeFile(p, inhalt);
  return p;
}

test("CSV-Parser: Anführungszeichen, Umbrüche und Chunk-Grenzen", async () => {
  // Text in 1-Zeichen-Stücke zerlegt: jeder Zustandswechsel liegt einmal auf einer Grenze.
  const stuecke = Readable.from([...'a,"b ""x"", y"\n"mehr\nzeilig",z\r\n']);
  const zeilen = [];
  for await (const z of csvZeilen(stuecke)) zeilen.push(z);
  assert.deepEqual(zeilen, [["a", 'b "x", y'], ["mehr\nzeilig", "z"]]);
});

test("csvDatensaetze entpackt gzip auch über kleine Chunks", async () => {
  const gz = gzipSync(CSV);
  const chunks = [];
  for (let i = 0; i < gz.length; i += 7) chunks.push(gz.subarray(i, i + 7));
  const saetze = [];
  for await (const d of csvDatensaetze(Readable.from(chunks))) saetze.push(d);
  assert.equal(saetze.length, 5);
  assert.equal(saetze[0].merchant_product_id, "A1");
  assert.equal(saetze[0].description, 'Text mit "Zitat", Komma und\nUmbruch');
});

test("Zahlen und Lagerstatus", () => {
  assert.equal(zahl("1.299,00"), 1299);
  assert.equal(zahl("1299.00"), 1299);
  assert.equal(zahl("EUR 12,99"), 12.99);
  assert.equal(zahl("1,299.50"), 1299.5);
  assert.equal(zahl(""), null);
  assert.equal(lieferbar("1"), true);
  assert.equal(lieferbar("no"), false);
  assert.equal(lieferbar("12"), true);
  assert.equal(lieferbar(""), null);
});

test("ladeFeed: Mapping, Suchbegriffe, Duplikate (.csv.gz aus Datei)", async () => {
  const quelle = await tmpDatei("feed.csv.gz", gzipSync(CSV));
  const r = await ladeFeed({ name: "test", shop: "Testshop" }, BEGRIFFE, quelle);
  const nachId = Object.fromEntries(r.map((a) => [a.id, a]));
  assert.deepEqual(Object.keys(nachId).sort(), ["test:A1", "test:A3", "test:A4"]); // A2 unter minPreis
  assert.deepEqual(nachId["test:A1"], {
    id: "test:A1", shop: "Testshop", titel: "Galaxy S26 256GB Schwarz", marke: "Samsung",
    preis: 829, uvp: 999, versand: 0, url: "https://www.awin1.com/a1", ean: "4006381333931",
    verfuegbar: true, bild: "https://img.example/a1.jpg", kategorie: "Handys > Smartphones",
    suchbegriff: "Samsung Galaxy S26 256GB",
  }); // letzter Eintrag gewinnt, Marke zählt beim Suchbegriff mit
  assert.equal(nachId["test:A3"].preis, 979); // Fallback search_price
  assert.equal(nachId["test:A3"].verfuegbar, false);
  assert.equal(nachId["test:A3"].bild, null); // nur https-Bilder
  assert.equal(nachId["test:A3"].versand, null);
});

test("ladeFeed: Filter", async () => {
  const quelle = await tmpDatei("feed.csv", CSV); // unkomprimiert geht auch
  const ids = async (filter) => (await ladeFeed({ name: "t", filter }, BEGRIFFE, quelle)).map((a) => a.id).sort();
  assert.deepEqual(await ids({ nurLieferbar: true }), ["t:A1", "t:A4"]);
  assert.deepEqual(await ids({ minPreis: 500 }), ["t:A1", "t:A3"]);
  assert.deepEqual(await ids({ maxPreis: 500 }), ["t:A4"]);
  assert.deepEqual(await ids({ kategorien: ["smartphones"] }), ["t:A1", "t:A3"]);
});

test("ladeFeed: per HTTP, falsches Trennzeichen meldet fehlende Spalten", async () => {
  const gz = gzipSync(CSV);
  const server = createServer((req, res) => {
    if (req.url === "/404") { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": "application/gzip" });
    res.end(gz);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const basis = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await ladeFeed({ name: "h" }, BEGRIFFE, `${basis}/feed.csv.gz`)).length, 3);
    await assert.rejects(ladeFeed({ name: "h", trenner: "|" }, BEGRIFFE, `${basis}/feed.csv.gz`), /Spalten fehlen/);
    await assert.rejects(ladeFeed({ name: "h" }, BEGRIFFE, `${basis}/404`), /HTTP 404/);
  } finally {
    server.close();
  }
});
