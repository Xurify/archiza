# Archíza

**Slovak TV from the archives.** A live, clock-synced retro television built from **31 channels**, **35,000+ programmes**, and **18,200+ hours** of Slovak and Czechoslovak films, cartoons, documentaries, folk shows, newsreels, game shows, and classic broadcasts.

[Watch at **archiza.tv**](https://archiza.tv) · [Program guide](https://archiza.tv/program/kino) · [How it works (SK)](https://archiza.tv/ako-to-funguje) · [Sources & takedowns](https://archiza.tv/zdroje)

---

## How it works

Every channel runs on a deterministic looping schedule calculated from the clock. Anyone tuned to the same channel sees the same second of the same programme—with no per-viewer session state on the server.

```
offset = (start_s + (now - epoch_ms) / 1000) mod total_s
```

```mermaid
flowchart LR
  Viewer["Browser (Tv.svelte)"] -->|"/api/guide · /api/channels/:slug"| Worker["Cloudflare Worker (Astro 7 SSR)"]
  Worker --> D1["Cloudflare D1 (catalog & schedule)"]
  Worker -->|"/stvr · /stvr/hls"| STVR["STVR Archive (CORS relay)"]
  Cron["Hourly Cron (17 * * * *)"] -->|"refreshCatalog()"| Worker
  Viewer -->|"Direct MP4 / HLS / WebVTT"| Sources["Internet Archive · STVR · LINDAT · YouTube"]
```

- **Shared live clock** — browsers sync to the server time once (`src/lib/clock.ts`) and seek straight to `now - slot.start`.
- **Self-growing catalog** — an hourly cron (`17 * * * *`) checks followed STVR programmes in `data/stvr-programmes.json`, reads episode durations, and appends new broadcasts without shifting currently playing offsets.
- **Built-in captions** — parses SRT and WebVTT with Windows-1250 fallback for older Slovak subtitles (`[` / `]` nudge timing on the fly).
- **Edge-cached reads** — lineups, guide, credits, and catalog stats are cached via the Workers Cache API (`src/lib/cache.ts`).
- **Low-friction hosting** — Astro 7 SSR + one Svelte 5 TV island running on Cloudflare Workers and D1.

---

## Channel lineup (31)

| Group | Channels |
| --- | --- |
| **Slovak cinema, animation & archives** | KINO NA KORZE, VEČERNÍČEK, KUBALOVO, TÝŽDENNÍK, DIVOČINA, PRESTÁVKA, MARKÍZA 24, A JE TO!, PO ŠKOLE, ZÁBAVA |
| **Czechoslovak & Czech classics** | ČESKÉ KINO, POHÁDKY, NOVA A PRIMA, ROZPRÁVKOVO, KRTKOVO, SERIÁLY ČSSR, FILMOVÝ KLUB, UNDERGROUND, DOMÁCE VIDEO, FILMOVÁ KLASIKA |
| **STVR Archive** | DUEL, ZÁBAVA STV, DETSKÝ KANÁL, SLOVENSKO, DOMA A NA POLI, FOLKLÓR, RETRO, KLUB, SPRÁVY |
| **Music & sport** | HUDBA, ŠPORT |

*Markíza 24 follows the viewer's local clock (`local_clock = 1`) to preserve its original 24-hour broadcast rhythm.*

---

## Content sources

Video streams directly from its host archive wherever possible; Archíza does not re-host third-party video files.

| Source | What plays | How it's delivered |
| --- | --- | --- |
| **Internet Archive** | Films, bedtime cartoons, ads, game shows, home video | Direct MP4 via `archive.org/download/<id>/<file>` (`nfd: true` handles decomposed Unicode filenames) |
| **STVR archive** | Programmes, series, documentaries, news, sport | Worker relays clip JSON via `/stvr?id=<episode>` (and optional HLS proxy via `/stvr/hls`, locked to `*.stv.livebox.sk`) |
| **NFA on LINDAT** *(beta)* | Short 1910s–1940 newsreel clips (CC BY-NC-ND 4.0) | Direct MP4 bitstream from `lindat.mff.cuni.cz` |
| **YouTube** | Selected classic film embeds (*Filmová klasika*) | Standard YouTube player embed |

Political commentary, debates, and election studios are intentionally excluded. Full credits and takedown requests live on [`/zdroje`](https://archiza.tv/zdroje) and via [`contact@archiza.tv`](mailto:contact@archiza.tv).

---

## Routes & API

### Pages
- `/` and `/kanal/:slug` — the TV player (controls, now playing, guide, captions)
- `/program/:slug?den=0-2` — printed listings for today, tomorrow, and the day after
- `/ako-to-funguje` — Slovak overview with live totals from D1
- `/zdroje` — full source credits, fonts, captions, and takedown contact

### Endpoints
- `GET /api/guide?tz=&hours=` — lineup for every channel (default 4h, max 6h)
- `GET /api/channels/:slug?tz=&hours=` — lineup for one channel (default 12h)
- `GET /stvr?id=` — STVR clip JSON with CORS (`&proxy` routes streams through `/stvr/hls`)

---

## Stack

- **Framework:** [Astro 7](https://astro.build) (`@astrojs/cloudflare`, SSR) + [Svelte 5](https://svelte.dev)
- **Video:** native `<video>` + [hls.js](https://github.com/video-dev/hls.js)
- **Database:** [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite)
- **Runtime:** [Cloudflare Workers](https://workers.cloudflare.com/) + Cron Triggers
- **Tooling:** [Bun](https://bun.sh), TypeScript, Wrangler 4

---

## Project structure

```
migrations/          D1 schema (catalog & world timeline)
data/                Source catalog (channels.json, series.json, stvr-programmes.json)
scripts/seed.js      Compiles data/ into .seed/seed.sql
public/subs/         Hosted Slovak SRT subtitles
src/worker.ts        Worker entrypoint (Astro handler + hourly refreshCatalog cron)
src/lib/             Schedule math, D1 queries, STVR client, captions, cache, stats
src/pages/           Pages, JSON API, and STVR relay endpoints
src/components/      Svelte TV interface (screen, controls, guide, captions)
src/styles/          Drevo retro TV styling
```

---

## Local development

Requires **Bun 1.1+**.

```bash
bun install
bun run setup      # Creates local D1, runs migrations, compiles & seeds data/
bun run preview    # Builds and starts wrangler dev at http://localhost:8787
```

Useful commands:

```bash
bun run dev        # Astro dev server for UI work
bun run check      # Astro + TypeScript checks
bun run db:migrate # Apply migrations locally
bun run db:seed    # Rebuild .seed/seed.sql from data/ and load into local D1
bun run types      # Regenerate worker-configuration.d.ts
```

---

## Deployment

Configured for **Cloudflare Workers + D1** in [`wrangler.jsonc`](wrangler.jsonc).

```bash
# First-time setup (already done for archiza.tv)
bunx wrangler d1 create archiza
# Update database_id in wrangler.jsonc

# Apply schema & seed remote D1
bunx wrangler d1 migrations apply archiza --remote
bun scripts/seed.js && bunx wrangler d1 execute archiza --remote --file=.seed/seed.sql

# Build and deploy Worker + static assets + hourly cron
bun run deploy
```

> **Note:** Re-seeding the remote database replaces the full catalog, including STVR episodes appended by the hourly cron since the previous seed.
