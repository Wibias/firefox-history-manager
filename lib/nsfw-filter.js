"use strict";

const NSFW_FETCH_ORIGINS = [
  "https://nsfw.oisd.nl/*",
  "https://nsfw-small.oisd.nl/*",
  "https://raw.githubusercontent.com/*"
];

const BUNDLED_SMALL_LIST_PATH = "data/oisd-nsfw-small.txt";

const OISD_LIST_SOURCES = {
  small: {
    label: "OISD NSFW Small",
    timeoutMs: 60_000,
    bundled: true,
    urls: [
      "https://nsfw-small.oisd.nl/domainswild2",
      "https://raw.githubusercontent.com/sjhgvr/oisd/main/domainswild2_nsfw_small.txt"
    ]
  },
  full: {
    label: "OISD NSFW (vollständig)",
    timeoutMs: 180_000,
    bundled: false,
    urls: [
      "https://nsfw.oisd.nl/domainswild2",
      "https://raw.githubusercontent.com/sjhgvr/oisd/main/domainswild2_nsfw.txt"
    ]
  }
};

const NSFW_DOMAIN_META_KEY = "nsfwDomainListMeta";
const NSFW_DOMAIN_LEGACY_KEY = "nsfwDomainList";
const NSFW_DOMAIN_CHUNK_PREFIX = "nsfwDomainList_";
const NSFW_DOMAIN_CHUNK_SIZE = 40_000;
const NSFW_UPDATE_ALARM = "history-manager-nsfw-update";

const NSFW_HOSTNAME_KEYWORDS = [
  "porn",
  "xxx",
  "xhamster",
  "xvideos",
  "redtube",
  "youporn",
  "hentai",
  "xnxx",
  "chaturbate",
  "onlyfans",
  "brazzers",
  "playboy",
  "nhentai",
  "rule34",
  "efukt",
  "porntube",
  "pornhub"
];

let nsfwDomainSet = new Set();

function normalizeDomainEntry(domain) {
  return String(domain)
    .trim()
    .toLowerCase()
    .replace(/^www[a-z0-9]?\./i, "")
    .replace(/^\*\./, "")
    .replace(/\.$/, "");
}

function* iterateTextLines(text) {
  let offset = 0;
  while (offset < text.length) {
    const newline = text.indexOf("\n", offset);
    if (newline === -1) {
      yield text.slice(offset);
      break;
    }
    yield text.slice(offset, newline);
    offset = newline + 1;
  }
}

function parseDomainsWild2List(text) {
  const domains = new Set();

  for (const line of iterateTextLines(text)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const domain = normalizeDomainEntry(trimmed);
    if (domain && domain.includes(".")) {
      domains.add(domain);
    }
  }

  return domains;
}

function parseOisdFilterList(text) {
  const domains = new Set();

  for (const line of iterateTextLines(text)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("!") || trimmed.startsWith("[")) continue;

    const match = trimmed.match(/^\|\|([^|^$]+)\^/);
    if (match) {
      const domain = normalizeDomainEntry(match[1]);
      if (domain && domain.includes(".")) {
        domains.add(domain);
      }
    }
  }

  return domains;
}

function parseOisdListText(text) {
  const domains = parseDomainsWild2List(text);
  if (domains.size > 0) return domains;
  return parseOisdFilterList(text);
}

function getOisdSource(listSize) {
  return OISD_LIST_SOURCES[listSize === "full" ? "full" : "small"];
}

async function hasNsfwSourcePermission(url) {
  try {
    const origin = new URL(url).origin + "/*";
    return NSFW_FETCH_ORIGINS.includes(origin) &&
      Boolean(await browser.permissions.contains({ origins: [origin] }));
  } catch {
    return false;
  }
}

async function hasNsfwNetworkPermission(listSize = "small") {
  for (const url of getOisdSource(listSize).urls) {
    if (await hasNsfwSourcePermission(url)) return true;
  }
  return false;
}

