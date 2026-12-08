"use strict";

async function hasBrowsingDataPermission() {
  return browser.permissions.contains({ permissions: ["browsingData"] });
}

function hostVariants(hostname) {
  const hosts = new Set([hostname]);
  if (!hostname.startsWith("www.")) {
    hosts.add(`www.${hostname}`);
  }
  return [...hosts];
}

function buildDataTypeSet(flags) {
  const types = {};
  if (flags.formData) types.formData = true;
  if (flags.cookies) types.cookies = true;
  if (flags.cache) types.cache = true;
  return types;
}

async function removeBrowsingDataForHostnames(hostnames, flags) {
  // Firefox only supports hostname-scoped removal for specific data types.
  // Cache and form data cannot be safely scoped to a hostname.
  const skipped = { formData: Boolean(flags.formData), cache: Boolean(flags.cache) };
  const dataTypes = flags.cookies ? { cookies: true } : {};
  if (!Array.isArray(hostnames) || !hostnames.length || hostnames.some(host => typeof host !== "string" || !host.trim())) {
    return { cleared: {}, reason: "invalid-hostnames", skipped };
  }
  if (Object.keys(dataTypes).length === 0) {
    return { cleared: {}, reason: "nothing-supported", skipped };
  }

  if (!(await hasBrowsingDataPermission())) {
    return { cleared: {}, reason: "no-permission", skipped };
  }

  await browser.browsingData.remove({ since: 0, hostnames }, dataTypes);
  return { cleared: dataTypes, reason: "hostnames", skipped };
}

async function removeGlobalBrowsingDataSince(since, flags) {
  const dataTypes = buildDataTypeSet(flags);
  if (Object.keys(dataTypes).length === 0) {
    return { cleared: {}, reason: "nothing-requested" };
  }

  if (!(await hasBrowsingDataPermission())) {
    return { cleared: {}, reason: "no-permission" };
  }

  await browser.browsingData.remove({ since: since ?? 0 }, dataTypes);
  return { cleared: dataTypes, reason: "since" };
}

async function clearDomainBrowsingData(hostname, flags) {
  return removeBrowsingDataForHostnames(hostVariants(hostname), flags);
}

function visitCleanupFlags(settings) {
  const visit = settings.visitCleanup ?? {};
  return {
    formData: false,
    cookies: Boolean(visit.cookies),
    cache: false
  };
}

function getMatchingVisitBrowsingOverrides(url, overrides) {
  if (!url || !Array.isArray(overrides) || overrides.length === 0) return [];
  const hostname = getHostname(url);
  return overrides.filter(
    (entry) =>
      matchesRule(url, entry.pattern) || hostnameMatchesPattern(hostname, entry.pattern)
  );
}

function mergeVisitBrowsingKeep(url, overrides) {
  const matched = getMatchingVisitBrowsingOverrides(url, overrides);
  return {
    keepFormData: matched.some((entry) => entry.keepFormData),
    keepCookies: matched.some((entry) => entry.keepCookies),
    keepCache: matched.some((entry) => entry.keepCache),
    entries: matched
  };
}

function resolveVisitBrowsingFlags(url, settings) {
  const base = visitCleanupFlags(settings);
  const matched = getMatchingVisitBrowsingOverrides(url, settings.visitBrowsingOverrides);
  if (matched.length === 0) return base;

  return {
    formData: base.formData && !matched.some((entry) => entry.keepFormData),
    cookies: base.cookies && !matched.some((entry) => entry.keepCookies),
    cache: base.cache && !matched.some((entry) => entry.keepCache)
  };
}

function resolveVisitBrowsingFlagsForHost(hostname, settings) {
  if (!hostname) return visitCleanupFlags(settings);
  return resolveVisitBrowsingFlags(`https://${hostname}/`, settings);
}

function globalBrowsingFlags(cleanup) {
  return {
    formData: Boolean(cleanup.deleteFormData),
    cookies: Boolean(cleanup.deleteCookies),
    cache: Boolean(cleanup.deleteCache)
  };
}

function summarizeBrowsingCleared(result) {
  const parts = [];
  const cleared = result?.cleared ?? {};
  if (cleared.formData) parts.push("Suchvorschläge");
  if (cleared.cookies) parts.push("Cookies");
  if (cleared.cache) parts.push("Cache");
  return parts;
}
