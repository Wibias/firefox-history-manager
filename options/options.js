"use strict";

const globalEnabled = document.getElementById("global-enabled");
const globalDays = document.getElementById("global-days");
const globalTrigger = document.getElementById("global-trigger");
const globalTimer = document.getElementById("global-timer");
const globalIdle = document.getElementById("global-idle");
const globalDownloads = document.getElementById("global-downloads");
const globalFormData = document.getElementById("global-form-data");
const globalCookies = document.getElementById("global-cookies");
const globalCache = document.getElementById("global-cache");
const visitFormData = document.getElementById("visit-form-data");
const visitCookies = document.getElementById("visit-cookies");
const visitCache = document.getElementById("visit-cache");
const formDataHint = document.getElementById("form-data-hint");
const notifications = document.getElementById("notifications");
const showBadge = document.getElementById("show-badge");
const timerGroup = document.getElementById("timer-group");
const timerLabel = document.getElementById("global-timer-label");
const timerHint = document.getElementById("timer-hint");
const idleGroup = document.getElementById("idle-group");
const manualGroup = document.getElementById("manual-group");
const runNowBtn = document.getElementById("run-now");
const runNowStatus = document.getElementById("run-now-status");
const applyGlobalBtn = document.getElementById("apply-global");
const discardGlobalBtn = document.getElementById("discard-global");
const globalPending = document.getElementById("global-pending");
const addRuleForm = document.getElementById("add-rule-form");
const rulePattern = document.getElementById("rule-pattern");
const ruleLabel = document.getElementById("rule-label");
const rulesBody = document.getElementById("rules-body");
const noRulesTable = document.getElementById("no-rules-table");
const noRulesFilter = document.getElementById("no-rules-filter");
const rulesFilterInput = document.getElementById("rules-filter");
const rulesCountEl = document.getElementById("rules-count");
const overridesBody = document.getElementById("overrides-body");
const noOverridesTable = document.getElementById("no-overrides-table");
const overridesHint = document.getElementById("overrides-hint");
const addOverrideForm = document.getElementById("add-override-form");
const overrideDomainInput = document.getElementById("override-domain");
const overrideAddFormDataWrap = document.getElementById("override-add-form-data-wrap");
const overrideAddCookiesWrap = document.getElementById("override-add-cookies-wrap");
const overrideAddCacheWrap = document.getElementById("override-add-cache-wrap");
const overrideAddFormDataInput = document.getElementById("override-add-form-data");
const overrideAddCookiesInput = document.getElementById("override-add-cookies");
const overrideAddCacheInput = document.getElementById("override-add-cache");
const exportRulesBtn = document.getElementById("export-rules");
const importRulesInput = document.getElementById("import-rules");
const statOnVisit = document.getElementById("stat-on-visit");
const statNsfw = document.getElementById("stat-nsfw");
const statGlobal = document.getElementById("stat-global");
const statLastRun = document.getElementById("stat-last-run");
const modeHint = document.getElementById("mode-hint");
const addRuleSubmit = document.getElementById("add-rule-submit");
const nsfwEnabled = document.getElementById("nsfw-enabled");
const nsfwKeywords = document.getElementById("nsfw-keywords");
const nsfwAutoUpdate = document.getElementById("nsfw-auto-update");
const nsfwListSize = document.getElementById("nsfw-list-size");
const nsfwCustom = document.getElementById("nsfw-custom");
const nsfwListStatus = document.getElementById("nsfw-list-status");
const nsfwUpdateListBtn = document.getElementById("nsfw-update-list");
const nsfwSaveBtn = document.getElementById("nsfw-save");
const nsfwSaveStatus = document.getElementById("nsfw-save-status");
const nsfwPurgeBtn = document.getElementById("nsfw-purge");
const nsfwPurgeStatus = document.getElementById("nsfw-purge-status");
const nsfwOptions = document.getElementById("nsfw-options");

const GLOBAL_FORM_FIELDS = [
  globalEnabled,
  globalDays,
  globalTrigger,
  globalTimer,
  globalIdle,
  globalDownloads,
  globalFormData,
  globalCookies,
  globalCache,
  notifications
];

const VISIT_CLEANUP_FIELDS = [visitFormData, visitCookies, visitCache];

let savedGlobalSnapshot = null;
let currentVisitCleanup = { formData: false, cookies: false, cache: false };
let allAutoDeleteRules = [];

