# Architektur und Funktionsweise

Diese Datei beschreibt, wie der Preisvergleich aufgebaut ist, welche Daten wohin fließen und wo
die bekannten Schwachstellen liegen. Einrichtung und Bedienung stehen im [README](../README.md).

## Überblick

Das Projekt hat zwei Hälften, die nur über JSON-Dateien im Repo miteinander reden:

1. **Abruf (Node, läuft in GitHub Actions):** `scripts/update.mjs` fragt alle aktiven Quellen ab
   und schreibt `data/preise.json` und `data/verlauf.json`. Der Workflow committet beide Dateien
   zurück auf den Branch `bau`.
2. **Anzeige (statische Seite):** `index.html` + `app.js` + `style.css` laden `data/preise.json`
   und `config/links.json` und filtern im Browser. Es gibt kein Backend und keine Build-Stufe.

```
config/*.json ──► scripts/update.mjs ──► data/preise.json ──► app.js (Browser)
                    │  connectors/          data/verlauf.json
                    ├─ ebay.mjs   (eBay Browse API, Secrets)
                    ├─ feed.mjs   (Awin-Produktfeeds CSV/CSV.GZ, gestreamt, Secrets)
                    └─ seiten.mjs (einzelne Produktseiten, JSON-LD/Meta-Tags, ohne Key)
config/links.json ─────────────────────────────────────────► app.js (Linkliste unter der Tabelle)
```

## Dateien

| Pfad | Zweck |
|---|---|
| `index.html`, `app.js`, `style.css` | Oberfläche (dunkel): Suchfeld, Kennzahlen, Filterleiste, Geräteliste oder Watchlist-Tabelle, Detailansicht je Gerät, Linkliste. |
| `scripts/update.mjs` | Orchestriert den Abruf, führt neue und alte Angebote zusammen, pflegt den Verlauf. |
| `scripts/connectors/ebay.mjs` | eBay Browse API (Marktplatz `EBAY_DE`, nur Sofortkauf, nur EUR). |
| `scripts/connectors/feed.mjs` | Awin-Produktfeeds (CSV oder CSV.GZ): Stream-Download, gzip, CSV-Parser, Mapping der Awin-Standardspalten, Filter aus `config/feeds.json`. |
| `scripts/beispiel-feed.mjs` | Erzeugt einen Beispiel-Feed (CSV.GZ, 20 erfundene Elektronikprodukte) für lokale Tests. Läuft nie automatisch. |
| `tests/feed.test.mjs` | Tests für den Feed-Connector (`node --test tests/`). |
| `scripts/connectors/seiten.mjs` | Liest den Preis einer Produktseite aus JSON-LD (`Product.offers`) oder Meta-Tags (`product:price:amount`, `og:price:amount`). |
| `config/suchbegriffe.json` | Suchbegriffe für eBay und Feeds: Text oder `{ "begriff", "minPreis" }`; `maxProSuche` (Standard 20). |
| `config/feeds.json` | Feed-Definitionen (Name, Shop, Trennzeichen, optional abweichende Spalten, Filter). |
| `config/produkte.json` | Watchlist einzelner Produktseiten für `seiten.mjs`. |
| `scripts/pruefe-seiten.mjs` | Prüft, ob sich auf Produktseiten ein Preis auslesen lässt (ohne etwas zu schreiben). |
| `.github/workflows/pruefe-seiten.yml` | Führt die Prüfung bei Änderungen an `config/produkte.json` außerhalb von `bau` oder per Hand aus. |
| `config/links.json` | Manuelle Links (Shops mit Bot-Schutz, Vergleichsportale), nur Anzeige. |
| `data/preise.json` | Aktuelle Angebote, wird vom Workflow geschrieben. |
| `data/verlauf.json` | Preisverlauf je Angebots-ID, wird vom Workflow geschrieben. |
| `.github/workflows/update.yml` | Zeitplan, Abruf, Commit, Pages-Deployment. |

## Ablauf eines Abrufs (`scripts/update.mjs`)

1. Liest `config/suchbegriffe.json`.
2. **eBay** (nur wenn `EBAY_CLIENT_ID` und `EBAY_CLIENT_SECRET` gesetzt sind): eine Suche je
   Suchbegriff, nur Neuware zum Sofortkauf in EUR, ab `minPreis` (falls gesetzt, damit Hüllen und
   anderes Zubehör nicht als günstigstes Gerät erscheinen). Das OAuth-Token wird pro Lauf einmal geholt.