const MAX_REMOTE_LIST_BYTES = 64 * 1024 * 1024;
async function readBoundedListResponse(response) {
  const length = Number(response.headers?.get("content-length"));
  if (length > MAX_REMOTE_LIST_BYTES) throw new Error("Filterliste zu groß");
  if (!response.body?.getReader) throw new Error("Streaming response unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REMOTE_LIST_BYTES) throw new Error("Filterliste zu groß");
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join("");
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}
function fetchRemoteTextXHR(url, signal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const finish = (error, value) => {
      signal?.removeEventListener("abort", onAbort);
      if (error) reject(error); else resolve(value);
    };
    const onAbort = () => { xhr.abort(); finish(new DOMException("Aborted", "AbortError")); };
    if (signal?.aborted) { finish(new DOMException("Aborted", "AbortError")); return; }
    xhr.open("GET", url, true);
    xhr.overrideMimeType("text/plain");
    xhr.onprogress = (event) => {
      if (event.loaded > MAX_REMOTE_LIST_BYTES || (event.lengthComputable && event.total > MAX_REMOTE_LIST_BYTES)) {
        finish(new Error("Filterliste zu groß")); xhr.abort();
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return finish(new Error(`HTTP ${xhr.status}`));
      const text = xhr.responseText;
      if (text.length > MAX_REMOTE_LIST_BYTES) return finish(new Error("Filterliste zu groß"));
      finish(null, text);
    };
    xhr.onerror = () => finish(new TypeError("NetworkError when attempting to fetch resource."));
    xhr.onabort = () => finish(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", onAbort, { once: true });
    try { xhr.send(); } catch (error) { finish(error); }
  });
}

async function fetchRemoteText(url, signal) {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal,
      headers: { Accept: "text/plain,*/*" }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return readBoundedListResponse(response);
  } catch (error) {
    const isNetworkFailure =
      error?.name === "TypeError" ||
      String(error?.message ?? "").includes("NetworkError") ||
      String(error?.message ?? "").includes("Failed to fetch");

    if (!isNetworkFailure) throw error;
    return fetchRemoteTextXHR(url, signal);
  }
}

async function fetchBundledSmallListText() {
  const url = browser.runtime.getURL(BUNDLED_SMALL_LIST_PATH);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Eingebaute NSFW-Liste fehlt in der Extension.");
  }
  return response.text();
}

async function downloadOisdListText(listSize = "small") {
  const source = getOisdSource(listSize);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), source.timeoutMs);
  const errors = [];

  try {
    for (const url of source.urls) {
      if (!await hasNsfwSourcePermission(url)) {
        errors.push(`${url}: Netzwerk-Berechtigung fehlt.`);
        continue;
      }
      try {
        const text = await fetchRemoteText(url, controller.signal);
        const domains = parseOisdListText(text);
        if (domains.size > 0) {
          return { domains, source: url, fromNetwork: true };
        }
        errors.push(`${url}: keine Domains erkannt`);
      } catch (error) {
        errors.push(`${url}: ${error.message || error}`);
      }
    }

    if (source.bundled) {
      const text = await fetchBundledSmallListText();
      const domains = parseOisdListText(text);
      if (domains.size > 0) {
        return {
          domains,
          source: `eingebaut (${BUNDLED_SMALL_LIST_PATH})`,
          fromNetwork: false
        };
      }
      errors.push("Eingebaute Liste konnte nicht gelesen werden.");
    }

    throw new Error(
      [
        "Liste konnte nicht geladen werden.",
        "",
        ...errors,
        "",
        source.bundled
          ? "Tipp: Bei „Standard“ wird normalerweise die eingebaute Liste ohne Internet geladen."
          : "Für die vollständige Liste werden Netzwerk-Berechtigungen und Internet benötigt."
      ].join("\n")
    );
  } finally {
    clearTimeout(timeout);
  }
}

function hostnameMatchesDomainList(hostname, domainSet) {
  const host = normalizeDomainEntry(hostname);
  if (!host) return false;
  if (domainSet.has(host)) return true;

  // Walk dot boundaries without allocating an array for every hostname.
  let dot = host.indexOf(".");
  while (dot !== -1) {
    const suffix = host.slice(dot + 1);
    if (suffix.includes(".") && domainSet.has(suffix)) return true;
    dot = host.indexOf(".", dot + 1);
  }

  return false;
}

function hostnameHasNsfwKeyword(hostname) {
  const host = normalizeDomainEntry(hostname);
  if (!host) return false;
  return NSFW_HOSTNAME_KEYWORDS.some((keyword) => host.includes(keyword));
}

