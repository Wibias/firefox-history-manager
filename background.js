"use strict";

const GLOBAL_ALARM = "history-manager-global-cleanup";

let currentSettings = null;
let idleListenerActive = false;
let settingsRefreshQueue = Promise.resolve();
let configuredGlobalCleanup = null;
let configuredNsfwAlarm = null;
let configuredMenuMode = null;

function getMinIntervalMs(settings) {
  return Math.max(1, settings.globalCleanup.timerMinutes) * 60 * 1000;
}

function isWithinCleanupCooldown(settings) {
  const lastRun = settings.stats.lastGlobalRun;
  if (!lastRun) return false;
  return Date.now() - lastRun < getMinIntervalMs(settings);
}

function shouldRespectCleanupCooldown(settings, force) {
  if (force) return false;
  const trigger = settings.globalCleanup.trigger;
  return trigger === "idle" || trigger === "startup" || trigger === "timer";
}

// Serialize refreshes and avoid rebuilding large caches, alarms or menus for
// unrelated changes. In particular, statistics never trigger this path.
function refreshSettings() {
  const operation = settingsRefreshQueue.catch(() => {}).then(async () => {
    const settings = await getSettings();
    currentSettings = settings;

    let listDownloaded = false;
    if (settings.nsfwFilter.enabled) {
      await loadNsfwDomainCache(); // metadata-only read when list is unchanged
      listDownloaded = await ensureNsfwListLoaded(settings);
    } else if (nsfwDomainSet.size) {
      unloadNsfwDomainCache();
    }

    // Only read settings again when an automatic download actually changed them.
    currentSettings = listDownloaded ? await getSettings() : settings;
    const cleanupKey = JSON.stringify(currentSettings.globalCleanup);
    if (configuredGlobalCleanup !== cleanupKey) {
      await configureTriggers();
      configuredGlobalCleanup = cleanupKey;
    }
    const nsfwAlarmKey = JSON.stringify([
      currentSettings.nsfwFilter.enabled,
      currentSettings.nsfwFilter.autoUpdateList
    ]);
    if (configuredNsfwAlarm !== nsfwAlarmKey) {
      await configureNsfwUpdateAlarm(currentSettings);
      configuredNsfwAlarm = nsfwAlarmKey;
    }
    if (configuredMenuMode !== currentSettings.autoDeleteMode) {
      await setupContextMenus(currentSettings);
      configuredMenuMode = currentSettings.autoDeleteMode;
    }
    return currentSettings;
  });
  settingsRefreshQueue = operation;
  return operation;
}

async function ensureNsfwListLoaded(settings) {
  if (!settings.nsfwFilter?.enabled) return false;
  if (nsfwDomainSet.size > 0 &&
      (!loadedNsfwListSize || loadedNsfwListSize === settings.nsfwFilter.listSize)) return false;

  try {
    const result = await fetchAndStoreOisdList(settings.nsfwFilter.listSize);
    await saveSettings({
      nsfwFilter: {
        listUpdatedAt: Date.now(),
        listEntryCount: result.count
      }
    });
    return true;
  } catch (error) {
    console.warn("[History Manager] NSFW-Liste konnte nicht automatisch geladen werden:", error);
    return false;
  }
}

async function configureTriggers() {
  await browser.alarms.clear(GLOBAL_ALARM);

  if (idleListenerActive) {
    browser.idle.onStateChanged.removeListener(onIdleStateChanged);
    idleListenerActive = false;
  }

  const cleanup = currentSettings.globalCleanup;
  if (!cleanup.enabled) return;

  switch (cleanup.trigger) {
    case "timer":
      await browser.alarms.create(GLOBAL_ALARM, {
        delayInMinutes: 1,
        periodInMinutes: Math.max(1, cleanup.timerMinutes)
      });
      break;
    case "idle":
      browser.idle.setDetectionInterval(Math.max(15, cleanup.idleSeconds));
      browser.idle.onStateChanged.addListener(onIdleStateChanged);
      idleListenerActive = true;
      break;
    case "manual":
    case "startup":
    default:
      break;
  }
}

