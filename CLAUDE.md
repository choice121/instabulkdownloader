# CLAUDE.md

Before making any change, running scripts, editing videos, modifying captions/prices/hashtags, or scheduling posts in **MediaBulkArchiver**, read these two files in order:

1. **[`AGENTS.md`](./AGENTS.md)** — Non-negotiable guardrails, active TikTok accounts, compliance rules, high-quality video encoding specs, and Git/security rules.
2. **[`docs/AI_OPERATIONS_PLAYBOOK.md`](./docs/AI_OPERATIONS_PLAYBOOK.md)** — Complete step-by-step operating manual for every subsystem (`server/postComposer.ts`, `server/videoGuard.ts`, `server/videoPrep.ts`, `server/bufferService.ts`, `server/autopilotService.ts`, `server/cloudVault.ts`, `server/tiktokDrafts.ts`), API endpoints, Buffer GraphQL patterns, hashtag rotation, meaningful rental pricing, and verification recipes.

Follow every guardrail automatically without asking the user to repeat project rules.
