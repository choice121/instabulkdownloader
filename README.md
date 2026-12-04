# InstaBulkDownloader

Full-stack Instagram bulk downloader (Posts, Reels, Videos, Carousels, Stories, Highlights, and HD Profile Pictures) built with **React 19 + Vite + Tailwind CSS v4** and an **Express (`server.ts`)** backend using multi-token **Apify** failover and concurrent server-side ZIP packaging.

---

## Automated Setup Instructions (For Google AI Studio / Coding Agents)

When this repository is imported into a new Google AI Studio project or environment, follow these exact steps automatically without asking unnecessary setup questions:

1. **Install Dependencies:**
   Run `npm install` (ensure devDependencies such as `tsx`, `typescript`, `vite`, and `@types/*` are installed).
2. **Environment & Secrets (`APIFY_API_TOKENS` or Encrypted Vault Mode):**
   - Check `process.env.APIFY_API_TOKENS` (or `APIFY_API_TOKEN` / `APIFY_API_TOKEN_1..20`) **or** Encrypted Vault env vars (`VAULT_PASSPHRASE` + `APIFY_VAULT_GIST_ID` + `GITHUB_GIST_TOKEN`, or `VAULT_PASSPHRASE` + `APIFY_VAULT_DATA`).
   - **Never** hardcode or commit API keys or passphrases into source files or `.env`.
   - If no tokens or vault credentials are configured in `process.env`, ask the user once to add **`APIFY_API_TOKENS`** (or their **`VAULT_PASSPHRASE`** + vault settings) in **Settings → Secrets**, then restart the server.
   - To create an encrypted private Gist vault from the terminal, run `npm run vault:create` (`scripts/vault-cli.ts`).
3. **Verify Build & Type Check:**
   Run `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`).
4. **Run Full-Stack Server on Port `3000`:**
   Start/restart the dev server (`npm run dev` → `tsx server.ts` on `0.0.0.0:3000`).
5. **Smoke-Test Health & Live Links:**
   - Verify `GET /api/v1/system/status` returns `{"ok":true,"unlimited":true,...}` and confirms the count of active Apify tokens (`apify.activeTokens > 0`).
   - Provide the user with both their internal **Development App URL** and external **Shared App URL** once ready.

---

## Architecture Overview

- **`server.ts`** — Express entry point running on port `3000` with Vite dev middleware in development and `dist/` static serving in production.
- **`server/apifyPool.ts`** — Multi-account Apify token rotation pool. Reads `APIFY_API_TOKENS`, `APIFY_API_TOKEN`, and `APIFY_API_TOKEN_1..N` from `process.env`, starts runs non-blocking (`waitForFinish=3`), streams live dataset updates, and automatically fails over to the next healthy token when an account hits credit, usage, or rate limits.
- **`server/instagramService.ts`** — Input parser (`@username`, profile URLs, `_u/` links, `/p/`, `/reel/`, `/tv/`, `/stories/`), async streaming inspect jobs (`/api/v1/instagram/inspect/start` & `/:jobId`), Apify actor routing (`apify~instagram-profile-scraper`, `apify~instagram-scraper`, `apify~instagram-reel-scraper`, `datavoyantlab~instagram-story-downloader`), and SSRF-safe CDN URL validation.
- **`server/zipWorker.ts`** — Concurrent media downloader & `archiver` ZIP/JSON/CSV generator stored in `os.tmpdir()/ibd-zip-jobs/` with automatic cleanup.
- **`src/`** — React + Tailwind CSS v4 SPA with 6 color themes, Light/Dark mode, single-post viewer, carousel lightbox, HD profile picture downloader, CSV/JSON metadata scraper, and real-time download progress tracking.

---

## Key API Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/system/status` | `GET` | Health & active Apify token pool count (no raw secrets exposed) |
| `/api/v1/instagram/inspect/start` | `POST` | Starts non-blocking streaming profile/post/reel/story inspect job |
| `/api/v1/instagram/inspect/:jobId` | `GET` | Polls live profile, streamed media items, and progress `%` |
| `/api/v1/instagram/profile` | `POST` | Fetches profile details & HD avatar for Profile Picture tool |
| `/api/v1/instagram/media` | `POST` | Fetches Posts, Reels, Stories, or Highlights by username |
| `/api/v1/image_proxy` | `GET` | Allowlisted proxy for Instagram CDN images & MP4 streams |
| `/api/v1/instagram/download` | `POST` | Starts background ZIP / JSON / CSV archive job |
| `/api/v1/instagram/download/:jobId` | `GET` | Polls archive creation progress & download URL |
| `/api/v1/instagram/download/:jobId/file` | `GET` | Streams the finished `.zip`, `.json`, or `.csv` file |
