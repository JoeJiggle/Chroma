# Chroma

Minimalistischer Farbpaletten-Generator für iPhone, iPad und Browser. Die Bildanalyse erfolgt vollständig lokal mit HTML, CSS, JavaScript und Canvas. Es sind weder ein Konto noch ein Backend, externe Bibliotheken oder ein Build-Schritt erforderlich.

## Nutzung

- Foto aus der Mediathek wählen oder die Live-Kamera öffnen.
- Zwischen 3 und 12 dominanten Farben einstellen. Bei Bildern mit weniger unterschiedlichen Farben kann die Palette kürzer ausfallen.
- Einzelne HEX-, RGB- oder HSL-Codes per Antippen kopieren.
- Die Kamera analysiert ihr Bild ungefähr alle 850 ms. Mit «Einfrieren» wird ein Einzelbild im Arbeitsspeicher erstellt und der Kamerastream geschlossen.
- Im Standbild einen Ausschnitt aufziehen oder mit der Pipette eine Farbe entnehmen und optional zur Palette hinzufügen.
- Paletten lokal speichern, umbenennen, wieder öffnen, löschen oder als PNG, Adobe ASE, SVG, CSS, JSON und TXT exportieren. Der iOS-Teilen-Dialog wird verwendet, sofern der Browser das jeweilige Dateiformat unterstützt. Sonst kann die Datei direkt gesichert werden.
- Das Erscheinungsbild kann auf Hell, Dunkel oder Automatisch gesetzt werden. Über DE/EN lässt sich die Oberfläche zwischen Deutsch und Englisch umstellen. Die Sprache wird lokal gespeichert.
- Mehrfinger-Zoom ist deaktiviert, während normales Scrollen und die Gesten des Bildeditors verfügbar bleiben.

## Umfärben

- Im Bereich «Umfärben» ein Bild wählen. Erkannte Originalfarben antippen oder mit der Pipette aus dem Bild entnehmen.
- Bis zu zwölf Originalfarben gleichzeitig durch frei wählbare Zielfarben ersetzen. Die Farbtoleranz beeinflusst je Farbe, wie viele benachbarte Farbtöne erfasst werden.
- Optional mit Pinsel und Radierer Bereiche für einzelne Farbaustausche markieren. «Ganzes Bild» hebt die räumliche Beschränkung auf.
- Helligkeitsabstufungen können erhalten werden. Die Vorschau wird bei Änderungen aktualisiert und bietet Original, Bearbeitung und einen verschiebbaren Vorher-Nachher-Vergleich.
- Varianten werden als Einstellungen (Original- und Zielfarben, Toleranzen, Maskenstriche) lokal gespeichert. Das Originalbild muss für die spätere Anwendung erneut ausgewählt werden. So wird keine dauerhafte Kopie des Fotos in der App angelegt.
- Das bearbeitete Bild lässt sich als verlustfreie PNG-Datei mit den vollständigen vom Browser dekodierten Bildabmessungen exportieren. Die App verarbeitet es in kleinen Abschnitten; Transparenz bleibt erhalten. Der Export enthält keine EXIF-Metadaten des Originals.

## Installation auf dem iPhone

Die auf GitHub Pages veröffentlichte URL in Safari öffnen. Über **Teilen → Zum Home-Bildschirm** installieren und anschliessend über das Chroma-Symbol starten. Das erstmalige Laden benötigt eine Internetverbindung. Sobald «Offline verfügbar» erscheint, steht das App-Grundgerüst auch offline zur Verfügung.

## Datenschutz und Offline-Nutzung

Chroma liest ausschliesslich einzeln ausgewählte Bilder oder Kameraframes mit der Zustimmung des Nutzers. Bilddaten und temporäre Bildvorschauen bleiben im Arbeitsspeicher. Chroma sendet keine Bilder, Farbdaten oder Nutzungsdaten an einen Server. Der Kamerastream wird bei Aufnahme, Schliessen und beim Verlassen der App beendet.

In IndexedDB werden gespeicherte Paletten (Farbcodes, Farbanteile, Name und Datum) sowie die Einstellungen gespeicherter Umfärbungsvarianten abgelegt. Die lokalen Einstellungen bestehen aus Farbanzahl und Erscheinungsbild. Originalbilder oder Ausschnitte werden nicht dauerhaft gespeichert. Die Content Security Policy unterbindet ausgehende Fetch-Verbindungen. Der Service Worker lädt und speichert ausschliesslich die fest definierten App-Dateien. Er verarbeitet keine ausgewählten Fotos. Palettenexporte enthalten Namen und Farbwerte beziehungsweise Farbfelder. Bildexporte enthalten ausschliesslich das bewusst exportierte bearbeitete Bild.

Der Bildimport hängt von den vom Browser unterstützten Formaten ab. Aktuelle Safari-Versionen unterstützen auch HEIC. Bilder, die ausschliesslich in iCloud liegen, muss iOS gegebenenfalls zuvor auf das Gerät laden. Die App selbst löst keinen Cloud-Upload aus.

Der lokale Browserspeicher kann vom Betriebssystem gelöscht werden, etwa bei der Deinstallation. Wichtige Paletten können als Datei exportiert werden.

## Technik

- `index.html`, `styles.css`, `app.js` – App-Oberfläche und Mediensteuerung
- `palette.js` – gewichtete Farbquantisierung mittels OKLab-K-Means und deterministischer Initialisierung
- `exports.js` – Formatkonvertierung, PNG-/SVG-Darstellung, Adobe-Swatch-Exchange-Binärdatei
- `recolor-editor.js`, `recolor.js` – Umfärbe-Editor und OKLab-Farbtransformation
- `recolor-processing.js`, `recolor-worker.js`, `recolor-png.js` – lokale Hintergrundverarbeitung, Bereichsmarkierung und abschnittsweiser PNG-Export
- `storage.js` – lokale IndexedDB-Sammlung von Paletten und Varianten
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
