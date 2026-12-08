# Privacy information

**Status:** Source-based draft for public-release review. Applies to the code under review, not to the existing XPI. Do not treat this document as an approved AMO data declaration.

## Data handled

- Firefox history: URLs and visit timestamps are read to apply user-configured rules and perform cleanup.
- Extension storage: cleanup settings, domain rules, exceptions, custom filter domains, cached OISD lists and aggregate cleanup counts are stored locally.
- Optional browser-data cleanup: explicitly configured cookie, cache, form-data and download-record removal uses Firefox APIs. Domain-scoped cleanup is limited to cookies; global cleanup is separate.
- Exported rules are files created at the user's request. They may contain private domains.

## Network access

The optional filter-list updater downloads domain lists from `nsfw.oisd.nl`, `nsfw-small.oisd.nl` and an OISD repository on `raw.githubusercontent.com`. It can perform scheduled updates when enabled. The bundled small list works without network access. The requests use fixed list URLs, not browsing-history URLs or user rule values. The remote services can observe connection metadata such as IP addresses. The bundled list is documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Control and retention

Users can change rules, disable automatic cleanup or list updates and revoke optional permissions in Firefox. Uninstalling the extension can remove its local storage. Previously deleted history and browsing data cannot be recovered by the extension.

## Private browsing

The release candidate explicitly declares `incognito: not_allowed` in its manifest. Private-window execution is disabled because isolation of shared extension storage has not been verified. This is a release scope limitation, not a claim that the extension supports private browsing safely.

## Supported Firefox versions

Firefox Desktop 142 or later. Android compatibility is not declared or tested.

## Manifest data declaration

The manifest declares no data collection/transmission (`required: ["none"]`). This is based on the source review of local processing and fixed-URL filter downloads that do not include history or user rule data; it does not mean the extension never accesses local personal information. A packaged network-traffic test is still required.

## Release verification still required

Confirm the actual packaged network traffic, absence of developer-operated collection/telemetry, private-window handling and the accuracy of the manifest data declaration. Review the list update permission prompt and network-denied path in Firefox before public distribution.