function onIdleStateChanged(state) {
  if (state === "idle") {
    void executeGlobalCleanup();
  }
}

async function isAutomaticCleanupPaused() {
  const { automaticPauseUntil } = await browser.storage.local.get("automaticPauseUntil");
  return Number.isSafeInteger(automaticPauseUntil) && automaticPauseUntil > Date.now();
}

async function previewVisitRules() {
  const settings = await getSettings();
  const recent = await browser.history.search({ text: "", startTime: 0, maxResults: 40 });
  return recent.filter(item => item.url && isWebPage(item.url)).slice(0, 12).map(item => {
    const decision = resolveAutoDelete(item.url, settings, {
      isNsfw: url => isNsfwUrl(url, settings)
    });
    const rules = settings.autoDeleteRules.filter(rule => rule.enabled && matchesRule(item.url, rule.pattern));
    return {
      domain: getHostname(item.url),
      willDelete: decision.willDelete,
      reason: decision.reason,
      ruleLabels: rules.map(rule => rule.label || rule.pattern),
      cookies: decision.willDelete && resolveVisitBrowsingFlags(item.url, settings).cookies
    };
  });
}

async function executeGlobalCleanup(force = false, confirmedScope = null) {
  const settings = await getSettings();
  if (!force && !settings.globalCleanup.enabled) return { skipped: true, reason: "disabled" };

  if (shouldRespectCleanupCooldown(settings, force) && isWithinCleanupCooldown(settings)) {
    return { skipped: true, reason: "cooldown" };
  }

  const scope = force ? await describeManualCleanup(settings.globalCleanup) : undefined;
  if (force && !matchesManualCleanupScope(scope, confirmedScope)) {
    throw new Error("Der Löschumfang hat sich geändert. Öffne die Vorschau erneut.");
  }
  if (!force && await isAutomaticCleanupPaused()) return { skipped: true, reason: "paused" };
  const result = await runGlobalCleanup(settings, { force, scope });
  if (result.deletedBefore === 0 && settings.globalCleanup.mode !== "all") {
    return { skipped: true, reason: "nothing-to-delete", ...result };
  }

  const at = Date.now();
  await changeStats({
    lastGlobalRun:at, lastCleanupSummary:{
      at, trigger:force ? "manual" : settings.globalCleanup.trigger,
      browsingSummary:result.browsingSummary || [],
      browsingDataSkipped:Boolean(result.browsingDataSkipped)
    }
  }, {deletedGlobal:1});

  await notifyCleanup(settings, result);
  return result;
}

async function updateTabBadge(tabId, url) {
  if (!currentSettings?.showVisitBadge || !isWebPage(url)) {
    await browser.action.setBadgeText({ text: "", tabId });
    return;
  }

  const hostname = getHostname(url);
  const results = await browser.history.search({
    text: hostname,
    maxResults: 9999,
    startTime: 0
  });

  const count = results.length;
  await browser.action.setBadgeText({
    text: count > 0 ? String(count > 999 ? "999+" : count) : "",
    tabId
  });
  await browser.action.setBadgeBackgroundColor({ color: "#c0392b", tabId });
}

async function handleVisited(historyItem) {
  const settings = currentSettings ?? (await getSettings());
  const url = historyItem.url;
  if (!url || !isWebPage(url)) return;

  const decision = resolveAutoDelete(url, settings, {
    isNsfw: (targetUrl) => isNsfwUrl(targetUrl, settings)
  });
  if (!decision.willDelete || await isAutomaticCleanupPaused()) return;

  await browser.history.deleteUrl({ url });

  const hostname = getHostname(url);
  if (hostname) {
    const visitFlags = resolveVisitBrowsingFlags(url, settings);
    if (visitFlags.formData || visitFlags.cookies || visitFlags.cache) {
      await clearDomainBrowsingData(hostname, visitFlags);
    }
  }

  await incrementStats({
    deletedOnVisit: 1,
    ...(decision.nsfw ? { deletedNsfw: 1 } : {})
  });
}

