import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

type SourceType = "archive" | "stvr" | "yt" | "lindat";
type Severity = "error" | "warning" | "info";
type ScanMode = "static" | "sample" | "full";
type CheckStatus = "ok" | "dead" | "warning" | "transient";

interface RawExtra {
  stvr?: number | string;
  yt?: string;
  lindat?: string;
  s?: string;
  en?: string | boolean;
  sk?: string;
  cc?: [string, string][];
  ccNote?: string;
  geo?: string;
  dir?: string;
  burned?: string;
  nfd?: boolean;
  from?: number;
  hour?: number;
}

type RawItemTuple = [string, string, number, string, number | null, RawExtra?];

interface RawChannel {
  num: number;
  slug: string;
  name: string;
  en: string;
  tag: string;
  clock: boolean;
  stvr: boolean;
  items: RawItemTuple[];
}

interface SeriesDescription {
  sk?: string;
  en?: string;
}

interface NormalizedItem {
  channelNum: number;
  channelSlug: string;
  channelName: string;
  position: number;
  source: SourceType;
  ref: string;
  file: string;
  durationS: number;
  title: string;
  year: number | null;
  extra: RawExtra;
}

interface StaticIssue {
  severity: Severity;
  code: string;
  channelSlug?: string;
  position?: number;
  ref?: string;
  title?: string;
  detail: string;
}

interface LiveCheckResult {
  key: string;
  source: SourceType | "stvr-programme";
  channelSlugs: string[];
  ref: string;
  file?: string;
  title: string;
  status: CheckStatus;
  httpStatus?: number;
  reason: string;
  durationDeltaS?: number;
  checkedAt: string;
}

interface ScannerState {
  version: 1;
  updatedAt: string;
  results: Record<string, LiveCheckResult>;
}

interface ArchiveMetadataFile {
  name?: string;
  length?: string | number;
}

interface ArchiveMetadataResponse {
  is_dark?: boolean;
  files?: ArchiveMetadataFile[];
  metadata?: {
    identifier?: string;
    title?: string;
  };
}

interface StvrClipResponse {
  clip?: {
    length?: string;
    sources?: { src: string; type: string }[];
    subtitles?: { tracks?: { lang: string; src: string }[] };
  };
}

interface StvrArchiveResponse {
  program?: { ID: number; name: string }[];
}

interface ScannerOptions {
  mode: ScanMode;
  perChannel: number;
  allArchive: boolean;
  allYoutube: boolean;
  allLindat: boolean;
  checkProgrammes: boolean;
  sources: Set<SourceType>;
  channelsFilter: Set<string> | null;
  timeoutMs: number;
  concurrency: number;
  rps: number;
  statePath: string;
  resume: boolean;
  jsonOut?: string;
  markdownOut?: string;
  failOnError: boolean;
  seed: number;
}

interface CheckTarget {
  key: string;
  source: SourceType | "stvr-programme";
  channelSlugs: string[];
  ref: string;
  file: string;
  nfd: boolean;
  title: string;
  durationS: number;
  fromOffsetS?: number;
  captions: [string, string][];
}

const DEFAULT_STATE_PATH = ".seed/stream-health-state.json";
const STVR_BASE = "https://www.stvr.sk";
const STVR_HEADERS = {
  "user-agent": "Mozilla/5.0 (Archiza StreamHealth/1.0)",
  referer: `${STVR_BASE}/televizia/archiv`,
};
const USER_AGENT = "ArchizaStreamHealth/1.0 (+https://archiza.tv)";
const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function printUsage(): void {
  console.log(`Usage: bun scripts/check-streams.ts [options]

Options:
  --mode <static|sample|full>   Validation mode (default: sample)
  --per-channel <n>             Stratified live sample count per channel (default: 8)
  --all-archive                 Check every unique archive.org item in sample mode
  --all-youtube                 Check every YouTube video in sample mode (default: true)
  --no-all-youtube              Use --per-channel sampling for YouTube
  --all-lindat                  Check every LINDAT bitstream in sample mode (default: true)
  --no-all-lindat               Use --per-channel sampling for LINDAT
  --check-programmes            Also validate STVR programme feeds in data/stvr-programmes.json
  --sources <list>              Comma-separated sources: archive,stvr,yt,lindat
  --channels <list>             Comma-separated channel slugs to include in live checks
  --timeout-ms <ms>             Per-request timeout in ms (default: 8000)
  --concurrency <n>             Max concurrent network requests (default: 8)
  --rps <n>                     Max requests per second per host (default: 4)
  --seed <n>                    Deterministic sampling seed (default: 2026)
  --state <path>                Resumable state file (default: ${DEFAULT_STATE_PATH})
  --resume                      Reuse prior non-transient results from --state
  --json <path>                 Write full JSON report to path
  --markdown <path>             Write markdown report to path
  --fail-on-error               Exit with code 1 if static errors or dead streams are found
  --help                        Show this help
`);
}

