// eBay Browse API (offiziell). Benötigt EBAY_CLIENT_ID und EBAY_CLIENT_SECRET
// aus dem eBay Developer Program (https://developer.ebay.com).
export const name = "eBay";

let token;

async function holeToken() {
  if (token) return token;
  const basic = Buffer.from(`${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`).toString("base64");
  const res = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent("https://api.ebay.com/oauth/api_scope"),
  });
  if (!res.ok) throw new Error(`eBay-Token: HTTP ${res.status}`);
  token = (await res.json()).access_token;
  return token;
}

export function aktiv() {
  return Boolean(process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET);
}

// minPreis (optional): nur Angebote ab diesem Preis, damit Zubehör nicht als günstigstes Gerät erscheint.
export async function suche(begriff, limit, minPreis) {
  const url = new URL("https://api.ebay.com/buy/browse/v1/item_summary/search");
  url.searchParams.set("q", begriff);
  url.searchParams.set("limit", String(limit));
  const filter = ["buyingOptions:{FIXED_PRICE}", "priceCurrency:EUR", "conditions:{NEW}"];
  if (minPreis) filter.push(`price:[${minPreis}..]`);
  url.searchParams.set("filter", filter.join(","));
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${await holeToken()}`, "X-EBAY-C-MARKETPLACE-ID": "EBAY_DE" },
  });
  if (!res.ok) throw new Error(`eBay-Suche "${begriff}": HTTP ${res.status}`);
  const json = await res.json();

  return (json.itemSummaries ?? []).map((i) => ({
    id: `ebay:${i.itemId}`,
    shop: name,
    titel: i.title,
    preis: Number(i.price?.value),
    versand: i.shippingOptions?.[0]?.shippingCost ? Number(i.shippingOptions[0].shippingCost.value) : null,
    url: i.itemAffiliateWebUrl ?? i.itemWebUrl,
    ean: i.gtin ?? null,
    bild: i.image?.imageUrl ?? null,
  })).filter((a) => Number.isFinite(a.preis));
}