3. **Feeds**: aktiv ist jeder Eintrag aus `config/feeds.json`, für den `FEED_URL_<NAME>` gesetzt
   ist (`<NAME>` = `name` in Großbuchstaben; für lokale Tests darf es auch ein Dateipfad sein).
   Details unter „Awin-Feeds“.
4. **Seiten**: jede Seite aus `config/produkte.json` mit einem einfachen GET (Timeout 20 s, eigener
   User-Agent, 1 s Pause zwischen zwei Seiten). Bei Captcha, 403 oder fehlendem Preis schlägt nur diese Quelle fehl. Ein Preis in
   anderer Währung als EUR wird verworfen.
5. Jede Quelle läuft in `versuche()`: Fehler werden gesammelt, der Lauf geht weiter.
6. **Zusammenführen (Upsert nach `id`)**: alte Angebote aus `data/preise.json` bleiben erhalten,
   solange ihr `stand` jünger als **14 Tage** ist. Neue Angebote überschreiben alte mit gleicher `id`
   (Preis, Versand, Verfügbarkeit usw.) und bekommen den aktuellen Zeitstempel in `stand`
   (entspricht `last_updated_at`). So bleibt bei einem Ausfall der letzte bekannte Preis stehen.
   Ausnahme Feeds: wurde ein Feed vollständig gelesen, ersetzt das Ergebnis alle alten Angebote
   dieses Feeds. Ausgelistete oder ausgefilterte Produkte verschwinden dann sofort.
   IDs mit Präfix `demo:` werden verworfen (Überbleibsel der Demodaten).
7. **Verlauf**: für jedes neu abgerufene Angebot wird ein Punkt `{t, preis}` angehängt, aber nur,
   wenn sich der Preis gegenüber dem letzten Punkt geändert hat. Danach werden Einträge für Angebote,
   die nicht mehr in `preise.json` stehen, gelöscht und jede Reihe auf 500 Punkte gekürzt.
8. Exit-Code 1 nur, wenn **nichts** abgerufen wurde und es Fehler gab.

## Datenformat

`data/preise.json`:

```jsonc
{
  "aktualisiert": "2026-12-17T17:54:18.480Z",
  "angebote": [
    {
      "id": "seite:homebrainz:trv-zbt",   // eindeutig; Präfix je Quelle: ebay:, <feedname>:, seite:
      "shop": "Homebrainz",
      "titel": "…",
      "preis": 34.75,                      // Artikelpreis in EUR
      "versand": null,                     // EUR, 0 = kostenlos, null = unbekannt
      "url": "https://…",
      "suchbegriff": "TRV-ZBT",            // wird bei der Suche im Browser mit durchsucht
      "ean": null,                         // nur eBay/Feeds
      "verfuegbar": null,                  // Seiten und Feeds: true/false/null
      "marke": "Samsung",                  // nur Feeds (brand_name)
      "uvp": 999,                          // nur Feeds (rrp_price), EUR oder null
      "kategorie": "Handys > Smartphones", // nur Feeds (merchant_category)
      "bild": "https://…",                 // Produktbild (https) oder null; Seiten: JSON-LD image bzw. og:image,
                                           // eBay: image.imageUrl, Feeds: Spalte "bild"; Seiten können es in
                                           // config/produkte.json per "bild" fest vorgeben
      "stand": "2026-12-17T17:54:18.480Z"  // letzter erfolgreicher Abruf dieses Angebots
    }
  ]
}
```

`data/verlauf.json`: `{ "<id>": [ { "t": "<ISO-Zeit>", "preis": 34.1 }, … ] }`

Ein neuer Connector muss Objekte in genau diesem Format liefern (ohne `stand`, den setzt
`update.mjs`). Für Such-Connectoren wie eBay ist die Schnittstelle `aktiv()` und
`suche(begriff, limit)`; der Aufruf muss zusätzlich in `update.mjs` eingetragen werden.

## Awin-Feeds (`scripts/connectors/feed.mjs`)

- **Streaming:** Download per `fetch` als Stream, gzip wird an den ersten zwei Bytes erkannt (`.csv`
  und `.csv.gz` gehen ohne Einstellung), dann zeilenweiser CSV-Parser (Anführungszeichen, `""`,
  Zeilenumbrüche in Feldern, BOM). Jede Zeile wird wie bei Pythons `csv.DictReader` zu
  `{ spalte: wert }`. Im Speicher liegen nur das aktuelle Stück und die Treffer; ein Feed mit
  500.000 Zeilen (rund 400 MB entpackt) brauchte im Test rund 90 MB RAM. Timeout 15 Minuten.
