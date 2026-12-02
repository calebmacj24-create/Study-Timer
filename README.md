# Still — Study Timer

Still is an installable, offline-ready study timer. Choose a duration in minutes, start a session, and the app attempts to enter browser fullscreen. Completed session time, session counts, and focus score are saved in your browser on this device.

The focus score is completed timer minutes divided by all minutes selected when starting a session. Starting a timer adds its selected duration to attempted minutes immediately, including sessions that are later quit; completing a session adds its full duration to completed minutes. Older saved stats are migrated by treating previously completed minutes as both completed and attempted.

## Run locally

Serve this folder over `localhost` or HTTPS (for example, `python -m http.server 8000`) and open the served address. Service workers and app installation require a secure context; `localhost` is supported for local development.

## Install on a phone

- **Android:** Open the HTTPS site in a supported browser and choose **Install app** when offered, or use the browser menu's **Install app** / **Add to Home screen** action.
- **iPhone/iPad:** Open the HTTPS site in Safari, tap **Share**, then **Add to Home Screen**.

## Publish with GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys the site from `main`. Set the repository's Pages source to **GitHub Actions** in **Settings → Pages**. After the first successful workflow run, open `https://calebmacj24-create.github.io/Study-Timer/` on your phone and install it using the steps above.

Your personal timer totals remain stored locally in the browser; clearing site data removes them. After signing in and turning on stats sharing, new timer attempts are recorded by the backend for the friends leaderboard. Sessions started while sharing is off stay on this device.

## Set up Still. Friends

Still. Friends uses Supabase for passwordless email sign-in, friend requests, and a private leaderboard. The timer continues to work without this optional backend.

1. Create a Supabase project and open its SQL Editor.
2. Run [`supabase/schema.sql`](supabase/schema.sql) to create the profiles, friend relationships, blocks, and server-tracked focus sessions with row-level security.
3. In Supabase **Authentication → URL Configuration**, set the Site URL to `https://calebmacj24-create.github.io/Study-Timer/` and add that URL plus your local development URL (for example `http://localhost:8000/`) to the redirect allow list. Enable the Email provider.
4. Put the project URL and its public publishable/anon key in `friends-config.js`. Never put a `service_role` key in this app or commit it.
5. Deploy the site and open **Friends**. Use the same email address you used in the browser to sign in, then choose a username if you have not already created a profile. **Remember me on this device** is checked by default and stores the Supabase session in local browser storage; unchecking it keeps the session only in temporary browser-session storage. On iPhone, the sign-in link may open Safari separately from the installed app. Code entry is optional and appears only when you choose it; it works only if your email contains a numeric code. To include one, update the Supabase **Authentication → Email Templates → Magic Link** template to include `{{ .Token }}`. If sign-in emails are temporarily limited, wait before requesting another and check your inbox and spam folder.

Friend requests stay pending until the recipient accepts them from **Incoming requests**; they will appear in **Your friends** after acceptance. Both people must then enable **Share my stats with accepted friends** before their scores appear on the leaderboard. The open Friends panel refreshes every 30 seconds, and **Refresh** updates it immediately. Friends can remove or block each other. Turning sharing off hides your leaderboard stats; server-recorded sessions remain private and reappear if you turn sharing back on. Database policies and server functions enforce these rules; the app never has direct write access to session records. Friend leaderboard history begins when a user first starts a timer while signed in and sharing; previous device-only stats are not uploaded. The browser loads the pinned Supabase client library from jsDelivr, so sign-in and friend features need an internet connection.

## Fullscreen and exit behavior

Starting a session requests browser fullscreen where supported. If fullscreen is exited, Still warns that the current streak/session will be lost and offers a way to return. Ending a session from the in-app exit dialog requires holding its button continuously for 30 seconds; releasing early resets the hold. An ended or interrupted session does not count toward stats.

The app also routes its home link and browser Back button through the hold dialog during an active session. When the page becomes hidden or the browser fires `pagehide`, Still cancels the active session without counting it and reports the cancellation when you return or relaunch. You can opt in to a background notification about the cancellation; notifications require browser permission and support.

Web apps cannot prevent the browser, operating system, or user from closing or leaving the app. Browser and device controls may bypass the in-app hold, fullscreen availability varies by platform, and background notifications are best-effort.
