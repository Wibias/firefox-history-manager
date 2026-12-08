# History Manager

Firefox-Erweiterung zum automatischen Bereinigen der Browser-Historie und zum sofortigen Löschen einzelner Seiten.

## Funktionen

- Automatische Bereinigung nach konfigurierbarem Zeitraum.
- Sofortiges Löschen der aktuellen Seite über das Popup.
- Regeln, Ausnahmen und Whitelist für Domain-Bereinigung.
- Optionaler NSFW-Filter auf Basis einer OISD-Domainliste.
- Statistik und Export/Import der Einstellungen.

## Installation

Die Erweiterung nutzt die Add-on-ID `history-manager@combined.local`.

- Zum Testen: `about:debugging#/runtime/this-firefox` öffnen, **Temporäres Add-on laden** und die `manifest.json` aus diesem Ordner auswählen.
- Für eine dauerhafte Installation muss das XPI signiert werden. Eine normale Firefox-Releaseversion installiert unsignierte XPIs nicht dauerhaft.
- `dist/firefox-history-manager.xpi` ist der vorhandene Paketstand.

Hinweise zu den Änderungen der optimierten Version stehen in [README-OPTIMIERUNG.md](README-OPTIMIERUNG.md).

## Tests

Die Tests liegen unter `tests/`. Sie laufen als eigenständige Node-Skripte:

```powershell
Get-ChildItem tests -File | Where-Object { $_.Extension -in ".mjs", ".cjs" } | ForEach-Object { node $_.FullName }
```

## Rechte

Die Erweiterung deklariert nur die für Historie, Cookies und Einstellungen benötigten Firefox-Berechtigungen. Es werden keine Daten an Dritte gesendet.
