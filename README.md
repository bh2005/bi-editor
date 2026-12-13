# BI Editor

Visueller Editor für **Checkmk Business Intelligence**: BI-Pakete, Regeln und
Aggregationen als Baum bearbeiten, mit Live-Vorschau der Zustände.

- **Optik und Bedienung** angelehnt an die Business Processes von Thruk: Baum von
  oben nach unten, Kästen in Statusfarbe, rechts Information und Aktionen.
- **Technik und Design-Schicht** wie [OrbVis](https://github.com/bh2005/orbvis):
  Vue 3, TypeScript, Vite, Pinia, Checkmk-Farbvariablen und -Komponenten, hell und dunkel.
- **Auslieferung** als Checkmk-Erweiterungspaket (MKP) mit Menüeintrag unter
  *Setup → Business Intelligence → BI Editor (visual)*.

Nachfolger von [ui-4-bi](https://github.com/bh2005/ui-4-bi). Anders als dort gibt es
kein eigenes Zwischenformat: Der Editor arbeitet direkt auf den BI-Objekten der
Checkmk-REST-API und speichert nur, was sich geändert hat.

## Funktionen

| Bereich | |
|---|---|
| Anzeige | Baum je Aggregation, aufgerufene Regeln werden mit eingesetzten Argumenten aufgeklappt; Teilbäume zuklappbar; Zoom, Verschieben, Einpassen, Vollbild |
| Zustände | Live-Vorschau aus Host-/Servicezuständen der Site, auch für ungespeicherte Änderungen; `worst`, `best`, `count_ok` wie in Checkmk; Vergleich mit dem von Checkmk berechneten Zustand der Wurzel |
| Suchen | Host- und Service-Suchen nach Name, Alias, Ordner, Tags und Labels werden je Treffer ausgewertet, mit denselben Regeln wie Checkmk-BI; Kasten zeigt die Anzahl der Instanzen. Nur Suchen über Kinder/Eltern bleiben grau |
| Bearbeiten | Knotentyp, Host-/Service-Regex, Regelaufruf mit Argumenten, Suche, Regeltitel, Parameter, Aggregationsfunktion; Kinder anlegen, verschieben, entfernen; Rohes JSON je Knoten; Kontextmenü |
| Struktur | Aggregationen und Pakete anlegen/löschen, Gruppen; Regeln ohne Aggregation; Prüfung auf fehlende Regeln, doppelte IDs, falsche Argumentzahl |
| Sicherheit | Undo/Redo (100 Schritte), Verwerfen, Warnung bei ungespeicherten Änderungen; Hinweis, wenn eine Regel an mehreren Stellen verwendet wird |
| Speichern | Nur geänderte Regeln/Aggregationen per REST; in Checkmk als ausstehende Änderungen des angemeldeten Benutzers, Aktivieren wie gewohnt |
| Austausch | Paket als JSON exportieren/importieren |

Tastatur: `Strg+S` speichern · `Strg+Z`/`Strg+Y` Undo/Redo · `Entf` Knoten entfernen ·
`F` einpassen · `Esc` Auswahl aufheben.

## Installation in Checkmk

Voraussetzung: Checkmk **2.5** (getestet mit 2.5.0p23 Community). Ältere Versionen sind vorgesehen, aber nicht getestet.

```bash
# als Site-Benutzer
mkp add bi_editor-0.1.1.mkp
mkp enable bi_editor 0.1.1
omd reload apache
```

Danach: *Setup → Business Intelligence → BI Editor (visual)*, oder direkt
`https://<server>/<site>/check_mk/bi-editor/index.html`.

Benötigte Berechtigung: *Business Intelligence: Add, modify and delete BI rules*
(`wato.bi_rules`). Die Seite selbst ist statisch und hat keinen eigenen Dienst. Alle
Zugriffe laufen über die REST-API der Site mit dem Login-Cookie des Benutzers.

## Entwicklung

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173 – ohne Checkmk im Demo-Modus
npm test               # Vitest
npm run type-check && npm run lint
npm run build          # → frontend/dist
python3 ../scripts/make_mkp.py   # → dist/bi_editor-<version>.mkp
```

Live-Test gegen eine **Test**-Site (legt ein Paket an, aktiviert Änderungen, räumt wieder auf):

```bash
CMK_LIVE=1 npx vitest run src/api/checkmk.live.test.ts
```

Gegen eine echte Site entwickeln: `frontend/.env.local` anlegen (wird nicht eingecheckt):

```ini
CMK_URL=http://localhost/mysite
CMK_USER=automation
CMK_SECRET=...
# CMK_SSL_VERIFY=false
```

Der Dev-Server reicht dann `/cmk-api/*` an die REST-API der Site weiter und setzt den
Bearer-Header serverseitig. Das Secret erreicht den Browser nicht. Mit `?demo` in der
URL läuft der Editor immer im Demo-Modus.

## Aufbau

```
frontend/src/
  bi/          Datenmodell, Baum, Layout, Auswertung, Bearbeitungsoperationen (reines TS, getestet)
  api/         Checkmk-REST-Backend und Demo-Backend
  stores/      Pinia-Store (Arbeitsstand, Undo, Status, Speichern)
  components/  editor/ = Oberfläche, cmk/ = Checkmk-Komponenten aus OrbVis
cmk_plugin/    Menüeintrag für das Setup-Menü
scripts/       MKP-Build
```

## Lizenz

GPL-2.0-only, siehe [LICENSE](LICENSE) und [NOTICE](NOTICE).
