"use strict";

const hostnameEl = document.getElementById("hostname");
const modeBadgeEl = document.getElementById("mode-badge");
const rulesIntroEl = document.getElementById("rules-intro");
const ruleDomainBtn = document.getElementById("rule-domain");
const ruleSubdomainsBtn = document.getElementById("rule-subdomains");
const rulePathBtn = document.getElementById("rule-path");
const ruleNsfwBtn = document.getElementById("rule-nsfw");
const ruleDomainPreview = document.getElementById("rule-domain-preview");
const ruleSubdomainsPreview = document.getElementById("rule-subdomains-preview");
const rulePathPreview = document.getElementById("rule-path-preview");
const pageStatusEl = document.getElementById("page-status");
const deleteNowBtn = document.getElementById("delete-now");
const deleteNowStatus = document.getElementById("delete-now-status");
const runGlobalCleanupBtn = document.getElementById("run-global-cleanup");
const globalCleanupStatus = document.getElementById("global-cleanup-status");
const globalCleanupHint = document.getElementById("global-cleanup-hint");
const matchingRulesEl = document.getElementById("matching-rules");
const noRulesEl = document.getElementById("no-rules");
const openOptionsEl = document.getElementById("open-options");
const statusEl = document.getElementById("status");
const rulesPanel = document.getElementById("rules-panel");
const visitKeepPanel = document.getElementById("visit-keep-panel");
const keepFormDataWrap = document.getElementById("keep-form-data-wrap");
const keepCookiesWrap = document.getElementById("keep-cookies-wrap");
const keepCacheWrap = document.getElementById("keep-cache-wrap");
const keepFormDataInput = document.getElementById("keep-form-data");
const keepCookiesInput = document.getElementById("keep-cookies");
const keepCacheInput = document.getElementById("keep-cache");

const pageActionButtons = [
  ruleDomainBtn,
  ruleSubdomainsBtn,
  rulePathBtn,
  ruleNsfwBtn,
  deleteNowBtn
];

let currentTab = null;
let currentUrl = null;
let currentHostname = null;
let currentMode = "blacklist";
let currentScopes = { domain: null, subdomains: null, path: null };
let visitBrowsingState = null;
let savingVisitKeep = false;

function getDomainPattern() {
  if (!currentHostname) return null;
  return domainRule(currentHostname, true);
}

function flashSuccess(button) {
  button.classList.add("success");
  window.setTimeout(() => button.classList.remove("success"), 1200);
}

function setStatus(text) {
  statusEl.textContent = text;
}

function setPageActionsEnabled(enabled) {
  for (const button of pageActionButtons) {
    button.disabled = !enabled;
  }
  rulesPanel.classList.toggle("panel-disabled", !enabled);
}

function updateRuleButtonState(button, scope, existingRule, options = {}) {
  const isWhitelist = currentMode === "whitelist";
  const labels = {
    domain: isWhitelist ? "Nur Domain behalten" : "Nur Domain löschen",
    subdomains: isWhitelist ? "Domain + Subdomains behalten" : "Domain + Subdomains löschen",
    path: isWhitelist ? "Nur dieser Pfad behalten" : "Nur dieser Pfad löschen"
  };
  const labelEl = button.querySelector(".btn-label");

  button.classList.remove("active", "active-keep", "active-delete", "secondary", "superseded");
  button.disabled = false;

  if (options.superseded) {
    button.disabled = true;
    button.dataset.action = "superseded";
    delete button.dataset.ruleId;
    labelEl.textContent = `${labels[scope]} — durch Subdomains abgedeckt`;
    button.classList.add("superseded");
    return;
  }

  if (existingRule) {
    button.dataset.action = "remove";
    button.dataset.ruleId = existingRule.id;
    labelEl.textContent = `${labels[scope]} — entfernen`;
    button.classList.add("active");
    button.classList.add(isWhitelist ? "active-keep" : "active-delete");
    return;
  }

  button.dataset.action = "add";
  delete button.dataset.ruleId;
  labelEl.textContent = labels[scope];
  button.classList.add("secondary");
}

function updatePathButtonAvailability() {
  const unavailable = !currentUrl || !pathRuleDiffersFromDomain(currentUrl);
  rulePathBtn.classList.toggle("hidden", unavailable);
  rulePathBtn.disabled = unavailable;
}

