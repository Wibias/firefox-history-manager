"use strict";

const DEFAULTS = {
  automaticPauseUntil: 0,
  globalCleanup: {
    enabled: false,
    mode: "days",
    days: 30,
    trigger: "manual",
    timerMinutes: 60,
    idleSeconds: 300,
    deleteDownloads: false,
    deleteFormData: false,
    deleteCookies: false,
    deleteCache: false
  },
  visitCleanup: {
    formData: false,
    cookies: false,
    cache: false
  },
  visitBrowsingOverrides: [],
  autoDeleteRules: [],
  autoDeleteMode: "blacklist",
  showVisitBadge: false,
  notifications: false,
  stats: {
    deletedOnVisit: 0,
    deletedGlobal: 0,
    deletedNsfw: 0,
    lastGlobalRun: null
  },
  nsfwFilter: {
    enabled: false,
    useKeywords: true,
    autoUpdateList: true,
    listSize: "small",
    customDomains: [],
    listUpdatedAt: null,
    listEntryCount: 0
  }
};

// The NSFW domain chunks are intentionally excluded: a full get(null) can copy
// several megabytes for every history visit or UI request.
const SETTINGS_KEYS = Object.keys(DEFAULTS);

async function getSettings() {
  const data = await browser.storage.local.get(SETTINGS_KEYS);
  return mergeSettings(data);
}

function mergeSettings(data) {
  const globalCleanup = { ...DEFAULTS.globalCleanup, ...data.globalCleanup };
  if (globalCleanup.mode === "days") {
    globalCleanup.days = Math.max(1, Number.parseInt(String(globalCleanup.days), 10) || 30);
  }
  if (!["manual", "timer", "startup", "idle"].includes(globalCleanup.trigger)) {
    globalCleanup.trigger = DEFAULTS.globalCleanup.trigger;
  }
  globalCleanup.timerMinutes = Math.min(
    10080,
    Math.max(1, Number.parseInt(String(globalCleanup.timerMinutes), 10) || DEFAULTS.globalCleanup.timerMinutes)
  );
  globalCleanup.idleSeconds = Math.min(
    3600,
    Math.max(15, Number.parseInt(String(globalCleanup.idleSeconds), 10) || DEFAULTS.globalCleanup.idleSeconds)
  );

  const nsfwFilter = { ...DEFAULTS.nsfwFilter, ...data.nsfwFilter };
  nsfwFilter.customDomains = Array.isArray(nsfwFilter.customDomains)
    ? nsfwFilter.customDomains.map((domain) => String(domain).trim().toLowerCase()).filter(Boolean)
    : [];
  nsfwFilter.listSize = nsfwFilter.listSize === "full" ? "full" : "small";

  // Legacy preferences must not enable an unsupported domain-scoped removal.
  const visitCleanup = { ...DEFAULTS.visitCleanup, ...data.visitCleanup, formData: false, cache: false };
  const visitBrowsingOverrides = Array.isArray(data.visitBrowsingOverrides)
    ? data.visitBrowsingOverrides.map(normalizeVisitBrowsingOverride).filter(Boolean)
    : [];

  return {
    automaticPauseUntil: Number.isSafeInteger(data.automaticPauseUntil) ? data.automaticPauseUntil : 0,
    globalCleanup,
    visitCleanup,
    visitBrowsingOverrides,
    autoDeleteRules: Array.isArray(data.autoDeleteRules) ? data.autoDeleteRules : [],
    autoDeleteMode: data.autoDeleteMode === "whitelist" ? "whitelist" : "blacklist",
    showVisitBadge: data.showVisitBadge ?? DEFAULTS.showVisitBadge,
    notifications: data.notifications ?? DEFAULTS.notifications,
    nsfwFilter,
    stats: { ...DEFAULTS.stats, ...data.stats }
  };
}

let settingsWriteQueue = Promise.resolve();
function serializeSettings(operation) {
  const result = settingsWriteQueue.then(operation);
  settingsWriteQueue = result.catch(() => {});
  return result;
}
function saveSettings(partial) { return serializeSettings(() => saveSettingsLocked(partial)); }
function makeRuleSnapshot(settings) {
  return {at:Date.now(), mode:settings.autoDeleteMode,
    rules:settings.autoDeleteRules, overrides:settings.visitBrowsingOverrides};
}

