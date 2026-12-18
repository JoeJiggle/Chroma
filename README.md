# Chroma

Minimalistischer Farbpaletten-Generator für iPhone, iPad und Browser. Die Bildanalyse erfolgt vollständig lokal mit HTML, CSS, JavaScript und Canvas. Es sind weder ein Konto noch ein Backend, externe Bibliotheken oder ein Build-Schritt erforderlich.

## Nutzung

- Foto aus der Mediathek wählen oder die Live-Kamera öffnen.
- Zwischen 3 und 12 dominanten Farben einstellen. Bei Bildern mit weniger unterschiedlichen Farben kann die Palette kürzer ausfallen.
- Einzelne HEX-, RGB- oder HSL-Codes per Antippen kopieren.
- Die Kamera analysiert ihr Bild ungefähr alle 850 ms. Mit «Einfrieren» wird ein Einzelbild im Arbeitsspeicher erstellt und der Kamerastream geschlossen.
- Im Standbild einen Ausschnitt aufziehen oder mit der Pipette eine Farbe entnehmen und optional zur Palette hinzufügen.
- Paletten lokal speichern, umbenennen, wieder öffnen, löschen oder als PNG, Adobe ASE, SVG, CSS, JSON und TXT exportieren. Der iOS-Teilen-Dialog wird verwendet, sofern der Browser das jeweilige Dateiformat unterstützt. Sonst kann die Datei direkt gesichert werden.
- Das Erscheinungsbild kann auf Hell, Dunkel oder Automatisch gesetzt werden.

## Installation auf dem iPhone

Die auf GitHub Pages veröffentlichte URL in Safari öffnen. Über **Teilen → Zum Home-Bildschirm** installieren und anschliessend über das Chroma-Symbol starten. Das erstmalige Laden benötigt eine Internetverbindung. Sobald «Offline verfügbar» erscheint, steht das App-Grundgerüst auch offline zur Verfügung.

## Datenschutz und Offline-Nutzung

Chroma liest ausschliesslich einzeln ausgewählte Bilder oder Kameraframes mit der Zustimmung des Nutzers. Bilddaten und temporäre Bildvorschauen bleiben im Arbeitsspeicher. Chroma sendet keine Bilder, Farbdaten oder Nutzungsdaten an einen Server. Der Kamerastream wird bei Aufnahme, Schliessen und beim Verlassen der App beendet.

Nur gespeicherte Paletten (Farbcodes, Farbanteile, Name und Erstellungsdatum) werden in IndexedDB abgelegt. Die lokalen Einstellungen bestehen aus Farbanzahl und Erscheinungsbild. Originalbilder oder Ausschnitte werden nicht dauerhaft gespeichert. Die Content Security Policy unterbindet ausgehende Fetch-Verbindungen. Der Service Worker lädt und speichert ausschliesslich die fest definierten App-Dateien. Er verarbeitet keine ausgewählten Fotos. Exporte enthalten ausschliesslich den Palettennamen und Farbwerte bzw. daraus erzeugte Farbfelder.

Der Bildimport hängt von den vom Browser unterstützten Formaten ab. Aktuelle Safari-Versionen unterstützen auch HEIC. Bilder, die ausschliesslich in iCloud liegen, muss iOS gegebenenfalls zuvor auf das Gerät laden. Die App selbst löst keinen Cloud-Upload aus.

Der lokale Browserspeicher kann vom Betriebssystem gelöscht werden, etwa bei der Deinstallation. Wichtige Paletten können als Datei exportiert werden.

## Technik

- `index.html`, `styles.css`, `app.js` – App-Oberfläche und Mediensteuerung
- `palette.js` – gewichtete Farbquantisierung mittels OKLab-K-Means und deterministischer Initialisierung
- `exports.js` – Formatkonvertierung, PNG-/SVG-Darstellung, Adobe-Swatch-Exchange-Binärdatei
- `storage.js` – lokale IndexedDB-Sammlung
- `manifest.webmanifest`, `sw.js` – installierbare App und Offline-Cache
- `make-icons.py` – reproduzierbare PNG-Icons mit Python-Standardbibliothek

## Lokal entwickeln

```sh
node serve.mjs
```

Die App erscheint unter http://localhost:8080/. Ein anderer Port lässt sich mit `CHROMA_PORT` einstellen. Kamera und Service Worker benötigen HTTPS oder einen lokalen sicheren Kontext wie `localhost`.

```sh
node --test tests.mjs
```

## GitHub Pages

Die statischen Dateien im Repository-Hauptverzeichnis können über GitHub Pages vom Branch `main` und Verzeichnis `/ (root)` veröffentlicht werden. `.nojekyll` sorgt für unverändertes Ausliefern der Dateien. Bei Updates die Cache-Version in `sw.js` erhöhen und neue App-Dateien in dessen precache-Liste aufnehmen. Die App bietet bei einer wartenden neuen Version einen Aktualisierungsbutton an.
