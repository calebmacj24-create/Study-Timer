const STORAGE_KEYS = {
  stats: "still-study-timer-stats-v1",
  activeSession: "still-study-timer-active-v1",
  cancelledSession: "still-study-timer-cancelled-v1",
};
const HOLD_DURATION_MS = 30_000;
const FOCUS_NOTIFICATION_TAG = "still-focus-session";
const WEEK_IN_MS = 7 * 24 * 60 * 60 * 1000;
const PAUSE_GRACE_MS = 10 * 60 * 1000;

const elements = {
  appShell: document.querySelector("#app"),
  notice: document.querySelector("#notice"),
  totalTime: document.querySelector("#totalTime"),
  totalSessions: document.querySelector("#totalSessions"),
  focusScore: document.querySelector("#focusScore"),
  currentStreak: document.querySelector("#currentStreak"),
  longestStreak: document.querySelector("#longestStreak"),
  weeklyFocusTime: document.querySelector("#weeklyFocusTime"),
  productivityList: document.querySelector("#productivityList"),
  productivityEmpty: document.querySelector("#productivityEmpty"),
  setupPanel: document.querySelector("#setupPanel"),
  focusPanel: document.querySelector("#focusPanel"),
  completePanel: document.querySelector("#completePanel"),
  goalDialog: document.querySelector("#goalDialog"),
  goalForm: document.querySelector("#goalForm"),
  goalInput: document.querySelector("#goalInput"),
  focusGoalPrompt: document.querySelector("#focusGoalPrompt"),
  durationInput: document.querySelector("#durationInput"),
  timerForm: document.querySelector("#timerForm"),
  startButton: document.querySelector("#timerForm .start-button"),
  friendsToggleButton: document.querySelector("#friendsToggleButton"),
  countdown: document.querySelector("#countdown"),
  exitDialog: document.querySelector("#exitDialog"),
  pauseDialog: document.querySelector("#pauseDialog"),
  continueButton: document.querySelector("#continueButton"),
  confirmPauseButton: document.querySelector("#confirmPauseButton"),
  cancelPauseButton: document.querySelector("#cancelPauseButton"),
  showExitDialogButton: document.querySelector("#showExitDialog"),
  showPauseDialogButton: document.querySelector("#showPauseDialog"),
  resumeFocusButton: document.querySelector("#resumeFocusButton"),
  focusSessionStatus: document.querySelector("#focusSessionStatus"),
  holdExitButton: document.querySelector("#holdExitButton"),
  holdCountdown: document.querySelector("#holdCountdown"),
  holdLabel: document.querySelector("#holdLabel"),
  completeMessage: document.querySelector("#completeMessage"),
  installButton: document.querySelector("#installButton"),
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
let cancellationNoticePending = false;
let historyGuardedSessionStart = null;
let statsNeedMigration = false;
let sessionStartInProgress = false;
let sessionStartInterrupted = false;
let stats = readStats();
let activeSession = readActiveSession();

function showNotice(message) {
  elements.notice.textContent = message;
  elements.notice.dataset.kind = "info";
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
    saved.sessions >= 0 &&
    (saved.attemptedSeconds === undefined ||
      (Number.isSafeInteger(saved.attemptedSeconds) && saved.attemptedSeconds >= saved.totalSeconds))
  ) {
    const currentStreak = Number.isSafeInteger(saved.currentStreak) && saved.currentStreak >= 0
      ? saved.currentStreak
      : 0;
    const longestStreak = Number.isSafeInteger(saved.longestStreak) && saved.longestStreak >= currentStreak
      ? saved.longestStreak
      : currentStreak;
    const completedSessions = validCompletedSessions(saved.completedSessions);
    if (saved.attemptedSeconds === undefined) {
      statsNeedMigration = true;
    }
    return {
      ...saved,
      attemptedSeconds: saved.attemptedSeconds === undefined ? saved.totalSeconds : saved.attemptedSeconds,
      currentStreak,
      longestStreak,
      completedSessions,
    };
  }
  if (saved !== null) {
    showNotice("Saved focus stats were invalid, so the app started with empty stats.");
  }
  return {
    totalSeconds: 0,
    sessions: 0,
    attemptedSeconds: 0,
    currentStreak: 0,
    longestStreak: 0,
    completedSessions: [],
  };
}

function recentCompletedSessions(sessions, now = Date.now()) {
  const cutoff = now - WEEK_IN_MS;
  return validCompletedSessions(sessions).filter((session) =>
    session.completedAt >= cutoff && session.completedAt <= now);
}

