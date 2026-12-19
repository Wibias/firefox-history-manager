# History Manager

From version 1.9.2, download the unsigned XPI directly from [GitHub prereleases](https://github.com/Wibias/firefox-history-manager/releases). To test it temporarily, choose **Load Temporary Add-on** in `about:debugging#/runtime/this-firefox` and select the downloaded XPI. Permanent installation in standard Firefox still requires a Mozilla signature.
A Firefox extension for configurable browsing-history cleanup and immediate deletion of individual sites.

[Deutsch](README.de.md) | [Privacy](PRIVACY.md) | [Security](SECURITY.md) | [Changelog](CHANGELOG.md)

## Features

- Scheduled history cleanup with configurable retention periods.
- Manual global cleanup previews the saved time range, data types and example domains before confirmation.
- Delete the current site's history from the toolbar popup.
- Domain and URL rules, exceptions, and allowlists.
- Undo the last rule or cookie exception change, including a switch between domain and subdomain rules. This cannot recover deleted history.
- Optional toolbar badge showing visits to the current host within the first 9,999 search results, capped at 999+.
- Optional NSFW filtering with a bundled OISD list and optional online updates.
- Cleanup statistics and settings import/export.

History and cookie deletion can be irreversible. Review the selected scope and rules before enabling automatic cleanup. Firefox does not support hostname-scoped cache and form-data deletion; those data types remain available only through the separate global cleanup feature.

## Installation and development

Requires Firefox Desktop 142 or later. Android is not supported. Private-window execution is disabled in this release candidate. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `manifest.json`. This is a development installation; permanent installation in standard Firefox requires signing.

The existing extension ID is retained: `history-manager@combined.local`. Back up your rules and settings before uninstalling any previous installation.

## Permissions and privacy

History, storage, alarms, idle detection, tab information and context menus support the cleanup workflow. Optional browsing-data, download and notification permissions support the corresponding features. The OISD updater requests network access only when needed. See [PRIVACY.md](PRIVACY.md) for the reviewed data flows and remaining verification.

## Testing

Requires Node.js 22+:

```sh
node --test tests/regression.test.cjs
```

## Reproducible unsigned build

Requires Python 3.9+ (standard library only):

```sh
python scripts/build_xpi.py
```

The versioned XPI and SHA-256 checksum are written to `dist/`. The builder reads the version from the manifest, refuses overwrites and uses the explicit `build-files.json` allowlist. Identical source bytes produce identical unsigned packages. Signing is a separate step. Versioned packages are generated from source; obsolete tracked XPIs are removed from the current tree.

## Release status and licensing

Version 1.9.3 is a release candidate. See the [CI runs](https://github.com/Wibias/firefox-history-manager/actions) for native regression and package verification. Live Firefox testing, signing and final privacy/provenance review remain outstanding. The project's original code is licensed under [MIT](LICENSE). Separately licensed third-party material retains its applicable license. Public source availability is not approval of a packaged release. The bundled OISD list is separately documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