function parseArgs(argv: string[]): ScannerOptions {
  const options: ScannerOptions = {
    mode: "sample",
    perChannel: 8,
    allArchive: false,
    allYoutube: true,
    allLindat: true,
    checkProgrammes: false,
    sources: new Set<SourceType>(["archive", "stvr", "yt", "lindat"]),
    channelsFilter: null,
    timeoutMs: 8000,
    concurrency: 8,
    rps: 4,
    statePath: DEFAULT_STATE_PATH,
    resume: false,
    failOnError: false,
    seed: 2026,
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const nextValue = (): string => {
      const value = argv[++index];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for ${arg}`);
      }
      return value;
    };

    if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else if (arg === "--mode") {
      const modeValue = nextValue();
      if (modeValue !== "static" && modeValue !== "sample" && modeValue !== "full") {
        throw new Error(`Invalid --mode: ${modeValue}`);
      }
      options.mode = modeValue;
    } else if (arg === "--per-channel") {
      options.perChannel = Math.max(1, Number.parseInt(nextValue(), 10));
    } else if (arg === "--all-archive") {
      options.allArchive = true;
    } else if (arg === "--all-youtube") {
      options.allYoutube = true;
    } else if (arg === "--no-all-youtube") {
      options.allYoutube = false;
    } else if (arg === "--all-lindat") {
      options.allLindat = true;
    } else if (arg === "--no-all-lindat") {
      options.allLindat = false;
    } else if (arg === "--check-programmes") {
      options.checkProgrammes = true;
    } else if (arg === "--sources") {
      const parsed = nextValue()
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean);
      const valid = new Set<SourceType>();
      for (const entry of parsed) {
        if (entry !== "archive" && entry !== "stvr" && entry !== "yt" && entry !== "lindat") {
          throw new Error(`Invalid source in --sources: ${entry}`);
        }
        valid.add(entry);
      }
      options.sources = valid;
    } else if (arg === "--channels") {
      options.channelsFilter = new Set(
        nextValue()
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean),
      );
    } else if (arg === "--timeout-ms") {
      options.timeoutMs = Math.max(1000, Number.parseInt(nextValue(), 10));
    } else if (arg === "--concurrency") {
      options.concurrency = Math.max(1, Math.min(32, Number.parseInt(nextValue(), 10)));
    } else if (arg === "--rps") {
      options.rps = Math.max(0.5, Number.parseFloat(nextValue()));
    } else if (arg === "--seed") {
      options.seed = Number.parseInt(nextValue(), 10) || 2026;
    } else if (arg === "--state") {
      options.statePath = nextValue();
    } else if (arg === "--resume") {
      options.resume = true;
    } else if (arg === "--json") {
      options.jsonOut = nextValue();
    } else if (arg === "--markdown") {
      options.markdownOut = nextValue();
    } else if (arg === "--fail-on-error") {
      options.failOnError = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function normalizeItem(channel: RawChannel, rawItem: RawItemTuple, position: number): NormalizedItem {
  const [identifier, file, durationS, title, year, maybeExtra] = rawItem;
  const extra: RawExtra = maybeExtra ?? {};
  let source: SourceType = "archive";
  let ref = identifier;
  let resolvedFile = file;

  if (extra.stvr !== undefined) {
    source = "stvr";
    ref = String(extra.stvr);
    resolvedFile = "";
  } else if (extra.yt !== undefined) {
    source = "yt";
    ref = extra.yt;
    resolvedFile = "";
  } else if (extra.lindat !== undefined) {
    source = "lindat";
    ref = identifier;
    resolvedFile = extra.lindat;
  }

  return {
    channelNum: channel.num,
    channelSlug: channel.slug,
    channelName: channel.name,
    position,
    source,
    ref,
    file: resolvedFile,
    durationS,
    title,
    year,
    extra,
  };
}

function validateCatalog(
  channels: RawChannel[],
  series: Record<string, SeriesDescription>,
  stvrProgrammes: Record<string, number[]>,
  repoRoot: string,
): {
  items: NormalizedItem[];
  issues: StaticIssue[];
  countsBySource: Record<SourceType, number>;
  crossChannelDuplicateCount: number;
} {
  const issues: StaticIssue[] = [];
  const allItems: NormalizedItem[] = [];
  const countsBySource: Record<SourceType, number> = { archive: 0, stvr: 0, yt: 0, lindat: 0 };
  const seenChannelNums = new Set<number>();
  const seenChannelSlugs = new Set<string>();
  const usedSeriesKeys = new Set<string>();
  const globalItemLocations = new Map<string, string[]>();
  const stvrChannelShortSlugs = new Set<string>();

  for (const channel of channels) {
    if (!Number.isInteger(channel.num) || channel.num <= 0) {
      issues.push({
        severity: "error",
        code: "invalid_channel_num",
        channelSlug: channel.slug,
        detail: `Channel number must be a positive integer (got ${String(channel.num)}).`,
      });
    } else if (seenChannelNums.has(channel.num)) {
      issues.push({
        severity: "error",
        code: "duplicate_channel_num",
        channelSlug: channel.slug,
        detail: `Duplicate channel number ${channel.num}.`,
      });
    }
    seenChannelNums.add(channel.num);

    if (!channel.slug || seenChannelSlugs.has(channel.slug)) {
      issues.push({
        severity: "error",
        code: "duplicate_or_missing_slug",
        channelSlug: channel.slug,
        detail: `Channel #${channel.num} has missing or duplicate slug "${channel.slug}".`,
      });
    }
    seenChannelSlugs.add(channel.slug);

    if (channel.stvr) {
      stvrChannelShortSlugs.add(channel.slug.replace(/^stvr-/, ""));
    }

    if (!Array.isArray(channel.items) || channel.items.length === 0) {
      issues.push({
        severity: "error",
        code: "empty_channel",
        channelSlug: channel.slug,
        detail: `Channel "${channel.slug}" has zero schedule entries.`,
      });
      continue;
    }

    let totalDurationS = 0;
    const intraChannelKeys = new Map<string, number[]>();

    for (let position = 0; position < channel.items.length; position++) {
      const rawItem = channel.items[position];
      if (!Array.isArray(rawItem) || rawItem.length < 5) {
        issues.push({
          severity: "error",
          code: "malformed_item_tuple",
          channelSlug: channel.slug,
          position,
          detail: `Item tuple at index ${position} has fewer than 5 fields.`,
        });
        continue;
      }

      const item = normalizeItem(channel, rawItem, position);
      allItems.push(item);
      countsBySource[item.source]++;

      const extra = item.extra;
      const sourceFlags = [extra.stvr !== undefined, extra.yt !== undefined, extra.lindat !== undefined].filter(Boolean).length;
      if (sourceFlags > 1) {
        issues.push({
          severity: "error",
          code: "multiple_source_flags",
          channelSlug: channel.slug,
          position,
          ref: item.ref,
          title: item.title,
          detail: "Item specifies more than one of stvr, yt, lindat.",
        });
      }

      if (typeof item.durationS !== "number" || !Number.isFinite(item.durationS) || item.durationS <= 0) {
        issues.push({
          severity: "error",
          code: "invalid_duration",
          channelSlug: channel.slug,
          position,
          ref: item.ref,
          title: item.title,
          detail: `Invalid duration ${String(item.durationS)} (must be finite > 0).`,
        });
      } else {
        totalDurationS += item.durationS;
        if (!Number.isInteger(item.durationS)) {
          issues.push({
            severity: "warning",
            code: "non_integer_duration",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `Duration ${item.durationS}s is not an integer.`,
          });
        }
        if (item.durationS < 5) {
          issues.push({
            severity: "warning",
            code: "very_short_duration",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `Unusually short duration: ${item.durationS}s.`,
          });
        } else if (item.durationS > 43200) {
          issues.push({
            severity: "warning",
            code: "very_long_duration",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `Unusually long duration: ${item.durationS}s (> 12h).`,
          });
        }
      }

      if (extra.from !== undefined && (typeof extra.from !== "number" || !Number.isFinite(extra.from) || extra.from < 0)) {
        issues.push({
          severity: "error",
          code: "invalid_from_offset",
          channelSlug: channel.slug,
          position,
          ref: item.ref,
          title: item.title,
          detail: `Invalid meta.from offset: ${String(extra.from)}.`,
        });
      }

      if (typeof item.title !== "string" || item.title.trim().length === 0) {
        issues.push({
          severity: "error",
          code: "missing_title",
          channelSlug: channel.slug,
          position,
          ref: item.ref,
          detail: "Item title is missing or empty.",
        });
      }

      if (item.year !== null && (!Number.isInteger(item.year) || item.year < 1895 || item.year > 2030)) {
        issues.push({
          severity: "warning",
          code: "invalid_year",
          channelSlug: channel.slug,
          position,
          ref: item.ref,
          title: item.title,
          detail: `Unexpected release year: ${String(item.year)}.`,
        });
      }

      if (item.source === "archive") {
        if (!item.ref.trim() || !item.file.trim()) {
          issues.push({
            severity: "error",
            code: "missing_archive_identifier_or_file",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `Archive item missing identifier ("${item.ref}") or file ("${item.file}").`,
          });
        }
      } else if (item.source === "stvr") {
        if (!/^\d+$/.test(item.ref)) {
          issues.push({
            severity: "error",
            code: "malformed_stvr_id",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `STVR ref "${item.ref}" is not a numeric episode ID.`,
          });
        }
      } else if (item.source === "yt") {
        if (!YOUTUBE_ID_PATTERN.test(item.ref)) {
          issues.push({
            severity: "error",
            code: "malformed_youtube_id",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `YouTube ID "${item.ref}" does not match 11-char ID format.`,
          });
        }
      } else if (item.source === "lindat") {
        if (!item.ref.trim() || !UUID_PATTERN.test(item.file)) {
          issues.push({
            severity: "error",
            code: "malformed_lindat_entry",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `LINDAT entry has invalid ref "${item.ref}" or bitstream UUID "${item.file}".`,
          });
        }
      }

      if (extra.s !== undefined) {
        usedSeriesKeys.add(extra.s);
        if (!series[extra.s]) {
          issues.push({
            severity: "error",
            code: "missing_series_key",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: `Series key "${extra.s}" not found in data/series.json.`,
          });
        }
      }

      if (extra.cc !== undefined) {
        if (!Array.isArray(extra.cc) || extra.cc.length === 0) {
          issues.push({
            severity: "warning",
            code: "empty_captions_array",
            channelSlug: channel.slug,
            position,
            ref: item.ref,
            title: item.title,
            detail: "meta.cc is present but empty.",
          });
        } else {
          for (const captionEntry of extra.cc) {
            if (!Array.isArray(captionEntry) || captionEntry.length !== 2) {
              issues.push({
                severity: "error",
                code: "malformed_caption_entry",
                channelSlug: channel.slug,
                position,
                ref: item.ref,
                title: item.title,
                detail: `Malformed caption tuple: ${JSON.stringify(captionEntry)}.`,
              });
              continue;
            }
            const [language, captionSource] = captionEntry;
            if (!language || !captionSource) {
              issues.push({
                severity: "error",
                code: "empty_caption_fields",
                channelSlug: channel.slug,
                position,
                ref: item.ref,
                title: item.title,
                detail: `Caption entry missing language or source: ${JSON.stringify(captionEntry)}.`,
              });
            } else if (captionSource.startsWith("@")) {
              const subtitlePath = path.join(repoRoot, "public", "subs", `${captionSource.slice(1)}.srt`);
              if (!existsSync(subtitlePath)) {
                issues.push({
                  severity: "error",
                  code: "missing_local_subtitle_file",
                  channelSlug: channel.slug,
                  position,
                  ref: item.ref,
                  title: item.title,
                  detail: `Hosted subtitle "${captionSource}" missing at public/subs/${captionSource.slice(1)}.srt.`,
                });
              }
            } else if (captionSource === "stvr" && item.source !== "stvr") {
              issues.push({
                severity: "error",
                code: "stvr_caption_on_non_stvr",
                channelSlug: channel.slug,
                position,
                ref: item.ref,
                title: item.title,
                detail: `Caption source "stvr" used on ${item.source} item.`,
              });
            }
          }
        }
      }

      const dedupeKey = `${item.source}|${item.ref}|${item.file}|${extra.from ?? 0}`;
      const existingPositions = intraChannelKeys.get(dedupeKey);
      if (existingPositions) {
        existingPositions.push(position);
      } else {
        intraChannelKeys.set(dedupeKey, [position]);
      }

      const globalLocations = globalItemLocations.get(dedupeKey);
      if (globalLocations) {
        if (!globalLocations.includes(channel.slug)) globalLocations.push(channel.slug);
      } else {
        globalItemLocations.set(dedupeKey, [channel.slug]);
      }
    }

    if (totalDurationS <= 0) {
      issues.push({
        severity: "error",
        code: "zero_channel_duration",
        channelSlug: channel.slug,
        detail: `Channel "${channel.slug}" has total duration ${totalDurationS}s.`,
      });
    }

    if (channel.clock && totalDurationS % 86400 !== 0) {
      issues.push({
        severity: "warning",
        code: "clock_channel_duration_drift",
        channelSlug: channel.slug,
        detail: `Local-clock channel "${channel.slug}" totals ${totalDurationS}s (expected exact multiple of 86400s).`,
      });
    }

    for (const [dedupeKey, positions] of intraChannelKeys.entries()) {
      if (positions.length > 1) {
        const firstItem = channel.items[positions[0]];
        issues.push({
          severity: "warning",
          code: "duplicate_schedule_entry",
          channelSlug: channel.slug,
          position: positions[0],
          ref: dedupeKey,
          title: firstItem?.[3],
          detail: `Entry appears ${positions.length} times in channel "${channel.slug}" at positions [${positions.join(", ")}].`,
        });
      }
    }
  }

  for (const seriesKey of Object.keys(series)) {
    if (!usedSeriesKeys.has(seriesKey)) {
      issues.push({
        severity: "info",
        code: "unused_series_key",
        ref: seriesKey,
        detail: `Series key "${seriesKey}" in data/series.json is not referenced by any channel item.`,
      });
    }
    const description = series[seriesKey];
    if (!description?.sk || !description?.en) {
      issues.push({
        severity: "warning",
        code: "incomplete_series_description",
        ref: seriesKey,
        detail: `Series "${seriesKey}" is missing sk or en description.`,
      });
    }
  }

  const programmeOwnerMap = new Map<number, string[]>();
  for (const [slug, programmeIds] of Object.entries(stvrProgrammes)) {
    if (!stvrChannelShortSlugs.has(slug)) {
      issues.push({
        severity: "error",
        code: "orphan_stvr_programme_slug",
        channelSlug: slug,
        detail: `stvr-programmes.json key "${slug}" does not match any STVR channel in channels.json.`,
      });
    }
    const seenInSlug = new Set<number>();
    for (const programmeId of programmeIds) {
      if (!Number.isInteger(programmeId) || programmeId <= 0) {
        issues.push({
          severity: "error",
          code: "invalid_stvr_programme_id",
          channelSlug: slug,
          ref: String(programmeId),
          detail: `Invalid programme ID ${String(programmeId)} in stvr-programmes.json["${slug}"].`,
        });
        continue;
      }
      if (seenInSlug.has(programmeId)) {
        issues.push({
          severity: "warning",
          code: "duplicate_stvr_programme_id",
          channelSlug: slug,
          ref: String(programmeId),
          detail: `Programme ID ${programmeId} is listed multiple times in stvr-programmes.json["${slug}"].`,
        });
      }
      seenInSlug.add(programmeId);

      const owners = programmeOwnerMap.get(programmeId);
      if (owners) {
        if (!owners.includes(slug)) owners.push(slug);
      } else {
        programmeOwnerMap.set(programmeId, [slug]);
      }
    }
  }

  for (const shortSlug of stvrChannelShortSlugs) {
    if (!stvrProgrammes[shortSlug]?.length) {
      issues.push({
        severity: "warning",
        code: "stvr_channel_without_programmes",
        channelSlug: shortSlug,
        detail: `STVR channel "${shortSlug}" has no followed programme IDs in data/stvr-programmes.json.`,
      });
    }
  }

  for (const [programmeId, owners] of programmeOwnerMap.entries()) {
    if (owners.length > 1) {
      issues.push({
        severity: "warning",
        code: "shared_stvr_programme_id",
        ref: String(programmeId),
        detail: `STVR programme ID ${programmeId} is followed by multiple channels: ${owners.join(", ")}.`,
      });
    }
  }

  let crossChannelDuplicateCount = 0;
  for (const locations of globalItemLocations.values()) {
    if (locations.length > 1) crossChannelDuplicateCount++;
  }

  return { items: allItems, issues, countsBySource, crossChannelDuplicateCount };
}