function normalizeDomainPattern(input) {
  let value = String(input).trim().toLowerCase();
  if (!value) return "";

  value = value.replace(/^https?:\/\//i, "").replace(/^www[a-z0-9]?\./i, "");
  value = value.split(/[/?#]/)[0];
  if (!value) return "";

  if (!value.includes("*")) {
    value = `${value}*`;
  }
  return value;
}

function domainLabelFromPattern(pattern) {
  return String(pattern).replace(/\*+$/g, "").replace(/^\*+/g, "");
}

function triggerLabel(trigger) {
  switch (trigger) {
    case "manual":
      return "nur manuell per Button";
    case "startup":
      return "beim Browserstart";
    case "idle":
      return "bei Inaktivität";
    default:
      return "per Timer";
  }
}

function readGlobalForm() {
  return {
    enabled: globalEnabled.checked,
    mode: getSelectedMode(),
    days: Number.parseInt(globalDays.value, 10) || 30,
    trigger: globalTrigger.value,
    timerMinutes: Number.parseInt(globalTimer.value, 10) || 60,
    idleSeconds: Number.parseInt(globalIdle.value, 10) || 300,
    deleteDownloads: globalDownloads.checked,
    deleteFormData: globalFormData.checked,
    deleteCookies: globalCookies.checked,
    deleteCache: globalCache.checked,
    notifications: notifications.checked
  };
}

function readVisitCleanupForm() {
  return {
    formData: visitFormData.checked,
    cookies: visitCookies.checked,
    cache: visitCache.checked
  };
}

function writeVisitCleanupForm(snapshot) {
  visitFormData.checked = snapshot.formData;
  visitCookies.checked = snapshot.cookies;
  visitCache.checked = snapshot.cache;
}

function writeGlobalForm(snapshot) {
  globalEnabled.checked = snapshot.enabled;
  setSelectedMode(snapshot.mode);
  globalDays.value = String(snapshot.days);
  globalTrigger.value = snapshot.trigger;
  globalTimer.value = String(snapshot.timerMinutes);
  globalIdle.value = String(snapshot.idleSeconds);
  globalDownloads.checked = snapshot.deleteDownloads;
  globalFormData.checked = snapshot.deleteFormData;
  globalCookies.checked = snapshot.deleteCookies;
  globalCache.checked = snapshot.deleteCache;
  notifications.checked = snapshot.notifications;
  updateTriggerVisibility();
  void syncFormDataUi();
}

function isGlobalDirty() {
  if (!savedGlobalSnapshot) return false;
  return JSON.stringify(readGlobalForm()) !== JSON.stringify(savedGlobalSnapshot);
}

function updateApplyUi() {
  const dirty = isGlobalDirty();
  applyGlobalBtn.disabled = !dirty;
  discardGlobalBtn.disabled = !dirty;
  globalPending.classList.toggle("hidden", !dirty);
}

function describeGlobalCleanup(cleanup) {
  if (!cleanup.enabled) {
    return "Die globale Auto-Bereinigung wird deaktiviert.";
  }

  if (cleanup.mode === "all") {
    return "Bei jeder Ausführung wird die gesamte Browser-Historie gelöscht.";
  }

  return `Bei jeder Ausführung werden Einträge gelöscht, die älter als ${cleanup.days} Tag(e) sind (Auslöser: ${triggerLabel(cleanup.trigger)}).`;
}

async function requestGlobalPermissions(cleanup) {
  const needed = [];
  if (cleanup.notifications) needed.push("notifications");
  if (cleanup.deleteDownloads) needed.push("downloads");
  if (cleanup.mode === "all" && (cleanup.deleteFormData || cleanup.deleteCookies || cleanup.deleteCache)) {
    needed.push("browsingData");
  }
  if (needed.length === 0) return true;
  return browser.permissions.request({ permissions: needed });
}

async function requestVisitBrowsingPermission(visit) {
  if (!visit.formData && !visit.cookies && !visit.cache) return true;
  const has = await browser.permissions.contains({ permissions: ["browsingData"] });
  if (has) return true;
  return browser.permissions.request({ permissions: ["browsingData"] });
}

async function confirmApplyGlobal(cleanup) {
  if (!cleanup.enabled) {
    return window.confirm(
      "Globale Auto-Bereinigung deaktivieren?\n\nEs wird nichts gelöscht — geplante Bereinigungen stoppen."
    );
  }

  const triggerHint =
    cleanup.trigger === "manual"
      ? "Es läuft nichts automatisch — du startest die Bereinigung per Button."
      : "Es wird nichts sofort gelöscht — die Einstellung wird nur für zukünftige Bereinigungen aktiv.";

  if (cleanup.mode === "days" && cleanup.days < 1) {
    window.alert(
      "Mindestens 1 Tag erforderlich.\n\nDer Wert 0 würde praktisch die gesamte Historie sofort löschen — deshalb blockiert."
    );
    return false;
  }

  const lines = [
    describeGlobalCleanup(cleanup),
    "",
    triggerHint,
    ...(cleanup.mode === "days" && (cleanup.deleteFormData || cleanup.deleteCookies || cleanup.deleteCache)
      ? ["", "Hinweis: Cookies, Cache und Formulardaten werden im Modus 'Älter als' NICHT gelöscht."]
      : []),
    "",
    "Trotzdem fortfahren?"
  ];

  if (cleanup.mode === "all" || (cleanup.mode === "days" && cleanup.days <= 7)) {
    return window.confirm(`ACHTUNG: Destruktive Einstellung!\n\n${lines.join("\n")}`);
  }

  return window.confirm(lines.join("\n"));
}

async function applyGlobalSettings() {
  const draft = readGlobalForm();
  if (!(await confirmApplyGlobal(draft))) return;

  const granted = await requestGlobalPermissions(draft);
  if (!granted) {
    window.alert("Berechtigung abgelehnt. Einstellungen wurden nicht übernommen.");
    return;
  }

  await browser.runtime.sendMessage({
    action: "saveSettings",
    settings: {
      globalCleanup: {
        enabled: draft.enabled,
        mode: draft.mode,
        days: Math.max(1, draft.days),
        trigger: draft.trigger,
        timerMinutes: draft.timerMinutes,
        idleSeconds: draft.idleSeconds,
        deleteDownloads: draft.deleteDownloads,
        deleteFormData: draft.deleteFormData,
        deleteCookies: draft.deleteCookies,
        deleteCache: draft.deleteCache
      },
      notifications: draft.notifications
    }
  });

  savedGlobalSnapshot = readGlobalForm();
  updateApplyUi();
}

function discardGlobalSettings() {
  if (!savedGlobalSnapshot) return;
  writeGlobalForm(savedGlobalSnapshot);
  updateApplyUi();
}

function onGlobalFormChange() {
  updateTriggerVisibility();
  updateApplyUi();
  void syncFormDataUi();
}

function getAutoDeleteMode() {
  const selected = document.querySelector('input[name="auto-delete-mode"]:checked');
  return selected?.value === "whitelist" ? "whitelist" : "blacklist";
}

function setAutoDeleteMode(mode) {
  const input = document.querySelector(`input[name="auto-delete-mode"][value="${mode}"]`);
  if (input) input.checked = true;
  updateModeUi(mode);
}

function updateModeUi(mode) {
  const isWhitelist = mode === "whitelist";

  modeHint.textContent = isWhitelist
    ? "Whitelist-Modus (nur System 2): Jeder neue Besuch wird gelöscht, außer er passt zu einer aktiven Regel. Ohne Regeln passiert nichts. Betrifft nicht die globale Alters-Bereinigung."
    : "Blacklist-Modus (nur System 2): Nur Besuche, die zu einer aktiven Regel passen, werden beim Aufruf gelöscht. Betrifft nicht die globale Alters-Bereinigung.";

  addRuleSubmit.textContent = isWhitelist ? "Zur Whitelist hinzufügen" : "Zur Blacklist hinzufügen";
}

function getSelectedMode() {
  const selected = document.querySelector('input[name="global-mode"]:checked');
  return selected?.value === "all" ? "all" : "days";
}

function setSelectedMode(mode) {
  const input = document.querySelector(`input[name="global-mode"][value="${mode}"]`);
  if (input) input.checked = true;
}

function updateTriggerVisibility() {
  const trigger = globalTrigger.value;
  manualGroup.classList.toggle("hidden", trigger !== "manual");
  timerGroup.classList.toggle("hidden", trigger === "manual");
  idleGroup.classList.toggle("hidden", trigger !== "idle");

  const usesCooldown = trigger === "idle" || trigger === "startup";
  timerHint.classList.toggle("hidden", !usesCooldown);

  if (trigger === "timer") {
    timerLabel.textContent = "Intervall (Minuten)";
  } else if (usesCooldown) {
    timerLabel.textContent = "Mindestabstand zwischen Bereinigungen (Minuten)";
  } else {
    timerLabel.textContent = "Intervall (Minuten)";
  }
}

function formatDate(timestamp) {
  if (!timestamp) return "–";
  return new Date(timestamp).toLocaleString("de-DE");
}

function updateNsfwOptionsVisibility() {
  nsfwOptions.disabled = !nsfwEnabled.checked;
  nsfwOptions.classList.toggle("disabled-fieldset", !nsfwEnabled.checked);
}

function renderNsfwListStatus(filter) {
  const count = filter.listEntryCount || 0;
  const updated = filter.listUpdatedAt ? formatDate(filter.listUpdatedAt) : "noch nie";
  const sizeLabel = filter.listSize === "full" ? "vollständig" : "Standard";
  nsfwListStatus.textContent =
    count > 0
      ? `OISD-Liste (${sizeLabel}): ${count.toLocaleString("de-DE")} Domains, zuletzt aktualisiert: ${updated}`
      : "OISD-Liste: noch nicht geladen — bitte einmal „OISD-Liste jetzt laden/aktualisieren“ klicken.";
}

function writeNsfwForm(filter) {
  nsfwEnabled.checked = filter.enabled;
  nsfwKeywords.checked = filter.useKeywords;
  nsfwAutoUpdate.checked = filter.autoUpdateList;
  nsfwListSize.value = filter.listSize === "full" ? "full" : "small";
  nsfwCustom.value = (filter.customDomains ?? []).join("\n");
  renderNsfwListStatus(filter);
  updateNsfwOptionsVisibility();
}

function readNsfwForm() {
  return {
    enabled: nsfwEnabled.checked,
    useKeywords: nsfwKeywords.checked,
    autoUpdateList: nsfwAutoUpdate.checked,
    listSize: nsfwListSize.value === "full" ? "full" : "small",
    customDomains: nsfwCustom.value
      .split(/\r?\n/)
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line && !line.startsWith("#"))
  };
}

async function refreshNsfwUi() {
  const settings = await browser.runtime.sendMessage({ action: "getSettings" });
  writeNsfwForm(settings.nsfwFilter);
  statNsfw.textContent = String(settings.stats.deletedNsfw ?? 0);
}

async function saveNsfwSettings() {
  const draft = readNsfwForm();

  await browser.runtime.sendMessage({
    action: "saveSettings",
    settings: {
      nsfwFilter: {
        enabled: draft.enabled,
        useKeywords: draft.useKeywords,
        autoUpdateList: draft.autoUpdateList,
        listSize: draft.listSize,
        customDomains: draft.customDomains
      }
    }
  });

  showCleaningResult(nsfwSaveStatus, "NSFW-Einstellungen gespeichert.", "done");
  await refreshNsfwUi();
}

async function syncFormDataUi() {
  const draft = readGlobalForm();
  const visit = readVisitCleanupForm();
  const needsBrowsing =
    (draft.mode === "all" && (draft.deleteFormData || draft.deleteCookies || draft.deleteCache)) ||
    visit.formData ||
    visit.cookies ||
    visit.cache;
  const hasPermission = await browser.permissions.contains({ permissions: ["browsingData"] });

  if (needsBrowsing && !hasPermission) {
    formDataHint.textContent =
      "Cookies/Cache/Suchvorschläge brauchen die Firefox-Berechtigung „Browsing-Daten“. Beim Übernehmen (A) oder Ändern von Spalte B wird danach gefragt.";
    return;
  }

  formDataHint.textContent =
    draft.mode === "days"
      ? "Spalte A: Bei 'Älter als' werden nur Historie und Download-Einträge nach Alter gelöscht. Cookies, Cache und Formulardaten lassen sich in Firefox nicht gezielt nach ihrem Alter löschen. Die drei Optionen gelten daher nur bei 'Gesamte Historie'. Spalte B löscht nur Cookies für die passende Domain."
      : "Spalte A: Bei 'Gesamte Historie' werden ausgewählte Cookies, Cache und Formulardaten vollständig gelöscht. Spalte B: nur Cookies für passende Domains bei Besuch.";
}

async function saveVisitCleanupSettings() {
  const draft = readVisitCleanupForm();
  const settings = await browser.runtime.sendMessage({ action: "getSettings" });
  const previous = settings.visitCleanup;

  const granted = await requestVisitBrowsingPermission(draft);
  if (!granted) {
    window.alert("Browsing-Daten-Berechtigung abgelehnt. Spalte B wurde nicht gespeichert.");
    writeVisitCleanupForm(previous);
    return;
  }

  await browser.runtime.sendMessage({
    action: "saveSettings",
    settings: { visitCleanup: draft }
  });

  currentVisitCleanup = draft;
  updateOverrideFormUi();
  const refreshed = await browser.runtime.sendMessage({ action: "getSettings" });
  renderVisitOverrides(refreshed.visitBrowsingOverrides);
}

async function loadSettings(options = {}) {
  const settings = await browser.runtime.sendMessage({ action: "getSettings" });
  const cleanup = settings.globalCleanup;
  const preserveGlobalDraft = Boolean(options.preserveGlobalDraft && isGlobalDirty());

  if (!preserveGlobalDraft) {
    writeGlobalForm({
      enabled: cleanup.enabled,
      mode: cleanup.mode,
      days: Math.max(1, cleanup.days || 30),
      trigger: cleanup.trigger,
      timerMinutes: cleanup.timerMinutes,
      idleSeconds: cleanup.idleSeconds,
      deleteDownloads: cleanup.deleteDownloads,
      deleteFormData: cleanup.deleteFormData,
      deleteCookies: cleanup.deleteCookies,
      deleteCache: cleanup.deleteCache,
      notifications: settings.notifications
    });
    savedGlobalSnapshot = readGlobalForm();
    updateApplyUi();
  }

  showBadge.checked = settings.showVisitBadge;
  setAutoDeleteMode(settings.autoDeleteMode);

  statOnVisit.textContent = String(settings.stats.deletedOnVisit);
  statNsfw.textContent = String(settings.stats.deletedNsfw ?? 0);
  statGlobal.textContent = String(settings.stats.deletedGlobal);
  statLastRun.textContent = formatDate(settings.stats.lastGlobalRun);

  const restoreRules = document.getElementById("restore-rules");
  if (restoreRules) {
    const snapshot = await browser.runtime.sendMessage({action:"ruleSnapshotState"}).catch(() => null);
    restoreRules.disabled = !snapshot?.at;
    restoreRules.title = snapshot?.at ? new Date(snapshot.at).toLocaleString("de-DE") : "Keine Sicherung vorhanden";
  }
  renderRules(settings.autoDeleteRules);
  currentVisitCleanup = settings.visitCleanup;
  renderVisitOverrides(settings.visitBrowsingOverrides);
  updateOverrideFormUi();
  writeNsfwForm(settings.nsfwFilter);
  writeVisitCleanupForm(settings.visitCleanup);
  void syncFormDataUi();
}

async function saveDisplaySettings() {
  await browser.runtime.sendMessage({
    action: "saveSettings",
    settings: { showVisitBadge: showBadge.checked }
  });
}

async function saveAutoDeleteMode() {
  updateModeUi(getAutoDeleteMode());
  await browser.runtime.sendMessage({
    action: "saveSettings",
    settings: { autoDeleteMode: getAutoDeleteMode() }
  });
}

function formatRuleCount(count) {
  return count === 1 ? "1 Regel" : `${count} Regeln`;
}

function filterAutoDeleteRules(rules, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return rules;

  return rules.filter(
    (rule) =>
      rule.label.toLowerCase().includes(needle) || rule.pattern.toLowerCase().includes(needle)
  );
}

function updateRulesCount(total, visible) {
  if (total === 0) {
    rulesCountEl.textContent = "0 Regeln";
    return;
  }

  const query = rulesFilterInput.value.trim();
  if (!query) {
    rulesCountEl.textContent = formatRuleCount(total);
    return;
  }

  rulesCountEl.textContent = `${formatRuleCount(visible)} von ${formatRuleCount(total)}`;
}

function renderRules(rules) {
  allAutoDeleteRules = rules;
  const filtered = filterAutoDeleteRules(rules, rulesFilterInput.value);

  rulesBody.innerHTML = "";
  updateRulesCount(rules.length, filtered.length);

  if (!rules.length) {
    noRulesTable.classList.remove("hidden");
    noRulesFilter.classList.add("hidden");
    return;
  }

  noRulesTable.classList.add("hidden");

  if (!filtered.length) {
    noRulesFilter.classList.remove("hidden");
    return;
  }

  noRulesFilter.classList.add("hidden");

  for (const rule of filtered) {
    const row = document.createElement("tr");

    const enabledCell = document.createElement("td");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = rule.enabled;
    checkbox.addEventListener("change", async () => {
      await browser.runtime.sendMessage({
        action: "toggleRule",
        id: rule.id,
        enabled: checkbox.checked
      });
    });
    enabledCell.appendChild(checkbox);

    const ruleCell = document.createElement("td");
    const strong = document.createElement("strong");
    strong.textContent = rule.label;
    const code = document.createElement("code");
    code.textContent = rule.pattern;
    ruleCell.append(strong, document.createElement("br"), code);

    const actionCell = document.createElement("td");
    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "icon-button";
    deleteBtn.textContent = "×";
    deleteBtn.title = "Entfernen";
    deleteBtn.addEventListener("click", async () => {
      await browser.runtime.sendMessage({ action: "removeRule", id: rule.id });
      await loadSettings();
    });
    actionCell.appendChild(deleteBtn);

    row.append(enabledCell, ruleCell, actionCell);
    rulesBody.appendChild(row);
  }
}

function updateOverrideFormUi() {
  const visit = currentVisitCleanup;
  const hasAny = visit.formData || visit.cookies || visit.cache;

  overrideAddFormDataWrap.classList.toggle("hidden", !visit.formData);
  overrideAddCookiesWrap.classList.toggle("hidden", !visit.cookies);
  overrideAddCacheWrap.classList.toggle("hidden", !visit.cache);

  overrideAddFormDataInput.disabled = !visit.formData;
  overrideAddCookiesInput.disabled = !visit.cookies;
  overrideAddCacheInput.disabled = !visit.cache;

  addOverrideForm.classList.toggle("hidden", !hasAny);

  overridesHint.textContent = hasAny
    ? "Matrix Spalte B: Häkchen = standardmäßig löschen. Hier: Häkchen = Ausnahme (für diese Domain nicht löschen). Historie wird trotzdem gelöscht."
    : "Aktiviere mindestens eine Lösch-Option in Spalte B der Matrix, um Ausnahmen pro Domain hinzuzufügen.";
}

function createOverrideKeepCheckbox(entry, field, enabled) {
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = Boolean(entry[field === "formData" ? "keepFormData" : field === "cookies" ? "keepCookies" : "keepCache"]);
  checkbox.disabled = !enabled;

  if (!enabled) {
    checkbox.title = "In Spalte B der Matrix nicht aktiv (nichts zu löschen)";
    return checkbox;
  }

  checkbox.title = "Ausnahme: bei Besuch nicht löschen";

  checkbox.addEventListener("change", async () => {
    const keep = {
      keepFormData: field === "formData" ? checkbox.checked : entry.keepFormData,
      keepCookies: field === "cookies" ? checkbox.checked : entry.keepCookies,
      keepCache: field === "cache" ? checkbox.checked : entry.keepCache
    };

    await browser.runtime.sendMessage({
      action: "setVisitBrowsingOverride",
      pattern: entry.pattern,
      label: entry.label,
      keep
    });
    await loadSettings();
  });

  return checkbox;
}

function renderVisitOverrides(overrides) {
  overridesBody.innerHTML = "";

  if (!overrides.length) {
    noOverridesTable.classList.remove("hidden");
    return;
  }

  noOverridesTable.classList.add("hidden");
  const visit = currentVisitCleanup;

  for (const entry of overrides) {
    const row = document.createElement("tr");

    const domainCell = document.createElement("td");
    domainCell.className = "domain-cell";
    const strong = document.createElement("strong");
    strong.textContent = entry.label || domainLabelFromPattern(entry.pattern);
    domainCell.appendChild(strong);

    const formDataCell = document.createElement("td");
    formDataCell.className = "col-keep";
    formDataCell.appendChild(createOverrideKeepCheckbox(entry, "formData", visit.formData));

    const cookiesCell = document.createElement("td");
    cookiesCell.className = "col-keep";
    cookiesCell.appendChild(createOverrideKeepCheckbox(entry, "cookies", visit.cookies));

    const cacheCell = document.createElement("td");
    cacheCell.className = "col-keep";
    cacheCell.appendChild(createOverrideKeepCheckbox(entry, "cache", visit.cache));

    const actionCell = document.createElement("td");
    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "icon-button";
    deleteBtn.textContent = "×";
    deleteBtn.title = "Domain entfernen";
    deleteBtn.addEventListener("click", async () => {
      await browser.runtime.sendMessage({ action: "removeVisitBrowsingOverride", id: entry.id });
      await loadSettings();
    });
    actionCell.appendChild(deleteBtn);

    row.append(domainCell, formDataCell, cookiesCell, cacheCell, actionCell);
    overridesBody.appendChild(row);
  }
}

addOverrideForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const pattern = normalizeDomainPattern(overrideDomainInput.value);
  if (!pattern) return;

  const keep = {
    keepFormData: currentVisitCleanup.formData && overrideAddFormDataInput.checked,
    keepCookies: currentVisitCleanup.cookies && overrideAddCookiesInput.checked,
    keepCache: currentVisitCleanup.cache && overrideAddCacheInput.checked
  };

  if (!keep.keepFormData && !keep.keepCookies && !keep.keepCache) {
    window.alert(
      "Bitte mindestens eine Ausnahme ankreuzen (z. B. „Cookies nicht löschen“)."
    );
    return;
  }

  await browser.runtime.sendMessage({
    action: "setVisitBrowsingOverride",
    pattern,
    label: domainLabelFromPattern(pattern),
    keep
  });

  overrideDomainInput.value = "";
  overrideAddFormDataInput.checked = false;
  overrideAddCookiesInput.checked = false;
  overrideAddCacheInput.checked = false;
  await loadSettings();
});

addRuleForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const pattern = rulePattern.value.trim();
  if (!pattern) return;

  await browser.runtime.sendMessage({
    action: "addRule",
    pattern,
    label: ruleLabel.value.trim() || pattern
  });

  rulePattern.value = "";
  ruleLabel.value = "";
  await loadSettings();
});

runNowBtn.addEventListener("click", async () => {
  runNowBtn.disabled = true;
  try {
    const scope = await confirmManualCleanup();
    if (!scope) return;
    await runWithCleaningIndicator({
      button: runNowBtn,
      statusEl: runNowStatus,
      loadingLabel: "Bereinige…",
      runningMessage: "Globale Bereinigung läuft",
      task: async () => {
        await browser.runtime.sendMessage({ action: "runGlobalCleanup", scope });
        await loadSettings();
      }
    });
    showCleaningResult(runNowStatus, "Bereinigung abgeschlossen. Details siehe Statistik oben.", "done");
  } catch (error) {
    console.error(error);
    showCleaningResult(runNowStatus, error?.message || "Bereinigung fehlgeschlagen.", "error");
  } finally {
    runNowBtn.disabled = false;
    runNowBtn.focus();
  }
});

exportRulesBtn.addEventListener("click", async () => {
  const settings = await browser.runtime.sendMessage({ action: "getSettings" });
  const payload = {
    autoDeleteMode: settings.autoDeleteMode,
    rules: settings.autoDeleteRules,
    visitBrowsingOverrides: settings.visitBrowsingOverrides
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "history-manager-regeln.json";
  link.click();
  URL.revokeObjectURL(url);
});

importRulesInput.addEventListener("change", async () => {
  const file = importRulesInput.files?.[0];
  if (!file) return;

  try {
    if (file.size > 16 * 1024 * 1024) throw new Error("Regeldatei zu groß.");
    const parsed = JSON.parse(await file.text());
    const payload = Array.isArray(parsed) ? { rules: parsed } : parsed;
    if (!Array.isArray(payload?.rules)) throw new Error("Ungültige Datei.");
    await browser.runtime.sendMessage({ action: "importRules", payload });
  } catch (error) {
    window.alert(error?.message || "Import fehlgeschlagen.");
    importRulesInput.value = "";
    return;
  }

  importRulesInput.value = "";
  await loadSettings();
});

GLOBAL_FORM_FIELDS.forEach((element) => {
  element.addEventListener("change", onGlobalFormChange);
  element.addEventListener("input", onGlobalFormChange);
});

document.querySelectorAll('input[name="global-mode"]').forEach((element) => {
  element.addEventListener("change", onGlobalFormChange);
});

applyGlobalBtn.addEventListener("click", () => {
  void applyGlobalSettings();
});

discardGlobalBtn.addEventListener("click", () => {
  discardGlobalSettings();
});

showBadge.addEventListener("change", () => {
  void saveDisplaySettings();
});

document.querySelectorAll('input[name="auto-delete-mode"]').forEach((element) => {
  element.addEventListener("change", () => {
    void saveAutoDeleteMode();
  });
});

rulesFilterInput.addEventListener("input", () => {
  renderRules(allAutoDeleteRules);
});

VISIT_CLEANUP_FIELDS.forEach((element) => {
  element.addEventListener("change", () => {
    void saveVisitCleanupSettings();
    void syncFormDataUi();
  });
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const keys = Object.keys(changes);
  if (keys.length === 1 && keys[0] === "stats") {
    const stats = changes.stats.newValue;
    if (stats) {
      statOnVisit.textContent = String(stats.deletedOnVisit ?? 0);
      statNsfw.textContent = String(stats.deletedNsfw ?? 0);
      statGlobal.textContent = String(stats.deletedGlobal ?? 0);
      statLastRun.textContent = formatDate(stats.lastGlobalRun);
    }
    return;
  }
  // Ignore the 40k-domain storage chunks. The UI only needs settings.
  const meaningful = keys.some((key) =>
    !key.startsWith("nsfwDomainList_") && key !== "nsfwDomainListMeta" && key !== "nsfwDomainList"
  );
  if (meaningful) void loadSettings({ preserveGlobalDraft: isGlobalDirty() });
});

nsfwEnabled.addEventListener("change", updateNsfwOptionsVisibility);

nsfwSaveBtn.addEventListener("click", () => {
  void saveNsfwSettings();
});

function nsfwFetchOrigins(listSize) {
  return [listSize === "full" ? "https://nsfw.oisd.nl/*" : "https://nsfw-small.oisd.nl/*",
    "https://raw.githubusercontent.com/*"];
}

nsfwUpdateListBtn.addEventListener("click", async () => {
  const listSize = nsfwListSize.value === "full" ? "full" : "small";

  if (
    listSize === "full" &&
    !window.confirm(
      "Die vollständige OISD-Liste ist sehr groß (~6 MB, ~324.000 Domains).\n\nDownload und Speichern können mehrere Minuten dauern.\n\nTrotzdem fortfahren?"
    )
  ) {
    return;
  }

  try {
    await browser.permissions.request({ origins: nsfwFetchOrigins(listSize) });

    const nsfwDraft = readNsfwForm();

    const result = await runWithCleaningIndicator({
      button: nsfwUpdateListBtn,
      statusEl: nsfwSaveStatus,
      loadingLabel: "Lade…",
      runningMessage:
        listSize === "full"
          ? "Große OISD-Liste wird geladen — bitte warten"
          : "OISD-Liste wird geladen (online oder eingebaut)",
      task: async () =>
        browser.runtime.sendMessage({
          action: "updateNsfwList",
          listSize,
          nsfwDraft
        })
    });

    const originHint = result.fromNetwork
      ? "Quelle: Online"
      : "Quelle: eingebaute Liste (offline)";
    showCleaningResult(
      nsfwSaveStatus,
      `${result.count.toLocaleString("de-DE")} Domains geladen (${result.label}, ${originHint}). NSFW-Einstellungen gespeichert.`,
      "done"
    );
    await refreshNsfwUi();
  } catch (error) {
    console.error(error);
    const message =
      error?.message ||
      (typeof error === "string" ? error : "Liste konnte nicht geladen werden.");
    showCleaningResult(nsfwSaveStatus, message, "error");
  }
});

nsfwPurgeBtn.addEventListener("click", async () => {
  if (
    !window.confirm(
      "Bestehende NSFW-Einträge in der Browser-Historie jetzt löschen?\n\nDies kann bei großer Historie lange dauern."
    )
  ) {
    return;
  }

  try {
    const result = await runWithCleaningIndicator({
      button: nsfwPurgeBtn,
      statusEl: nsfwPurgeStatus,
      loadingLabel: "Suche…",
      runningMessage: "NSFW-Historie wird durchsucht und gelöscht",
      task: async () => browser.runtime.sendMessage({ action: "purgeNsfwHistory" })
    });

    showCleaningResult(
      nsfwPurgeStatus,
      `${result.deleted.toLocaleString("de-DE")} Einträge gelöscht (${result.scanned.toLocaleString("de-DE")} geprüft).`,
      "done"
    );
    await loadSettings();
  } catch (error) {
    console.error(error);
    showCleaningResult(nsfwPurgeStatus, "Bereinigung fehlgeschlagen.", "error");
  }
});

void loadSettings();

document.getElementById("restore-rules")?.addEventListener("click", async () => {
  if (!window.confirm("Vorherige Regeln und Ausnahmen wiederherstellen? Gelöschte Historie kommt dadurch nicht zurück.")) return;
  try {
    await browser.runtime.sendMessage({action:"restoreRuleSnapshot"});
    await loadSettings();
  } catch {
    window.alert("Regeln konnten nicht wiederhergestellt werden.");
  }
});