function validCompletedSessions(sessions) {
  if (!Array.isArray(sessions)) {
    return [];
  }
  const now = Date.now();
  return sessions
    .filter((session) =>
      session &&
      Number.isFinite(session.completedAt) &&
      session.completedAt >= 0 &&
      session.completedAt <= now &&
      Number.isSafeInteger(session.durationSeconds) &&
      session.durationSeconds > 0)
    .map((session) => ({
      completedAt: session.completedAt,
      durationSeconds: session.durationSeconds,
      goal: typeof session.goal === "string" ? session.goal.slice(0, 160) : "",
    }));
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
    Number.isFinite(saved.startedAt) &&
    (saved.paused !== true ||
      (Number.isFinite(saved.remainingMilliseconds) && saved.remainingMilliseconds >= 0))
  ) {
    const pausedAwaySince = Number.isFinite(saved.pausedAwaySince) ? saved.pausedAwaySince : null;
    if (saved.paused === true && pausedAwaySince !== null && Date.now() - pausedAwaySince > PAUSE_GRACE_MS) {
      try {
        localStorage.removeItem(STORAGE_KEYS.activeSession);
      } catch (error) {
        showNotice("The expired paused session could not be removed from browser storage.");
      }
      resetCurrentStreak();
      showNotice("Your paused session was cancelled because you were away for more than 10 minutes.");
      return null;
    }
    const session = {
      ...saved,
      focusGoal: typeof saved.focusGoal === "string" ? saved.focusGoal : "",
      paused: saved.paused === true,
      pausedAwaySince: null,
    };
    if (session.paused && pausedAwaySince !== null) {
      storeJson(STORAGE_KEYS.activeSession, session);
    }
    return session;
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
    const cancellationReason = localStorage.getItem(STORAGE_KEYS.cancelledSession);
    if (cancellationReason === null) {
      return false;
    }
    localStorage.removeItem(STORAGE_KEYS.cancelledSession);
    showNotice(cancellationReason === "paused-timeout"
      ? "Your paused session was cancelled because you were away for more than 10 minutes."
      : "Your focus session was cancelled when you left the app. It wasn’t counted in your stats.");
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
  elements.focusScore.textContent = stats.attemptedSeconds === 0
    ? "—"
    : `${Math.round((stats.totalSeconds / stats.attemptedSeconds) * 100)}%`;
  elements.currentStreak.textContent = stats.currentStreak.toLocaleString();
  elements.longestStreak.textContent = stats.longestStreak.toLocaleString();
  const weeklySeconds = recentCompletedSessions(stats.completedSessions)
    .reduce((total, session) => total + session.durationSeconds, 0);
  elements.weeklyFocusTime.textContent = `${Math.floor(weeklySeconds / 60).toLocaleString()} min`;
  renderProductivityHistory();
}

function renderProductivityHistory() {
  const sessions = validCompletedSessions(stats.completedSessions)
    .sort((first, second) => second.completedAt - first.completedAt);
  elements.productivityList.replaceChildren();
  elements.productivityEmpty.hidden = sessions.length > 0;
  for (const session of sessions) {
    const item = document.createElement("li");
    item.className = "productivity-item";

    const goal = document.createElement("p");
    goal.className = "productivity-goal";
    goal.textContent = session.goal || "Goal not recorded";

    const meta = document.createElement("p");
    meta.className = "productivity-meta";

    const duration = document.createElement("span");
    duration.textContent = formatTotalTime(session.durationSeconds);

    const completedAt = new Date(session.completedAt);
    const completed = document.createElement("time");
    completed.dateTime = completedAt.toISOString();
    completed.textContent = completedAt.toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });

    meta.append(duration, completed);
    item.append(goal, meta);
    elements.productivityList.append(item);
  }
}

function formatGoalPrompt(goal) {
  return goal
    ? `Current goal: ${goal} — You've got this, stay focused!`
    : "Stay with this moment.";
}

function resetCurrentStreak() {
  if (stats.currentStreak === 0) {
    return;
  }
  stats = { ...stats, currentStreak: 0 };
  storeJson(STORAGE_KEYS.stats, stats);
  updateStats();
}

function showPanel(panel) {
  elements.setupPanel.hidden = panel !== "setup";
  elements.focusPanel.hidden = panel !== "focus";
  elements.completePanel.hidden = panel !== "complete";
  elements.appShell.classList.toggle("is-focusing", panel === "focus");
}

