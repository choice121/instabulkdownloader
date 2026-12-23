# MediaBulkArchiver — End-to-End Download System Architecture

This document is the engineering reference for MediaBulkArchiver's media downloading pipeline — from platform URL resolution through server staging, audio muting/mastering, canonical caching, ZIP packing and splitting, HTTP Range streaming, and resilient desktop/mobile file saving.

---

## 1. Pipeline Overview

```
Instagram / TikTok / YouTube item
        │
        ▼
1. Resolve & Refresh (yt-dlp / TikWM / Apify pool)
        │  ├─ YouTube: probe once per batch, route batch through /api/v1/ytdlp/stream
        │  ├─ TikTok: 12s timeout + 4.5s HEAD reachability check on hdplay → play fallback
        │  └─ Instagram: photo-only posts skip video re-scraping; expired URLs re-resolve
        ▼
2. Stage to Disk (server/zipWorker.ts & server/ytdlpEngine.ts)
        │  ├─ Global queue: MAX_CONCURRENT_ZIP_JOBS = 2
        │  ├─ Disk preflight: MIN_FREE_DISK_BYTES = 250 MB via fs.statfsSync
        │  ├─ HTTP Range append resume on retries (handles 416 EOF match)
        │  ├─ yt-dlp unique temp stems (.ytdlp_<pid>_<rand>.%(ext)s) + atomic rename
        │  ├─ Process-tree kill on timeout/cancel (prevents orphan ffmpeg children)
        │  └─ Media validation: magic bytes + ISO BMFF top-level `moov` atom check
        ▼
3. Audio Policy & Mastering (server/mediaMaster.ts & src/lib/folderSaver.ts)
        │  ├─ DEFAULT: audioMode = 'mute' (audio ALWAYS dropped unless explicitly allowed)
        │  └─ Explicit opt-in: audioMode = 'original' (or keepAudio=1)
        ▼
4. Canonical Hardlink Cache (server/masterCache.ts)
        │  ├─ Key version v2 strips volatile CDN signing params (oh, oe, sig, x-amz-*, _nc_*)
        │  ├─ Internal /api/v1/ytdlp/stream?... URLs retain full query params
        │  └─ Hardlink-first copy (linkOrCopyFile) with EXDEV fallback to copyFile
        ▼
5. ZIP Archive Builder & Splitter (server/zipWorker.ts)
        │  ├─ STORE-mode streaming archive (no wasted recompression on MP4/JPG)
        │  ├─ EOCD verification with strict commentLen bounds + ZIP64 locator support
        │  ├─ O(N) part splitting (10 MB / 20 MB / 50 MB) via single fd + central dir pass
        │  └─ 5-minute grace period before removing staged files (prevents 404 races)
        ▼
6. HTTP Range Streaming & Client Save (server.ts & src/lib/folderSaver.ts)
        │  ├─ Unified Range responder across ZIPs, parts, and processed job outputs
        │  ├─ Retries on 429/502/503/504, HTML splash responses, and transient drops
        │  ├─ Parallel prefetch with Promise.allSettled (saves finished sibling chunks)
        │  ├─ Wildcard Content-Range (bytes X-Y/*) and 416 EOF handling
        │  ├─ Orphan IndexedDB chunk cleanup (>24h old) on app startup
        │  └─ Mobile: 96 MB in-memory cap, 80 MB share cap, two-step Share Sheet gesture
        ▼
7. Completion & Sync
           └─ Terminal manifest flushed synchronously; finished downloads synced to mba.downloaded
```

---

## 2. Mute-by-Default Audio Policy

**Requirement:** Audio must be dropped on every video download path unless the user intentionally allows it.

How this is enforced end-to-end:

| Path | Mechanism | Default | How to Allow Audio |
| :--- | :--- | :--- | :--- |
| **Background ZIP Jobs** (`server/zipWorker.ts`) | Video tasks default to `audioMode: 'mute'` whenever `options.mastering` is omitted or `audioMode` is unset. | Audio dropped | Explicitly pass `mastering.audioMode = 'original'` in Export Drawer. |
| **Direct Folder Save** (`src/lib/folderSaver.ts`) | `resolveEffectiveClientMastering()` forces `audioMode: 'mute'` when unset. | Audio dropped | Explicitly toggle audio on (`audioMode: 'original'`). |
| **Direct Browser Download** (`src/lib/folderSaver.ts`) | Uses the same `resolveEffectiveClientMastering()` helper before routing through mastering. | Audio dropped | Explicitly toggle audio on (`audioMode: 'original'`). |
| **Single-File Mastering** (`/api/v1/media/master*`) | Normalized server mastering defaults `audioMode` to `'mute'` on video streams. | Audio dropped | Pass `audioMode: 'original'` / `keepAudio=1`. |

Audio-only downloads (e.g. TikTok MP3 sounds, YouTube MP3/M4A extractions) and image/metadata files (`jpg`, `png`, `webp`, `csv`, `json`, `srt`) are unaffected.

---

## 3. Server Extraction, Staging & Reliability

### 3.1 `yt-dlp` Engine (`server/ytdlpEngine.ts`)
- **Dynamic FFmpeg resolution:** Uses `FFMPEG_BIN` from `server/mediaAnalyzer.ts` instead of hardcoded `/usr/bin`.
- **Unique temp outputs:** Writes to `<stem>.ytdlp_<pid>_<rand>.%(ext)s`, locates the finished media file, atomically renames to `destPath`, and cleans up stray `.part` / `.ytdl` artifacts.
- **Process-tree cleanup:** Spawns detached on POSIX and terminates via `process.kill(-pid, 'SIGKILL')` so stalled `ffmpeg` muxers never linger.
- **Live progress & stall watchdog:** Parses `--newline --progress --progress-template "download:MBA_PROG|..."` to emit incremental byte deltas to the parent job while keeping the idle watchdog alive during FFmpeg muxing.
- **Bounded stdout:** Caps captured stdout at `32 MB` (`MAX_STDOUT_BYTES`) to protect server memory.

### 3.2 YouTube & TikTok Resolvers
- **`server/youtubeService.ts`:** Eliminates redundant sequential double-extraction across large channels/playlists. `resolveYouTubeMediaUrls()` probes a single item (up to 2 without cookies) to detect bot-check challenges, then assigns `/api/v1/ytdlp/stream?...` URLs to the entire batch.
- **`server/tiktokService.ts`:** Applies a `12s` timeout in `fetchTikwmJson()`, validates `hdplay` with a `4.5s` HEAD reachability check (accepting `405 Method Not Allowed`) before falling back to `play`, and exports `resolveTikTokItemFresh()` to re-resolve expired videos, MP3 sounds, cover thumbnails, and photo-mode slideshows.

### 3.3 Job Queue, Disk Preflight & Progress Accounting (`server/zipWorker.ts`)
- **Concurrency cap:** `MAX_CONCURRENT_ZIP_JOBS = 2` prevents parallel jobs from exhausting CPU, disk, or upstream rate limits. Additional jobs queue cleanly and drain in FIFO order.
- **Disk safety floor:** `MIN_FREE_DISK_BYTES = 250 MB` checked via `fs.statfsSync` before staging starts.
- **Debounced manifest persistence:** In-flight manifest updates are debounced asynchronously (`scheduleManifestSave`) and flushed synchronously (`saveManifestSync`) at terminal and resume transitions.
- **Accurate cache-hit bytes:** Tracks `cacheHitBytes` separately so `job.bytesDownloaded = baseBytesAtStart + sessionBytes + cacheHitBytes` never drops bytes when items resolve from cache.
- **Graceful stage cleanup:** Keeps staged task files for `STAGE_CLEANUP_GRACE_MS` (5 minutes) after ZIP completion so direct fallback links (`Ready Now`) do not race into 404 errors.
- **Auto-heal sibling sync:** When `reResolveFreshTaskUrl()` refreshes an expired CDN URL, it propagates the fresh URL to sibling tasks and `workingItems` / `manifest.workingItems` to avoid repeated re-resolves.