function deterministicSample<T>(items: T[], count: number, seed: number): T[] {
  if (items.length <= count) return items;
  if (count === 1) return [items[seed % items.length]];
  const selected: T[] = [];
  const step = (items.length - 1) / (count - 1);
  const used = new Set<number>();
  for (let slotIndex = 0; slotIndex < count; slotIndex++) {
    const rawIndex = Math.round(slotIndex * step);
    let candidate = (rawIndex + (seed % Math.max(1, Math.floor(step)))) % items.length;
    while (used.has(candidate)) {
      candidate = (candidate + 1) % items.length;
    }
    used.add(candidate);
    selected.push(items[candidate]);
  }
  return selected;
}

function targetKeyForItem(item: NormalizedItem): string {
  if (item.source === "archive") return `archive:${item.ref}|${item.file}`;
  if (item.source === "lindat") return `lindat:${item.file}`;
  return `${item.source}:${item.ref}`;
}

function buildLiveTargets(
  channels: RawChannel[],
  allItems: NormalizedItem[],
  stvrProgrammes: Record<string, number[]>,
  options: ScannerOptions,
): CheckTarget[] {
  const targetMap = new Map<string, CheckTarget>();

  const addItem = (item: NormalizedItem): void => {
    if (!options.sources.has(item.source)) return;
    if (options.channelsFilter && !options.channelsFilter.has(item.channelSlug)) return;

    const key = targetKeyForItem(item);
    const existing = targetMap.get(key);
    if (existing) {
      if (!existing.channelSlugs.includes(item.channelSlug)) {
        existing.channelSlugs.push(item.channelSlug);
      }
      return;
    }
    targetMap.set(key, {
      key,
      source: item.source,
      channelSlugs: [item.channelSlug],
      ref: item.ref,
      file: item.file,
      nfd: Boolean(item.extra.nfd),
      title: item.title,
      durationS: item.durationS,
      ...(item.extra.from !== undefined ? { fromOffsetS: item.extra.from } : {}),
      captions: item.extra.cc ?? [],
    });
  };

  if (options.mode === "full") {
    for (const item of allItems) addItem(item);
  } else if (options.mode === "sample") {
    const itemsByChannel = new Map<string, NormalizedItem[]>();
    for (const item of allItems) {
      const list = itemsByChannel.get(item.channelSlug);
      if (list) list.push(item);
      else itemsByChannel.set(item.channelSlug, [item]);
    }

    for (const channel of channels) {
      if (options.channelsFilter && !options.channelsFilter.has(channel.slug)) continue;
      const channelItems = itemsByChannel.get(channel.slug) ?? [];
      const alwaysInclude: NormalizedItem[] = [];
      const toSample: NormalizedItem[] = [];

      for (const item of channelItems) {
        if (!options.sources.has(item.source)) continue;
        if (
          (item.source === "yt" && options.allYoutube) ||
          (item.source === "lindat" && options.allLindat) ||
          (item.source === "archive" && options.allArchive)
        ) {
          alwaysInclude.push(item);
        } else {
          toSample.push(item);
        }
      }

      for (const item of alwaysInclude) addItem(item);
      const sampled = deterministicSample(toSample, options.perChannel, options.seed + channel.num);
      for (const item of sampled) addItem(item);
    }
  }

  if (options.checkProgrammes) {
    for (const [slug, programmeIds] of Object.entries(stvrProgrammes)) {
      const channelSlug = slug === "hudba" || slug === "sport" ? slug : `stvr-${slug}`;
      if (options.channelsFilter && !options.channelsFilter.has(channelSlug)) continue;
      for (const programmeId of programmeIds) {
        const key = `stvr-programme:${programmeId}`;
        const existing = targetMap.get(key);
        if (existing) {
          if (!existing.channelSlugs.includes(channelSlug)) existing.channelSlugs.push(channelSlug);
          continue;
        }
        targetMap.set(key, {
          key,
          source: "stvr-programme",
          channelSlugs: [channelSlug],
          ref: String(programmeId),
          file: "",
          nfd: false,
          title: `STVR programme #${programmeId} (${slug})`,
          durationS: 0,
          captions: [],
        });
      }
    }
  }

  return [...targetMap.values()];
}

