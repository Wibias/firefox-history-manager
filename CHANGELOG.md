# Changelog

## 1.9.3 (release candidate)

- Restore the previous rules and cookie exceptions after changes from the popup, context menu or options. Switching scope is one undoable edit. Duplicate imports keep the previous restore point.
- Reactivate an existing disabled rule when added again, preserving its name.
- Count visits to the current host in the optional toolbar badge and ignore late results after navigation.

## 1.9.2 (release candidate)

- Fix the toolbar popup collapsing into a narrow column in Firefox and Waterfox.

## 1.9.1 (release candidate)

- Publish the unsigned XPI and its SHA-256 checksum as direct GitHub Release downloads alongside the existing ZIP.

## 1.9.0 (release candidate)

- Redesign the dark popup around the current rule, cleanup preview and automation settings.

- Add a timed pause for automatic cleanup, a read-only visit-rule sample, a local last/next cleanup summary and one-step rule snapshot restoration.
- Rule restoration does not restore deleted browsing history. The overview does not log URLs.

## 1.8.13 (release candidate)

- Refresh the History Manager icon with a green history-clock design readable at toolbar sizes.
- Preview the time range, affected data types and example domains before manual global cleanup. Reject confirmation if the scope has changed.
- Verify the original OISD snapshot byte-for-byte against the pinned upstream commit.
- Consolidate the former optimization notes into this changelog.

Unsigned preview; not a new signed release.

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

Imported repository baseline.

## 1.8.8 (historical test build)

- Read settings without loading large NSFW cache chunks; avoid rebuilding alarms and menus for stats-only changes.
- Load list updates atomically and reuse or migrate existing caches. Parse lines without a second full-sized array and release disabled in-memory filters.
- Serialize statistic updates and traverse history in batches without skipping equal timestamps.
- Limit cookies, form data and cache to the all-time global path; Firefox cannot clear these data types before a cutoff. Dated download records remain separate.

These were regression-tested with mocked browser APIs; no Firefox RAM benchmark was performed for 1.8.8.