function restoreRuleSnapshot() {
  return serializeSettings(async () => {
    const { lastRuleSnapshot } = await browser.storage.local.get("lastRuleSnapshot");
    if (!lastRuleSnapshot || !Array.isArray(lastRuleSnapshot.rules) ||
        !Array.isArray(lastRuleSnapshot.overrides) ||
        !["whitelist","blacklist"].includes(lastRuleSnapshot.mode)) return false;
    const current = await getSettings();
    await browser.storage.local.set({
      autoDeleteMode:lastRuleSnapshot.mode,
      autoDeleteRules:lastRuleSnapshot.rules,
      visitBrowsingOverrides:lastRuleSnapshot.overrides,
      lastRuleSnapshot:makeRuleSnapshot(current)
    });
    return true;
  });
}

async function saveSettingsLocked(partial, current = null) {
  current ??= await getSettings();
  const next = {
    ...current,
    ...partial,
    globalCleanup: { ...current.globalCleanup, ...partial.globalCleanup },
    visitCleanup: { ...current.visitCleanup, ...partial.visitCleanup, formData: false, cache: false },
    nsfwFilter: { ...current.nsfwFilter, ...partial.nsfwFilter },
    stats: { ...current.stats, ...partial.stats }
  };
  // Update only the keys supplied by the caller. Writing all settings caused
  // unrelated onChanged events and unnecessarily rewrote the entire settings tree.
  const changed = {};
  for (const key of Object.keys(partial)) {
    if (SETTINGS_KEYS.includes(key)) changed[key] = next[key];
  }
  if ((changed.autoDeleteMode !== undefined && changed.autoDeleteMode !== current.autoDeleteMode) ||
      Object.hasOwn(changed, "autoDeleteRules") || Object.hasOwn(changed, "visitBrowsingOverrides")) {
    changed.lastRuleSnapshot = makeRuleSnapshot(current);
  }
  if (Object.keys(changed).length) {
    await browser.storage.local.set(changed);
  }
  return next;
}

// Firefox storage has no atomic increment. Serialize statistics updates so
// simultaneous history.onVisited events cannot overwrite each other's counts.

function changeStats(changes = {}, increments = {}) {
  return serializeSettings(async () => {
    const stored = await browser.storage.local.get("stats");
    const stats = { ...DEFAULTS.stats, ...stored.stats, ...changes };
    for (const [key, amount] of Object.entries(increments)) {
      stats[key] = (Number(stats[key]) || 0) + amount;
    }
    await browser.storage.local.set({ stats });
    return stats;
  });
}

function updateStats(partial) {
  return changeStats(partial);
}

function incrementStats(increments) {
  return changeStats({}, increments);
}

function addAutoDeleteRule(pattern, label, { url, scope, toggle = false } = {}) {
  return serializeSettings(async () => {
    const settings = await getSettings();
    const rules = settings.autoDeleteRules;
    const existing = rules.find(rule => rule.pattern.toLowerCase() === pattern.toLowerCase());
    if (existing?.enabled && toggle) {
      return saveSettingsLocked({ autoDeleteRules: rules.filter(rule => rule !== existing) }, settings);
    }

    // A scope switch must not expose an intermediate rule set (especially
    // for allowlists) or create a second undo step.
    let replaced;
    if (url && scope === "subdomains") replaced = findDomainOnlyRuleForUrl(url, rules);
    if (url && scope === "domain") replaced = findSubdomainsRuleForUrl(url, rules);
    if (existing?.enabled && !replaced) return settings;
    const next = rules.filter(rule => rule !== replaced);
    if (existing) {
      next[next.indexOf(existing)] = { ...existing, enabled: true };
    } else {
      next.push({ id: crypto.randomUUID(), pattern, label: label || pattern, enabled: true, createdAt: Date.now() });
    }
    return saveSettingsLocked({ autoDeleteRules: next }, settings);
  });
}

function removeAutoDeleteRule(id) {
  return serializeSettings(async () => {
    const settings = await getSettings();
    const rules = settings.autoDeleteRules.filter(rule => rule.id !== id);
    if (rules.length === settings.autoDeleteRules.length) return settings;
    return saveSettingsLocked({ autoDeleteRules: rules }, settings);
  });
}

function toggleAutoDeleteRule(id, enabled) {
  return serializeSettings(async () => {
    const settings = await getSettings();
    const rule = settings.autoDeleteRules.find(item => item.id === id);
    if (!rule || rule.enabled === enabled) return settings;
    const rules = settings.autoDeleteRules.map(item => item === rule ? { ...item, enabled } : item);
    return saveSettingsLocked({ autoDeleteRules: rules }, settings);
  });
}

function normalizeVisitBrowsingOverride(entry) {
  if (!entry?.pattern) return null;
  const pattern = String(entry.pattern).trim();
  if (!pattern) return null;

  return {
    id: entry.id || crypto.randomUUID(),
    pattern,
    label: String(entry.label || pattern).trim() || pattern,
    keepFormData: Boolean(entry.keepFormData),
    keepCookies: Boolean(entry.keepCookies),
    keepCache: Boolean(entry.keepCache),
    createdAt: entry.createdAt ?? Date.now(),
    updatedAt: entry.updatedAt ?? Date.now()
  };
}

