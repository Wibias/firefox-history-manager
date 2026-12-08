# History Manager 1.8.8 (optimierte Testversion)

Optimierte Variante der hochgeladenen Version 1.8.7. Add-on-ID unverändert: `history-manager@combined.local`.

## Änderungen

- `getSettings()` liest nur noch Einstellungsfelder statt mit `storage.local.get(null)` auch die gesamte NSFW-Domainliste zu kopieren.
- `storage.onChanged` ignoriert Statistikänderungen und Zwischen-Updates der NSFW-Listen-Chunks. Nur relevante Änderungen aktualisieren die Konfiguration.
- Bestehende Alarm- und Kontextmenü-Konfiguration wird nicht bei jeder Speicheränderung neu erstellt.
- NSFW-Liste wird nur beim Initialisieren und bei einer Änderung der aktiven Liste eingelesen. Bei deaktiviertem NSFW-Filter wird der In-Memory-Domain-Set freigegeben.
- Cache-Updates nutzen versionsspezifische Chunk-Namen und einen abschließenden Meta-Daten-Commit, sodass keine halb geschriebene Liste aktiv wird. Der bisherige Cache wird unterstützt und beim nächsten Update migriert.
- Der Parser verarbeitet große Listen zeilenweise ohne ein zusätzliches `text.split("\\n")`-Array. Der heruntergeladene Domain-Set wird ohne zusätzliche Komplettkopie als aktiver Set verwendet.
- Auf jedem Seitenbesuch wird kein neuer Custom-Domain-Set mehr erzeugt.
- Statistikzähler werden innerhalb des Background-Prozesses serialisiert, um verlorene gleichzeitige Inkremente zu vermeiden.
- `deleteDomainHistory()` und `purgeNsfwFromHistory()` gehen mit `endTime` durch die gesamte Historie (neu nach alt), einschließlich Timestamps an Seitengrenzen.
- Korrigierte globale Altersbereinigung: Firefox kann Cookies, Cache und Formulardaten **nicht vor einem Stichtag** über `browsingData.remove()` löschen. Diese drei Datenarten werden jetzt nur bei `Gesamte Historie` entfernt. Downloads vor dem Stichtag bleiben davon unberührt.
- Die Oberfläche benennt die Einschränkung bei der Altersbereinigung ausdrücklich.

## Vor dem Test

1. Sichere deine Regeln und Einstellungen über die Exportfunktion der vorhandenen Erweiterung.
2. Eine normale Firefox-Releaseversion lässt sich ein **unsigniertes XPI** in der Regel nicht dauerhaft installieren. `history-manager-1.8.8-test.xpi` ist **nicht signiert**.
3. Für einen vorübergehenden lokalen Test: ZIP entpacken, unter `about:debugging#/runtime/this-firefox` auf **Temporäres Add-on laden** klicken und die `manifest.json` aus dem entpackten Projektordner auswählen. Die gleichnamige bestehende Erweiterung zuvor deaktivieren und sicherstellen, dass nicht zwei Exemplare gleichzeitig aktiv sind. Der temporäre Test bleibt nicht über einen Firefox-Neustart bestehen.
4. Für eine dauerhafte Installation über den üblichen Add-on-Signing-Workflow signieren lassen und mit derselben Add-on-ID aktualisieren. Nicht auf eine Erhaltung lokaler Daten durch eine zweite Testinstallation vertrauen.

**Wichtig:** Die vollständige OISD-NSFW-Liste ist nicht in der ZIP enthalten, da sie in der bisherigen Version aus dem Netz geladen und im Firefox-Speicher abgelegt wird. Der bestehende lokale Cache wird weiterverwendet, sofern die aktualisierte Erweiterung dieselbe Add-on-Speicherumgebung nutzt. Sonst muss die vollständige Liste erneut geladen werden.

## Tests

```bash
node --test tests/regression.test.cjs
```

10 automatisierte Regressionstests mit simulierten Firefox-WebExtension-APIs: Settings-Zugriff, konkurrierende Zähler, Pagination für alte und gleiche Besuchszeiten, große Cache-Updates, deaktivierter Filter, Bewahrung des alten Caches bei fehlgeschlagenem Listenwechsel, globale Altersbereinigung.

Alle JavaScript-Dateien wurden mit `node --check` überprüft. **Kein realer Firefox-Laufzeittest oder tatsächlicher RAM-Benchmark** wurde durchgeführt. Eine konkrete Einsparung in MB lässt sich deshalb nicht seriös angeben.
