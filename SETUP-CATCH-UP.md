# Listening Party + Catch Up — first test build

Based on Dococvr's [Abs-listening-party](https://github.com/Dococvr/Abs-listening-party) source `c6d69a9fa62a22d41b52e850d790985194b999ca`. Original project/package metadata says MIT; no standalone LICENSE was present upstream. Original attribution and README retained. This is a separate working copy, not a change to the original project or its hosted instance. No GitHub fork or production deployment has been performed. All added functionality is in `catchup.js`, `public/catchup.html`, and `public/catchup-client.js`, with a navigation link and narrow integration changes in the original app.

## Start it

Requires Node.js 18+ (Node 22 or 24 recommended) or Docker; the app has zero runtime npm dependencies.

**Node:** Extract the ZIP and open the project folder. Set the Audiobookshelf server URL and public HTTPS URL with your host's environment settings, then run `node server.js`. Example (Linux/macOS):

```sh
ABS_URL=https://your-abs.example.org PUBLIC_URL=https://your-party.example.org PORT=8080 node server.js
```

If using Windows, set the same environment variables in PowerShell (`$env:ABS_URL = 'https://your-abs.example.org'`, `$env:PUBLIC_URL = 'https://your-party.example.org'`), then run `node server.js`.

**Docker:** Copy `.env.example` to `.env`, edit the two URLs, then run `docker compose up -d --build`. The provided compose file binds the port to loopback for an HTTPS reverse proxy or tunnel on the host. For a LAN-only test you may change the port binding deliberately. Keep the named `catchup-data` volume across upgrades. Do not remove the volume to update the application.

For public use, always set `ABS_URL` to the one actual ABS server, and use HTTPS for the party URL. Unlocked upstream Live Party login permits visitor-supplied server destinations; do not expose that configuration publicly. Catch Up refuses to operate without `ABS_URL`. The server should be run as one instance, behind a trusted reverse proxy, with the data directory writable and not served publicly. Existing Live Party sessions and rooms remain in-memory as upstream intended; Catch Up rooms are separate and persistent. `data/catchup-rooms.json` stores room IDs, display names, internal hashed account identity, book IDs and per-book positions only. It does not store passwords, tokens or sessions. Back the data file up if desired, restrict its permissions, and treat room invite IDs as private. Anyone signed into your ABS server who has a room invite may join it and see the shared progress for a book. One user may rejoin using the same account after login expiry or restart. No separate registration needed.

## Owner acceptance (two separate ABS users)

1. Open the public HTTPS address. Choose **Catch Up** (or **Live Party** to use the original mode).
2. A creates a room; B joins using the 16-character ID or invite link. Both can save and exit, and re-enter later via Your rooms.
3. B opens an audiobook and saves a position ahead of A. Both must have permission to access the same ABS library item. The app reads your current ABS position when you open a book and shares your progress while using Catch Up. It does not continuously monitor listening in other apps when you're away.
4. A opens that book and taps B's **Catch up** button. Confirm the locked time and the gold finish-line marker. B can advance or disconnect; A's target does not move. The player pauses at the selected checkpoint, including when seeking forward across the limit. To continue, clear the limit or choose another listener ahead of you. You can independently pause, rewind, seek, change chapters, or adjust playback speed. An autoplay restriction may require tapping Play after choosing a listener.
5. Close/reopen, then repeat with another book to check per-book separation. The server persists room membership and saved progress, and the browser remembers your most recently opened book and current checkpoint on that device. A server restart requires signing in again; it does not delete Catch Up rooms. Use Save & exit to ensure the latest progress has reached the server. Normal playback saves every 10 seconds, pauses/seeks and whenever the page leaves (best effort on mobile exit).
6. Test the original Live Party mode with two accounts as normal. No room is transferred between modes.

## Verification boundary

The checkpoint combines browser-native media fragments when the target lies within a track and frequent JavaScript enforcement. Browser decoding/seek granularity and mobile background suspension can affect exact stop timing. Verify screen-on, across-track and lock-screen playback on the actual iPhone/ABS installation before treating this as a spoiler-proof hard boundary. This version does not modify or transcode anybody's audiobooks and does not guarantee sample-accurate stopping in all browser/background conditions. No production ABS credentials, live user media or infrastructure were used in development. In-app positions reflect the most recently saved position from Catch Up (or the listener's ABS progress when they reopen the book), not a live feed of all other ABS apps. Use a dedicated test room and a book you don't mind testing with. No account-wide progress changes outside the selected book.

## Tests

`node tests/catchup.test.js` runs the API, restart and (with Playwright installed for test purposes only) two independent browser contexts against a synthetic ABS server and silent test audio. Install Playwright/Chromium in a development environment, not on the production server. The app itself requires no dependencies. `CHROMIUM_PATH` may point to a compatible Chromium binary. See TEST-RESULTS.txt for the tests actually executed in this build.