function matchesCustomNsfwDomain(hostname, settings) {
  // Custom domains are usually few. Avoid constructing a Set on *every* visit.
  const custom = settings.nsfwFilter?.customDomains ?? [];
  return custom.some((entry) => {
    const domain = normalizeDomainEntry(entry);
    return domain && (hostname === domain || hostname.endsWith(`.${domain}`));
  });
}

function isNsfwUrl(url, settings) {
  const filter = settings.nsfwFilter;
  if (!filter?.enabled) return false;

  const hostname = getHostname(url);
  if (!hostname) return false;

  if (matchesCustomNsfwDomain(hostname, settings)) return true;
  if (nsfwDomainSet.size > 0 && hostnameMatchesDomainList(hostname, nsfwDomainSet)) return true;
  if (filter.useKeywords && hostnameHasNsfwKeyword(hostname)) return true;

  return false;
}

// A generation-specific prefix lets us write a large list before publishing
// its metadata. Readers never see a half-written replacement.
let loadedNsfwCacheSignature = null;
let loadedNsfwListSize = null;

function unloadNsfwDomainCache() {
  nsfwDomainSet = new Set();
  loadedNsfwCacheSignature = null;
  loadedNsfwListSize = null;
}

function nsfwChunkKeys(meta) {
  if (!meta?.chunks || !Number.isSafeInteger(meta.chunks) || meta.chunks < 0 || meta.chunks > 1000) return [];
  const prefix = typeof meta.prefix === "string" && /^nsfwDomainList_v[a-f0-9]+_$/.test(meta.prefix)
    ? meta.prefix
    : NSFW_DOMAIN_CHUNK_PREFIX; // Old format, for existing installations.
  return Array.from({ length: meta.chunks }, (_, i) => `${prefix}${i}`);
}

async function loadNsfwDomainCache() {
  // Most installations have chunked data. Do not fetch the potentially large
  // legacy key unless migration really needs it.
  const metaData = await browser.storage.local.get(NSFW_DOMAIN_META_KEY);
  const meta = metaData[NSFW_DOMAIN_META_KEY];
  const signature = JSON.stringify(meta ?? null);
  if (loadedNsfwCacheSignature === signature) return nsfwDomainSet.size;

  const next = new Set();
  const keys = nsfwChunkKeys(meta);
  if (keys.length) {
    const chunks = await browser.storage.local.get(keys);
    for (const key of keys) {
      const chunk = chunks[key];
      if (typeof chunk !== "string") {
        console.warn("[History Manager] Unvollständiger NSFW-Cache:", key);
        unloadNsfwDomainCache();
        return 0;
      }
      for (const domain of iterateTextLines(chunk)) {
        if (domain) next.add(domain);
      }
    }
  } else {
    const legacyData = await browser.storage.local.get(NSFW_DOMAIN_LEGACY_KEY);
    const legacy = legacyData[NSFW_DOMAIN_LEGACY_KEY];
    if (typeof legacy === "string") {
      for (const domain of iterateTextLines(legacy)) if (domain) next.add(domain);
    } else if (Array.isArray(legacy)) {
      for (const entry of legacy) {
        const domain = normalizeDomainEntry(entry);
        if (domain) next.add(domain);
      }
    }
  }

  nsfwDomainSet = next;
  loadedNsfwCacheSignature = signature;
  loadedNsfwListSize = meta?.listSize || null;
  return next.size;
}

