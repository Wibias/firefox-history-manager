# Changelog

## 1.8.12 (release candidate)

- Require Firefox Desktop 142 or newer; Android support is not declared.
- Review the data-transmission declaration and document its scope.

Full feature and network validation and signing remain outstanding.

## 1.8.11 (release candidate)

- Render dynamic rule and cleanup text safely without HTML interpolation.
- Add Mozilla lint and temporary native Firefox installation/popup/storage smoke tests.

Full feature validation and signing remain outstanding.

## 1.8.10 (release candidate)

- Check network access separately for each OISD source and request only the selected list host and its fallback.
- Restrict domain rules to intended hostnames and prevent unsupported hostname-scoped cache and form-data deletion.
- Make OISD network access optional; retain the bundled offline list.
- Disable private-window execution pending verified storage isolation.
- Include upstream OISD license and provenance notices.
- Add a reproducible versioned unsigned XPI builder, regression CI, English documentation, privacy information and security reporting guidance.

Native CI and reproducible unsigned builds are required for this candidate. Live Firefox validation and signing remain outstanding.

## 1.8.9

Imported repository baseline. See [historical optimization notes](README-OPTIMIERUNG.md) for existing behavior. No release date is asserted.