function updateFocusSessionUI() {
  const paused = Boolean(activeSession && activeSession.paused);
  elements.focusSessionStatus.textContent = paused ? "PAUSED" : "IN PROGRESS";
  elements.showExitDialogButton.hidden = paused;
  elements.showPauseDialogButton.hidden = paused;
  elements.resumeFocusButton.hidden = !paused;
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
  const remaining = activeSession.paused
    ? activeSession.remainingMilliseconds
    : activeSession.deadline - Date.now();
  elements.countdown.textContent = formatCountdown(remaining);
  if (!activeSession.paused && remaining <= 0) {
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
  tickInterval = null;
  refreshCountdown();
  if (activeSession && !activeSession.paused) {
    tickInterval = window.setInterval(refreshCountdown, 250);
  }
}

function pauseActiveSession() {
  if (!activeSession || activeSession.paused) {
    return;
  }
  const remainingMilliseconds = Math.max(0, activeSession.deadline - Date.now());
  if (remainingMilliseconds === 0) {
    completeSession();
    return;
  }
  activeSession = {
    ...activeSession,
    paused: true,
    remainingMilliseconds,
    pausedAwaySince: null,
  };
  window.clearInterval(tickInterval);
  tickInterval = null;
  updateFocusSessionUI();
  refreshCountdown();
  saveActiveSession();
  leaveFullscreen();
}

function resumeActiveSession() {
  if (!activeSession || !activeSession.paused) {
    return;
  }
  const {
    remainingMilliseconds,
    ...session
  } = activeSession;
  activeSession = {
    ...session,
    deadline: Date.now() + remainingMilliseconds,
    paused: false,
    pausedAwaySince: null,
  };
  updateFocusSessionUI();
  saveActiveSession();
  startTicking();
  requestFullscreen();
}

function requestFullscreen() {
  if (document.fullscreenElement || !activeSession) {
    return;
  }
  if (typeof document.documentElement.requestFullscreen !== "function") {
    return;
  }
  document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
}

async function beginSession(durationMinutes, focusGoal) {
  const now = Date.now();
  const durationMs = durationMinutes * 60_000;
  const durationSeconds = durationMinutes * 60;
  if (
    !Number.isSafeInteger(durationMinutes) ||
    durationMinutes < 1 ||
    !Number.isSafeInteger(durationMs) ||
    !Number.isSafeInteger(durationSeconds) ||
    !Number.isSafeInteger(stats.attemptedSeconds + durationSeconds) ||
    now + durationMs > 8.64e15
  ) {
    showNotice("Enter a whole number of minutes within the supported timer range.");
    return;
  }
  if (sessionStartInProgress) {
    return;
  }
  sessionStartInProgress = true;
  sessionStartInterrupted = false;
  elements.startButton.disabled = true;
  stats.attemptedSeconds += durationSeconds;
  storeJson(STORAGE_KEYS.stats, stats);
  updateStats();
  try {
    let remoteSessionId = null;
    if (window.stillFriends) {
      try {
        remoteSessionId = await window.stillFriends.startSession(durationSeconds);
      } catch (error) {
        showNotice("Still. Friends couldn’t sync this session. The timer will still run, but this session won’t appear in the friends leaderboard.");
      }
    }
    if (document.hidden || sessionStartInterrupted) {
      if (remoteSessionId && window.stillFriends) {
        window.stillFriends.cancelSession(remoteSessionId).catch(() => {
          showNotice("Still. Friends couldn’t cancel the session after the app left the foreground.");
        });
      }
      showNotice("The timer wasn’t started because Still is no longer in the foreground.");
      return;
    }
    activeSession = {
      startedAt: Date.now(),
      deadline: Date.now() + durationMs,
      durationSeconds,
      remoteSessionId,
      focusGoal,
      paused: false,
      pausedAwaySince: null,
    };
    elements.focusGoalPrompt.textContent = formatGoalPrompt(focusGoal);
    updateFocusSessionUI();
    guardBackNavigation();
    saveActiveSession();
    showPanel("focus");
    startTicking();
    requestFullscreen();
  } finally {
    sessionStartInProgress = false;
    sessionStartInterrupted = false;
    elements.startButton.disabled = false;
  }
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
  const remoteSessionId = activeSession.remoteSessionId;
  const completedGoal = activeSession.focusGoal;
  const completedAt = Date.now();
  stats = {
    totalSeconds: stats.totalSeconds + completedSeconds,
    sessions: stats.sessions + 1,
    attemptedSeconds: stats.attemptedSeconds,
    currentStreak: stats.currentStreak + 1,
    longestStreak: Math.max(stats.longestStreak, stats.currentStreak + 1),
    completedSessions: [
      ...validCompletedSessions(stats.completedSessions),
      { completedAt, durationSeconds: completedSeconds, goal: completedGoal },
    ],
  };
  storeJson(STORAGE_KEYS.stats, stats);
  activeSession = null;
  saveActiveSession();
  window.clearInterval(tickInterval);
  tickInterval = null;
  stopHold();
  if (elements.exitDialog.open) {
    elements.exitDialog.close();
  }
  if (elements.pauseDialog.open) {
    elements.pauseDialog.close();
  }
  updateStats();
  clearFocusNotification();
  if (remoteSessionId && window.stillFriends) {
    window.stillFriends.completeSession(remoteSessionId).catch(() => {
      showNotice("Your session completed locally, but it couldn’t sync to Still. Friends.");
    });
  }
  elements.completeMessage.textContent = `You focused for ${formatTotalTime(completedSeconds)}.`;
  showPanel("complete");
  leaveFullscreen();
}

function endSession() {
  const remoteSessionId = activeSession && activeSession.remoteSessionId;
  if (remoteSessionId && window.stillFriends) {
    window.stillFriends.cancelSession(remoteSessionId).catch(() => {
      showNotice("Your session ended locally, but its cancellation couldn’t sync to Still. Friends.");
    });
  }
  resetCurrentStreak();
  activeSession = null;
  saveActiveSession();
  window.clearInterval(tickInterval);
  tickInterval = null;
  stopHold();
  if (elements.exitDialog.open) {
    elements.exitDialog.close();
  }
  if (elements.pauseDialog.open) {
    elements.pauseDialog.close();
  }
  showPanel("setup");
  clearFocusNotification();
  leaveFullscreen();
}

function cancelActiveSession(reason = "left-app") {
  if (!activeSession) {
    return false;
  }
  try {
    localStorage.setItem(STORAGE_KEYS.cancelledSession, reason === "paused-timeout" ? reason : String(Date.now()));
  } catch (error) {
    showNotice("The app couldn’t save the session cancellation.");
  }
  if (activeSession.remoteSessionId && window.stillFriends) {
    window.stillFriends.cancelSession(activeSession.remoteSessionId).catch(() => {
      showNotice("Your session was cancelled locally, but its cancellation couldn’t sync to Still. Friends.");
    });
  }
  resetCurrentStreak();
  activeSession = null;
  cancellationNoticePending = true;
  saveActiveSession();
  window.clearInterval(tickInterval);
  tickInterval = null;
  stopHold();
  if (elements.exitDialog.open) {
    elements.exitDialog.close();
  }
  if (elements.pauseDialog.open) {
    elements.pauseDialog.close();
  }
  showPanel("setup");
  notifyOfCancelledSession(reason);
  return true;
}

function leaveFullscreen() {
  if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
    document.exitFullscreen().catch(() => {
      showNotice("Fullscreen could not be closed by the browser. Use your device’s fullscreen control to leave it.");
    });
  }
}

