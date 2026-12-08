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
