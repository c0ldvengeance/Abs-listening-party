# Catch Up release workflow

Every PR targeting `main` runs the synthetic Audiobookshelf API and browser-client regression checks on Node.js 24. A successful push to `main` also produces a versioned ZIP of the tracked runtime files.

## Manual release (current hosting setup)

1. Open the repository’s **Actions** tab, select **Catch Up checks and deployment package**, and open the successful run for the desired commit.
2. Download `catch-up-<commit SHA>.zip` from the run’s artifacts. The run summary records its SHA-256 checksum.
3. Back up the current application and its private room store. Extract and overlay the ZIP in the existing private Node.js application directory, preserving its configured environment, data directory and log files. Do not delete the existing directory or its `data` folder.
4. Restart Node.js using the existing hosting controls and verify sign-in, room persistence and playback with a test book. Never upload secrets or private room data to GitHub.

The ZIP is intentionally an application-file overlay, not a complete hosting configuration. It excludes `.env`, credentials, persistent room data, logs, repository metadata, tests and unrelated files. The main branch is the release source; active production deployment has **not** been enabled.

## Future automatic deployment

First verify a site-scoped, authenticated path to the private Node.js app directory and a reliable restart procedure. Additional FTP accounts restricted to `public_html` cannot directly update an app outside that directory. Do not move private application state into the public web root or use broad hosting credentials merely to automate uploads.

Only after scoped access, rollback and a controlled restart have been verified should a separate deployment step be added. Store any deployment credentials using GitHub Actions secrets, not in code. Protect the live room store from deletion and verify the actually running build after deploying.
