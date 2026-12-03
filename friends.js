(() => {
  const elements = {
    toggle: document.querySelector("#friendsToggleButton"),
    statsToggle: document.querySelector("#statsToggleButton"),
    productivityToggle: document.querySelector("#productivityToggleButton"),
    helpToggle: document.querySelector("#helpToggleButton"),
    panel: document.querySelector("#friendsPanel"),
    setupPanel: document.querySelector("#setupPanel"),
    completePanel: document.querySelector("#completePanel"),
    stats: document.querySelector(".stats"),
    productivity: document.querySelector("#productivityPanel"),
    help: document.querySelector("#helpPanel"),
    status: document.querySelector("#notice"),
    signInForm: document.querySelector("#friendsSignInForm"),
    authTitle: document.querySelector("#friendsAuthTitle"),
    authSubmit: document.querySelector("#friendsAuthSubmit"),
    authModeButton: document.querySelector("#friendsAuthModeButton"),
    passwordResetButton: document.querySelector("#friendsPasswordResetButton"),
    email: document.querySelector("#friendsEmail"),
    password: document.querySelector("#friendsPassword"),
    rememberMe: document.querySelector("#friendsRememberMe"),
    passwordUpdateForm: document.querySelector("#friendsPasswordUpdateForm"),
    newPassword: document.querySelector("#friendsNewPassword"),
    profileForm: document.querySelector("#friendsProfileForm"),
    displayName: document.querySelector("#friendsDisplayName"),
    username: document.querySelector("#friendsUsername"),
    account: document.querySelector("#friendsAccount"),
    accountName: document.querySelector("#friendsAccountName"),
    signOutButton: document.querySelector("#friendsSignOutButton"),
    shareStats: document.querySelector("#friendsShareStats"),
    requestForm: document.querySelector("#friendsRequestForm"),
    targetUsername: document.querySelector("#friendsTargetUsername"),
    incoming: document.querySelector("#friendsIncomingList"),
    outgoing: document.querySelector("#friendsOutgoingList"),
    blocked: document.querySelector("#friendsBlockedList"),
    leaderboard: document.querySelector("#friendsLeaderboard"),
    leaderboardSection: document.querySelector(".leaderboard"),
    navigation: document.querySelector(".friends-navigation"),
    refreshButton: document.querySelector("#friendsRefreshButton"),
    openRequestButton: document.querySelector("#friendsOpenRequestButton"),
    openIncomingButton: document.querySelector("#friendsOpenIncomingButton"),
    requestBadge: document.querySelector("#friendsRequestBadge"),
    requestView: document.querySelector("#friendsRequestView"),
    incomingView: document.querySelector("#friendsIncomingView"),
    friendDialog: document.querySelector("#friendDialog"),
    friendDialogTitle: document.querySelector("#friendDialogTitle"),
    friendDialogUsername: document.querySelector("#friendDialogUsername"),
    friendDialogClose: document.querySelector("#friendDialogClose"),
    friendRemoveButton: document.querySelector("#friendRemoveButton"),
    friendBlockButton: document.querySelector("#friendBlockButton"),
  };
  const configuration = window.STILL_FRIENDS_CONFIG || {};
  const hasConfiguration = Boolean(configuration.supabaseUrl && configuration.supabaseAnonKey);
  const authStoragePrefix = hasConfiguration
    ? `sb-${new URL(configuration.supabaseUrl).hostname.split(".")[0]}-auth-token`
    : "";
  let client = null;
  let user = null;
  let profile = null;
  let initialization = Promise.resolve();
  let refreshPending = false;
  let setupWasVisible = false;
  let creatingAccount = false;
  let passwordRecovery = window.location.hash.includes("type=recovery");
  let rememberSession = true;
  let rememberPreferenceReadFailed = false;

  try {
    const savedPreference = localStorage.getItem("still-friends-remember-session-v1");
    if (savedPreference !== null) {
      rememberSession = savedPreference === "true";
    }
  } catch (error) {
    rememberPreferenceReadFailed = true;
  }

  elements.rememberMe.checked = rememberSession;

  function setStatus(message, kind = "info") {
    if (elements.panel.hidden && kind !== "error") {
      return;
    }
    elements.status.textContent = message;
    elements.status.dataset.kind = kind;
    elements.status.hidden = false;
  }

  function authStores() {
    return rememberSession
      ? { preferred: localStorage, fallback: sessionStorage }
      : { preferred: sessionStorage, fallback: localStorage };
  }

  const authStorage = {
    getItem(key) {
      const { preferred, fallback } = authStores();
      const saved = preferred.getItem(key);
      if (saved !== null) {
        fallback.removeItem(key);
        return saved;
      }
      const previous = fallback.getItem(key);
      if (previous !== null) {
        preferred.setItem(key, previous);
        fallback.removeItem(key);
      }
      return previous;
    },
    setItem(key, value) {
      const { preferred, fallback } = authStores();
      preferred.setItem(key, value);
      fallback.removeItem(key);
    },
    removeItem(key) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    },
  };

  function moveAuthSession() {
    if (!authStoragePrefix) {
      return;
    }
    const { preferred, fallback } = authStores();
    const keysToMove = [];
    for (let index = 0; index < fallback.length; index += 1) {
      const key = fallback.key(index);
      if (key && key.startsWith(authStoragePrefix)) {
        keysToMove.push(key);
      }
    }
    for (const key of keysToMove) {
      const value = fallback.getItem(key);
      if (value !== null) {
        preferred.setItem(key, value);
        fallback.removeItem(key);
      }
    }
  }

  function showEmpty(list, message) {
    const item = document.createElement("li");
    item.className = "empty-list";
    item.textContent = message;
    list.replaceChildren(item);
  }

  function showFriendsSubview(view) {
    const showRequest = view === "request";
    const showIncoming = view === "incoming";
    elements.openRequestButton.setAttribute("aria-expanded", String(showRequest));
    elements.openIncomingButton.setAttribute("aria-expanded", String(showIncoming));
    elements.leaderboardSection.hidden = showRequest || showIncoming;
    elements.navigation.hidden = showRequest || showIncoming;
    elements.requestView.hidden = !showRequest;
    elements.incomingView.hidden = !showIncoming;
  }

  function openFriendDetails(item) {
    elements.friendDialogTitle.textContent = item.dataset.displayName;
    elements.friendDialogUsername.textContent = `@${item.dataset.username}`;
    elements.friendRemoveButton.dataset.action = "remove";
    elements.friendRemoveButton.dataset.id = item.dataset.friendshipId;
    elements.friendBlockButton.dataset.action = "block";
    elements.friendBlockButton.dataset.id = item.dataset.friendUserId;
    elements.friendDialog.showModal();
  }

  function createAction(label, action, id) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.dataset.action = action;
    button.dataset.id = id;
    return button;
  }

  function createFriendItem(list, person, detail, actions) {
    const item = document.createElement("li");
    item.className = "friend-item";
    const identity = document.createElement("span");
    identity.className = "friend-identity";
    const name = document.createElement("strong");
    name.textContent = person.display_name;
    const username = document.createElement("span");
    username.textContent = `@${person.username}${detail ? ` · ${detail}` : ""}`;
    identity.append(name, username);
    item.append(identity);
    if (actions.length) {
      const actionGroup = document.createElement("span");
      actionGroup.className = "friend-actions";
      for (const action of actions) {
        actionGroup.append(createAction(action.label, action.name, action.id || person.id));
      }
      item.append(actionGroup);
    }
    list.append(item);
  }

  function showSignedOut(canSignIn = true) {
    elements.signInForm.hidden = true;
    elements.passwordUpdateForm.hidden = true;
    elements.profileForm.hidden = true;
    elements.account.hidden = true;
    elements.signInForm.hidden = !canSignIn;
  }

  function clearDashboard() {
    showFriendsSubview("");
    showEmpty(elements.incoming, "No incoming requests.");
    showEmpty(elements.outgoing, "No sent requests.");
    showEmpty(elements.blocked, "No blocked users.");
    showEmpty(elements.leaderboard, "Your friends leaderboard will appear here.");
    elements.requestBadge.hidden = true;
    elements.requestView.hidden = true;
    elements.incomingView.hidden = true;
  }

  async function loadDashboard() {
    if (!client || !user || !profile || refreshPending) {
      return;
    }
    refreshPending = true;
    try {
      const { data: relationships, error: relationshipsError } = await client
        .from("friendships")
        .select("id,requester_id,recipient_id,status,created_at")
        .or(`requester_id.eq.${user.id},recipient_id.eq.${user.id}`)
        .order("created_at", { ascending: false });
      if (relationshipsError) {
        throw relationshipsError;
      }

      const { data: blocks, error: blocksError } = await client
        .from("blocked_users")
        .select("blocked_id")
        .eq("owner_id", user.id);
      if (blocksError) {
        throw blocksError;
      }

      const personIds = new Set((relationships || []).map((relationship) =>
        relationship.requester_id === user.id ? relationship.recipient_id : relationship.requester_id,
      ));
      for (const block of blocks || []) {
        personIds.add(block.blocked_id);
      }

      let people = [];
      if (personIds.size) {
        const { data, error } = await client
          .from("profiles")
          .select("id,username,display_name,share_stats")
          .in("id", Array.from(personIds));
        if (error) {
          throw error;
        }
        people = data || [];
      }
      const peopleById = new Map(people.map((person) => [person.id, person]));

      const incoming = (relationships || []).filter((relationship) =>
        relationship.status === "pending" && relationship.recipient_id === user.id,
      );
      const outgoing = (relationships || []).filter((relationship) =>
        relationship.status === "pending" && relationship.requester_id === user.id,
      );
      const accepted = (relationships || []).filter((relationship) => relationship.status === "accepted");

      elements.requestBadge.hidden = incoming.length === 0;
      elements.openIncomingButton.setAttribute("aria-label", incoming.length
        ? `Approve friend requests, ${incoming.length} pending`
        : "Approve friend requests");
      showEmpty(elements.incoming, "No friend requests right now.");
      for (const request of incoming) {
        const person = peopleById.get(request.requester_id);
        if (person) {
          if (elements.incoming.querySelector(".empty-list")) {
            elements.incoming.replaceChildren();
          }
          createFriendItem(elements.incoming, person, "", [
            { label: "Accept", name: "accept", id: request.id },
            { label: "Decline", name: "remove", id: request.id },
          ]);
        }
      }

      showEmpty(elements.outgoing, "No sent requests.");
      for (const request of outgoing) {
        const person = peopleById.get(request.recipient_id);
        if (person) {
          if (elements.outgoing.querySelector(".empty-list")) {
            elements.outgoing.replaceChildren();
          }
          createFriendItem(elements.outgoing, person, "waiting for approval", [
            { label: "Cancel", name: "remove", id: request.id },
          ]);
        }
      }

      const friendshipsByUserId = new Map();
      for (const friendship of accepted) {
        const friendId = friendship.requester_id === user.id ? friendship.recipient_id : friendship.requester_id;
        friendshipsByUserId.set(friendId, friendship.id);
      }

      showEmpty(elements.blocked, "No blocked users.");
      for (const block of blocks || []) {
        const person = peopleById.get(block.blocked_id);
        if (person) {
          if (elements.blocked.querySelector(".empty-list")) {
            elements.blocked.replaceChildren();
          }
          createFriendItem(elements.blocked, person, "", [
            { label: "Unblock", name: "unblock" },
          ]);
        }
      }

      await loadLeaderboard(accepted, peopleById, friendshipsByUserId);
    } catch (error) {
      setStatus(error.message || "Friends data could not be loaded. Try refreshing.", "error");
    } finally {
      refreshPending = false;
    }
  }

  function formatMinutes(seconds) {
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
      return `${minutes} min`;
    }
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    if (hours < 24) {
      return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`;
    }
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    return remainingHours ? `${days} days ${remainingHours} hr` : `${days} days`;
  }

  async function loadLeaderboard(accepted, peopleById, friendshipsByUserId) {
    const { data, error } = await client.rpc("get_friends_leaderboard");
    if (error) {
      throw error;
    }
    const ranked = new Map((data || []).map((entry) => [entry.user_id, entry]));
    const privateFriends = accepted
      .map((relationship) => relationship.requester_id === user.id ? relationship.recipient_id : relationship.requester_id)
      .filter((friendId) => !ranked.has(friendId))
      .map((friendId) => peopleById.get(friendId))
      .filter(Boolean)
      .map((person) => ({
        user_id: person.id,
        username: person.username,
        display_name: person.display_name,
        private: true,
      }));
    const entries = [...ranked.values(), ...privateFriends];
    entries.sort((first, second) => {
      if (first.private !== second.private) {
        return first.private ? 1 : -1;
      }
      return (second.completed_seconds || 0) - (first.completed_seconds || 0) ||
        first.username.localeCompare(second.username);
    });

    showEmpty(elements.leaderboard, "Add friends who share their stats to start a leaderboard.");
    for (const [index, entry] of entries.entries()) {
      if (elements.leaderboard.querySelector(".empty-list")) {
        elements.leaderboard.replaceChildren();
      }
      const item = document.createElement("li");
      item.className = "leaderboard-item";
      const rank = document.createElement("span");
      rank.className = "leaderboard-rank";
      rank.textContent = entry.private ? "—" : String(index + 1);
      const identity = document.createElement("span");
      identity.className = "leaderboard-identity";
      const displayName = document.createElement("strong");
      displayName.textContent = `${entry.display_name}${entry.user_id === user.id ? " (you)" : ""}`;
      const username = document.createElement("span");
      username.textContent = `@${entry.username}`;
      identity.append(displayName, username);
      const score = document.createElement("span");
      score.className = "leaderboard-score";
      const total = document.createElement("strong");
      const detail = document.createElement("small");
      if (entry.private) {
        total.textContent = "Stats private";
        detail.textContent = "Sharing is off";
      } else {
        total.textContent = formatMinutes(entry.completed_seconds);
        detail.textContent = `${entry.completed_sessions} sessions · ${entry.attempted_seconds > 0
          ? Math.round((entry.completed_seconds / entry.attempted_seconds) * 100)
          : 0}% focus score`;
      }
      score.append(total, detail);
      item.append(rank, identity, score);
      if (entry.user_id !== user.id) {
        item.classList.add("friend-leaderboard-item");
        item.tabIndex = 0;
        item.setAttribute("role", "button");
        item.setAttribute("aria-label", `View ${entry.display_name}'s friend options`);
        item.dataset.friendUserId = entry.user_id;
        item.dataset.friendshipId = friendshipsByUserId.get(entry.user_id) || "";
        item.dataset.displayName = entry.display_name;
        item.dataset.username = entry.username;
      }
      elements.leaderboard.append(item);
    }
  }

  async function refreshState() {
    if (!hasConfiguration) {
      showSignedOut(false);
      setStatus("Still. Friends needs a Supabase project. Follow the setup steps in README.md to connect it.");
      clearDashboard();
      return;
    }
    if (!client) {
      showSignedOut(false);
      setStatus("The secure sign-in library could not be loaded. Check your connection and reload.", "error");
      clearDashboard();
      return;
    }

    try {
      const { data, error } = await client.auth.getSession();
      if (error) {
        throw error;
      }
      user = data.session ? data.session.user : null;
      if (passwordRecovery) {
        elements.signInForm.hidden = true;
        elements.profileForm.hidden = true;
        elements.account.hidden = true;
        elements.passwordUpdateForm.hidden = false;
        setStatus("Choose a new password for your account.");
        return;
      }
      if (!user) {
        profile = null;
        showSignedOut();
        setStatus("Sign in with your email and password, or create an account. Use Forgot password to set a password for an existing account.");
        clearDashboard();
        return;
      }

      const { data: savedProfile, error: profileError } = await client
        .from("profiles")
        .select("id,username,display_name,share_stats")
        .eq("id", user.id)
        .maybeSingle();
      if (profileError) {
        throw profileError;
      }
      profile = savedProfile;
      elements.signInForm.hidden = true;
      elements.passwordUpdateForm.hidden = true;
      elements.account.hidden = true;
      elements.profileForm.hidden = Boolean(profile);
      if (!profile) {
        elements.displayName.value = user.user_metadata?.full_name || user.email?.split("@")[0] || "";
        elements.username.value = "";
        setStatus("You’re signed in. Choose a display name and unique username to finish your profile.");
        clearDashboard();
        return;
      }

      elements.account.hidden = false;
      elements.accountName.textContent = `@${profile.username}`;
      elements.shareStats.checked = profile.share_stats;
      await loadDashboard();
    } catch (error) {
      setStatus(error.message || "Still. Friends could not connect. Check the backend setup and try again.", "error");
    }
  }

  async function runAction(button) {
    const action = button.dataset.action;
    const id = button.dataset.id;
    button.disabled = true;
    try {
      if (action === "accept") {
        const { data, error } = await client
          .from("friendships")
          .update({ status: "accepted" })
          .eq("id", id)
          .eq("recipient_id", user.id)
          .eq("status", "pending")
          .select("id")
          .maybeSingle();
        if (error) {
          throw error;
        }
        if (!data) {
          throw new Error("This friend request is no longer waiting for approval.");
        }
        setStatus("Friend request accepted.");
      } else if (action === "remove") {
        const { error } = await client.from("friendships").delete().eq("id", id);
        if (error) {
          throw error;
        }
        setStatus("Friend request or friendship removed.");
      } else if (action === "block") {
        const { error } = await client.rpc("block_user", { target_user: id });
        if (error) {
          throw error;
        }
        setStatus("User blocked. They can no longer see your profile or shared stats.");
      } else if (action === "unblock") {
        const { error } = await client.rpc("unblock_user", { target_user: id });
        if (error) {
          throw error;
        }
        setStatus("User unblocked. They will need a new friend request to reconnect.");
      }
      if (action === "remove" || action === "block") {
        elements.friendDialog.close();
      }
      await loadDashboard();
    } catch (error) {
      setStatus(error.message || "That action could not be completed.", "error");
    } finally {
      button.disabled = false;
    }
  }

  function toggleDashboardPanel(panel) {
    if (!elements.completePanel.hidden) {
      elements.completePanel.hidden = true;
      elements.setupPanel.hidden = false;
      setupWasVisible = true;
    }
    const panels = [elements.panel, elements.stats, elements.productivity, elements.help];
    const opening = panel.hidden;
    const dashboardOpen = panels.some((dashboardPanel) => !dashboardPanel.hidden);
    if (opening && !dashboardOpen) {
      setupWasVisible = !elements.setupPanel.hidden;
    }
    if (opening) {
      panels.forEach((dashboardPanel) => {
        dashboardPanel.hidden = dashboardPanel !== panel;
      });
      elements.setupPanel.hidden = true;
    } else {
      panels.forEach((dashboardPanel) => {
        dashboardPanel.hidden = true;
      });
      elements.setupPanel.hidden = !setupWasVisible;
    }
    elements.toggle.setAttribute("aria-expanded", String(!elements.panel.hidden));
    elements.statsToggle.setAttribute("aria-expanded", String(!elements.stats.hidden));
    elements.productivityToggle.setAttribute("aria-expanded", String(!elements.productivity.hidden));
    elements.helpToggle.setAttribute("aria-expanded", String(!elements.help.hidden));
    if (opening && panel === elements.panel) {
      void refreshState();
    }
  }

  elements.toggle.addEventListener("click", () => toggleDashboardPanel(elements.panel));
  elements.statsToggle.addEventListener("click", () => toggleDashboardPanel(elements.stats));
  elements.productivityToggle.addEventListener("click", () => toggleDashboardPanel(elements.productivity));
  elements.helpToggle.addEventListener("click", () => toggleDashboardPanel(elements.help));

  elements.authModeButton.addEventListener("click", () => {
    creatingAccount = !creatingAccount;
    elements.authTitle.textContent = creatingAccount ? "Create your account" : "Sign in to Still. Friends";
    elements.authSubmit.textContent = creatingAccount ? "Create account" : "Sign in";
    elements.password.autocomplete = creatingAccount ? "new-password" : "current-password";
    elements.authModeButton.textContent = creatingAccount ? "Already have an account? Sign in" : "Create an account";
    elements.passwordResetButton.hidden = creatingAccount;
  });

  elements.signInForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!client || !elements.signInForm.reportValidity()) {
      return;
    }
    elements.authSubmit.disabled = true;
    const email = elements.email.value.trim();
    try {
      if (creatingAccount) {
        const redirect = new URL(window.location.href);
        redirect.search = "";
        redirect.hash = "";
        const { data, error } = await client.auth.signUp({
          email,
          password: elements.password.value,
          options: { emailRedirectTo: redirect.toString() },
        });
        if (error) {
          throw error;
        }
        if (!data.session) {
          setStatus("Account created. Check your email to confirm your address, then sign in with your password.");
        } else {
          setStatus("Account created. Finish setting up your Still. Friends profile.");
          await refreshState();
        }
      } else {
        const { error } = await client.auth.signInWithPassword({
          email,
          password: elements.password.value,
        });
        if (error) {
          throw error;
        }
        elements.password.value = "";
        setStatus("Signed in. Loading your Still. Friends profile…");
        await refreshState();
      }
    } catch (error) {
      setStatus(error.message || (creatingAccount ? "The account could not be created." : "Sign-in failed."), "error");
    } finally {
      elements.authSubmit.disabled = false;
    }
  });

  elements.passwordResetButton.addEventListener("click", async () => {
    if (!client || !elements.email.value.trim() || !elements.email.validity.valid) {
      elements.email.reportValidity();
      return;
    }
    elements.passwordResetButton.disabled = true;
    try {
      const redirect = new URL(window.location.href);
      redirect.search = "";
      redirect.hash = "";
      const { error } = await client.auth.resetPasswordForEmail(elements.email.value.trim(), {
        redirectTo: redirect.toString(),
      });
      if (error) {
        throw error;
      }
      setStatus("If that email has an account, a password reset link is on its way.");
    } catch (error) {
      setStatus(error.message || "A password reset link could not be sent.", "error");
    } finally {
      elements.passwordResetButton.disabled = false;
    }
  });

  elements.rememberMe.addEventListener("change", () => {
    const previousPreference = rememberSession;
    rememberSession = elements.rememberMe.checked;
    try {
      localStorage.setItem("still-friends-remember-session-v1", String(rememberSession));
      moveAuthSession();
      setStatus(rememberSession
        ? "You’ll stay signed in on this device."
        : "You’ll stay signed in only for this browser session.");
    } catch (error) {
      rememberSession = previousPreference;
      elements.rememberMe.checked = previousPreference;
      setStatus("The sign-in preference couldn’t be saved in this browser.", "error");
    }
  });

  elements.passwordUpdateForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!client || !elements.passwordUpdateForm.reportValidity()) {
      return;
    }
    const button = elements.passwordUpdateForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await client.auth.updateUser({ password: elements.newPassword.value });
      if (error) {
        throw error;
      }
      passwordRecovery = false;
      elements.newPassword.value = "";
      const cleanUrl = new URL(window.location.href);
      cleanUrl.hash = "";
      window.history.replaceState({}, "", cleanUrl);
      setStatus("Password updated. You’re signed in.");
      await refreshState();
    } catch (error) {
      setStatus(error.message || "Your password could not be updated.", "error");
    } finally {
      button.disabled = false;
    }
  });

  elements.profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!client || !user || !elements.profileForm.reportValidity()) {
      return;
    }
    const username = elements.username.value.trim().toLowerCase();
    const displayName = elements.displayName.value.trim();
    try {
      const { error } = await client.from("profiles").insert({
        id: user.id,
        username,
        display_name: displayName,
      });
      if (error) {
        throw error;
      }
      setStatus("Profile created. Stats sharing is off until you choose to enable it.");
      await refreshState();
    } catch (error) {
      setStatus(error.message || "Profile creation failed. The username may already be taken.", "error");
    }
  });

  elements.requestForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!client || !user || !elements.requestForm.reportValidity()) {
      return;
    }
    const button = elements.requestForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await client.rpc("send_friend_request", {
        target_username: elements.targetUsername.value.trim().toLowerCase(),
      });
      if (error) {
        throw error;
      }
      elements.targetUsername.value = "";
      setStatus("Friend request sent. Their stats stay private unless they accept and opt in.");
      await loadDashboard();
    } catch (error) {
      setStatus(error.message || "The friend request could not be sent.", "error");
    } finally {
      button.disabled = false;
    }
  });

  elements.shareStats.addEventListener("change", async () => {
    if (!client || !user || !profile) {
      return;
    }
    const enabled = elements.shareStats.checked;
    elements.shareStats.disabled = true;
    try {
      const { error } = await client
        .from("profiles")
        .update({ share_stats: enabled })
        .eq("id", user.id);
      if (error) {
        throw error;
      }
      profile.share_stats = enabled;
      window.dispatchEvent(new CustomEvent("stillfriendssharingchange", { detail: { enabled } }));
      setStatus(enabled
        ? "Your focus stats are now visible to accepted friends."
        : "Your focus stats are hidden from friends.");
      await loadDashboard();
    } catch (error) {
      elements.shareStats.checked = !enabled;
      setStatus(error.message || "The sharing preference could not be saved.", "error");
    } finally {
      elements.shareStats.disabled = false;
    }
  });

  elements.account.addEventListener("click", async (event) => {
    if (event.target !== elements.signOutButton) {
      return;
    }
    elements.signOutButton.disabled = true;
    try {
      const { error } = await client.auth.signOut();
      if (error) {
        throw error;
      }
      user = null;
      profile = null;
      setStatus("You’ve signed out. Your local timer and stats remain on this device.");
      await refreshState();
    } catch (error) {
      setStatus(error.message || "Sign out failed.", "error");
    } finally {
      elements.signOutButton.disabled = false;
    }
  });

  elements.panel.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (button && elements.panel.contains(button)) {
      void runAction(button);
    }
  });

  elements.refreshButton.addEventListener("click", () => {
    void refreshState();
  });

  elements.openRequestButton.addEventListener("click", () => {
    showFriendsSubview("request");
    elements.targetUsername.focus();
  });

  elements.openIncomingButton.addEventListener("click", () => {
    showFriendsSubview("incoming");
    void loadDashboard();
  });

  elements.panel.addEventListener("click", (event) => {
    if (event.target.closest("[data-return-dashboard]")) {
      showFriendsSubview("");
      return;
    }
    const friend = event.target.closest(".friend-leaderboard-item");
    if (friend && elements.panel.contains(friend)) {
      openFriendDetails(friend);
    }
  });

  elements.panel.addEventListener("keydown", (event) => {
    const friend = event.target.closest(".friend-leaderboard-item");
    if (friend && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openFriendDetails(friend);
    }
  });

  elements.friendDialogClose.addEventListener("click", () => elements.friendDialog.close());
  elements.friendRemoveButton.addEventListener("click", () => {
    void runAction(elements.friendRemoveButton);
  });
  elements.friendBlockButton.addEventListener("click", () => {
    void runAction(elements.friendBlockButton);
  });

  window.setInterval(() => {
    if (!elements.panel.hidden && !document.hidden && user && profile) {
      void loadDashboard();
    }
  }, 30_000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !elements.panel.hidden && user && profile) {
      void loadDashboard();
    }
  });

  async function startSession(durationSeconds) {
    await initialization;
    if (!client || !user) {
      return null;
    }
    if (!profile) {
      const { data, error } = await client
        .from("profiles")
        .select("id,username,display_name,share_stats")
        .eq("id", user.id)
        .maybeSingle();
      if (error) {
        throw error;
      }
      profile = data;
    }
    if (!profile || !profile.share_stats) {
      return null;
    }
    const { data, error } = await client.rpc("start_focus_session", {
      session_duration_seconds: durationSeconds,
    });
    if (error) {
      throw error;
    }
    return data;
  }

  async function completeSession(sessionId) {
    if (!client || !sessionId) {
      return;
    }
    const { data, error } = await client.rpc("complete_focus_session", { p_session_id: sessionId });
    if (error) {
      throw error;
    }
    if (data === false) {
      setStatus("Sharing was turned off before this session completed, so it remains private.");
      return;
    }
    await loadDashboard();
  }

  async function cancelSession(sessionId) {
    if (!client || !sessionId) {
      return;
    }
    const { error } = await client.rpc("cancel_focus_session", { p_session_id: sessionId });
    if (error) {
      throw error;
    }
  }

  window.stillFriends = Object.freeze({
    startSession,
    completeSession,
    cancelSession,
    refresh: refreshState,
  });

  initialization = (async () => {
    if (!hasConfiguration) {
      await refreshState();
      return;
    }
    if (!window.supabase?.createClient) {
      await refreshState();
      return;
    }
    try {
      client = window.supabase.createClient(configuration.supabaseUrl, configuration.supabaseAnonKey, {
        auth: {
          storage: authStorage,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
      const { data, error } = await client.auth.getSession();
      if (error) {
        throw error;
      }
      user = data.session ? data.session.user : null;
      client.auth.onAuthStateChange((event) => {
        window.setTimeout(() => {
          if (event === "PASSWORD_RECOVERY") {
            passwordRecovery = true;
          }
          void refreshState();
          if (rememberPreferenceReadFailed) {
            setStatus("The remember-me preference couldn’t be read. Sign-in will use the default setting for this visit.", "error");
          }
        }, 0);
      });
      void refreshState();
    } catch (error) {
      setStatus(error.message || "Still. Friends could not connect. Check the backend setup and reload.", "error");
    }
  })();
})();