async function setupContextMenus(settings = currentSettings) {
  const mode = settings?.autoDeleteMode === "whitelist" ? "whitelist" : "blacklist";
  const addSiteTitle =
    mode === "whitelist"
      ? "Whitelist: Domain hinzufügen / entfernen"
      : "Blacklist: Domain hinzufügen / entfernen";
  const addSubdomainTitle =
    mode === "whitelist"
      ? "Whitelist: Domain + Subdomains hinzufügen / entfernen"
      : "Blacklist: Domain + Subdomains hinzufügen / entfernen";

  await browser.contextMenus.removeAll();
  {
    browser.contextMenus.create({
      id: "hm-delete-site",
      title: "Historie für diese Seite löschen",
      contexts: ["page"]
    });
    browser.contextMenus.create({
      id: "hm-auto-delete-site",
      title: addSiteTitle,
      contexts: ["page"]
    });
    browser.contextMenus.create({
      id: "hm-auto-delete-site-sub",
      title: addSubdomainTitle,
      contexts: ["page"]
    });
    browser.contextMenus.create({
      id: "hm-nsfw-domain",
      title: "Als NSFW-Domain merken (Auto-Löschen)",
      contexts: ["page"]
    });
  }
}

browser.runtime.onInstalled.addListener(async (details) => {
  await browser.action.enable();
  await refreshSettings();

  if (details.reason === "install") {
    browser.runtime.openOptionsPage();
  }
});

browser.runtime.onStartup.addListener(async () => {
  await browser.action.enable();
  await refreshSettings();
  if (currentSettings.globalCleanup.enabled && currentSettings.globalCleanup.trigger === "startup") {
    await executeGlobalCleanup();
  }
});

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === GLOBAL_ALARM) {
    void executeGlobalCleanup();
    return;
  }

  if (alarm.name === NSFW_UPDATE_ALARM) {
    void (async () => {
      const settings = await getSettings();
      if (!settings.nsfwFilter.enabled || !settings.nsfwFilter.autoUpdateList) return;

      try {
        const result = await fetchAndStoreOisdList(settings.nsfwFilter.listSize);
        await saveSettings({
          nsfwFilter: {
            listUpdatedAt: Date.now(),
            listEntryCount: result.count
          }
        });
      } catch (error) {
        console.warn("[History Manager] NSFW-Listen-Update fehlgeschlagen:", error);
      }
    })();
  }
});

browser.history.onVisited.addListener((historyItem) => {
  void handleVisited(historyItem);
});

// Avoid allocating a fresh key-set for every history-statistics event.
const SETTINGS_REFRESH_KEYS = new Set([
  ...SETTINGS_KEYS.filter((key) => key !== "stats"),
  NSFW_DOMAIN_META_KEY,
  NSFW_DOMAIN_LEGACY_KEY
]);
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  // Ignore stats and chunk updates. Only the committed metadata can change
  // the active NSFW list; other settings are small and cheap to re-read.
  if (Object.keys(changes).some((key) => SETTINGS_REFRESH_KEYS.has(key))) {
    void refreshSettings().catch((error) => console.error("[History Manager] Einstellungen:", error));
  }
});

browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" || !tab.url) return;

  if (!isWebPage(tab.url)) {
    await browser.action.setBadgeText({ text: "", tabId });
    return;
  }

  await updateTabBadge(tabId, tab.url);
});

browser.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await browser.tabs.get(activeInfo.tabId);
    if (!tab.url || !isWebPage(tab.url)) {
      await browser.action.setBadgeText({ text: "", tabId: activeInfo.tabId });
      return;
    }
    await updateTabBadge(activeInfo.tabId, tab.url);
  } catch {
    // Tab may have closed.
  }
});

