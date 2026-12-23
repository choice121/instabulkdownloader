# Cross-Device Cloud Persistence with Supabase (`mba` Schema)

MediaBulkArchiver persists fetched profile snapshots, lookup history, pinned creators, downloaded records, and studio preferences to an **isolated `mba` PostgreSQL schema** in Supabase—while keeping your browser's IndexedDB as a fast local cache.

## Isolation Guarantee

When sharing an existing Supabase project with another application, MediaBulkArchiver is strictly isolated so the other project's schemas, tables, storage buckets, and live data remain completely untouched:

- **Dedicated Schema (`mba`):** All tables live inside `mba.*`, separate from `public`, `pipeline`, `auth`, `storage`, and `cron`.
- **Additive-Only Migration:** [`supabase/mba_schema.sql`](../supabase/mba_schema.sql) uses only `CREATE SCHEMA IF NOT EXISTS` and `CREATE TABLE IF NOT EXISTS`.
- **Row Level Security Locked Down:** RLS is enabled on every `mba.*` table with zero public/`anon` policies. Only server-side requests from `server.ts` using `SUPABASE_SERVICE_ROLE_KEY` can read or write `mba.*`.
- **Metadata Only:** Stores profile metadata, item captions/counts, and canonical post URLs (a few KB per profile) rather than bulk MP4s or ZIPs—preserving your Storage bucket space and egress bandwidth.
- **No Cross-Project Coupling:** Zero hardcoded project names, project URLs, or table identifiers exist in code. If you choose to connect via the Management API, optionally set `SUPABASE_PROJECT_NAME` in server-side env/Secrets to select a project explicitly.

## Schema Overview (`supabase/mba_schema.sql`)

| Table | Purpose |
| --- | --- |
| `mba.fetched_profiles` | Stores each fetched `(platform, query, tab)` profile snapshot (`profile_json`, `items_json`, `has_more`, `fetched_at`). |
| `mba.bookmarks` | Stores pinned/saved creators synced across devices. |
| `mba.downloaded` | Stores the Archived Registry so duplicate-skipping works on every device. |
| `mba.studio_state` | Stores studio preferences and your last active workspace pointer (`activeCacheKey`, filters, selections). |
| `mba.credentials` | Optional backend-only store for Apify token pool auto-hydration on fresh imports (never exposed to clients). |

## Setup on Any Host or Re-Import

1. **Run the SQL migration once** in your Supabase project's SQL Editor (skip if already applied):
   - File: `supabase/mba_schema.sql`
   - Ensure `mba` is listed in **Project Settings → API → Exposed schemas** (e.g. `public, graphql_public, mba`).
2. **Set server-side environment variables** (in AI Studio **Settings → Secrets**, or `.env` on any other host—never prefix with `VITE_` and never commit real values to Git):
   ```env
   SUPABASE_URL=https://<your-project-ref>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>
   SUPABASE_SCHEMA=mba
   SUPABASE_PROJECT_NAME=<optional-project-name>
   ```
3. **Restart / deploy the server.** Open **Settings → Cross-Device Cloud Sync (Supabase)** to verify the green `Synced (mba)` badge.

## How Cross-Device Sync Works

- **Auto-Save on Fetch:** Whenever any Instagram, TikTok, or YouTube inspect finishes, `server.ts` and the client automatically save the snapshot to `mba.fetched_profiles`.
- **Instant Cloud Restore:** Clicking any entry in **Sidebar History**, **Lookups**, or **Saved Creators** restores the saved snapshot immediately from Supabase without re-scraping. Click **Fetch / Search** in the command bar anytime you want fresh live posts.
- **New Device / Fresh Import Hydration:** Opening the app on any new browser or newly imported deployment pulls your history, bookmarks, archived registry, and last active profile automatically.
- **Manual Push/Pull:** Use **Settings → Sync Now** to push any pre-existing local IndexedDB data into Supabase and pull the latest cloud state.

## Clean Uninstall (If Ever Needed)

To remove all MediaBulkArchiver data from the shared Supabase project without affecting any other schema or table:

```sql
DROP SCHEMA IF EXISTS mba CASCADE;
```

## Related Documentation

- [End-to-End Download System Architecture](./DOWNLOAD_SYSTEM.md) — covers extraction, mute-by-default audio policy, caching, ZIP integrity, mobile saving, and verification tests.