function showExitDialog() {
  if (!activeSession || activeSession.paused || elements.exitDialog.open) {
    return;
  }
  elements.exitDialog.showModal();
  elements.continueButton.focus();
}

function showPauseDialog() {
  if (!activeSession || activeSession.paused || elements.pauseDialog.open) {
    return;
  }
  elements.pauseDialog.showModal();
  elements.confirmPauseButton.focus();
}

function recordPausedAwayTime() {
  if (activeSession && activeSession.paused && activeSession.pausedAwaySince === null) {
    activeSession.pausedAwaySince = Date.now();
    saveActiveSession();
  }
}

function handlePausedReturn() {
  if (!activeSession || !activeSession.paused || activeSession.pausedAwaySince === null) {
    return;
  }
  if (Date.now() - activeSession.pausedAwaySince > PAUSE_GRACE_MS) {
    cancelActiveSession("paused-timeout");
    cancellationNoticePending = false;
    consumeCancellationNotice();
    return;
  }
  activeSession.pausedAwaySince = null;
  saveActiveSession();
}

function notifyOfCancelledSession(reason) {
  if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) {
    return;
  }
  navigator.serviceWorker.ready.then((registration) =>
    registration.showNotification("Focus session cancelled", {
      body: reason === "paused-timeout"
        ? "Your paused session was cancelled after you were away for more than 10 minutes."
        : "Still was closed or left before the timer finished. This session was cancelled and wasn’t counted.",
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
  elements.goalInput.value = "";
  elements.goalInput.setCustomValidity("");
  elements.goalDialog.showModal();
  elements.goalInput.focus();
});

elements.goalForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const focusGoal = elements.goalInput.value.trim();
  if (!focusGoal) {
    elements.goalInput.setCustomValidity("Enter a focus goal to start your session.");
    elements.goalInput.reportValidity();
    return;
  }
  elements.goalInput.setCustomValidity("");
  elements.goalDialog.close();
  void beginSession(Number(elements.durationInput.value), focusGoal);
});