function upsertVisitBrowsingOverride(pattern, label, keep) { return serializeSettings(() => upsertVisitBrowsingOverrideLocked(pattern, label, keep)); }
async function upsertVisitBrowsingOverrideLocked(pattern, label, keep) {
  const settings = await getSettings();
  const normalizedPattern = String(pattern).trim();
  const keepFormData = Boolean(keep?.keepFormData);
  const keepCookies = Boolean(keep?.keepCookies);
  const keepCache = Boolean(keep?.keepCache);

  const existing = settings.visitBrowsingOverrides.find(
    (entry) => entry.pattern.toLowerCase() === normalizedPattern.toLowerCase()
  );

  if (!keepFormData && !keepCookies && !keepCache) {
    if (!existing) return settings;
    const overrides = settings.visitBrowsingOverrides.filter((entry) => entry.id !== existing.id);
    return saveSettingsLocked({ visitBrowsingOverrides: overrides }, settings);
  }

  const nextLabel = String(label || existing?.label || normalizedPattern).trim() || normalizedPattern;
  if (existing && existing.keepFormData === keepFormData && existing.keepCookies === keepCookies &&
      existing.keepCache === keepCache && existing.label === nextLabel) return settings;

  const nextEntry = existing
    ? {
        ...existing,
        keepFormData,
        keepCookies,
        keepCache,
        label: nextLabel,
        updatedAt: Date.now()
      }
    : normalizeVisitBrowsingOverride({
        id: crypto.randomUUID(),
        pattern: normalizedPattern,
        label: label || normalizedPattern,
        keepFormData,
        keepCookies,
        keepCache,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });

  const overrides = existing
    ? settings.visitBrowsingOverrides.map((entry) =>
        entry.id === existing.id ? nextEntry : entry
      )
    : [...settings.visitBrowsingOverrides, nextEntry];

  return saveSettingsLocked({ visitBrowsingOverrides: overrides }, settings);
}

function removeVisitBrowsingOverride(id) { return serializeSettings(() => removeVisitBrowsingOverrideLocked(id)); }
async function removeVisitBrowsingOverrideLocked(id) {
  const settings = await getSettings();
  const overrides = settings.visitBrowsingOverrides.filter((entry) => entry.id !== id);
  if (overrides.length === settings.visitBrowsingOverrides.length) return settings;
  return saveSettingsLocked({ visitBrowsingOverrides: overrides }, settings);
}

// Merge imports against the latest committed data, not a snapshot in an options tab.
function importRules(payload) {
  return serializeSettings(async () => {
    if (!Array.isArray(payload?.rules)) throw new Error("Ungültige Regeldatei.");
    const current = await getSettings();
    const rules = [...current.autoDeleteRules];
    const overrides = [...current.visitBrowsingOverrides];
    const ruleKeys = new Set(rules.map(rule => rule.pattern.toLowerCase()));
    const overrideKeys = new Set(overrides.map(rule => rule.pattern.toLowerCase()));
    for (const item of payload.rules) {
      if (typeof item?.pattern !== "string" || !item.pattern.trim()) continue;
      const pattern = item.pattern.trim();
      const key = pattern.toLowerCase();
      if (ruleKeys.has(key)) continue;
      ruleKeys.add(key);
      rules.push({ id: crypto.randomUUID(), pattern, label: String(item.label || pattern), enabled: item.enabled !== false, createdAt: Date.now() });
    }
    for (const item of Array.isArray(payload.visitBrowsingOverrides) ? payload.visitBrowsingOverrides : []) {
      if (typeof item?.pattern !== "string" || !item.pattern.trim()) continue;
      const key = item.pattern.trim().toLowerCase();
      if (overrideKeys.has(key)) continue;
      overrideKeys.add(key);
      overrides.push(normalizeVisitBrowsingOverride({ ...item, id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() }));
    }
    const changes = {};
    if (rules.length !== current.autoDeleteRules.length) changes.autoDeleteRules = rules;
    if (overrides.length !== current.visitBrowsingOverrides.length) changes.visitBrowsingOverrides = overrides;
    if (["whitelist", "blacklist"].includes(payload.autoDeleteMode) && payload.autoDeleteMode !== current.autoDeleteMode) {
      changes.autoDeleteMode = payload.autoDeleteMode;
    }
    return saveSettingsLocked(changes, current);
  });
}
