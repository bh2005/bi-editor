# Changelog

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
