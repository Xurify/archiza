# Archíza Stream & Catalog Health Report

Generated: `2026-12-25T13:53:14.690Z`  
Mode: `sample` · Per-channel sample: `10` · Timeout: `8000ms` · Rate limit: `6 req/s per host`

## Executive Summary

| Metric | Count |
| --- | ---: |
| Channels validated (static) | 31 |
| Total schedule items validated (static) | 35,074 |
| Source breakdown | Archive: 1363 · STVR: 33,458 · YouTube: 212 · LINDAT: 41 |
| Static catalog errors | 0 |
| Static catalog warnings | 12 |
| Cross-channel reused sources (info) | 5 |
| Live targets checked | 2000 |
| Live healthy (`ok`) | 1993 |
| Live confirmed broken (`dead`) | 0 |
| Live metadata warnings (`warning`) | 7 |
| Live transient / timeouts (`transient`) | 0 |

## Live Probe Breakdown by Source

| Source | Checked | OK | Dead | Warning | Transient |
| --- | ---: | ---: | ---: | ---: | ---: |
| `archive` | 1291 | 1291 | 0 | 0 | 0 |
| `lindat` | 41 | 41 | 0 | 0 | 0 |
| `stvr-programme` | 346 | 339 | 0 | 7 | 0 |
| `stvr` | 110 | 110 | 0 | 0 | 0 |
| `yt` | 212 | 212 | 0 | 0 | 0 |

## Static Catalog Findings

| Code | Severity | Count | Example |
| --- | --- | ---: | --- |
| `duplicate_schedule_entry` | warning | 12 | [prestavka] Entry appears 25 times in channel "prestavka" at positions [8, 17, 26, 35, 44, 53, 62, 71, 80, 89, 98, 107, 116, 125, 134, 143, 152, 161, 170, 179, 188, 197, 206, 215, 224]. |

## Confirmed Dead Streams

No confirmed dead streams found in this scan.

## Live Metadata Warnings

| Source | Channel(s) | Ref | Title | Reason |
| --- | --- | --- | --- | --- |
| `stvr-programme` | sport | `22673` | STVR programme #22673 (sport) | stvr_programme_no_episodes |
| `stvr-programme` | sport | `22827` | STVR programme #22827 (sport) | stvr_programme_no_episodes |
| `stvr-programme` | sport | `23117` | STVR programme #23117 (sport) | stvr_programme_no_episodes |
| `stvr-programme` | sport | `23882` | STVR programme #23882 (sport) | stvr_programme_no_episodes |
| `stvr-programme` | stvr-deti | `23991` | STVR programme #23991 (deti) | stvr_programme_no_episodes |
| `stvr-programme` | sport | `24066` | STVR programme #24066 (sport) | stvr_programme_no_episodes |
| `stvr-programme` | hudba | `24258` | STVR programme #24258 (hudba) | stvr_programme_no_episodes |

## Remediation Applied

1. **Removed 22 confirmed HTTP 404 STVR episodes from `data/channels.json` (`sport`):** The initial stratified scan flagged `stvr:69647` (*Športové ozveny*, 29. 6. 2015) as HTTP 404 on `stvr.sk/json/archive5f.json`. Sweeping all 135 *Športové ozveny* entries plus the oldest STVR IDs across all 11 STVR channels confirmed that the entire 2015 batch (22 episodes: `56880`, `57379`, `57912`, `58467`, `58972`, `59514`, `60031`, `60541`, `61016`, `61521`, `61991`, `62523`, `63650`, `64200`, `64740`, `66249`, `66793`, `67324`, `67887`, `68445`, `69130`, `69647`) returns HTTP 404, while all 113 episodes from 2024–2026 are live. Removing these 22 dead IDs reduced `sport` from 825 to 803 entries (total catalog: 35,096 -> 35,074).
2. **Deduplicated STVR programme subscription `15464` in `data/stvr-programmes.json`:** Programme `15464` (*Smajlíkovci*, 280 episodes in `stvr-deti`) was followed under both `zabava` and `deti`. Removed it from `zabava` so the hourly cron only appends episodes to `stvr-deti`.
3. **Intentionally preserved warnings:**
   - The 12 `duplicate_schedule_entry` warnings are intentional programming repeats: `prestavka` inserts the 1988 ČST Monoskop testcard as a bumper every 9 commercial blocks, and `markiza24` pads its 48-hour (`172,800s`) local-clock loop with shared hours and *náhradný program* filler clips.
   - The 7 `stvr_programme_no_episodes` IDs (`22673`, `22827`, `23117`, `23882`, `23991`, `24066`, `24258`) are kept in `data/stvr-programmes.json` because STVR rotates seasonal archive availability.

## Reproducing This Scan

```bash
bun scripts/check-streams.ts --mode sample --per-channel 10 --all-archive --all-youtube --all-lindat --check-programmes --fail-on-error --markdown docs/stream-health-report.md
```
