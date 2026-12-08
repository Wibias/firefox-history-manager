"use strict";

function setButtonLoading(button, loading, loadingLabel) {
  if (!button) return;

  if (!button.dataset.defaultLabel) {
    button.dataset.defaultLabel = button.textContent.trim();
  }

  if (loading) {
    button.classList.add("is-loading");
    button.disabled = true;
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    button.replaceChildren(spinner, document.createTextNode(loadingLabel || "Bereinige…"));
    return;
  }

  button.classList.remove("is-loading");
  button.disabled = false;
  button.textContent = button.dataset.defaultLabel;
}

function showCleaningStatus(statusEl, message) {
  if (!statusEl) return;
  statusEl.classList.remove("hidden");
  statusEl.classList.add("active");
  const spinner = document.createElement("span");
  spinner.className = "spinner";
  spinner.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.className = "cleaning-text";
  text.textContent = message;
  statusEl.replaceChildren(spinner, text);
}

function hideCleaningStatus(statusEl) {
  if (!statusEl) return;
  statusEl.classList.add("hidden");
  statusEl.classList.remove("active");
  statusEl.innerHTML = "";
}

function startCleaningTimer(statusEl, baseMessage) {
  if (!statusEl) return () => {};

  const start = Date.now();
  const update = () => {
    const totalSec = Math.floor((Date.now() - start) / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const elapsed = `${mins}:${String(secs).padStart(2, "0")}`;
    const textEl = statusEl.querySelector(".cleaning-text");

    if (textEl) {
      textEl.textContent =
        `${baseMessage} (${elapsed}) — Firefox arbeitet, bitte Fenster offen lassen…`;
    }
  };

  update();
  const id = window.setInterval(update, 1000);
  return () => window.clearInterval(id);
}

async function runWithCleaningIndicator({
  button,
  statusEl,
  loadingLabel,
  runningMessage,
  task
}) {
  const stopTimer = startCleaningTimer(statusEl, runningMessage);
  showCleaningStatus(statusEl, runningMessage);
  setButtonLoading(button, true, loadingLabel);

  try {
    return await task();
  } finally {
    stopTimer();
    setButtonLoading(button, false);
    hideCleaningStatus(statusEl);
  }
}

function showCleaningResult(statusEl, message, type = "done") {
  if (!statusEl) return;

  statusEl.classList.remove("hidden", "active", "error");
  statusEl.classList.add(type === "error" ? "error" : "done");
  const text = document.createElement("span");
  text.className = "cleaning-text";
  text.textContent = message;
  statusEl.replaceChildren(text);
}

async function confirmManualCleanup() {
  const { scope, domains } = await browser.runtime.sendMessage({ action: "previewGlobalCleanup" });
  const dataTypes = ["Browser-Historie"];
  if (scope.downloads) dataTypes.push("Download-Einträge (keine Dateien)");
  if (scope.formData) dataTypes.push("Formulardaten");
  if (scope.cookies) dataTypes.push("Cookies");
  if (scope.cache) dataTypes.push("Cache");
  const period = scope.mode === "all" ? "Gesamter Zeitraum"
    : "Bis " + new Intl.DateTimeFormat("de-DE", {
      dateStyle: "medium", timeStyle: "short"
    }).format(scope.cutoff);
  const examples = domains.length ? "Beispiel-Domains aus der Historie: " + domains.join(", ")
    : "Keine Beispiel-Domains gefunden. Das ist keine Garantie, dass nichts gelöscht wird.";
  const dialog = document.createElement("dialog");
  dialog.className = "cleanup-preview";
  const title = document.createElement("h2");
  title.textContent = "Globale Bereinigung prüfen";
  title.id = "manual-cleanup-title";
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.append(title);
  for (const line of [
    "Gespeicherte Einstellungen: " + period + " · alle Domains",
    "Datenarten: " + dataTypes.join(", "),
    examples,
    "Die Liste ist nur eine Stichprobe. Löschen lässt sich nicht rückgängig machen."
  ]) {
    const row = document.createElement("p");
    row.textContent = line;
    dialog.append(row);
  }
  const form = document.createElement("form");
  form.method = "dialog";
  for (const [label, value] of [["Abbrechen", ""], ["Jetzt löschen", "confirm"]]) {
    const button = document.createElement("button");
    button.type = "submit";
    button.value = value;
    button.textContent = label;
    if (!value) button.autofocus = true;
    form.append(button);
  }
  dialog.append(form);
  document.body.append(dialog);
  try {
    return await new Promise((resolve, reject) => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm" ? scope : null), { once: true });
      try { dialog.showModal(); } catch (error) { reject(error); }
    });
  } finally { dialog.remove(); }
}