elements.goalInput.addEventListener("input", () => elements.goalInput.setCustomValidity(""));
document.querySelector("#cancelGoalButton").addEventListener("click", () => elements.goalDialog.close());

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
elements.showPauseDialogButton.addEventListener("click", showPauseDialog);
elements.confirmPauseButton.addEventListener("click", () => {
  if (elements.pauseDialog.open) {
    elements.pauseDialog.close();
  }
  pauseActiveSession();
});
elements.cancelPauseButton.addEventListener("click", () => {
  if (elements.pauseDialog.open) {
    elements.pauseDialog.close();
  }
});
elements.resumeFocusButton.addEventListener("click", resumeActiveSession);
elements.homeLink.addEventListener("click", (event) => {
  if (activeSession) {
    event.preventDefault();
    showExitDialog();
  } else if (!elements.completePanel.hidden) {
    elements.completePanel.hidden = true;
  }
});
window.addEventListener("stillfriendssharingchange", (event) => {
  if (event.detail.enabled || !activeSession || !activeSession.remoteSessionId) {
    return;
  }
  const remoteSessionId = activeSession.remoteSessionId;
  activeSession.remoteSessionId = null;
  saveActiveSession();
  window.stillFriends.cancelSession(remoteSessionId).catch(() => {
    showNotice("Your timer continues locally, but the private session status couldn’t sync to Still. Friends.");
  });
});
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
  if (activeSession && !activeSession.paused && !document.fullscreenElement) {
    showExitDialog();
  }
});

window.addEventListener("popstate", () => {
  if (activeSession && !activeSession.paused) {
    guardBackNavigation(true);
    showExitDialog();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    resetHold();
    if (sessionStartInProgress) {
      sessionStartInterrupted = true;
    }
    if (activeSession) {
      pageWasHiddenDuringSession = true;
      if (activeSession.paused) {
        recordPausedAwayTime();
      } else {
        cancelActiveSession();
      }
    }
  } else {
    clearFocusNotification();
    if (pageWasHiddenDuringSession) {
      pageWasHiddenDuringSession = false;
      if (activeSession && activeSession.paused) {
        handlePausedReturn();
      } else if (cancellationNoticePending) {
        cancellationNoticePending = false;
        if (!consumeCancellationNotice()) {
          showNotice("Your focus session was cancelled when you left the app. It wasn’t counted in your stats.");
        }
      }
    } else {
      refreshCountdown();
    }
  }
});

window.addEventListener("pageshow", () => {
  handlePausedReturn();
});

window.addEventListener("pagehide", () => {
  if (activeSession && activeSession.paused) {
    recordPausedAwayTime();
  } else {
    cancelActiveSession();
  }
});

elements.enableNotificationsButton.addEventListener("click", async () => {
  try {
    const permission = await Notification.requestPermission();
    updateReminderButton();
    if (permission === "granted") {
      showNotice("Background notifications are enabled. Still will try to tell you when leaving cancels a session.");
    } else {
      showNotice("Notifications weren’t enabled. Leaving Still will still cancel an active session.");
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
  if (statsNeedMigration) {
    stats.attemptedSeconds += activeSession.durationSeconds;
    storeJson(STORAGE_KEYS.stats, stats);
    updateStats();
  }
  elements.focusGoalPrompt.textContent = formatGoalPrompt(activeSession.focusGoal);
  showPanel("focus");
  updateFocusSessionUI();
  guardBackNavigation();
  startTicking();
  if (!activeSession.paused) {
    window.setTimeout(showExitDialog, 0);
  }
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      showNotice("Offline support couldn’t be enabled. You can still use the timer while online.");
    });
  });
}