### 3.4 Staged Media Validation
- **`hasMp4MoovAtom()`** walks top-level ISO BMFF boxes (supporting 64-bit extended box sizes, capped at 512 boxes) to confirm `.mp4`/`.m4a`/`.mov` files actually contain a `moov` metadata atom—catching silently truncated files even when upstream omits `Content-Length`.
- **`validateStagedMediaFile()`** rejects 0-byte files, HTML/JSON/XML error payloads, invalid container headers, and MP4s missing `moov`.
- **Instagram candidate guard:** `isInstagramVideoCandidate()` prevents wasting Apify re-scrapes on photo-only Instagram posts.

---

## 4. Canonical Hardlink Cache (`server/masterCache.ts`)

- **`canonicalizeMediaCacheUrl()`** removes volatile signed CDN query parameters (`oh`, `oe`, `signature`, `sig`, `expire`, `expires`, `x-amz-*`, `x-goog-*`, `_nc_*`, etc.) and sorts remaining query parameters deterministically. Internal `/api/v1/ytdlp/stream?...` URLs are preserved verbatim because their query parameters define video ID, format, and quality.
- **`buildMasterCacheKey()`** hashes `{ v: 2, url, ext, mastering, subHash }` with SHA-256 so refreshed signed URLs reuse existing cached masters.
- **`linkOrCopyFile()`** attempts `fs.promises.link()` first (zero extra disk bytes, instant) and falls back to `fs.promises.copyFile()` across filesystems (`EXDEV`).

---

## 5. ZIP Integrity & O(N) Part Splitting

- **`verifyZipArchiveFile()`** checks the leading magic header (`0x04034b50` local header or `0x06054b50` empty EOCD), strictly validates EOCD comment length (`i + 22 + commentLen === tailLen`) to defeat fake `PK\x05\x06` signatures embedded inside ZIP comments, validates ZIP64 locators when sizes/offsets are `0xffffffff`, and walks central directory entries.
- **`buildOrGetDownloadJobPartFile()`** reads the central directory once via `listDownloadJobEntries()` and opens a single read file descriptor (`O(N)` instead of `O(N²)`). It warns on skipped compressed/0-byte entries and accounts for UTF-8 filename lengths plus ZIP64 margin when estimating part sizes.
- **Selectable part sizes & 10-video grouping:** `QueueView.tsx` defaults to **`10 Videos / Part`** (`?entriesPerPart=10`, with a `120 MB` ceiling so normal clips stay strictly 10 per ZIP while huge 4K batches stay safe) alongside **`10 MB`**, **`20 MB`**, and **`50 MB`** size splits. Every built part is verified (`check.entryCount === appendedToPart`) and cached in an isolated `parts_<tag>` directory.
- **Persistent auto-save queue:** `downloadZipPartsSequentially()` retries failed parts up to 2 extra times with backoff, spaces mobile saves (`1600 ms`) so Safari/Chrome register every file, persists saved-part keys in `localStorage` (`mba-saved-parts-v1`) for one-tap **Retry Missing Parts**, and streams directly to a picked desktop folder when granted.
- **Unified Range streaming:** Both archive/part downloads and `/api/v1/processing/jobs/:jobId/output` share `streamFileSliceWithRange()` in `server.ts`.

---

## 6. Client Resilience & Mobile Save Architecture (`src/lib/folderSaver.ts`)

### 6.1 Memory & Share Limits
- `MOBILE_MAX_IN_MEMORY_BYTES`: **96 MB**
- `MOBILE_SHARE_MAX_BYTES`: **80 MB**
- `DESKTOP_MAX_IN_MEMORY_BYTES`: **350 MB**
- Raw `Direct Save` links are hidden for archives over **20 MB** in `QueueView.tsx`, and the `Save All Parts` auto-loop is hidden on mobile in favor of tap-one-at-a-time saving.

