const STORAGE_KEYS = {
  stats: "still-study-timer-stats-v1",
  activeSession: "still-study-timer-active-v1",
  cancelledSession: "still-study-timer-cancelled-v1",
};
const HOLD_DURATION_MS = 30_000;
const FOCUS_NOTIFICATION_TAG = "still-focus-session";

const elements = {
  notice: document.querySelector("#notice"),
  totalTime: document.querySelector("#totalTime"),
  totalSessions: document.querySelector("#totalSessions"),
  setupPanel: document.querySelector("#setupPanel"),
  focusPanel: document.querySelector("#focusPanel"),
  completePanel: document.querySelector("#completePanel"),
  durationInput: document.querySelector("#durationInput"),
  timerForm: document.querySelector("#timerForm"),
  countdown: document.querySelector("#countdown"),
  exitDialog: document.querySelector("#exitDialog"),
  continueButton: document.querySelector("#continueButton"),
  holdExitButton: document.querySelector("#holdExitButton"),
  holdCountdown: document.querySelector("#holdCountdown"),
  holdLabel: document.querySelector("#holdLabel"),
  completeMessage: document.querySelector("#completeMessage"),
  installButton: document.querySelector("#installButton"),
  returnFullscreenButton: document.querySelector("#returnFullscreenButton"),
  homeLink: document.querySelector("#homeLink"),
  reminderSetting: document.querySelector("#reminderSetting"),
  enableNotificationsButton: document.querySelector("#enableNotificationsButton"),
};

let tickInterval = null;
let holdInterval = null;
let holdStartedAt = 0;
let deferredInstallPrompt = null;
let noticeTimeout = null;
let pageWasHiddenDuringSession = false;
let historyGuardedSessionStart = null;
let stats = readStats();
let activeSession = readActiveSession();

function showNotice(message) {
  elements.notice.textContent = message;
  elements.notice.hidden = false;
  window.clearTimeout(noticeTimeout);
  noticeTimeout = window.setTimeout(() => {
    elements.notice.hidden = true;
  }, 9000);
}

function readJson(key) {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? null : JSON.parse(stored);
  } catch (error) {
    showNotice("Saved timer data could not be read. Your current session will continue, but saved history may be unavailable.");
    return null;
  }
}

function readStats() {
  const saved = readJson(STORAGE_KEYS.stats);
  if (
    saved &&
    Number.isSafeInteger(saved.totalSeconds) &&
    saved.totalSeconds >= 0 &&
    Number.isSafeInteger(saved.sessions) &&
    saved.sessions >= 0
  ) {
    return saved;
  }
  if (saved !== null) {
    showNotice("Saved focus stats were invalid, so the app started with empty stats.");
  }
  return { totalSeconds: 0, sessions: 0 };
}

function readActiveSession() {
  if (consumeCancellationNotice()) {
    try {
      localStorage.removeItem(STORAGE_KEYS.activeSession);
    } catch (error) {
      showNotice("The cancelled session could not be removed from browser storage.");
    }
    return null;
  }
  const saved = readJson(STORAGE_KEYS.activeSession);
  if (
    saved &&
    Number.isSafeInteger(saved.durationSeconds) &&
    saved.durationSeconds > 0 &&
    Number.isFinite(saved.deadline) &&
    Number.isFinite(saved.startedAt)
  ) {
    return saved;
  }
  if (saved !== null) {
    showNotice("The saved timer session was invalid and could not be resumed.");
    try {
      localStorage.removeItem(STORAGE_KEYS.activeSession);
    } catch (error) {
      showNotice("The invalid saved timer session could not be removed from browser storage.");
    }
  }
  return null;
}

function consumeCancellationNotice() {
  try {
    if (localStorage.getItem(STORAGE_KEYS.cancelledSession) === null) {
      return false;
    }
    localStorage.removeItem(STORAGE_KEYS.cancelledSession);
    showNotice("Your focus session was cancelled when you left the app. It wasn’t counted in your stats.");
    return true;
  } catch (error) {
    showNotice("The previous session’s cancellation status couldn’t be read.");
    return false;
  }
}

function storeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    showNotice("Your browser couldn’t save timer data. Check your device storage settings.");
  }
}

function formatTotalTime(totalSeconds) {
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`;
  }
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours === 0 ? `${days} days` : `${days} days ${remainingHours} hr`;
}

function updateStats() {
  elements.totalTime.textContent = formatTotalTime(stats.totalSeconds);
  elements.totalSessions.textContent = stats.sessions.toLocaleString();
}

function showPanel(panel) {
  elements.setupPanel.hidden = panel !== "setup";
  elements.focusPanel.hidden = panel !== "focus";
  elements.completePanel.hidden = panel !== "complete";
}

function formatCountdown(milliseconds) {
  const remainingSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(remainingSeconds / 3600);
  const minutes = Math.floor((remainingSeconds % 3600) / 60);
  const seconds = remainingSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function refreshCountdown() {
  if (!activeSession) {
    return;
  }
  const remaining = activeSession.deadline - Date.now();
  elements.countdown.textContent = formatCountdown(remaining);
  if (remaining <= 0) {
    completeSession();
  }
}

function saveActiveSession() {
  if (activeSession) {
    storeJson(STORAGE_KEYS.activeSession, activeSession);
  } else {
    try {
      localStorage.removeItem(STORAGE_KEYS.activeSession);
    } catch (error) {
      showNotice("Your finished session could not be removed from saved timer data.");
    }
  }
}

function startTicking() {
  window.clearInterval(tickInterval);
  refreshCountdown();
  tickInterval = window.setInterval(refreshCountdown, 250);
}

function requestFullscreen() {
  if (document.fullscreenElement || !activeSession) {
    return;
  }
  if (typeof document.documentElement.requestFullscreen !== "function") {
    elements.returnFullscreenButton.hidden = false;
    showNotice("This browser doesn’t support page fullscreen. The timer will keep running in this window.");
    return;
  }
  document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {
    elements.returnFullscreenButton.hidden = false;
    showNotice("Fullscreen isn’t available here. The timer will keep running in this window.");
  });
}

function beginSession(durationMinutes) {
  const now = Date.now();
  const durationMs = durationMinutes * 60_000;
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1 || !Number.isSafeInteger(durationMs) || now + durationMs > 8.64e15) {
    showNotice("Enter a whole number of minutes within the supported timer range.");
    return;
  }
  activeSession = {
    startedAt: now,
    deadline: now + durationMs,
    durationSeconds: durationMinutes * 60,
  };
  guardBackNavigation();
  saveActiveSession();
  showPanel("focus");
  startTicking();
  requestFullscreen();
}

function guardBackNavigation(force = false) {
  if (!activeSession || (!force && historyGuardedSessionStart === activeSession.startedAt)) {
    return;
  }
  try {
    history.pushState({ stillFocusGuard: true }, "", location.href);
    historyGuardedSessionStart = activeSession.startedAt;
  } catch (error) {
    showNotice("This browser couldn’t guard its Back button. Use the in-app exit control to end your session.");
  }
}

function completeSession() {
  if (!activeSession) {
    return;
  }
  const completedSeconds = activeSession.durationSeconds;
  stats = {
    totalSeconds: stats.totalSeconds + completedSeconds,
    sessions: stats.sessions + 1,
  };
  storeJson(STORAGE_KEYS.stats, stats);
  activeSession = null;
  saveActiveSession();
  window.clearInterval(tickInterval);
  stopHold();
  if (elements.exitDialog.open) {
    elements.exitDialog.close();
  }
  updateStats();
  clearFocusNotification();
  elements.completeMessage.textContent = `You focused for ${formatTotalTime(completedSeconds)}.`;
  showPanel("complete");
  leaveFullscreen();
}

function endSession() {
  activeSession = null;
  saveActiveSession();
  window.clearInterval(tickInterval);
  stopHold();
  if (elements.exitDialog.open) {
    elements.exitDialog.close();
  }
  showPanel("setup");
  clearFocusNotification();
  leaveFullscreen();
}

function leaveFullscreen() {
  if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
    document.exitFullscreen().catch(() => {
      showNotice("Fullscreen could not be closed by the browser. Use your device’s fullscreen control to leave it.");
    });
  }
}

function showExitDialog() {
  if (!activeSession || elements.exitDialog.open) {
    return;
  }
  elements.exitDialog.showModal();
  elements.continueButton.focus();
}

function notifyOfActiveSession() {
  if (!activeSession || !("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) {
    return;
  }
  navigator.serviceWorker.ready.then((registration) =>
    registration.showNotification("Still — focus session active", {
      body: "Return to Still and hold “Hold to end session” for 30 seconds to end. Leaving through browser or device controls can bypass the hold.",
      icon: "./icons/timer-192.png",
      tag: FOCUS_NOTIFICATION_TAG,
    }),
  ).catch(() => {
    showNotice("The background reminder couldn’t be shown. Return to Still to access the 30-second hold.");
  });
}

function notifyOfCancelledSession() {
  if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) {
    return;
  }
  navigator.serviceWorker.ready.then((registration) =>
    registration.showNotification("Focus session cancelled", {
      body: "Still was closed or left before the timer finished. This session was cancelled and wasn’t counted.",
      icon: "./icons/timer-192.png",
      tag: FOCUS_NOTIFICATION_TAG,
    }),
  ).catch(() => {
    showNotice("The session was cancelled, but its background notification couldn’t be shown.");
  });
}

function clearFocusNotification() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  navigator.serviceWorker.ready.then((registration) =>
    registration.getNotifications({ tag: FOCUS_NOTIFICATION_TAG }).then((notifications) => {
      notifications.forEach((notification) => notification.close());
    }),
  ).catch(() => {
    showNotice("The background reminder couldn’t be dismissed automatically.");
  });
}

function updateReminderButton() {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    elements.reminderSetting.hidden = true;
    return;
  }
  if (Notification.permission === "granted") {
    elements.enableNotificationsButton.textContent = "Background reminders enabled";
    elements.enableNotificationsButton.disabled = true;
  } else if (Notification.permission === "denied") {
    elements.enableNotificationsButton.textContent = "Notifications blocked in browser settings";
    elements.enableNotificationsButton.disabled = true;
  }
}

function stopHold() {
  window.clearInterval(holdInterval);
  holdInterval = null;
  holdStartedAt = 0;
  elements.holdExitButton.style.setProperty("--hold-progress", "0%");
  elements.holdCountdown.textContent = "30s";
  elements.holdLabel.textContent = "Hold to end session";
}

function startHold() {
  if (!activeSession || holdInterval !== null) {
    return;
  }
  holdStartedAt = Date.now();
  elements.holdLabel.textContent = "Keep holding to end";
  holdInterval = window.setInterval(() => {
    const elapsed = Date.now() - holdStartedAt;
    const remaining = Math.max(0, HOLD_DURATION_MS - elapsed);
    const progress = Math.min(100, (elapsed / HOLD_DURATION_MS) * 100);
    elements.holdExitButton.style.setProperty("--hold-progress", `${progress}%`);
    elements.holdCountdown.textContent = `${Math.ceil(remaining / 1000)}s`;
    if (remaining === 0) {
      endSession();
    }
  }, 100);
}

function resetHold() {
  if (holdInterval !== null) {
    stopHold();
  }
}

elements.timerForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!elements.timerForm.reportValidity()) {
    return;
  }
  beginSession(Number(elements.durationInput.value));
});

document.querySelector("#decreaseDuration").addEventListener("click", () => {
  const current = Number(elements.durationInput.value) || 1;
  elements.durationInput.value = String(Math.max(1, current - 1));
});

document.querySelector("#increaseDuration").addEventListener("click", () => {
  const current = Number(elements.durationInput.value) || 0;
  elements.durationInput.value = String(current + 1);
});

document.querySelectorAll(".preset-button").forEach((button) => {
  button.addEventListener("click", () => {
    elements.durationInput.value = button.dataset.minutes;
  });
});

document.querySelector("#showExitDialog").addEventListener("click", showExitDialog);
elements.homeLink.addEventListener("click", (event) => {
  if (activeSession) {
    event.preventDefault();
    showExitDialog();
  }
});
elements.returnFullscreenButton.addEventListener("click", requestFullscreen);
elements.continueButton.addEventListener("click", () => {
  elements.exitDialog.close();
  requestFullscreen();
});
document.querySelector("#newSessionButton").addEventListener("click", () => showPanel("setup"));

elements.holdExitButton.addEventListener("pointerdown", (event) => {
  if (!activeSession) {
    return;
  }
  event.preventDefault();
  elements.holdExitButton.setPointerCapture(event.pointerId);
  startHold();
});
elements.holdExitButton.addEventListener("pointerup", resetHold);
elements.holdExitButton.addEventListener("pointercancel", resetHold);
elements.holdExitButton.addEventListener("lostpointercapture", resetHold);
elements.holdExitButton.addEventListener("keydown", (event) => {
  if ((event.key === " " || event.key === "Enter") && !event.repeat) {
    event.preventDefault();
    startHold();
  }
});
elements.holdExitButton.addEventListener("keyup", (event) => {
  if (event.key === " " || event.key === "Enter") {
    resetHold();
  }
});
elements.holdExitButton.addEventListener("blur", resetHold);
elements.exitDialog.addEventListener("cancel", (event) => event.preventDefault());

document.addEventListener("fullscreenchange", () => {
  elements.returnFullscreenButton.hidden = Boolean(document.fullscreenElement) || !activeSession;
  if (activeSession && !document.fullscreenElement) {
    showExitDialog();
  }
});

window.addEventListener("popstate", () => {
  if (activeSession) {
    guardBackNavigation(true);
    showExitDialog();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    resetHold();
    if (activeSession) {
      pageWasHiddenDuringSession = true;
      notifyOfActiveSession();
    }
  } else {
    refreshCountdown();
    clearFocusNotification();
    if (activeSession && pageWasHiddenDuringSession) {
      pageWasHiddenDuringSession = false;
      showExitDialog();
    }
  }
});

window.addEventListener("pagehide", () => {
  if (activeSession) {
    try {
      localStorage.setItem(STORAGE_KEYS.cancelledSession, String(Date.now()));
    } catch (error) {
      showNotice("The app couldn’t save the session cancellation before closing.");
    }
    activeSession = null;
    saveActiveSession();
    window.clearInterval(tickInterval);
    stopHold();
    if (elements.exitDialog.open) {
      elements.exitDialog.close();
    }
    showPanel("setup");
    notifyOfCancelledSession();
  }
});

elements.enableNotificationsButton.addEventListener("click", async () => {
  try {
    const permission = await Notification.requestPermission();
    updateReminderButton();
    if (permission === "granted") {
      showNotice("Background reminders are enabled. If you switch away during a session, the reminder explains how to return to the 30-second hold.");
    } else {
      showNotice("Notifications weren’t enabled. Still will show the 30-second hold when you return to an active session.");
    }
  } catch (error) {
    showNotice("Notification permission couldn’t be requested. You can still use the in-app 30-second hold.");
  }
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  elements.installButton.hidden = false;
});

elements.installButton.addEventListener("click", async () => {
  if (!deferredInstallPrompt) {
    showNotice("Use your browser’s menu to add this app to your home screen.");
    return;
  }
  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  elements.installButton.hidden = true;
  try {
    prompt.prompt();
    await prompt.userChoice;
  } catch (error) {
    showNotice("The install prompt couldn’t be opened. Use your browser’s menu to add this app to your home screen.");
  }
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  elements.installButton.hidden = true;
  showNotice("Still is installed. Find it on your home screen.");
});

updateStats();
updateReminderButton();
if (activeSession) {
  showPanel("focus");
  elements.returnFullscreenButton.hidden = Boolean(document.fullscreenElement);
  guardBackNavigation();
  startTicking();
  window.setTimeout(showExitDialog, 0);
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      showNotice("Offline support couldn’t be enabled. You can still use the timer while online.");
    });
  });
}
