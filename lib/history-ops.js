"use strict";

// history.search() returns newest first. Use endTime to advance towards
// older entries. A boundary timestamp can occur on many URLs, so fetch the
// complete boundary group before continuing to older timestamps.
async function scanAllHistoryBatches(batchSize, onBatch) {
  let endTime;
  const MAX_EQUAL_TIMESTAMP_RESULTS = 100000;
  while (true) {
    const query = { text: "", startTime: 0, maxResults: batchSize };
    if (endTime !== undefined) query.endTime = endTime;
    const batch = await browser.history.search(query);
    if (!batch.length) break;

    if (batch.length === batchSize) {
      const oldest = batch[batch.length - 1]?.lastVisitTime;
      if (Number.isFinite(oldest)) {
        let boundaryLimit = Math.max(batchSize, 1000);
        let boundary;
        // Query just the boundary millisecond. Expand the result limit if
        // there are more same-time entries than fit in one request.
        do {
          boundary = await browser.history.search({
            text: "", startTime: oldest, endTime: oldest + 1, maxResults: boundaryLimit
          });
          if (boundary.length < boundaryLimit) break;
          boundaryLimit *= 2;
          if (boundaryLimit > MAX_EQUAL_TIMESTAMP_RESULTS) {
            throw new Error("Zu viele Historieneinträge mit identischer Besuchszeit.");
          }
        } while (true);

        const found = new Set(batch.map((item) => item.url));
        for (const item of boundary) {
          if (item.lastVisitTime >= oldest && item.lastVisitTime < oldest + 1 && !found.has(item.url)) {
            batch.push(item);
            found.add(item.url);
          }
        }
      }
    }

    await onBatch(batch);
    if (batch.length < batchSize) break;
    const oldest = batch.reduce(
      (min, item) => Math.min(min, item.lastVisitTime ?? Infinity), Infinity
    );
    if (!Number.isFinite(oldest) || oldest <= 0 || (endTime !== undefined && oldest >= endTime)) break;
    endTime = oldest;
  }
}

function historyEntryMatchesHost(entryUrl, hostname, includeSubdomains) {
  const entryHost = getHostname(entryUrl);
  if (!entryHost) return false;

  const root = normalizeHostname(hostname);
  if (includeSubdomains) {
    return hostnameMatchesSubdomainRoot(entryHost, root);
  }

  return entryHost === root;
}

async function deleteDomainHistory(hostname, options = {}) {
  let deleted = 0;
  const includeSubdomains = Boolean(options.includeSubdomains);
  await scanAllHistoryBatches(1000, async (batch) => {
    const toDelete = batch.filter((entry) =>
      entry.url && historyEntryMatchesHost(entry.url, hostname, includeSubdomains)
    );
    // Do not allocate a set of all historical URLs. Retain only one batch.
    for (const entry of toDelete) {
      await browser.history.deleteUrl({ url: entry.url });
      deleted += 1;
    }
  });

  const browsingFlags = {
    formData: Boolean(options.clearFormData),
    cookies: Boolean(options.clearCookies),
    cache: Boolean(options.clearCache)
  };

  const browsingResult = await clearDomainBrowsingData(hostname, browsingFlags);
  const clearedParts = summarizeBrowsingCleared(browsingResult);

  return {
    deleted,
    formDataCleared: Boolean(browsingResult.cleared?.formData),
    cookiesCleared: Boolean(browsingResult.cleared?.cookies),
    cacheCleared: Boolean(browsingResult.cleared?.cache),
    clearedSummary: clearedParts
  };
}

function globalCleanupCutoff(cleanup, now = new Date()) {
  if (cleanup.mode === "all") return 0;
  if (cleanup.mode !== "days" || !Number.isInteger(cleanup.days) || cleanup.days < 1) return null;
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() - cleanup.days);
  return end.getTime();
}

// The visit cutoff also drives execution. history.search() lists URLs
// by last visit, so this is a bounded sample, not a count of visits.
async function describeManualCleanup(cleanup) {
  const cutoff = globalCleanupCutoff(cleanup);
  if (cutoff === null) throw new Error("Ungültiger Bereinigungszeitraum.");
  const flags = cleanup.mode === "all" && await hasBrowsingDataPermission()
    ? globalBrowsingFlags(cleanup) : {};
  const downloads = Boolean(cleanup.mode === "days" && cleanup.deleteDownloads &&
    await browser.permissions.contains({ permissions: ["downloads"] }));
  return {
    mode: cleanup.mode, cutoff, downloads,
    formData: Boolean(flags.formData), cookies: Boolean(flags.cookies), cache: Boolean(flags.cache)
  };
}

async function previewManualCleanup(cleanup) {
  const scope = await describeManualCleanup(cleanup);
  const entries = await browser.history.search({
    text: "", startTime: 0, maxResults: 200,
    ...(scope.mode === "days" ? { endTime: scope.cutoff } : {})
  });
  const domains = [...new Set(entries.map(entry => getHostname(entry.url)).filter(Boolean))].slice(0, 8);
  return { scope, domains };
}

function matchesManualCleanupScope(current, confirmed) {
  return Boolean(confirmed && Object.keys(current).every(key => current[key] === confirmed[key]));
}

async function runGlobalCleanup(settings, options = {}) {
  const cleanup = settings.globalCleanup;
  if (!options.force && !cleanup.enabled) {
    return { deletedBefore: 0, browsingSummary: [] };
  }

  const cutoff = options.scope?.cutoff ?? globalCleanupCutoff(cleanup);
  if (cutoff === null) return { deletedBefore: 0, browsingSummary: [] };

  if (cleanup.mode === "all") {
    await browser.history.deleteAll();
  } else {
    await browser.history.deleteRange({ startTime: 0, endTime: cutoff });
  }
  const deletedBefore = new Date(cutoff);

  const deleteDownloads = options.scope ? options.scope.downloads : cleanup.deleteDownloads;
  if (deleteDownloads && (await browser.permissions.contains({ permissions: ["downloads"] }))) {
    await browser.downloads.erase({ endedBefore: deletedBefore.toISOString() });
  }

  // browsingData.remove({since}) deletes NEWER data, not data older than
  // the cutoff. Only support these extra data types in "all" mode.
  const browsingDataSkipped = cleanup.mode !== "all" &&
    (cleanup.deleteFormData || cleanup.deleteCookies || cleanup.deleteCache);
  const browsingResult = cleanup.mode === "all"
    ? await removeGlobalBrowsingDataSince(0, options.scope ?? globalBrowsingFlags(cleanup))
    : { cleared: {} };
  const browsingSummary = summarizeBrowsingCleared(browsingResult);

  return { deletedBefore, browsingSummary, browsingDataSkipped };
}

async function notifyCleanup(settings, result) {
  if (!settings.notifications) return;
  if (!(await browser.permissions.contains({ permissions: ["notifications"] }))) return;

  const deletedBefore = result.deletedBefore;
  let message =
    settings.globalCleanup.mode === "all"
      ? `Gesamte Historie gelöscht (${new Date().toLocaleString("de-DE")}).`
      : `Historie vor ${deletedBefore.toLocaleDateString("de-DE")} gelöscht.`;

  if (result.browsingSummary?.length) {
    message += ` Auch: ${result.browsingSummary.join(", ")}.`;
  }

  await browser.notifications.create({
    type: "basic",
    iconUrl: "icons/icon.svg",
    title: "History Manager",
    message
  });
}