class HostRateLimiter {
  private readonly minIntervalMs: number;
  private readonly nextAvailableByHost = new Map<string, number>();

  constructor(requestsPerSecond: number) {
    this.minIntervalMs = Math.ceil(1000 / Math.max(0.5, requestsPerSecond));
  }

  async wait(host: string): Promise<void> {
    const now = Date.now();
    const scheduledAt = Math.max(now, this.nextAvailableByHost.get(host) ?? now);
    this.nextAvailableByHost.set(host, scheduledAt + this.minIntervalMs);
    const delayMs = scheduledAt - now;
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function encodeArchivePath(file: string, nfd: boolean): string {
  return (nfd ? file.normalize("NFD") : file).split("/").map(encodeURIComponent).join("/");
}

function parseDurationString(lengthText?: string | number): number | undefined {
  if (typeof lengthText === "number" && Number.isFinite(lengthText)) return lengthText;
  if (typeof lengthText !== "string" || !lengthText.trim()) return undefined;
  const trimmed = lengthText.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (/^\d+:\d+(:\d+(\.\d+)?)?$/.test(trimmed)) {
    return trimmed.split(":").reduce((accumulator, part) => accumulator * 60 + Number(part), 0);
  }
  return undefined;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  host: string,
  limiter: HostRateLimiter,
  timeoutMs: number,
): Promise<{ response?: Response; errorMessage?: string }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await limiter.wait(host);
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 900 + Math.floor(Math.random() * 400)));
        continue;
      }
      return { response };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      return { errorMessage: message };
    }
  }
  return { errorMessage: "exhausted retries" };
}