### 6.2 Two-Step Mobile Share Sheet Gesture Flow
Mobile Safari and Android Chrome reject `navigator.share({ files })` if triggered asynchronously after a network download finishes (expired user activation). `App.tsx` and `QueueView.tsx` solve this cleanly:
1. **Step 1 (`Share to Files`):** Downloads and verifies the ZIP/part `Blob` into memory (`preparedSharesRef`) and marks the key in `readyShareKeys`.
2. **Step 2 (`Tap to Open Share Sheet`):** Highlighted emerald button calls `shareBlobIfSupported()` synchronously inside the user's fresh tap gesture, ensuring iOS Files / Android Files opens reliably.

### 6.3 Chunked Resumable Downloads
- **`parseContentRange()`** handles exact totals (`bytes 0-99/1000`), wildcard totals (`bytes 0-99/*`), and rejects malformed headers.
- **`416 Range Not Satisfiable` EOF match** finishes cleanly when already-downloaded bytes equal total file size.
- **`Promise.allSettled` prefetch:** Completed sibling chunks are persisted to IndexedDB even if another parallel chunk drops mid-flight.
- **Distinct retry errors:** Transient network drops raise `NetworkRetryError` instead of `AbortError`, distinguishing auto-retryable interruptions from user-initiated pauses.
- **Memory hygiene:** Clears `parts.length = 0` immediately after constructing the final `Blob`.
- **Orphan chunk cleanup:** `pruneExpiredCachedChunks()` runs on app startup in `App.tsx` to evict IndexedDB chunk caches older than 24 hours.

### 6.4 Direct Folder & Direct Browser Modes
- Both `runDirectFolderSave()` and `runDirectBrowserDownloads()` apply `resolveEffectiveClientMastering()` (mute-by-default), validate magic bytes via `assertValidMediaBlobHeader()`, retry transient failures (`429`/`502`/`503`/`504`, HTML splashes) inside `fetchVerifiedNonHtmlResponse()`, and auto-heal expired URLs via `resolveFreshDirectUrl()`.
- File System Access API picker ID uses `mediabulkarchiver_exports` (isolated from any other project).

---

## 7. Automated Fresh-Import Setup & Project Isolation

### 7.1 Secret-Free Repository Guarantee
- **Zero credentials are hardcoded or committed** in source files, `.env.example`, documentation, or Git history.
- When importing into a fresh Google AI Studio or Node.js environment:
  1. `npm install` runs `postinstall` (`node scripts/bootstrap.mjs --quiet`) to verify Node.js, FFmpeg/FFprobe (`ffmpeg-static`/`ffprobe-static` fallback), and fonts.
  2. Configure server-side environment variables in **Secrets / Environment Variables** (or local gitignored `.env`):
     - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SCHEMA=mba` (optional `SUPABASE_PROJECT_NAME`)
     - Or `APIFY_API_TOKENS` / encrypted Gist vault (`APIFY_VAULT_GIST_ID` + `VAULT_PASSPHRASE`)
  3. Run `npm run setup` if you want to pre-fetch `yt-dlp` into `os.tmpdir()/mba-bin/`.
  4. Once Supabase is connected, `mba.credentials`, `mba.fetched_profiles`, `mba.bookmarks`, `mba.downloaded`, and `mba.studio_state` hydrate automatically.

### 7.2 Strict Isolation on Shared Supabase Backends
- All tables reside exclusively inside the `mba` PostgreSQL schema (`supabase/mba_schema.sql`) with RLS enabled and zero public/`anon` policies.
- No hardcoded sibling project names, URLs, or File System picker IDs exist anywhere in MediaBulkArchiver.
- See [`docs/SUPABASE_SYNC.md`](./SUPABASE_SYNC.md) for schema details and clean uninstall steps.

---

## 8. Verification & Tests

Run these checks after modifying any downloader, cache, mastering, or archive code:

```bash
npm run test:downloads    # Unit tests: cache canonicalization, MP4 moov, ZIP EOCD, Content-Range, mute default
npm run test:processing   # Integration tests: 10-case FFmpeg mastering & QA suite
npm run lint              # TypeScript type-checking (tsc --noEmit)
npm run build             # Production Vite client bundle
```
