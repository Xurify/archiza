# Archiza Agent Guide

Cloudflare Workers + D1 (SQLite) + Astro 7 SSR + Svelte 5 runes retro TV app. Package manager is `bun` (never npm).

## Commands

```bash
bun run setup      # Apply local D1 migrations and seed from data/
bun test           # Unit + SQLite D1 + API + STVR relay tests (no network)
bun run check      # Astro + Svelte + TypeScript strict diagnostics
bun run build      # Production Cloudflare Worker + static assets build
bun run preview    # Build and run local wrangler dev (http://localhost:8787)
bun run bench      # Reproducible local D1 + wrangler latency & payload benchmark
```

Run `bun test`, `bun run check`, and `bun run build` before committing or opening a PR.

## Architecture Invariants

- **Deterministic clock sync (`src/lib/schedule.ts`).** Every channel computes `offset = (start_s + (now - epoch_ms) / 1000 + clockShift) mod total_s` with non-negative modulo. Channels with `local_clock = 1` (currently `markiza24`) apply `clockShift = -tzOffsetMin * 60`; all other channels ignore viewer timezone.
- **Zero-jump catalog appends (`src/lib/catalog.ts`).** Hourly cron (`src/worker.ts` -> `refreshCatalog()` in `src/lib/stvr.ts`) appends new STVR episodes via `appendItems()`, which rebases `epoch_ms`, `start_s`, and `world_start_s` at `ms` so live viewers stay on the exact same second. `appendItems()` also clears cached channel and local-item entries.
- **Two timelines (SK vs world).** Items with `meta.geo = "sk"` have `world_start_s = NULL`. Queries on `world_start_s` must include `world_start_s IS NOT NULL` so SQLite uses the partial index `items_by_world_start_active`.
- **Single-query D1 reads (`src/lib/catalog.ts`).** `guideForChannels()` fetches multi-channel lineups in one `json_each(?)` SQL statement (scalar bind params for single-channel reads) and loops short channels (`windowS >= totalS`) in JS so multi-wrap windows stay contiguous.
- **Compact wire contract (`src/lib/wire.ts`).** `/api/guide` and `/api/channels/:slug` return `WireGuideRow[]` / `WireSlot[]` omitting server-only fields (`epochMs`, `startS`, `totalS`, `worldStartS`, `worldTotalS`, `localClock`, `tag`, `endMs`, `meta.geo`, empty `file`, null `year`). `/api/guide` includes full playback metadata only on each channel's first 2 slots for instant channel zaps; `Tv.svelte` switches to the full 12h schedule from `/api/channels/:slug` once loaded. Client hydration lives in `src/lib/api.ts` and `src/components/Tv.svelte`.
- **Two-tier caching (`src/lib/cache.ts`, `src/lib/lineups.ts`).** L1 in-isolate bounded TTL map sits in front of Workers Cache API (`caches.open("archiza")`). Pass `extractWaitUntil(locals)` so edge `cache.put()` runs off the critical path. Global channels cache without `tz`; `local_clock = 1` channels cache their item list once and slice in memory per `tz`. `withNow()` stamps fresh `Date.now()` with `Cache-Control: private, no-cache` so client clocks never drift behind live playback.
- **STVR relay allowlist (`src/lib/stvr.ts`, `src/pages/stvr/**`).** `/stvr?id=` accepts only 1 to 9 digits (`400` otherwise, `502` on upstream failure). `/stvr/hls?u=` allows only `https:` hosts matching `/(^|\.)stv\.livebox\.sk$/` (`403` otherwise) and returns `access-control-allow-origin: *` on both errors and payloads.

## Migrations & Testing

- Keep SQL migrations in `migrations/` strictly additive so remote D1 applies them without downtime.
- `bunfig.toml` preloads `test/preload.ts`, mocking `cloudflare:workers` `env.DB` against an in-memory `bun:sqlite` D1 adapter (`test/helpers/d1.ts`) that runs every migration in `migrations/`. Reset `setTestDb()`, `clearMemoryCache()`, and `getTestCaches().clearAll()` in `beforeEach`.
- Follow strict TypeScript with explicit return types and descriptive variable names (avoid single-letter shorthands like `e`, `err`, `ctx`, `acc`).