class LiveChecker {
  private readonly limiter: HostRateLimiter;
  private readonly timeoutMs: number;
  private readonly archiveMetadataCache = new Map<string, Promise<{ status: number; data?: ArchiveMetadataResponse; errorMessage?: string }>>();

  constructor(rps: number, timeoutMs: number) {
    this.limiter = new HostRateLimiter(rps);
    this.timeoutMs = timeoutMs;
  }

  async check(target: CheckTarget): Promise<LiveCheckResult> {
    if (target.source === "yt") return this.checkYouTube(target);
    if (target.source === "lindat") return this.checkLindat(target);
    if (target.source === "stvr") return this.checkStvrEpisode(target);
    if (target.source === "stvr-programme") return this.checkStvrProgramme(target);
    return this.checkArchive(target);
  }

  private baseResult(target: CheckTarget, status: CheckStatus, reason: string, httpStatus?: number, durationDeltaS?: number): LiveCheckResult {
    return {
      key: target.key,
      source: target.source,
      channelSlugs: target.channelSlugs,
      ref: target.ref,
      ...(target.file ? { file: target.file } : {}),
      title: target.title,
      status,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      reason,
      ...(durationDeltaS !== undefined ? { durationDeltaS } : {}),
      checkedAt: new Date().toISOString(),
    };
  }

  private async checkYouTube(target: CheckTarget): Promise<LiveCheckResult> {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${target.ref}`)}&format=json`;
    const { response, errorMessage } = await fetchWithRetry(
      url,
      { headers: { "user-agent": USER_AGENT } },
      "www.youtube.com",
      this.limiter,
      this.timeoutMs,
    );
    if (!response) return this.baseResult(target, "transient", `network_error: ${errorMessage ?? "unknown"}`);
    if (response.status === 200) {
      try {
        const body = (await response.json()) as { title?: string };
        if (body.title) return this.baseResult(target, "ok", "oembed_ok", 200);
        return this.baseResult(target, "dead", "oembed_missing_title", 200);
      } catch {
        return this.baseResult(target, "transient", "oembed_invalid_json", 200);
      }
    }
    if (response.status === 401 || response.status === 403) {
      return this.baseResult(target, "dead", "youtube_embed_disabled_or_private", response.status);
    }
    if (response.status === 404 || response.status === 400) {
      return this.baseResult(target, "dead", "youtube_video_unavailable", response.status);
    }
    return this.baseResult(target, "transient", `http_${response.status}`, response.status);
  }

  private async checkLindat(target: CheckTarget): Promise<LiveCheckResult> {
    const url = `https://lindat.mff.cuni.cz/repository/server/api/core/bitstreams/${encodeURIComponent(target.file)}/content`;
    const { response, errorMessage } = await fetchWithRetry(
      url,
      { method: "HEAD", headers: { "user-agent": USER_AGENT } },
      "lindat.mff.cuni.cz",
      this.limiter,
      this.timeoutMs,
    );
    if (!response) return this.baseResult(target, "transient", `network_error: ${errorMessage ?? "unknown"}`);
    if (response.status === 200 || response.status === 206) {
      return this.baseResult(target, "ok", "bitstream_reachable", response.status);
    }
    if (response.status === 405) {
      const ranged = await fetchWithRetry(
        url,
        { method: "GET", headers: { "user-agent": USER_AGENT, range: "bytes=0-0" } },
        "lindat.mff.cuni.cz",
        this.limiter,
        this.timeoutMs,
      );
      if (!ranged.response) return this.baseResult(target, "transient", `network_error: ${ranged.errorMessage ?? "unknown"}`);
      if (ranged.response.status === 200 || ranged.response.status === 206) {
        return this.baseResult(target, "ok", "bitstream_reachable", ranged.response.status);
      }
      if (ranged.response.status === 404 || ranged.response.status === 410 || ranged.response.status === 403) {
        return this.baseResult(target, "dead", `lindat_http_${ranged.response.status}`, ranged.response.status);
      }
      return this.baseResult(target, "transient", `http_${ranged.response.status}`, ranged.response.status);
    }
    if (response.status === 404 || response.status === 410 || response.status === 403 || response.status === 401) {
      return this.baseResult(target, "dead", `lindat_http_${response.status}`, response.status);
    }
    return this.baseResult(target, "transient", `http_${response.status}`, response.status);
  }

  private async checkStvrEpisode(target: CheckTarget): Promise<LiveCheckResult> {
    const url = `${STVR_BASE}/json/archive5f.json?id=${encodeURIComponent(target.ref)}`;
    const { response, errorMessage } = await fetchWithRetry(
      url,
      { headers: STVR_HEADERS },
      "www.stvr.sk",
      this.limiter,
      this.timeoutMs,
    );
    if (!response) return this.baseResult(target, "transient", `network_error: ${errorMessage ?? "unknown"}`);
    if (response.status === 404 || response.status === 410) {
      return this.baseResult(target, "dead", "stvr_clip_not_found", response.status);
    }
    if (!response.ok) {
      return this.baseResult(target, "transient", `http_${response.status}`, response.status);
    }
    try {
      const body = (await response.json()) as StvrClipResponse;
      const clip = body.clip;
      if (!clip || !Array.isArray(clip.sources) || clip.sources.length === 0) {
        return this.baseResult(target, "dead", "stvr_clip_no_sources", response.status);
      }
      const hasHls = clip.sources.some((entry) => /mpegurl/i.test(entry.type) && Boolean(entry.src));
      if (!hasHls) {
        return this.baseResult(target, "dead", "stvr_clip_no_hls_source", response.status);
      }
      const actualDuration = parseDurationString(clip.length);
      if (actualDuration !== undefined && target.durationS > 0) {
        const delta = Math.round(actualDuration - target.durationS);
        if (Math.abs(delta) > 60 && Math.abs(delta) / target.durationS > 0.15) {
          return this.baseResult(target, "warning", `duration_drift (catalog=${target.durationS}s, stvr=${Math.round(actualDuration)}s)`, 200, delta);
        }
      }
      return this.baseResult(target, "ok", "stvr_clip_ok", 200);
    } catch {
      return this.baseResult(target, "transient", "stvr_invalid_json", response.status);
    }
  }

