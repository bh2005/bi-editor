# Changelog

## 0.2.1 – 2026-12-13

- Ansicht wird neu eingepasst, wenn der Baum nach dem Laden der Zustände in die
  einzelnen Treffer aufklappt – vorher lag die Wurzel bei breiten Bäumen außerhalb des Bilds

## 0.2.0 – 2026-12-13

- Schalter **„Treffer einzeln“** über dem Baum: Suchen und Regex-Knoten werden je
  Treffer als eigener Kasten mit echtem Namen gezeigt (z. B. jeder Service eines
  Druckers), wie in der BI-Ansicht von Checkmk und den Thruk-Business-Processes.
  Ausgeschaltet bleibt die kompakte Vorlagen-Ansicht mit „×N“. Die Einstellung wird
  im Browser gespeichert.
- Treffer-Kästen bearbeiten die gemeinsame Vorlage; Editor, Info-Panel und Kontextmenü weisen darauf hin
- Ist die Wurzel einer Aggregation eine Suche, zeigt der Baum eine Gruppe mit einer
  Aggregation je Treffer und vergleicht jede mit dem Zustand aus Checkmk
- Baum und Statusberechnung nutzen dieselbe Trefferlogik (ein Test prüft, dass jeder Kasten ein Ergebnis hat)

## 0.1.1 – 2026-12-13

Gegen Checkmk 2.5.0p23 getestet (Live-Test `src/api/checkmk.live.test.ts`).

- Suchen und Regexe rechnen jetzt genau wie Checkmk-BI: Host-Namen ohne
  Regex-Zeichen werden exakt verglichen, sonst mit implizitem `$`; Filter nach
  Tags, Labels und Ordner; Suchvariablen `$1$`, `$2$`…, `$HOST_MG_n$`
- „Übrige Services“ werden ausgewertet
- Regeln werden mit `computation_options: {disabled}` angelegt (die REST-API lehnt weitere Felder ab)
- Beim Speichern werden Regeln in Aufrufreihenfolge angelegt bzw. gelöscht
- In Checkmk deaktivierte Aggregationen sind gekennzeichnet
- Breite Bäume werden auf die Wurzel zentriert

## 0.1.0 – 2026-12-13

Erste Version.

- Baumansicht je BI-Aggregation im Stil der Thruk-Business-Processes, mit Zoom,
  Verschieben, Zuklappen und Vollbild
- Live-Vorschau der Zustände (`worst`, `best`, `count_ok`, Host-Suchen) aus den
  Host- und Servicezuständen der Site
- Bearbeitung von Knoten, Regeln, Aggregationen und Paketen mit Undo/Redo, Prüfung und JSON-Import/-Export
- Speichern über die Checkmk-REST-API, nur geänderte Objekte
- Demo-Modus ohne Checkmk
- MKP mit Menüeintrag unter Setup → Business Intelligence (Checkmk 2.5)
