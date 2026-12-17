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
                    │  connectors/          data/verlauf.json   (wird noch nicht angezeigt)
                    ├─ ebay.mjs   (eBay Browse API, Secrets)
                    ├─ feed.mjs   (CSV-Produktfeeds, z. B. Awin, Secrets)
                    └─ seiten.mjs (einzelne Produktseiten, JSON-LD/Meta-Tags, ohne Key)
config/links.json ─────────────────────────────────────────► app.js (Linkliste unter der Tabelle)
```

## Dateien

| Pfad | Zweck |
|---|---|
| `index.html`, `app.js`, `style.css` | Oberfläche: Suchfeld, Shop-Filter, Sortierung, Tabelle, Linkliste. Hell/Dunkel per `prefers-color-scheme`, mobil als Kartenansicht. |
| `scripts/update.mjs` | Orchestriert den Abruf, führt neue und alte Angebote zusammen, pflegt den Verlauf. |
| `scripts/connectors/ebay.mjs` | eBay Browse API (Marktplatz `EBAY_DE`, nur Sofortkauf, nur EUR). |
| `scripts/connectors/feed.mjs` | Generischer CSV-Feed mit eigenem CSV-Parser; Spaltenzuordnung aus `config/feeds.json`. |
| `scripts/connectors/seiten.mjs` | Liest den Preis einer Produktseite aus JSON-LD (`Product.offers`) oder Meta-Tags (`product:price:amount`, `og:price:amount`). |
| `config/suchbegriffe.json` | Suchbegriffe für eBay und Feeds, `maxProSuche` (Standard 20). |
| `config/feeds.json` | Feed-Definitionen (Name, Shop, Trennzeichen, Spaltennamen). |
| `config/produkte.json` | Watchlist einzelner Produktseiten für `seiten.mjs`. |
| `config/links.json` | Manuelle Links (Shops mit Bot-Schutz, Vergleichsportale), nur Anzeige. |
| `data/preise.json` | Aktuelle Angebote, wird vom Workflow geschrieben. |
| `data/verlauf.json` | Preisverlauf je Angebots-ID, wird vom Workflow geschrieben. |
| `.github/workflows/update.yml` | Zeitplan, Abruf, Commit, Pages-Deployment. |

## Ablauf eines Abrufs (`scripts/update.mjs`)

1. Liest `config/suchbegriffe.json`.
2. **eBay** (nur wenn `EBAY_CLIENT_ID` und `EBAY_CLIENT_SECRET` gesetzt sind): eine Suche je
   Suchbegriff. Das OAuth-Token (Client Credentials) wird pro Lauf einmal geholt.
3. **Feeds**: aktiv ist jeder Eintrag aus `config/feeds.json`, für den `FEED_URL_<NAME>` gesetzt
   ist (`<NAME>` = `name` in Großbuchstaben). Ein Feed-Produkt wird übernommen, wenn **alle Wörter**
   eines Suchbegriffs im Titel vorkommen (ohne Groß-/Kleinschreibung); es zählt der erste passende
   Begriff.
4. **Seiten**: jede Seite aus `config/produkte.json` mit einem einfachen GET (Timeout 20 s, eigener
   User-Agent). Bei Captcha, 403 oder fehlendem Preis schlägt nur diese Quelle fehl. Ein Preis in
   anderer Währung als EUR wird verworfen.
5. Jede Quelle läuft in `versuche()`: Fehler werden gesammelt, der Lauf geht weiter.
6. **Zusammenführen**: alte Angebote aus `data/preise.json` bleiben erhalten, solange ihr `stand`
   jünger als **14 Tage** ist. Neue Angebote überschreiben alte mit gleicher `id` und bekommen den
   aktuellen Zeitstempel. So bleibt bei einem Ausfall der letzte bekannte Preis stehen.
   IDs mit Präfix `demo:` werden verworfen (Überbleibsel der Demodaten).
7. **Verlauf**: für jedes neu abgerufene Angebot wird ein Punkt `{t, preis}` angehängt, aber nur,
   wenn sich der Preis gegenüber dem letzten Punkt geändert hat.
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
      "verfuegbar": null,                  // nur Seiten: true/false/null
      "stand": "2026-12-17T17:54:18.480Z"  // letzter erfolgreicher Abruf dieses Angebots
    }
  ]
}
```

`data/verlauf.json`: `{ "<id>": [ { "t": "<ISO-Zeit>", "preis": 34.1 }, … ] }`

Ein neuer Connector muss Objekte in genau diesem Format liefern (ohne `stand`, den setzt
`update.mjs`). Für Such-Connectoren wie eBay ist die Schnittstelle `aktiv()` und
`suche(begriff, limit)`; der Aufruf muss zusätzlich in `update.mjs` eingetragen werden.

## Oberfläche (`app.js`)