  private async checkStvrProgramme(target: CheckTarget): Promise<LiveCheckResult> {
    const url = `${STVR_BASE}/json/tv/archiv?e=1&archive=1&s=${encodeURIComponent(target.ref)}&p=1&l=1&o=desc`;
    const { response, errorMessage } = await fetchWithRetry(
      url,
      { headers: STVR_HEADERS },
      "www.stvr.sk",
      this.limiter,
      this.timeoutMs,
    );
    if (!response) return this.baseResult(target, "transient", `network_error: ${errorMessage ?? "unknown"}`);
    if (response.status === 404 || response.status === 410) {
      return this.baseResult(target, "dead", "stvr_programme_not_found", response.status);
    }
    if (!response.ok) {
      return this.baseResult(target, "transient", `http_${response.status}`, response.status);
    }
    try {
      const body = (await response.json()) as StvrArchiveResponse;
      if (!Array.isArray(body.program) || body.program.length === 0) {
        return this.baseResult(target, "warning", "stvr_programme_no_episodes", 200);
      }
      return this.baseResult(target, "ok", "stvr_programme_ok", 200);
    } catch {
      return this.baseResult(target, "transient", "stvr_programme_invalid_json", response.status);
    }
  }

  private fetchArchiveMetadata(identifier: string): Promise<{ status: number; data?: ArchiveMetadataResponse; errorMessage?: string }> {
    const cached = this.archiveMetadataCache.get(identifier);
    if (cached) return cached;

    const promise = (async () => {
      const url = `https://archive.org/metadata/${encodeURIComponent(identifier)}`;
      const { response, errorMessage } = await fetchWithRetry(
        url,
        { headers: { "user-agent": USER_AGENT } },
        "archive.org",
        this.limiter,
        this.timeoutMs,
      );
      if (!response) return { status: 0, errorMessage: errorMessage ?? "unknown" };
      if (!response.ok) return { status: response.status };
      try {
        const data = (await response.json()) as ArchiveMetadataResponse;
        return { status: response.status, data };
      } catch {
        return { status: response.status, errorMessage: "invalid_json" };
      }
    })();

    this.archiveMetadataCache.set(identifier, promise);
    return promise;
  }

  private async checkArchive(target: CheckTarget): Promise<LiveCheckResult> {
    const metadataResult = await this.fetchArchiveMetadata(target.ref);
    if (metadataResult.status === 0) {
      return this.baseResult(target, "transient", `network_error: ${metadataResult.errorMessage ?? "unknown"}`);
    }
    if (metadataResult.status === 404 || metadataResult.status === 410) {
      return this.baseResult(target, "dead", "archive_item_not_found", metadataResult.status);
    }
    if (metadataResult.status >= 500 || metadataResult.status === 429) {
      return this.baseResult(target, "transient", `archive_http_${metadataResult.status}`, metadataResult.status);
    }
    const data = metadataResult.data;
    if (!data || Object.keys(data).length === 0) {
      return this.baseResult(target, "dead", "archive_item_empty_metadata", metadataResult.status);
    }
    if (data.is_dark) {
      return this.baseResult(target, "dead", "archive_item_dark", metadataResult.status);
    }

    const files = data.files ?? [];
    const expectedPath = target.nfd ? target.file.normalize("NFD") : target.file;
    const exactMatch = files.find((entry) => entry.name === expectedPath);
    const nfcMatch = files.find((entry) => entry.name?.normalize("NFC") === target.file.normalize("NFC"));

    if (!exactMatch && nfcMatch) {
      const actualIsNfd = nfcMatch.name === target.file.normalize("NFD") && nfcMatch.name !== target.file.normalize("NFC");
      if (actualIsNfd && !target.nfd) {
        return this.baseResult(target, "dead", "archive_missing_nfd_flag (file stored as NFD on archive.org)", 200);
      }
      if (!actualIsNfd && target.nfd) {
        return this.baseResult(target, "warning", "archive_unnecessary_nfd_flag", 200);
      }
    }

    if (!exactMatch) {
      const downloadUrl = `https://archive.org/download/${encodeURIComponent(target.ref)}/${encodeArchivePath(target.file, target.nfd)}`;
      const head = await fetchWithRetry(
        downloadUrl,
        { method: "HEAD", headers: { "user-agent": USER_AGENT } },
        "archive.org",
        this.limiter,
        this.timeoutMs,
      );
      if (!head.response) {
        return this.baseResult(target, "transient", `archive_head_error: ${head.errorMessage ?? "unknown"}`);
      }
      if (head.response.status === 200 || head.response.status === 206) {
        return this.baseResult(target, "ok", "archive_head_ok", head.response.status);
      }
      if (head.response.status === 404 || head.response.status === 410 || head.response.status === 403) {
        return this.baseResult(target, "dead", `archive_file_missing (http ${head.response.status})`, head.response.status);
      }
      return this.baseResult(target, "transient", `archive_head_http_${head.response.status}`, head.response.status);
    }

    const missingSubtitles: string[] = [];
    for (const [, captionSource] of target.captions) {
      if (captionSource.startsWith("@") || captionSource === "stvr" || /^https?:/.test(captionSource)) continue;
      const expectedCaption = target.nfd ? captionSource.normalize("NFD") : captionSource;
      const captionExists = files.some((entry) => entry.name === expectedCaption);
      if (!captionExists) missingSubtitles.push(captionSource);
    }

    if (missingSubtitles.length > 0) {
      return this.baseResult(target, "warning", `archive_caption_missing: ${missingSubtitles.join(", ")}`, 200);
    }

    const actualDuration = parseDurationString(exactMatch.length);
    if (actualDuration !== undefined && target.durationS > 0) {
      if (target.fromOffsetS !== undefined) {
        const sliceEnd = target.fromOffsetS + target.durationS;
        if (sliceEnd > actualDuration + 15) {
          return this.baseResult(
            target,
            "warning",
            `slice_exceeds_media (from=${target.fromOffsetS}s + dur=${target.durationS}s > archive=${Math.round(actualDuration)}s)`,
            200,
            Math.round(actualDuration - sliceEnd),
          );
        }
      } else {
        const delta = Math.round(actualDuration - target.durationS);
        if (Math.abs(delta) > 60 && Math.abs(delta) / target.durationS > 0.15) {
          return this.baseResult(
            target,
            "warning",
            `duration_drift (catalog=${target.durationS}s, archive=${Math.round(actualDuration)}s)`,
            200,
            delta,
          );
        }
      }
    }

    return this.baseResult(target, "ok", "archive_metadata_ok", 200);
  }
}

