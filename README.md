# MediaBulkArchiver (Instagram + YouTube Bulk Downloader)

Full-stack **Instagram & YouTube** bulk downloader built with **React 19 + Vite + Tailwind CSS v4** and an **Express (`server.ts`)** backend using multi-token **Apify** failover and concurrent server-side ZIP packaging:

- **Instagram:** Bulk Profiles, Posts, Reels, Stories, Highlights, Carousels, HD Profile Pictures, and CSV/JSON metadata scraping.
- **YouTube:** Single Videos, Shorts, Full Channels, Playlists, and Search Queries — with muxed **MP4/WebM (360p–2160p 4K)**, **MP3/M4A** audio extraction, **HD thumbnails**, and **`.srt` subtitles**.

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
   - Verify `GET /api/v1/system/status` returns `{"ok":true,"unlimited":true,...}` and confirms active Apify tokens (`apify.activeTokens > 0`).
   - Provide the user with both their internal **Development App URL** and external **Shared App URL** once ready.

---

## Architecture Overview

- **`server.ts`** — Express entry point running on port `3000` with Vite dev middleware in development and `dist/` static serving in production.
- **`server/apifyPool.ts`** — Multi-account Apify token rotation pool. Reads `APIFY_API_TOKENS` and/or encrypted Vault tokens, starts runs non-blocking (`waitForFinish=3`), streams live dataset updates, and automatically fails over when an account hits quota or rate limits.
- **`server/youtubeService.ts`** — YouTube URL/handle/playlist/Shorts/search parser, channel & playlist scraper (`streamers~youtube-scraper`, `streamers~youtube-shorts-scraper`), and muxed stream resolver (`streamers~youtube-video-downloader` with `marielise.dev~youtube-video-downloader` automatic fallback).
- **`server/instagramService.ts`** — Dual-platform inspect orchestrator (`/api/v1/instagram/inspect/start` & `/:jobId`), Instagram scraper routing, and SSRF-safe CDN allowlist covering both Instagram and YouTube/Apify media CDNs.
- **`server/zipWorker.ts`** — Concurrent media downloader & `archiver` ZIP/JSON/CSV generator stored in `os.tmpdir()/ibd-zip-jobs/`, organizing Instagram (`photos/`, `videos/`, `reels/`, `carousels/`, `stories/`) and YouTube (`videos/`, `shorts/`, `audio/`, `thumbnails/`, `subtitles/`).
- **`src/`** — React + Tailwind CSS v4 SPA with Instagram + YouTube routes, auto-detecting platform switcher, single-video stream previewer, carousel lightbox, 6 color themes, Light/Dark mode, and real-time download progress tracking.

---

## Key API Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/system/status` | `GET` | Health & active Apify token pool count (no raw secrets exposed) |
| `/api/v1/instagram/inspect/start` | `POST` | Starts non-blocking streaming inspect job (auto-detects Instagram vs YouTube) |
| `/api/v1/instagram/inspect/:jobId` | `GET` | Polls live profile/channel, streamed items, and progress `%` |
| `/api/v1/youtube/resolve` | `POST` | Resolves a YouTube video/Short into a direct muxed MP4/WebM/MP3/M4A stream |
| `/api/v1/instagram/profile` | `POST` | Fetches Instagram profile details & HD avatar |
| `/api/v1/instagram/media` | `POST` | Fetches Instagram Posts, Reels, Stories, or Highlights by username |
| `/api/v1/image_proxy` | `GET` | Allowlisted proxy for Instagram, YouTube, and Apify CDN media streams |
| `/api/v1/instagram/download` | `POST` | Starts background ZIP / JSON / CSV archive job (supports IG + YT options) |
| `/api/v1/instagram/download/:jobId` | `GET` | Polls archive creation progress & download URL |
| `/api/v1/instagram/download/:jobId/file` | `GET` | Streams the finished `.zip`, `.json`, or `.csv` file |