browser.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.url || !isWebPage(tab.url)) return;

  const hostname = getHostname(tab.url);

  if (info.menuItemId === "hm-delete-site") {
    const settings = await getSettings();
    const visit = resolveVisitBrowsingFlags(tab.url, settings);
    await deleteDomainHistory(hostname, {
      clearFormData: visit.formData,
      clearCookies: visit.cookies,
      clearCache: visit.cache
    });
    await updateTabBadge(tab.id, tab.url);
    return;
  }

  if (info.menuItemId === "hm-auto-delete-site") {
    await serializeSettings(async () => {
    const settings = await getSettings();
    const pattern = domainRule(hostname, false);
    const existing = settings.autoDeleteRules.find(
      (rule) => rule.enabled && rule.pattern.toLowerCase() === pattern.toLowerCase()
    );
    if (existing) {
      await removeAutoDeleteRuleLocked(existing.id);
    } else {
      const broader = findSubdomainsRuleForUrl(tab.url, settings.autoDeleteRules);
      if (broader) await removeAutoDeleteRuleLocked(broader.id);
      await addAutoDeleteRuleLocked(pattern, hostname);
    }
    });
    return;
  }

  if (info.menuItemId === "hm-auto-delete-site-sub") {
    await serializeSettings(async () => {
    const settings = await getSettings();
    const pattern = domainRule(hostname, true);
    const existing = settings.autoDeleteRules.find(
      (rule) => rule.enabled && rule.pattern.toLowerCase() === pattern.toLowerCase()
    );
    if (existing) {
      await removeAutoDeleteRuleLocked(existing.id);
    } else {
      const narrower = findDomainOnlyRuleForUrl(tab.url, settings.autoDeleteRules);
      if (narrower) await removeAutoDeleteRuleLocked(narrower.id);
      await addAutoDeleteRuleLocked(pattern, `${hostname} (+ Subdomains)`);
    }
    });
    return;
  }

  if (info.menuItemId === "hm-nsfw-domain") {
    await addCustomNsfwDomain(hostname);
  }
});