function loadState(statePath: string): ScannerState {
  if (!existsSync(statePath)) {
    return { version: 1, updatedAt: new Date().toISOString(), results: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as ScannerState;
    if (parsed && parsed.version === 1 && parsed.results) return parsed;
  } catch {
    // Corrupt state file starts fresh.
  }
  return { version: 1, updatedAt: new Date().toISOString(), results: {} };
}

function saveState(statePath: string, state: ScannerState): void {
  state.updatedAt = new Date().toISOString();
  mkdirSync(path.dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2));
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workerCount = Math.min(concurrency, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const currentIndex = cursor++;
      if (currentIndex >= items.length) return;
      await worker(items[currentIndex], currentIndex);
    }
  });
  await Promise.all(runners);
}

function formatMarkdownReport(params: {
  generatedAt: string;
  options: ScannerOptions;
  channelCount: number;
  totalItems: number;
  countsBySource: Record<SourceType, number>;
  crossChannelDuplicateCount: number;
  staticIssues: StaticIssue[];
  liveResults: LiveCheckResult[];
}): string {
  const { generatedAt, options, channelCount, totalItems, countsBySource, crossChannelDuplicateCount, staticIssues, liveResults } = params;
  const staticErrors = staticIssues.filter((issue) => issue.severity === "error");
  const staticWarnings = staticIssues.filter((issue) => issue.severity === "warning");
  const deadResults = liveResults.filter((result) => result.status === "dead");
  const warningResults = liveResults.filter((result) => result.status === "warning");
  const transientResults = liveResults.filter((result) => result.status === "transient");
  const okResults = liveResults.filter((result) => result.status === "ok");

  const lines: string[] = [
    "# Archíza Stream & Catalog Health Report",
    "",
    `Generated: \`${generatedAt}\`  `,
    `Mode: \`${options.mode}\` · Per-channel sample: \`${options.perChannel}\` · Timeout: \`${options.timeoutMs}ms\` · Rate limit: \`${options.rps} req/s per host\``,
    "",
    "## Executive Summary",
    "",
    "| Metric | Count |",
    "| --- | ---: |",
    `| Channels validated (static) | ${channelCount} |`,
    `| Total schedule items validated (static) | ${totalItems.toLocaleString("en-US")} |`,
    `| Source breakdown | Archive: ${countsBySource.archive} · STVR: ${countsBySource.stvr.toLocaleString("en-US")} · YouTube: ${countsBySource.yt} · LINDAT: ${countsBySource.lindat} |`,
    `| Static catalog errors | ${staticErrors.length} |`,
    `| Static catalog warnings | ${staticWarnings.length} |`,
    `| Cross-channel reused sources (info) | ${crossChannelDuplicateCount} |`,
    `| Live targets checked | ${liveResults.length} |`,
    `| Live healthy (\`ok\`) | ${okResults.length} |`,
    `| Live confirmed broken (\`dead\`) | ${deadResults.length} |`,
    `| Live metadata warnings (\`warning\`) | ${warningResults.length} |`,
    `| Live transient / timeouts (\`transient\`) | ${transientResults.length} |`,
    "",
  ];

  const bySource = new Map<string, { ok: number; dead: number; warning: number; transient: number }>();
  for (const result of liveResults) {
    const bucket = bySource.get(result.source) ?? { ok: 0, dead: 0, warning: 0, transient: 0 };
    bucket[result.status]++;
    bySource.set(result.source, bucket);
  }

  if (bySource.size > 0) {
    lines.push("## Live Probe Breakdown by Source", "", "| Source | Checked | OK | Dead | Warning | Transient |", "| --- | ---: | ---: | ---: | ---: | ---: |");
    for (const [source, counts] of bySource.entries()) {
      const checked = counts.ok + counts.dead + counts.warning + counts.transient;
      lines.push(`| \`${source}\` | ${checked} | ${counts.ok} | ${counts.dead} | ${counts.warning} | ${counts.transient} |`);
    }
    lines.push("");
  }

  lines.push("## Static Catalog Findings", "");
  if (staticIssues.length === 0) {
    lines.push("No static catalog issues found across `data/channels.json`, `data/series.json`, or `data/stvr-programmes.json`.", "");
  } else {
    const byCode = new Map<string, { severity: Severity; count: number; samples: StaticIssue[] }>();
    for (const issue of staticIssues) {
      const entry = byCode.get(issue.code) ?? { severity: issue.severity, count: 0, samples: [] };
      entry.count++;
      if (entry.samples.length < 5) entry.samples.push(issue);
      byCode.set(issue.code, entry);
    }
    lines.push("| Code | Severity | Count | Example |", "| --- | --- | ---: | --- |");
    for (const [code, entry] of byCode.entries()) {
      const sample = entry.samples[0];
      const prefix = sample.channelSlug ? `[${sample.channelSlug}] ` : "";
      lines.push(`| \`${code}\` | ${entry.severity} | ${entry.count} | ${prefix}${sample.detail.replaceAll("|", "\\|")} |`);
    }
    lines.push("");
  }

  lines.push("## Confirmed Dead Streams", "");
  if (deadResults.length === 0) {
    lines.push("No confirmed dead streams found in this scan.", "");
  } else {
    lines.push("| Source | Channel(s) | Ref / File | Title | HTTP | Reason |", "| --- | --- | --- | --- | ---: | --- |");
    for (const result of deadResults) {
      const refText = result.file ? `\`${result.ref}\` / \`${result.file}\`` : `\`${result.ref}\``;
      lines.push(
        `| \`${result.source}\` | ${result.channelSlugs.join(", ")} | ${refText.replaceAll("|", "\\|")} | ${result.title.replaceAll("|", "\\|")} | ${result.httpStatus ?? "—"} | \`${result.reason.replaceAll("|", "\\|")}\` |`,
      );
    }
    lines.push("");
  }

  if (warningResults.length > 0) {
    lines.push("## Live Metadata Warnings", "", "| Source | Channel(s) | Ref | Title | Reason |", "| --- | --- | --- | --- | --- |");
    for (const result of warningResults.slice(0, 50)) {
      lines.push(
        `| \`${result.source}\` | ${result.channelSlugs.join(", ")} | \`${result.ref}\` | ${result.title.replaceAll("|", "\\|")} | ${result.reason.replaceAll("|", "\\|")} |`,
      );
    }
    if (warningResults.length > 50) {
      lines.push("", `_(Showing 50 of ${warningResults.length} warnings; full list in JSON output.)_`);
    }
    lines.push("");
  }

  if (transientResults.length > 0) {
    lines.push("## Transient Errors / Timeouts", "", "| Source | Channel(s) | Ref | Reason |", "| --- | --- | --- | --- |");
    for (const result of transientResults.slice(0, 30)) {
      lines.push(`| \`${result.source}\` | ${result.channelSlugs.join(", ")} | \`${result.ref}\` | \`${result.reason.replaceAll("|", "\\|")}\` |`);
    }
    lines.push("");
  }

  lines.push("## Reproducing This Scan", "", "```bash", "bun scripts/check-streams.ts --mode sample --per-channel 8 --check-programmes --markdown docs/stream-health-report.md", "```", "");
  return lines.join("\n");
}

