# Preisvergleich (privat)

Statische Seite (nur HTML, CSS, JS) mit Suche und Preisliste. Die Preise holt ein
GitHub-Actions-Workflow (`scripts/update.mjs`, Node) und schreibt sie nach `data/preise.json`. Er läuft
nur nach manuellem Start oder einem Push auf `bau`; der Zeitplan ist abgeschaltet.
Die Seite liest nur diese Datei.

Aufbau, Datenformat und bekannte Probleme: [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md).

**Wichtig:** Die Suche filtert die bereits abgerufenen Angebote. Gefunden wird, was in
`config/suchbegriffe.json` steht. Einen neuen Artikel nimmst du dort auf; er erscheint nach dem
nächsten Lauf (oder sofort nach manuellem Start des Workflows).

## Einrichtung

1. Repo auf GitHub anlegen (privat reicht; Pages auf privaten Repos braucht ggf. einen Bezahl-Plan,
   sonst Repo öffentlich machen. Die Preisdaten sind unkritisch, Schlüssel liegen in Secrets).
2. Settings → Pages → Source: **GitHub Actions**.
3. Settings → Secrets and variables → Actions → Secrets anlegen:
   - `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` (Keys aus dem eBay Developer Program, Production)
   - `FEED_URL_MEDIAMARKT` (Awin-Produktfeed-URL, CSV oder CSV.GZ; Standard-Awin-Spalten, Filter in `config/feeds.json`)
4. Actions → „Preise aktualisieren und veröffentlichen" → Run workflow.

Ohne Secrets läuft der Workflow durch, holt aber nichts (die Demodaten verschwinden dann).

## Lokal ausprobieren

    node scripts/update.mjs          # Preise holen (Secrets als Umgebungsvariablen)
    python3 -m http.server 8000      # dann http://localhost:8000

Feed-Import ohne echte Awin-URL testen (die Änderungen in `data/` danach mit `git checkout data/` verwerfen):

    node scripts/beispiel-feed.mjs   # schreibt beispiel/awin-beispiel.csv.gz (20 Beispielprodukte)
    FEED_URL_MEDIAMARKT=beispiel/awin-beispiel.csv.gz node scripts/update.mjs
    node --test tests/               # automatische Tests des Feed-Connectors

## Produktseiten ohne API-Key (Watchlist)

`config/produkte.json` listet einzelne Produktseiten. `scripts/connectors/seiten.mjs` liest den
Preis per JSON-LD bzw. Meta-Tags (ein normaler GET pro Seite, kein Umgehen von Bot-Schutz).
Shops mit Bot-Schutz (z. B. Expert4House, Alza.de: HTTP 403) und alle Vergleichsseiten stehen in
`config/links.json` und erscheinen als Links unter der Geräteliste. Neue Seiten vorher prüfen:
`node scripts/pruefe-seiten.mjs` (oder der Workflow „Watchlist prüfen“, der bei jeder Änderung an
`config/produkte.json` auf einem anderen Branch als `bau` läuft). Von den GitHub-Servern aus kann
ein Shop trotzdem blocken; dann bleibt der letzte Preis stehen.

## Weitere Shops

- Weiteren Awin-Shop (z. B. ManoMano): Eintrag in `config/feeds.json` kopieren, Secret
  `FEED_URL_<NAME>` anlegen und in `.github/workflows/update.yml` unter `env:` ergänzen.
- Amazon (Product Advertising API) und AliExpress (Affiliate API) sind noch nicht angebunden.
  Beide setzen ein Partnerkonto voraus; ein Connector in `scripts/connectors/` braucht dann
  `suche(begriff, limit)` mit demselben Rückgabeformat wie `ebay.mjs`.
