# History Manager

Die [GitHub-Vorabversionen](https://github.com/Wibias/firefox-history-manager/releases) bieten ab Version 1.9.2 die unsignierte XPI direkt zum Download an. Zum temporären Testen in `about:debugging#/runtime/this-firefox` **Temporäres Add-on laden** wählen und die XPI öffnen. Für eine dauerhafte Installation in regulärem Firefox ist weiterhin eine Mozilla-Signatur erforderlich.
[English](README.md) | [Datenschutz](PRIVACY.md) | [Sicherheit](SECURITY.md) | [Changelog](CHANGELOG.md)

Firefox-Erweiterung zum automatischen Bereinigen der Browser-Historie und zum sofortigen Löschen einzelner Seiten.

## Funktionen

- Automatische Bereinigung nach konfigurierbarem Zeitraum.
- Vor manueller globaler Bereinigung zeigt eine Vorschau Zeitraum, Datenarten und Beispiel-Domains.
- Sofortiges Löschen der aktuellen Seite über das Popup.
- Regeln, Ausnahmen und Whitelist für Domain-Bereinigung.
- Die letzte Regeländerung oder Cookie-Ausnahme lässt sich wiederherstellen, auch beim Wechsel zwischen Domain und Subdomains. Gelöschte Historie bleibt gelöscht.
- Das optionale Symbol zählt Besuche der aktuellen Domain unter den ersten 9.999 Suchtreffern und zeigt ab 1.000 Besuchen „999+“.
- Optionaler NSFW-Filter auf Basis einer OISD-Domainliste.
- Statistik und Export/Import der Einstellungen.

## Private Fenster

Die öffentliche Release-Kandidatenversion ist in privaten Firefox-Fenstern nicht verfügbar. Damit wird eine Vermischung von privaten und normalen Browserdaten im gemeinsamen Erweiterungsspeicher verhindert. Unterstützung für private Fenster setzt eine gesondert geprüfte Speichertrennung voraus.

## Installation

Die Erweiterung nutzt die Add-on-ID `history-manager@combined.local`.

- Zum Testen: `about:debugging#/runtime/this-firefox` öffnen, **Temporäres Add-on laden** und die `manifest.json` aus diesem Ordner auswählen.
- Für eine dauerhafte Installation muss das XPI signiert werden. Eine normale Firefox-Releaseversion installiert unsignierte XPIs nicht dauerhaft.

## Reproduzierbarer XPI-Build

Voraussetzung: Python 3.9 oder neuer, keine zusätzlichen Python-Pakete.

```sh
python scripts/build_xpi.py
```

Das Paket und seine SHA-256-Prüfsumme werden unter `dist/firefox-history-manager-<version>.xpi` und `dist/firefox-history-manager-<version>.xpi.sha256` erzeugt. Die Version stammt aus dem Manifest; vorhandene Dateien werden nicht überschrieben. `build-files.json` definiert explizit alle Paketdateien. Bei neuen Laufzeitdateien oder einer ausgewählten Projektlizenz muss die Liste aktualisiert werden. Der Build ist unsigniert und dient der Prüfung. Die dauerhafte Installation in Firefox erfordert eine Signierung. Identische Eingabedateien erzeugen identische ZIP-Bytes; die Firefox-Signierung ist ein separater Schritt.

## Tests

Die Tests liegen unter `tests/`. Sie laufen als eigenständige Node-Skripte:

```powershell
Get-ChildItem tests -File | Where-Object { $_.Extension -in ".mjs", ".cjs" } | ForEach-Object { node $_.FullName }
```

## Rechte

Firefox Desktop 142 oder neuer wird benötigt. Android wird nicht unterstützt. Die OISD-Netzwerkberechtigungen werden erst bei Bedarf angefordert; die eingebaute kleine Liste und die Historienfunktionen bleiben ohne Netzwerkberechtigung verfügbar.


Die Erweiterung verarbeitet Historie, Regeln und Einstellungen lokal. Die optionale OISD-Aktualisierung ruft externe Domainlisten ab; dabei entstehen normale Netzwerk-Verbindungsdaten.

Firefox unterstützt die hostnamebezogene Bereinigung für Cookies, nicht für Cache oder Formulardaten. Domain-Löschungen und automatische Besuchsregeln löschen diese beiden Datentypen daher nicht. Die explizite globale Bereinigung bleibt verfügbar.