- **Mapping** (Awin-Standard, je Feed per `spalten` überschreibbar):

  | Awin-Spalte | Feld |
  |---|---|
  | `merchant_product_id` (sonst `ean`) | `id` = `<feedname>:<wert>` |
  | `ean` | `ean` |
  | `product_name` | `titel` |
  | `brand_name` | `marke` |
  | `store_price`, sonst `search_price` | `preis` |
  | `rrp_price` | `uvp` |
  | `delivery_cost` | `versand` |
  | `in_stock` (1/0, yes/no, true/false, Bestandszahl) | `verfuegbar` |
  | `merchant_image_url` (nur https) | `bild` |
  | `aw_deep_link` | `url` |
  | `merchant_category` | `kategorie` |

  Preise werden in beiden Schreibweisen gelesen (`1299.00`, `1.299,00`). Zeilen ohne Titel, Preis
  oder ID werden übersprungen. Fehlen die Spalten für Titel oder Preis im Kopf, bricht der Feed mit
  einer Meldung ab (meist falsches `trenner`).
- **Filter** (`filter` in `config/feeds.json`): `nurLieferbar` (nur `in_stock` = ja), `minPreis`,
  `maxPreis` (Artikelpreis in EUR) und `kategorien` (Teiltexte von `merchant_category` ohne
  Groß-/Kleinschreibung; leer = alle).
- **Suchbegriffe:** übernommen wird nur, was zusätzlich zu einem Suchbegriff passt (alle Wörter in
  Marke + Titel, Preis mindestens `minPreis` des Begriffs; es zählt der erste passende). Das hält
  `data/preise.json` klein, die der Browser komplett lädt.
- **Keine Duplikate:** steht eine ID mehrfach im Feed, gewinnt der letzte Eintrag; über Läufe hinweg
  ersetzt `update.mjs` nach `id` (siehe Ablauf, Schritt 6).
- **Beispiel-Feed:** `node scripts/beispiel-feed.mjs` schreibt `beispiel/awin-beispiel.csv.gz`
  (ignoriert von Git). Danach `FEED_URL_MEDIAMARKT=beispiel/awin-beispiel.csv.gz node scripts/update.mjs`;
  die Änderungen in `data/` anschließend mit `git checkout data/` verwerfen.

## Oberfläche (`app.js`)

- Lädt `data/preise.json` (mit `cache: "no-cache"`) und optional `data/verlauf.json` und
  `config/links.json`.
- Angebote werden nach `suchbegriff` zu **Geräten** gruppiert (ohne Suchbegriff: nach `titel`).
  Name eines Geräts: kürzester Titel einer Watchlist-Seite, sonst der Suchbegriff. Bild: erstes
  Angebot mit `bild`.
- Kennzahlen oben: Geräte, Angebote, Shops und größte Ersparnis (teuerstes minus günstigstes
  lieferbares Angebot eines Geräts).
- Suche: alle eingegebenen Wörter müssen im Suchbegriff oder in einem Angebotstitel des Geräts
  vorkommen. Gesucht wird nur in bereits abgerufenen Angeboten, nicht live bei den Shops.
- Filterleiste: Shops (an/aus), Höchstpreis (Bestpreis des Geräts), nur lieferbar, nur Geräte mit
  mindestens einer Preisänderung. Auf dem Handy ist sie eingeklappt.
- Sortierung: bester Preis (Gesamtpreis = Preis + Versand), größte Ersparnis, Name, zuletzt geändert.
- Zwei Ansichten (Wahl bleibt im `localStorage`): **Liste** mit Preis-Kacheln je Shop und
  **Watchlist**, eine nach Gerät gruppierte Tabelle mit Differenz zum Bestpreis und Mini-Verlauf.
- Bestpreis ist immer das günstigste **lieferbare** Angebot; nicht lieferbare sind durchgestrichen.
- **Detailansicht** (`#geraet=<suchbegriff>`, verlinkbar): großes Bild, Bestpreis, Tiefst- und
  Höchstpreis, Preisverlauf aller Shops als Stufenlinien und Tabelle aller Angebote.
- Höchstens 200 Geräte werden angezeigt.
- Linkliste unten: Einträge aus `config/links.json`, deren `suchbegriff` oder `name` zur Eingabe
  passt (nur bei nicht leerer Suche).