async function main(): Promise<void> {
  let options: ScannerOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    printUsage();
    process.exit(2);
  }

  const repoRoot = process.cwd();
  const channels = JSON.parse(readFileSync(path.join(repoRoot, "data/channels.json"), "utf8")) as RawChannel[];
  const series = JSON.parse(readFileSync(path.join(repoRoot, "data/series.json"), "utf8")) as Record<string, SeriesDescription>;
  const stvrProgrammes = JSON.parse(readFileSync(path.join(repoRoot, "data/stvr-programmes.json"), "utf8")) as Record<string, number[]>;

  const staticResult = validateCatalog(channels, series, stvrProgrammes, repoRoot);
  const staticErrors = staticResult.issues.filter((issue) => issue.severity === "error");
  const staticWarnings = staticResult.issues.filter((issue) => issue.severity === "warning");

  console.error(
    `[static] ${channels.length} channels, ${staticResult.items.length} items -> ${staticErrors.length} errors, ${staticWarnings.length} warnings`,
  );

  const liveResults: LiveCheckResult[] = [];
  if (options.mode !== "static") {
    const targets = buildLiveTargets(channels, staticResult.items, stvrProgrammes, options);
    const state = options.resume ? loadState(options.statePath) : { version: 1 as const, updatedAt: new Date().toISOString(), results: {} };

    const pendingTargets: CheckTarget[] = [];
    for (const target of targets) {
      const prior = state.results[target.key];
      if (options.resume && prior && prior.status !== "transient") {
        liveResults.push(prior);
      } else {
        pendingTargets.push(target);
      }
    }

    console.error(
      `[live] ${targets.length} targets (${liveResults.length} resumed, ${pendingTargets.length} to check, concurrency=${options.concurrency}, rps=${options.rps}/host, timeout=${options.timeoutMs}ms)`,
    );

    const checker = new LiveChecker(options.rps, options.timeoutMs);
    let completed = 0;

    const persist = (): void => {
      saveState(options.statePath, state);
    };

    const handleInterrupt = (): void => {
      console.error("\n[live] Interrupted — saving resumable checkpoint...");
      persist();
      process.exit(130);
    };
    process.once("SIGINT", handleInterrupt);

    await runPool(pendingTargets, options.concurrency, async (target) => {
      const result = await checker.check(target);
      state.results[target.key] = result;
      liveResults.push(result);
      completed++;
      if (completed % 25 === 0 || completed === pendingTargets.length) {
        persist();
        console.error(`[live] progress ${completed}/${pendingTargets.length}`);
      }
    });

    process.removeListener("SIGINT", handleInterrupt);
    persist();
  }

  liveResults.sort((left, right) => left.key.localeCompare(right.key));

  const deadResults = liveResults.filter((result) => result.status === "dead");
  const warningResults = liveResults.filter((result) => result.status === "warning");
  const transientResults = liveResults.filter((result) => result.status === "transient");
  const okResults = liveResults.filter((result) => result.status === "ok");

  const generatedAt = new Date().toISOString();
  const reportObject = {
    generatedAt,
    options: {
      mode: options.mode,
      perChannel: options.perChannel,
      allArchive: options.allArchive,
      allYoutube: options.allYoutube,
      allLindat: options.allLindat,
      checkProgrammes: options.checkProgrammes,
      sources: [...options.sources],
      timeoutMs: options.timeoutMs,
      concurrency: options.concurrency,
      rps: options.rps,
      seed: options.seed,
    },
    summary: {
      channels: channels.length,
      items: staticResult.items.length,
      countsBySource: staticResult.countsBySource,
      crossChannelDuplicateCount: staticResult.crossChannelDuplicateCount,
      staticErrors: staticErrors.length,
      staticWarnings: staticWarnings.length,
      liveChecked: liveResults.length,
      liveOk: okResults.length,
      liveDead: deadResults.length,
      liveWarnings: warningResults.length,
      liveTransient: transientResults.length,
    },
    staticIssues: staticResult.issues,
    liveDead: deadResults,
    liveWarnings: warningResults,
    liveTransient: transientResults,
  };

  if (options.jsonOut) {
    mkdirSync(path.dirname(options.jsonOut), { recursive: true });
    writeFileSync(options.jsonOut, JSON.stringify(reportObject, null, 2));
    console.error(`[report] Wrote JSON report to ${options.jsonOut}`);
  }

  if (options.markdownOut) {
    const markdown = formatMarkdownReport({
      generatedAt,
      options,
      channelCount: channels.length,
      totalItems: staticResult.items.length,
      countsBySource: staticResult.countsBySource,
      crossChannelDuplicateCount: staticResult.crossChannelDuplicateCount,
      staticIssues: staticResult.issues,
      liveResults,
    });
    mkdirSync(path.dirname(options.markdownOut), { recursive: true });
    writeFileSync(options.markdownOut, markdown);
    console.error(`[report] Wrote Markdown report to ${options.markdownOut}`);
  }

  console.log(JSON.stringify(reportObject.summary, null, 2));

  if (options.failOnError && (staticErrors.length > 0 || deadResults.length > 0)) {
    process.exit(1);
  }
}

await main();