function updateScopeButtons() {
  updatePathButtonAvailability();
  const subdomainsActive = Boolean(currentScopes.subdomains);
  updateRuleButtonState(ruleDomainBtn, "domain", currentScopes.domain, {
    superseded: subdomainsActive
  });
  updateRuleButtonState(ruleSubdomainsBtn, "subdomains", currentScopes.subdomains);
  if (!rulePathBtn.disabled) {
    updateRuleButtonState(rulePathBtn, "path", currentScopes.path);
  }
}

function updateModeUi(mode) {
  currentMode = mode;
  const isWhitelist = mode === "whitelist";
  const listLabel = isWhitelist ? "Whitelist" : "Blacklist";

  modeBadgeEl.textContent = isWhitelist ? "Whitelist" : "Blacklist";
  modeBadgeEl.className = `mode-badge ${mode}`;

  rulesIntroEl.textContent = enabledPageContext()
    ? `Seite zur ${listLabel} hinzufügen oder entfernen (Auto-Löschen bei Besuch).`
    : "Öffne eine http(s)-Seite, um Regeln für die aktuelle Seite hinzuzufügen.";

  updateScopeButtons();
}

function enabledPageContext() {
  return Boolean(currentUrl && currentHostname);
}

function updateRulePreviews() {
  if (!currentUrl) {
    ruleDomainPreview.textContent = "";
    ruleSubdomainsPreview.textContent = "";
    rulePathPreview.textContent = "";
    return;
  }

  ruleDomainPreview.textContent = urlToRule(currentUrl, "domain").pattern;
  ruleSubdomainsPreview.textContent = urlToRule(currentUrl, "subdomains").pattern;
  rulePathPreview.textContent = pathRuleDiffersFromDomain(currentUrl)
    ? urlToRule(currentUrl, "path").pattern
    : "";
  updatePathButtonAvailability();
}

function describeGlobalMode(cleanup) {
  if (cleanup.mode === "all") {
    return "Gesamte Browser-Historie";
  }
  return `Einträge älter als ${cleanup.days} Tag(e)`;
}

async function loadGlobalCleanupUi() {
  const settings = await browser.runtime.sendMessage({ action: "getSettings" });
  const cleanup = settings.globalCleanup;

  if (cleanup.trigger === "manual") {
    globalCleanupHint.textContent =
      `Manueller Modus aktiv — löscht: ${describeGlobalMode(cleanup)}. Nichts läuft automatisch.`;
  } else if (cleanup.enabled) {
    globalCleanupHint.textContent =
      `Gespeicherte Einstellung: ${describeGlobalMode(cleanup)}. Auslöser: ${cleanup.trigger}. Einmaliger Lauf per Button.`;
  } else {
    globalCleanupHint.textContent =
      `Globale Auto-Bereinigung ist deaktiviert. Einmaliger Lauf mit gespeicherten Parametern (${describeGlobalMode(cleanup)}).`;
  }
}

async function loadVisitKeepUi() {
  if (!currentUrl) {
    visitKeepPanel.classList.add("hidden");
    return;
  }

  visitBrowsingState = await browser.runtime.sendMessage({
    action: "getVisitBrowsingForUrl",
    url: currentUrl
  });

  const global = visitBrowsingState.global;
  const hasAnyGlobal =
    global.formData || global.cookies || global.cache;

  if (!hasAnyGlobal) {
    visitKeepPanel.classList.add("hidden");
    return;
  }

  visitKeepPanel.classList.remove("hidden");

  keepFormDataWrap.classList.toggle("hidden", !global.formData);
  keepCookiesWrap.classList.toggle("hidden", !global.cookies);
  keepCacheWrap.classList.toggle("hidden", !global.cache);

  keepFormDataInput.disabled = !global.formData || savingVisitKeep;
  keepCookiesInput.disabled = !global.cookies || savingVisitKeep;
  keepCacheInput.disabled = !global.cache || savingVisitKeep;

  keepFormDataInput.checked = Boolean(visitBrowsingState.keep.keepFormData);
  keepCookiesInput.checked = Boolean(visitBrowsingState.keep.keepCookies);
  keepCacheInput.checked = Boolean(visitBrowsingState.keep.keepCache);
}

