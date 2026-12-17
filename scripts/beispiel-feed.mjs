// Erzeugt einen Beispiel-Awin-Feed (CSV.GZ) mit 20 erfundenen Elektronik-Angeboten, damit der
// Feed-Import lokal getestet werden kann, bevor eine echte Awin-Feed-URL eingetragen ist.
// Preise, Artikelnummern, EANs und Links sind ausgedacht (EANs haben aber eine gültige Prüfziffer).
// Wird weder vom Workflow noch von update.mjs aufgerufen.
//
//   node scripts/beispiel-feed.mjs [ziel.csv.gz]        (Standard: beispiel/awin-beispiel.csv.gz)
//   FEED_URL_MEDIAMARKT=beispiel/awin-beispiel.csv.gz node scripts/update.mjs
//
// Achtung: update.mjs schreibt data/preise.json und data/verlauf.json. Diese Änderungen danach
// verwerfen (git checkout data/), nicht committen.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { gzipSync } from "node:zlib";

const ziel = process.argv[2] ?? "beispiel/awin-beispiel.csv.gz";

// EAN-13 aus 12 Ziffern: Prüfziffer nach GS1 (Gewichte 1,3,1,3 … von links).
function ean13(zwoelf) {
  const summe = [...zwoelf].reduce((s, z, i) => s + Number(z) * (i % 2 ? 3 : 1), 0);
  return zwoelf + ((10 - (summe % 10)) % 10);
}

// [Titel, Marke, Preis, UVP, Versand, auf Lager, Kategorie]
// Einige Titel passen zu config/suchbegriffe.json, einige absichtlich nicht (Zubehör, unter minPreis,
// nicht lieferbar), damit Suchbegriff-Abgleich und Filter etwas zu tun haben.
const produkte = [
  ["Apple iPhone 17 256GB Schwarz", "Apple", 979.0, 1049.0, 0, 1, "Smartphones & Handys > Apple iPhone"],
  ["Apple iPhone 18 Pro 256GB Titan Natur", "Apple", 1299.0, 1329.0, 0, 1, "Smartphones & Handys > Apple iPhone"],
  ["Samsung Galaxy S26 256GB Onyx Black", "Samsung", 849.0, 999.0, 0, 1, "Smartphones & Handys > Samsung Galaxy"],
  ["Samsung Galaxy S26 Ultra 256GB Titanium Gray", "Samsung", 1199.0, 1449.0, 0, 0, "Smartphones & Handys > Samsung Galaxy"],
  ["Samsung Galaxy S26 256GB Silikonhülle transparent", "Samsung", 19.99, 29.99, 4.99, 1, "Zubehör > Handyhüllen"],
  ["Apple iPad 11 2025 128GB WLAN Silber", "Apple", 369.0, 399.0, 0, 1, "Tablets > Apple iPad"],
  ["Lenovo IdeaPad Slim 5 16 Ryzen 7 16GB 1TB", "Lenovo", 749.0, 899.0, 0, 1, "Computer > Notebooks"],
  ["Apple MacBook Air 13 M5 16GB 512GB Mitternacht", "Apple", 1249.0, 1399.0, 0, 1, "Computer > Notebooks > MacBook"],
  ["Sony PlayStation 5 Pro Konsole 2TB", "Sony", 749.0, 799.0, 0, 1, "Gaming > Konsolen"],
  ["Microsoft Xbox Series X Konsole 1TB", "Microsoft", 449.0, 549.0, 0, 0, "Gaming > Konsolen"],
  ["Nintendo Switch 2 Konsole", "Nintendo", 459.0, 469.0, 0, 1, "Gaming > Konsolen"],
  ["LG OLED C5 55 Zoll 4K OLED evo TV OLED55C59LA", "LG", 1199.0, 1799.0, 29.99, 1, "TV & Audio > Fernseher"],
  ["Sony WH-1000XM6 Bluetooth Kopfhörer Schwarz", "Sony", 379.0, 449.0, 0, 1, "TV & Audio > Kopfhörer"],
  ["Apple AirPods Pro 3", "Apple", 249.0, 279.0, 0, 1, "TV & Audio > Kopfhörer"],
  ["JBL Flip 7 Bluetooth Lautsprecher Blau", "JBL", 119.0, 149.0, 0, 1, "TV & Audio > Lautsprecher"],
  ["Apple Watch Series 11 GPS 46mm Aluminium", "Apple", 429.0, 449.0, 0, 1, "Wearables > Smartwatches"],
  ["Garmin Venu 4 45mm Schiefergrau", "Garmin", 499.0, 549.0, 0, 1, "Wearables > Smartwatches"],
  ["Canon PIXMA TR4755i Multifunktionsdrucker", "Canon", 69.0, 89.0, 4.99, 1, "Computer > Drucker"],
  ["DJI Neo 2 Fly More Combo", "DJI", 299.0, 329.0, 0, 1, "Foto & Video > Drohnen"],
  ["Anker USB-C Kabel 2m geflochten", "Anker", 12.99, 15.99, 3.99, 1, "Zubehör > Kabel"],
];

const kopf = [
  "aw_deep_link", "product_name", "aw_product_id", "merchant_product_id", "merchant_image_url",
  "description", "merchant_category", "search_price", "merchant_name", "merchant_id", "category_name",
  "aw_image_url", "currency", "store_price", "delivery_cost", "merchant_deep_link", "language",
  "last_updated", "brand_name", "ean", "rrp_price", "in_stock", "stock_quantity",
];

const csvFeld = (v) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const heute = new Date().toISOString().slice(0, 10);
const zeilen = produkte.map(([titel, marke, preis, uvp, versand, lager, kategorie], i) => {
  const nr = String(i + 1).padStart(3, "0");
  const artikel = `BSP-${nr}`;
  const shopLink = `https://shop.example/produkt/${artikel.toLowerCase()}`;
  const d = {
    aw_deep_link: `https://www.awin1.com/pclick.php?p=9000000${nr}&a=000000&m=00000`,
    product_name: titel,
    aw_product_id: `9000000${nr}`,
    merchant_product_id: artikel,
    merchant_image_url: `https://images.shop.example/${artikel.toLowerCase()}.jpg`,
    description: `${titel}, Beispielartikel für den Feed-Test. Enthält "Anführungszeichen", Kommas und\neinen Zeilenumbruch.`,
    merchant_category: kategorie,
    search_price: preis.toFixed(2),
    merchant_name: "Beispiel-Shop",
    merchant_id: "00000",
    category_name: kategorie.split(" > ")[0],
    aw_image_url: `https://images2.productserve.com/?w=200&h=200&url=${encodeURIComponent(`https://images.shop.example/${artikel.toLowerCase()}.jpg`)}`,
    currency: "EUR",
    store_price: preis.toFixed(2),
    delivery_cost: versand.toFixed(2),
    merchant_deep_link: shopLink,
    language: "de",
    last_updated: heute,
    brand_name: marke,
    ean: ean13(`4260999${String(10000 + i * 137).padStart(5, "0")}`),
    rrp_price: uvp.toFixed(2),
    in_stock: lager,
    stock_quantity: lager ? 5 + i : 0,
  };
  return kopf.map((k) => csvFeld(d[k])).join(",");
});

const csv = [kopf.join(","), ...zeilen].join("\n") + "\n";
await mkdir(dirname(ziel), { recursive: true });
await writeFile(ziel, gzipSync(csv));
console.log(`${produkte.length} Beispielprodukte nach ${ziel} geschrieben`);
