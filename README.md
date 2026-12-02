# Still — Study Timer

Still is an installable, offline-ready study timer. Choose a duration in minutes, start a session, and the app attempts to enter browser fullscreen. Completed session time and session counts are saved in your browser on this device.

## Run locally

Serve this folder over `localhost` or HTTPS (for example, `python -m http.server 8000`) and open the served address. Service workers and app installation require a secure context; `localhost` is supported for local development.

## Install on a phone

- **Android:** Open the HTTPS site in a supported browser and choose **Install app** when offered, or use the browser menu's **Install app** / **Add to Home screen** action.
- **iPhone/iPad:** Open the HTTPS site in Safari, tap **Share**, then **Add to Home Screen**.

## Publish with GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys the site from `main`. Set the repository's Pages source to **GitHub Actions** in **Settings → Pages**. After the first successful workflow run, open `https://calebmacj24-create.github.io/Study-Timer/` on your phone and install it using the steps above.

The timer and stats are stored locally in the browser and are not synced between devices. Clearing site data removes them.

## Fullscreen and exit behavior

Starting a session requests browser fullscreen where supported. If fullscreen is exited, Still warns that the current streak/session will be lost and offers a way to return. Ending a session from the in-app exit dialog requires holding its button continuously for 30 seconds; releasing early resets the hold. An ended or interrupted session does not count toward stats.

The app also shows the hold dialog when you return from switching away, and routes its home link and browser Back button through the hold dialog during an active session. When the browser fires `pagehide`, Still cancels the active session without counting it, and shows that result on the next launch; this can also happen on some platform navigation/background transitions. You can opt in to background notifications that explain the hold or report cancellation; notifications require browser permission and support, and cannot enforce the hold.

Web apps cannot prevent the browser, operating system, or user from closing or leaving the app. Browser and device controls may bypass the in-app hold, fullscreen availability varies by platform, and background notifications are best-effort.