async function saveVisitKeepUi() {
  if (!currentUrl || !currentHostname || savingVisitKeep) return;

  const pattern = getDomainPattern();
  if (!pattern) return;

  savingVisitKeep = true;
  keepFormDataInput.disabled = true;
  keepCookiesInput.disabled = true;
  keepCacheInput.disabled = true;

  try {
    await browser.runtime.sendMessage({
      action: "setVisitBrowsingOverride",
      pattern,
      label: currentHostname,
      keep: {
        keepFormData: keepFormDataInput.checked,
        keepCookies: keepCookiesInput.checked,
        keepCache: keepCacheInput.checked
      }
    });
    setStatus(`Ausnahme für ${currentHostname} gespeichert`);
    await loadVisitKeepUi();
  } catch (error) {
    console.error(error);
    setStatus("Ausnahme konnte nicht gespeichert werden");
  } finally {
    savingVisitKeep = false;
    await loadVisitKeepUi();
  }
}

async function init() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  currentTab = tabs[0];

  await loadGlobalCleanupUi();

  if (!currentTab?.url || !/^https?:/i.test(currentTab.url)) {
    currentUrl = null;
    currentHostname = null;
    hostnameEl.textContent = "Keine Webseite aktiv";
    pageStatusEl.textContent =
      "Keine Webseite — öffne eine http(s)-Seite.";
    pageStatusEl.className = "status-line";
    setPageActionsEnabled(false);
    updateModeUi("blacklist");
    updateRulePreviews();
    visitKeepPanel.classList.add("hidden");
    return;
  }

  currentUrl = currentTab.url;
  currentHostname = new URL(currentUrl).hostname.replace(/^www[a-z0-9]?\./i, "");
  hostnameEl.textContent = currentHostname;
  setPageActionsEnabled(true);
  updateRulePreviews();
  await loadVisitKeepUi();
  await loadPageStatus();
}

async function loadPageStatus() {
  if (!currentTab?.url) return;

  const result = await browser.runtime.sendMessage({
    action: "getMatchingRules",
    url: currentTab.url
  });

  currentScopes = result.scopes ?? { domain: null, subdomains: null, path: null };
  updateModeUi(result.mode);
  matchingRulesEl.innerHTML = "";

  if (result.mode === "whitelist") {
    if (result.reason === "empty-whitelist") {
      pageStatusEl.textContent = "Whitelist ist leer – es wird nichts automatisch gelöscht.";
      pageStatusEl.className = "status-line";
    } else if (result.nsfw) {
      pageStatusEl.textContent = "NSFW — wird bei Besuch bereinigt.";
      pageStatusEl.className = "status-line delete";
    } else if (result.willDelete) {
      pageStatusEl.textContent = "Nicht auf Whitelist — wird bei Besuch gelöscht.";
      pageStatusEl.className = "status-line delete";
    } else {
      pageStatusEl.textContent = "Auf Whitelist — bleibt in der Historie.";
      pageStatusEl.className = "status-line keep";
    }
  } else if (result.nsfw) {
    pageStatusEl.textContent = "NSFW — wird bei Besuch bereinigt.";
    pageStatusEl.className = "status-line delete";
  } else if (result.willDelete) {
    pageStatusEl.textContent = "Blacklist — wird bei Besuch gelöscht.";
    pageStatusEl.className = "status-line delete";
  } else {
    pageStatusEl.textContent = "Nicht auf Blacklist.";
    pageStatusEl.className = "status-line keep";
  }

  if (!result.rules.length) {
    noRulesEl.classList.remove("hidden");
    return;
  }

  noRulesEl.classList.add("hidden");

  for (const rule of result.rules) {
    const item = document.createElement("li");
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "rule-remove";
    removeBtn.textContent = "Entfernen";
    removeBtn.title = "Regel entfernen";
    removeBtn.addEventListener("click", () => {
      void removeRuleById(rule.id);
    });

    const info = document.createElement("div");
    info.className = "rule-info";
    const label = document.createElement("strong");
    label.textContent = rule.label;
    const pattern = document.createElement("code");
    pattern.textContent = rule.pattern;
    info.append(label, document.createElement("br"), pattern);

    item.append(info, removeBtn);
    matchingRulesEl.appendChild(item);
  }
}

