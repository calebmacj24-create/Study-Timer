(() => {
  const elements = {
    toggle: document.querySelector("#friendsToggleButton"),
    panel: document.querySelector("#friendsPanel"),
    status: document.querySelector("#friendsStatus"),
    signInForm: document.querySelector("#friendsSignInForm"),
    email: document.querySelector("#friendsEmail"),
    rememberMe: document.querySelector("#friendsRememberMe"),
    showOtpButton: document.querySelector("#friendsShowOtpButton"),
    otpForm: document.querySelector("#friendsOtpForm"),
    otp: document.querySelector("#friendsOtp"),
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
    friends: document.querySelector("#friendsList"),
    blocked: document.querySelector("#friendsBlockedList"),
    leaderboard: document.querySelector("#friendsLeaderboard"),
    refreshButton: document.querySelector("#friendsRefreshButton"),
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
  let pendingEmail = "";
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
    elements.status.textContent = message;
    elements.status.dataset.kind = kind;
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
    elements.showOtpButton.hidden = true;
    elements.otpForm.hidden = true;
    elements.profileForm.hidden = true;
    elements.account.hidden = true;
    elements.signInForm.hidden = !canSignIn;
    if (canSignIn) {
      pendingEmail = "";
      elements.otp.value = "";
    }
  }

  function clearDashboard() {
    showEmpty(elements.incoming, "No incoming requests.");
    showEmpty(elements.outgoing, "No sent requests.");
    showEmpty(elements.friends, "Add friends by username to connect.");
    showEmpty(elements.blocked, "No blocked users.");
    showEmpty(elements.leaderboard, "Your friends leaderboard will appear here.");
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

      showEmpty(elements.incoming, "No incoming requests.");
      for (const request of incoming) {
        const person = peopleById.get(request.requester_id);
        if (person) {
          if (elements.incoming.querySelector(".empty-list")) {
            elements.incoming.replaceChildren();
          }
          createFriendItem(elements.incoming, person, "", [
            { label: "Accept", name: "accept", id: request.id },
            { label: "Decline", name: "remove", id: request.id },
            { label: "Block", name: "block" },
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
            { label: "Block", name: "block" },
          ]);
        }
      }

      showEmpty(elements.friends, "Add friends by username to connect.");
      for (const friendship of accepted) {
        const friendId = friendship.requester_id === user.id ? friendship.recipient_id : friendship.requester_id;
        const person = peopleById.get(friendId);
        if (person) {
          if (elements.friends.querySelector(".empty-list")) {
            elements.friends.replaceChildren();
          }
          createFriendItem(elements.friends, person, person.share_stats ? "" : "stats private · sharing is off", [
            { label: "Remove", name: "remove", id: friendship.id },
            { label: "Block", name: "block" },
          ]);
        }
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

      await loadLeaderboard(accepted, peopleById);
      setStatus(`Signed in as @${profile.username}. Friend requests need approval, and stats are shared only when you opt in.`);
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

  async function loadLeaderboard(accepted, peopleById) {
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
      if (!user) {
        profile = null;
        showSignedOut();
        setStatus("Sign in to your existing account or create one with a private email link.");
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
      elements.otpForm.hidden = true;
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
        setStatus("Friend or request removed.");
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
      await loadDashboard();
    } catch (error) {
      setStatus(error.message || "That action could not be completed.", "error");
    } finally {
      button.disabled = false;
    }
  }

  elements.toggle.addEventListener("click", () => {
    const opening = elements.panel.hidden;
    elements.panel.hidden = !opening;
    elements.toggle.setAttribute("aria-expanded", String(opening));
    if (opening) {
      void refreshState();
    }
  });

  elements.signInForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!client || !elements.signInForm.reportValidity()) {
      return;
    }
    const button = elements.signInForm.querySelector('button[type="submit"]');
    button.disabled = true;
    pendingEmail = elements.email.value.trim();
    try {
      const redirect = new URL(window.location.href);
      redirect.search = "";
      redirect.hash = "";
      const { error } = await client.auth.signInWithOtp({
        email: pendingEmail,
        options: { emailRedirectTo: redirect.toString() },
      });
      if (error) {
        throw error;
      }
      elements.showOtpButton.hidden = false;
      setStatus("Email sent. Open the sign-in link in your email. If it contains a numeric code, choose “Enter a code instead.”");
    } catch (error) {
      const errorText = `${error.message || ""} ${error.code || ""}`.toLowerCase();
      if (error.status === 429 || errorText.includes("rate limit") || errorText.includes("rate_limit")) {
        elements.showOtpButton.hidden = false;
        setStatus("Too many sign-in emails were requested recently. Wait a little before trying again, and check your inbox and spam folder for the latest email.", "error");
      } else {
        setStatus(error.message || "The sign-in email could not be sent.", "error");
      }
    } finally {
      button.disabled = false;
    }
  });

  elements.showOtpButton.addEventListener("click", () => {
    if (!pendingEmail) {
      return;
    }
    elements.otpForm.hidden = false;
    elements.otp.focus();
    setStatus("Enter the numeric code from your latest sign-in email.");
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

  elements.otpForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!client || !pendingEmail || !elements.otpForm.reportValidity()) {
      return;
    }
    const button = elements.otpForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await client.auth.verifyOtp({
        email: pendingEmail,
        token: elements.otp.value.trim(),
        type: "email",
      });
      if (error) {
        throw error;
      }
      pendingEmail = "";
      elements.otp.value = "";
      setStatus("Signed in. Loading your Still. Friends profile…");
      await refreshState();
    } catch (error) {
      setStatus(error.message || "That code could not be verified. Request a fresh sign-in email and try again.", "error");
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
      client.auth.onAuthStateChange(() => {
        window.setTimeout(() => {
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