browser.runtime.onMessage.addListener((message) => {
  switch (message.action) {
    case "ruleSnapshotState":
      return browser.storage.local.get("lastRuleSnapshot").then(data => ({at:data.lastRuleSnapshot?.at || null}));
    case "restoreRuleSnapshot":
      return restoreRuleSnapshot().then(async restored => { if (restored) await refreshSettings(); return restored; });
    case "cleanupOverview":
      return Promise.all([getSettings(),browser.alarms.get?.(GLOBAL_ALARM)]).then(([settings,alarm]) => ({
        last:settings.stats.lastCleanupSummary || null,
        next:alarm?.scheduledTime || null,
        trigger:settings.globalCleanup.enabled ? settings.globalCleanup.trigger : "disabled",
        pauseUntil:settings.automaticPauseUntil
      }));
    case "pauseAutomaticCleanup":
      if (![0, 2, 24].includes(message.hours)) return undefined;
      return saveSettings({automaticPauseUntil: message.hours ? Date.now() + message.hours * 3600000 : 0});
    case "previewVisitRules":
      return previewVisitRules();
    case "getSettings":
      return getSettings();
    case "importRules":
      return importRules(message.payload).then(refreshSettings);
    case "saveSettings":
      return saveSettings(message.settings).then(refreshSettings);
    case "addRule":
      return serializeSettings(async () => {
        const settings = await getSettings();

        if (message.url && message.scope === "subdomains") {
          const redundant = findDomainOnlyRuleForUrl(message.url, settings.autoDeleteRules);
          if (redundant) await removeAutoDeleteRuleLocked(redundant.id);
        } else if (message.url && message.scope === "domain") {
          const broader = findSubdomainsRuleForUrl(message.url, settings.autoDeleteRules);
          if (broader) await removeAutoDeleteRuleLocked(broader.id);
        }

        await addAutoDeleteRuleLocked(message.pattern, message.label);
      }).then(refreshSettings);
    case "removeRule":
      return removeAutoDeleteRule(message.id).then(refreshSettings);
    case "toggleRule":
      return toggleAutoDeleteRule(message.id, message.enabled).then(refreshSettings);
    case "deleteDomain":
      return getSettings().then((settings) => {
        const visit = resolveVisitBrowsingFlagsForHost(message.hostname, settings);
        return deleteDomainHistory(message.hostname, {
          clearFormData: visit.formData,
          clearCookies: visit.cookies,
          clearCache: visit.cache
        });
      });
    case "getVisitBrowsingForUrl":
      return getSettings().then((settings) => {
        const global = visitCleanupFlags(settings);
        const keep = mergeVisitBrowsingKeep(message.url, settings.visitBrowsingOverrides);
        const effective = resolveVisitBrowsingFlags(message.url, settings);
        return { global, keep, effective, visitCleanup: settings.visitCleanup };
      });
    case "setVisitBrowsingOverride":
      return upsertVisitBrowsingOverride(message.pattern, message.label, message.keep).then(
        refreshSettings
      );
    case "removeVisitBrowsingOverride":
      return removeVisitBrowsingOverride(message.id).then(refreshSettings);
    case "previewGlobalCleanup":
      return getSettings().then(settings => previewManualCleanup(settings.globalCleanup));
    case "runGlobalCleanup":
      return executeGlobalCleanup(true, message.scope);
    case "getMatchingRules":
      return getSettings().then((settings) => {
        const decision = resolveAutoDelete(message.url, settings, {
          isNsfw: (targetUrl) => isNsfwUrl(targetUrl, settings)
        });
        const matchedRules = settings.autoDeleteRules.filter(
          (rule) => rule.enabled && matchesRule(message.url, rule.pattern)
        );
        const scopes = {
          domain: findRuleForScope(message.url, settings.autoDeleteRules, "domain"),
          subdomains: findRuleForScope(message.url, settings.autoDeleteRules, "subdomains"),
          path: findRuleForScope(message.url, settings.autoDeleteRules, "path")
        };
        return { ...decision, rules: matchedRules, scopes };
      });
    case "updateNsfwList":
      return getSettings().then(async (settings) => {
        const listSize = message.listSize ?? settings.nsfwFilter.listSize ?? "small";
        const draft = message.nsfwDraft;
        const result = await fetchAndStoreOisdList(listSize);

        const nextFilter = {
          listSize: result.listSize,
          listUpdatedAt: Date.now(),
          listEntryCount: result.count
        };

        if (draft) {
          nextFilter.enabled = Boolean(draft.enabled);
          nextFilter.useKeywords = Boolean(draft.useKeywords);
          nextFilter.autoUpdateList = Boolean(draft.autoUpdateList);
          nextFilter.listSize = draft.listSize === "full" ? "full" : "small";
          nextFilter.customDomains = Array.isArray(draft.customDomains)
            ? draft.customDomains
            : settings.nsfwFilter.customDomains;
        }

        await saveSettings({ nsfwFilter: nextFilter });
        await configureNsfwUpdateAlarm(await getSettings());
        return result;
      });
    case "requestNsfwNetworkPermission": // Legacy message: check only; permission requests belong to UI clicks.
    case "hasNsfwNetworkPermission":
      return hasNsfwNetworkPermission(message.listSize);
    case "purgeNsfwHistory":
      return getSettings().then(async (settings) => {
        const result = await purgeNsfwFromHistory(settings);
        if (result.deleted > 0) {
          await incrementStats({ deletedNsfw: result.deleted });
        }
        return result;
      });
    case "addNsfwDomain":
      return addCustomNsfwDomain(message.domain).then(refreshSettings);
    default:
      return undefined;
  }
});

void (async () => {
  await browser.action.enable();
  await refreshSettings();
})();