async function removeRuleById(id) {
  await browser.runtime.sendMessage({ action: "removeRule", id });
  const listLabel = currentMode === "whitelist" ? "Whitelist" : "Blacklist";
  setStatus(`Von ${listLabel} entfernt`);
  await loadPageStatus();
}

async function toggleRuleScope(scope) {
  if (!currentUrl) return;
  if (scope === "path" && !pathRuleDiffersFromDomain(currentUrl)) return;

  const existing = currentScopes[scope];
  if (existing) {
    await removeRuleById(existing.id);
    return;
  }

  await addRuleScope(scope);
}

async function addRuleScope(scope) {
  if (!currentUrl) return;

  const rule = urlToRule(currentUrl, scope);
  await browser.runtime.sendMessage({
    action: "addRule",
    pattern: rule.pattern,
    label: rule.label,
    scope,
    url: currentUrl
  });

  const listLabel = currentMode === "whitelist" ? "Whitelist" : "Blacklist";
  setStatus(`Zur ${listLabel} hinzugefügt: ${rule.pattern}`);
  flashSuccess(scope === "domain" ? ruleDomainBtn : scope === "subdomains" ? ruleSubdomainsBtn : rulePathBtn);
  await loadPageStatus();
}

runGlobalCleanupBtn.addEventListener("click", async () => {
  runGlobalCleanupBtn.disabled = true;
  try {
    const scope = await confirmManualCleanup();
    if (!scope) return;
    await runWithCleaningIndicator({
      button: runGlobalCleanupBtn,
      statusEl: globalCleanupStatus,
      loadingLabel: "Bereinige…",
      runningMessage: "Globale Bereinigung läuft",
      task: async () => browser.runtime.sendMessage({ action: "runGlobalCleanup", scope })
    });

    showCleaningResult(globalCleanupStatus, "Globale Bereinigung abgeschlossen.", "done");
    setStatus("Globale Bereinigung abgeschlossen");
    flashSuccess(runGlobalCleanupBtn);
  } catch (error) {
    console.error(error);
    showCleaningResult(globalCleanupStatus, error?.message || "Bereinigung fehlgeschlagen.", "error");
    setStatus("Fehler bei globaler Bereinigung");
  } finally {
    runGlobalCleanupBtn.disabled = false;
    runGlobalCleanupBtn.focus();
  }
});

deleteNowBtn.addEventListener("click", async () => {
  if (!currentHostname) return;

  try {
    const result = await runWithCleaningIndicator({
      button: deleteNowBtn,
      statusEl: deleteNowStatus,
      loadingLabel: "Lösche…",
      runningMessage: `Historie für ${currentHostname} wird gelöscht`,
      task: async () =>
        browser.runtime.sendMessage({
          action: "deleteDomain",
          hostname: currentHostname
        })
    });

    const deleted = result?.deleted ?? 0;
    const extra = result?.clearedSummary ?? [];

    let message;
    if (extra.length > 0) {
      message = `${deleted} Historie-Einträge + ${extra.join(", ")} gelöscht.`;
    } else if (deleted > 0) {
      message = `${deleted} Historie-Einträge gelöscht.`;
    } else {
      message = "Keine passenden Einträge gefunden.";
    }

    showCleaningResult(deleteNowStatus, message, "done");
    setStatus(message);
    flashSuccess(deleteNowBtn);
  } catch (error) {
    console.error(error);
    showCleaningResult(deleteNowStatus, "Löschen fehlgeschlagen.", "error");
    setStatus("Fehler beim Löschen");
  }
});

ruleDomainBtn.addEventListener("click", () => {
  void toggleRuleScope("domain");
});

ruleSubdomainsBtn.addEventListener("click", () => {
  void toggleRuleScope("subdomains");
});

rulePathBtn.addEventListener("click", () => {
  void toggleRuleScope("path");
});

ruleNsfwBtn.addEventListener("click", async () => {
  if (!currentHostname) return;

  await browser.runtime.sendMessage({
    action: "addNsfwDomain",
    domain: currentHostname
  });

  setStatus(`NSFW-Domain gespeichert: ${currentHostname}`);
  flashSuccess(ruleNsfwBtn);
  await loadPageStatus();
});