- `?q=…` in der URL füllt das Suchfeld vor, z. B. `…/?q=TRV-ZBT`.
- Links werden nur übernommen, wenn sie mit `http://` oder `https://` beginnen, Bilder nur mit
  `https://` (ohne Referrer, bei Ladefehler Platzhalter); Texte werden per `textContent` gesetzt
  (kein HTML aus den Daten).
- Keine externen Schriften oder Skripte: Inter wird nur genutzt, wenn sie installiert ist, sonst die
  Systemschrift.

## Workflow (`.github/workflows/update.yml`)

- Auslöser: Cron `17 */3 * * *` (UTC, alle 3 Stunden), manueller Start, Push auf `bau`.
  GitHub führt Cron-Läufe oft mit Verspätung aus, teils um mehrere Stunden.
- Job `update`: Node 22, `node scripts/update.mjs`, dann Commit von `data/` als `preis-bot` mit
  `[skip ci]` und `git push` (bei Ablehnung `git pull --rebase`, bis zu 3 Versuche); danach wird das ganze Repo (`path: .`) als Pages-Artefakt hochgeladen.
- Job `deploy`: `actions/deploy-pages@v4`.
- `concurrency: preise` verhindert parallele Läufe dieses Workflows.

## Stand der Quellen (Dezember 2026)

- **eBay** und **MediaMarkt-Feed** sind nicht aktiv: die Secrets sind leer.
- **Watchlist** (`config/produkte.json`): Sonoff TRV-ZBT bei mediarath.de und Homebrainz sowie die
  24 meistgesuchten Elektronikgeräte in Deutschland (Google Trends Dez. 2025 bis Dez. 2026), je als
  konkretes Modell. Quellen: Coolblue für alle Geräte außer Kindle, dazu Apple Store (ab-Preis der
  Modellreihe) für iPhone, MacBook, Apple Watch und AirPods, tink.de für den Kindle und
  office-partner.de für das Galaxy S26 Ultra.
- **Getestete Shops** (Abruf von GitHub Actions aus, Dezember 2026): Preis auslesbar bei Coolblue,
  Apple Store, tink.de, office-partner.de, mediarath.de, Homebrainz. Kein Preis bei Alternate,
  Conrad, expert, freenet, MediaMarkt (HTTP 403), Galaxus, Otto, PlayStation Direct (Bot-Schutz oder
  Preis nur per JavaScript) und den Samsung- und Apple-iPad-Konfiguratorseiten.
- Für jedes Gerät gibt es zusätzlich einen Geizhals-Suchlink in `config/links.json`.
- Amazon und AliExpress sind nicht angebunden (bräuchten Partnerkonten).

## Bekannte Probleme

1. **Deploy-Job schlägt bei fast jedem Lauf fehl.** 58 der letzten 60 Läufe enden mit
   `Failed to create deployment (status: 404) … Ensure GitHub Pages has been enabled`. GitHub Pages
   ist offenbar auf „Deploy from a branch“ eingestellt, nicht auf „GitHub Actions“ (es gibt daneben
   den automatischen Workflow „pages build and deployment“). Folge: rote Läufe und, weil Pushes mit
   `GITHUB_TOKEN` keinen Branch-Build auslösen, wird die Seite nach Bot-Commits vermutlich nicht neu
   veröffentlicht. Lösung: in Settings → Pages die Quelle auf **GitHub Actions** stellen (wie im
   README beschrieben) oder den `deploy`-Job entfernen und beim Branch-Deployment bleiben.
2. **Versand bei Watchlist-Seiten unbekannt.** `seiten.mjs` übernimmt `versand` aus
   `config/produkte.json`, dort ist aber keiner eingetragen, daher „?“ in der Tabelle.

Behoben in PR #2: Push-Konflikt im Workflow (jetzt `git pull --rebase` mit bis zu 3 Versuchen),
Markierung nicht lieferbarer Angebote als günstigstes, fehlende Anzeige und unbegrenztes Wachstum von
`data/verlauf.json`, ungenutztes Feld `richtwert`, veraltete Action-Versionen.

## Lokal testen

```sh
node scripts/update.mjs                # ohne Secrets: nur Watchlist-Seiten
node --test tests/                     # Tests (Feed-Connector)
EBAY_CLIENT_ID=… EBAY_CLIENT_SECRET=… node scripts/update.mjs
python3 -m http.server 8000            # http://localhost:8000
```

Die Seite muss über einen Webserver laufen; per `file://` scheitert `fetch`.