async function saveNsfwDomainCache(domains, listSize = "small") {
  const previous = await browser.storage.local.get([NSFW_DOMAIN_META_KEY]);
  const oldMeta = previous[NSFW_DOMAIN_META_KEY];
  const prefix = `nsfwDomainList_v${crypto.randomUUID().replace(/-/g, "")}_`;
  const payload = {};
  const lines = [];
  let chunkIndex = 0;
  let count = 0;

  for (const entry of domains) {
    const domain = normalizeDomainEntry(entry);
    if (!domain) continue;
    lines.push(domain);
    count += 1;
    if (lines.length === NSFW_DOMAIN_CHUNK_SIZE) {
      payload[`${prefix}${chunkIndex++}`] = lines.join("\n");
      lines.length = 0;
    }
  }
  if (lines.length) payload[`${prefix}${chunkIndex++}`] = lines.join("\n");
  const meta = { count, chunks: chunkIndex, prefix, listSize };

  // Commit chunks first, then the single metadata key. Until the commit,
  // existing readers keep using the old generation.
  if (chunkIndex) await browser.storage.local.set(payload);
  // Update the active cache before the metadata event is dispatched so the
  // onChanged handler cannot needlessly reconstruct it from storage.
  const oldSet = nsfwDomainSet;
  const oldSignature = loadedNsfwCacheSignature;
  const oldListSize = loadedNsfwListSize;
  nsfwDomainSet = domains;
  loadedNsfwCacheSignature = JSON.stringify(meta);
  loadedNsfwListSize = listSize;
  try {
    await browser.storage.local.set({ [NSFW_DOMAIN_META_KEY]: meta });
  } catch (error) {
    nsfwDomainSet = oldSet;
    loadedNsfwCacheSignature = oldSignature;
    loadedNsfwListSize = oldListSize;
    throw error;
  }

  const obsolete = [...nsfwChunkKeys(oldMeta), NSFW_DOMAIN_LEGACY_KEY];
  if (obsolete.length) {
    try {
      await browser.storage.local.remove(obsolete);
    } catch (error) {
      // Old chunks are harmless; do not roll back a successful new list.
      console.warn("[History Manager] Alte NSFW-Cache-Chunks konnten nicht entfernt werden:", error);
    }
  }
  return count;
}

let nsfwUpdateQueue = Promise.resolve();
async function fetchAndStoreOisdList(listSize = "small") {
  const update = nsfwUpdateQueue.catch(() => {}).then(() => performNsfwListUpdate(listSize));
  nsfwUpdateQueue = update;
  return update;
}

async function performNsfwListUpdate(listSize) {

  try {
    const downloaded = await downloadOisdListText(listSize);
    const count = await saveNsfwDomainCache(downloaded.domains, listSize);
    const sourceConfig = getOisdSource(listSize);

    return {
      count,
      source: downloaded.source,
      listSize: listSize === "full" ? "full" : "small",
      label: sourceConfig.label,
      fromNetwork: downloaded.fromNetwork
    };
  } catch (error) {
    if (error.name === "AbortError") {
      const source = getOisdSource(listSize);
      throw new Error(
        `Download abgebrochen (Timeout nach ${Math.round(source.timeoutMs / 1000)} Sekunden).`
      );
    }

    if (String(error.message ?? "").includes("QuotaExceededError")) {
      throw new Error(
        "Liste zu groß für den lokalen Speicher. Bitte „Standard (NSFW Small)“ statt „Vollständig“ wählen."
      );
    }

    throw error;
  }
}

async function configureNsfwUpdateAlarm(settings) {
  await browser.alarms.clear(NSFW_UPDATE_ALARM);

  if (!settings.nsfwFilter?.enabled || !settings.nsfwFilter?.autoUpdateList) return;

  await browser.alarms.create(NSFW_UPDATE_ALARM, {
    delayInMinutes: 60,
    periodInMinutes: 60 * 24 * 7
  });
}

async function purgeNsfwFromHistory(settings, onProgress) {
  let deleted = 0;
  let scanned = 0;

  await scanAllHistoryBatches(500, async (batch) => {
    for (const item of batch) {
      scanned += 1;
      if (!item.url || !isWebPage(item.url)) continue;
      if (!isNsfwUrl(item.url, settings)) continue;
      await browser.history.deleteUrl({ url: item.url });
      deleted += 1;
    }
    if (typeof onProgress === "function") onProgress({ deleted, scanned });
  });

  return { deleted, scanned };
}

function parseCustomDomainsText(text) {
  const domains = new Set();

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const domain = normalizeDomainEntry(trimmed);
    if (domain && domain.includes(".")) {
      domains.add(domain);
    }
  }

  return [...domains];
}

function addCustomNsfwDomain(domain) { return serializeSettings(() => addCustomNsfwDomainLocked(domain)); }
async function addCustomNsfwDomainLocked(domain) {
  const normalized = normalizeDomainEntry(domain);
  if (!normalized || !normalized.includes(".")) {
    throw new Error("Ungültige Domain.");
  }

  const settings = await getSettings();
  const custom = new Set(settings.nsfwFilter.customDomains.map(normalizeDomainEntry));
  custom.add(normalized);

  await saveSettingsLocked({
    nsfwFilter: {
      customDomains: [...custom]
    }
  });

  return getSettings();
}