openOptionsEl.addEventListener("click", (event) => {
  event.preventDefault();
  browser.runtime.openOptionsPage();
});

for (const input of [keepFormDataInput, keepCookiesInput, keepCacheInput]) {
  input.addEventListener("change", () => {
    void saveVisitKeepUi();
  });
}

const automationPause = document.getElementById("automation-pause");
const automationPauseStatus = document.getElementById("automation-pause-status");
const automationPreview = document.getElementById("automation-preview");
const automationReasons = {
  "empty-whitelist": "Whitelist leer", whitelisted: "Whitelist",
  "not-whitelisted": "nicht auf der Whitelist", nsfw: "NSFW-Regel",
  blacklisted: "Blacklist", "not-listed": "keine Löschregel"
};

function showAutomationPause(until) {
  const paused = until > Date.now();
  automationPause.value = paused ? (until - Date.now() > 7200000 ? "24" : "2") : "0";
  automationPauseStatus.textContent = paused
    ? "Pausiert bis " + new Date(until).toLocaleString("de-DE") + ". Manuelles Löschen bleibt möglich."
    : "Zeit- und Besuchsautomatik nicht pausiert.";
}
automationPause?.addEventListener("change", async () => {
  try {
    const settings = await browser.runtime.sendMessage({action:"pauseAutomaticCleanup",hours:Number(automationPause.value)});
    showAutomationPause(settings.automaticPauseUntil);
  } catch {
    automationPauseStatus.textContent = "Pause konnte nicht geändert werden.";
  }
});
if (automationPause) browser.runtime.sendMessage({action:"getSettings"})
  .then(settings => showAutomationPause(settings.automaticPauseUntil))
  .catch(() => { automationPauseStatus.textContent = "Pausenstatus nicht verfügbar."; });

document.getElementById("preview-automation")?.addEventListener("click", async () => {
  automationPreview.hidden = false;
  automationPreview.textContent = "Stichprobe wird geladen…";
  try {
    const rows = await browser.runtime.sendMessage({action:"previewVisitRules"});
    const note = document.createElement("p");
    note.textContent = "Stichprobe zuletzt besuchter URLs. Regeln bei einem Besuch ausgewertet, unabhängig von Pausen. Nichts wurde gelöscht.";
    const list = document.createElement("ul");
    for (const row of rows) {
      const item = document.createElement("li");
      item.textContent = [row.domain, row.willDelete ? "würde gelöscht" : "bleibt",
        automationReasons[row.reason] || row.reason, ...row.ruleLabels,
        ...(row.cookies ? ["Cookie-Löschung konfiguriert"] : [])].join(" · ");
      list.append(item);
    }
    if (!rows.length) note.textContent = "Keine geeigneten Historieneinträge für die Stichprobe.";
    automationPreview.replaceChildren(note, list);
  } catch {
    automationPreview.textContent = "Probelauf fehlgeschlagen.";
  }
});
const cleanupOverview = document.getElementById("cleanup-overview");
if (cleanupOverview) void browser.runtime.sendMessage({action:"cleanupOverview"}).then(data => {
  const triggers = {idle:"bei Leerlauf",startup:"beim Firefox-Start",timer:"per Timer",manual:"manuell",disabled:"aus"};
  const last = data.last ? new Date(data.last.at).toLocaleString("de-DE") +
    " (" + (triggers[data.last.trigger] || data.last.trigger) + ")" : "kein Lauf protokolliert";
  const next = data.pauseUntil > Date.now() ? "pausiert" : data.next
    ? new Date(data.next).toLocaleString("de-DE") : (triggers[data.trigger] || "unbekannt");
  cleanupOverview.textContent = "Zuletzt: " + last + " · Nächster Lauf: " + next +
    (data.last?.browsingSummary?.length ? " · Zusätzlich: " + data.last.browsingSummary.join(", ") : "") +
    (data.last?.browsingDataSkipped ? " · Zusätzliche Browserdaten im gewählten Zeitraum nicht gelöscht." : "");
}).catch(() => { cleanupOverview.textContent = "Bereinigungsübersicht nicht verfügbar."; });
void init();