- Lädt `data/preise.json` (mit `cache: "no-cache"`) und optional `config/links.json`.
- Suche: alle eingegebenen Wörter müssen in `titel` oder `suchbegriff` vorkommen. Gesucht wird nur
  in bereits abgerufenen Angeboten, nicht live bei den Shops.
- Filter nach Shop, Sortierung nach Gesamtpreis (Preis + Versand), Artikelpreis oder Aktualität.
- Das günstigste Angebot nach Gesamtpreis wird grün markiert. Angezeigt werden höchstens 300 Zeilen.
- Linkliste unter der Tabelle: Einträge aus `config/links.json`, deren `suchbegriff` oder `name`
  zur Eingabe passt (nur bei nicht leerer Suche).
- `?q=…` in der URL füllt das Suchfeld vor, z. B. `…/?q=TRV-ZBT`.
- Links werden nur übernommen, wenn sie mit `http://` oder `https://` beginnen; Texte werden per
  `textContent` gesetzt (kein HTML aus den Daten).

## Workflow (`.github/workflows/update.yml`)

- Auslöser: Cron `17 */3 * * *` (UTC, alle 3 Stunden), manueller Start, Push auf `bau`.
  GitHub führt Cron-Läufe oft mit Verspätung aus, teils um mehrere Stunden.
- Job `update`: Node 22, `node scripts/update.mjs`, dann Commit von `data/` als `preis-bot` mit
  `[skip ci]` und `git push`; danach wird das ganze Repo (`path: .`) als Pages-Artefakt hochgeladen.
- Job `deploy`: `actions/deploy-pages@v4`.
- `concurrency: preise` verhindert parallele Läufe dieses Workflows.

## Stand der Quellen (Analyse vom 17.12.2026)

- **eBay** und **MediaMarkt-Feed** sind nicht aktiv: die Secrets sind leer, die Logs zeigen
  „eBay übersprungen“.
- **Aktiv** sind nur die zwei Watchlist-Seiten (mediarath.de, Homebrainz) für den Sonoff TRV-ZBT.
  Die Suchbegriffe „Akkuschrauber“ und „USB-C Kabel“ liefern deshalb derzeit keine Treffer.
- Amazon und AliExpress sind nicht angebunden (bräuchten Partnerkonten).

## Bekannte Probleme

1. **Deploy-Job schlägt bei fast jedem Lauf fehl.** 58 der letzten 60 Läufe enden mit
   `Failed to create deployment (status: 404) … Ensure GitHub Pages has been enabled`. GitHub Pages
   ist offenbar auf „Deploy from a branch“ eingestellt, nicht auf „GitHub Actions“ (es gibt daneben
   den automatischen Workflow „pages build and deployment“). Folge: rote Läufe und, weil Pushes mit
   `GITHUB_TOKEN` keinen Branch-Build auslösen, wird die Seite nach Bot-Commits vermutlich nicht neu
   veröffentlicht. Lösung: in Settings → Pages die Quelle auf **GitHub Actions** stellen (wie im
   README beschrieben) oder den `deploy`-Job entfernen und beim Branch-Deployment bleiben.
2. **Push-Konflikt.** Kommt während eines (verspäteten) Laufs ein anderer Commit auf `bau`, scheitert
   `git push` mit „rejected (fetch first)“. Ein `git pull --rebase` vor dem Push würde das abfangen.
3. **Nicht lieferbare Angebote werden als günstigstes markiert.** Die grüne Markierung prüft
   `verfuegbar` nicht; aktuell ist genau das nicht lieferbare mediarath-Angebot markiert.
4. **Versand bei Watchlist-Seiten unbekannt.** `seiten.mjs` übernimmt `versand` aus
   `config/produkte.json`, dort ist aber keiner eingetragen, daher „?“ in der Tabelle.
5. **`data/verlauf.json` wird gesammelt, aber nicht angezeigt** und nie gekürzt. Bei aktiven eBay-
   oder Feed-Quellen wächst die Datei unbegrenzt (auch Einträge für längst verschwundene Angebote).
6. **Ungenutztes Feld `richtwert`.** `app.js` zeigt „(Richtwert)“ an, kein Connector setzt das Feld.
7. **Veraltete Action-Versionen.** `checkout@v4`, `setup-node@v4` und `deploy-pages@v4` laufen noch
   auf Node 20, GitHub zwingt sie bereits auf Node 24 (Warnung in jedem Lauf).

## Lokal testen

```sh
node scripts/update.mjs                # ohne Secrets: nur Watchlist-Seiten
EBAY_CLIENT_ID=… EBAY_CLIENT_SECRET=… node scripts/update.mjs
python3 -m http.server 8000            # http://localhost:8000
```

Die Seite muss über einen Webserver laufen; per `file://` scheitert `fetch`.
