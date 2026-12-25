import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { APIContext } from "astro";
import { clearMemoryCache } from "../src/lib/cache";
import { allChannelItems, appendItems, getChannel, guide, knownRefs, lineup, listChannels, slotsFromItems } from "../src/lib/catalog";
import { credits } from "../src/lib/credits";
import { offsetAt } from "../src/lib/schedule";
import { catalogStats } from "../src/lib/stats";
import type { WireGuideRow, WireSlot } from "../src/lib/types";
import { hydrateGuideRows, hydrateSlots } from "../src/lib/wire";
import { GET as getChannelApi } from "../src/pages/api/channels/[slug]";
import { GET as getGuideApi } from "../src/pages/api/guide";
import { createTestDb, seedChannel, type TestD1 } from "./helpers/d1";
import { getTestCaches, setTestDb } from "./preload";

const EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);

let db: TestD1;

function callApi(
  handler: (context: APIContext) => Response | Promise<Response>,
  urlString: string,
  options: { params?: Record<string, string>; headers?: Record<string, string> } = {},
): Promise<Response> {
  const url = new URL(urlString);
  const request = new Request(url.href, { headers: options.headers });
  const context = { request, url, params: options.params ?? {} } as unknown as APIContext;
  return Promise.resolve(handler(context));
}

function seedFixture(database: TestD1): void {
  // Channel 1: short archive channel (total 3600s = 1h) — exercises multi-wraparound on 4h/12h windows
  seedChannel(database, {
    id: 1,
    slug: "kino",
    name: "KINO NA KORZE",
    en: "Slovak Cinema",
    tag: "Slovenské filmy",
    source: "archive",
    epochMs: EPOCH_MS,
    startS: 0,
    items: [
      { durationS: 1200, ref: "film-a", file: "film-a.mp4", title: "Obchod na korze", year: 1965, meta: { sk: "Klasický film", en: "Classic film", geo: undefined } },
      { durationS: 1200, ref: "film-b", file: "film-b.mp4", title: "Slnko v sieti", year: 1962, meta: { cc: [["en", "sun.srt"]], ccNote: "OpenSubtitles" } },
      { durationS: 1200, ref: "film-c", file: "film-c.mp4", title: "Obrazy starého sveta", year: 1972 },
    ],
  });

  // Channel 2: local_clock = 1 channel (Markíza 24 style, 24h loop = 86400s)
  seedChannel(database, {
    id: 2,
    slug: "markiza24",
    name: "MARKÍZA 24",
    en: "Markiza 24",
    tag: "Celý deň",
    source: "archive",
    localClock: true,
    epochMs: EPOCH_MS,
    startS: 0,
    items: Array.from({ length: 24 }, (_, hour) => ({
      durationS: 3600,
      ref: `m24-h${hour}`,
      file: `h${hour}.mp4`,
      title: `Hodina ${hour}`,
      year: 1998,
      meta: { sk: "Archívne vysielanie", en: "Archive broadcast" },
    })),
  });

  // Channel 3: STVR channel with geo-locked SK item in the middle
  seedChannel(database, {
    id: 3,
    slug: "stvr-duel",
    name: "DUEL",
    en: "Duel",
    tag: "Kvíz",
    source: "stvr",
    epochMs: EPOCH_MS,
    startS: 0,
    worldStartS: 0,
    items: [
      { durationS: 1800, ref: "1001", title: "Duel #1", year: 2025 },
      { durationS: 1800, ref: "1002", title: "Duel #2 (SK only)", year: 2025, meta: { geo: "sk" } },
      { durationS: 1800, ref: "1003", title: "Duel #3", year: 2025 },
      { durationS: 1800, ref: "1004", title: "Duel #4", year: 2025 },
      { durationS: 1800, ref: "1005", title: "Duel #5", year: 2025 },
    ],
  });
}

beforeEach(() => {
  db = createTestDb();
  setTestDb(db);
  clearMemoryCache();
  getTestCaches().clearAll();
  seedFixture(db);
});

afterEach(() => {
  setTestDb(null);
  clearMemoryCache();
  db.close();
});

describe("catalog D1 queries and loop wraparound", () => {
  test("listChannels and getChannel map rows cleanly and cache repeated lookups", async () => {
    db.resetQueryCount();
    const channels = await listChannels();
    expect(channels).toHaveLength(3);
    expect(channels.map((channel) => channel.slug)).toEqual(["kino", "markiza24", "stvr-duel"]);
    expect(channels[1].localClock).toBe(true);
    expect(db.queryCount).toBe(1);

    const duel = await getChannel("stvr-duel");
    expect(duel?.totalS).toBe(9000);
    expect(duel?.worldTotalS).toBe(7200);
    expect(await getChannel("nonexistent")).toBeNull();
    // Served from L1 cache with zero additional D1 queries
    expect(db.queryCount).toBe(1);
  });

  test("lineup wraps across loop boundary and fills multi-wrap windows contiguously", async () => {
    const kino = (await getChannel("kino"))!;
    // Offset = 3000s (halfway through film-c, 600s left before wrap to film-a)
    const now = EPOCH_MS + 3000 * 1000;
    const slots = await lineup(kino, now, 0, 3, false);

    expect(slots[0].item.ref).toBe("film-c");
    expect(slots[0].startMs).toBe(EPOCH_MS + 2400 * 1000);
    expect(slots[0].endMs).toBe(EPOCH_MS + 3600 * 1000);
    expect(slots[1].item.ref).toBe("film-a");
    expect(slots[1].startMs).toBe(slots[0].endMs);
    expect(slots[2].item.ref).toBe("film-b");
    expect(slots[2].startMs).toBe(slots[1].endMs);

    // 3h window on a 1h loop must span full 3 hours contiguously
    const lastSlot = slots[slots.length - 1];
    expect(lastSlot.endMs).toBeGreaterThanOrEqual(now + 3 * 3600 * 1000);
    for (let index = 1; index < slots.length; index++) {
      expect(slots[index].startMs).toBe(slots[index - 1].endMs);
    }
  });

  test("world timeline skips geo-locked SK episodes and uses partial world index", async () => {
    const duel = (await getChannel("stvr-duel"))!;
    const now = EPOCH_MS + 100 * 1000;

    const skSlots = await lineup(duel, now, 0, 2, false);
    const worldSlots = await lineup(duel, now, 0, 2, true);

    expect(skSlots.map((slot) => slot.item.ref)).toContain("1002");
    expect(worldSlots.map((slot) => slot.item.ref)).not.toContain("1002");
    expect(worldSlots.slice(0, 3).map((slot) => slot.item.ref)).toEqual(["1001", "1003", "1004"]);
  });

  test("appendItems appends episodes without shifting currently playing offset and invalidates channel cache", async () => {
    const now = EPOCH_MS + 2100 * 1000;
    const before = (await getChannel("stvr-duel"))!;
    const beforeSkOffset = offsetAt(before, now);
    const beforeWorldOffset = offsetAt({ ...before, startS: before.worldStartS, totalS: before.worldTotalS }, now);

    await appendItems(
      before.id,
      [
        { durationS: 1800, source: "stvr", ref: "1006", file: "", title: "Duel #6", year: 2026, meta: {} },
        { durationS: 1800, source: "stvr", ref: "1007", file: "", title: "Duel #7 (SK)", year: 2026, meta: { geo: "sk" } },
      ],
      now,
    );

    const after = (await getChannel("stvr-duel"))!;
    expect(after.totalS).toBe(before.totalS + 3600);
    expect(after.worldTotalS).toBe(before.worldTotalS + 1800);
    expect(offsetAt(after, now)).toBeCloseTo(beforeSkOffset, 4);
    expect(offsetAt({ ...after, startS: after.worldStartS, totalS: after.worldTotalS }, now)).toBeCloseTo(beforeWorldOffset, 4);

    const refs = await knownRefs("stvr", ["1001", "1006", "9999"]);
    expect(refs.has("1001")).toBe(true);
    expect(refs.has("1006")).toBe(true);
    expect(refs.has("9999")).toBe(false);
  });

  test("guide computes deterministic lineups in a single SQL query after channels load", async () => {
    await listChannels();
    db.resetQueryCount();

    const now = Date.UTC(2026, 0, 1, 23, 30, 0);
    const utcRows = await guide(now, 0, 2, false);
    expect(db.queryCount).toBe(1);

    const cetRows = await guide(now, -60, 2, false);
    expect(db.queryCount).toBe(2);

    expect(utcRows[0].slots[0].item.ref).toBe(cetRows[0].slots[0].item.ref);
    expect(utcRows[0].slots[0].startMs).toBe(cetRows[0].slots[0].startMs);

    // Local-clock channel markiza24 shifts across midnight: 23:30 UTC -> Hodina 23, CET -> Hodina 0
    expect(utcRows[1].slots[0].item.title).toBe("Hodina 23");
    expect(cetRows[1].slots[0].item.title).toBe("Hodina 0");

    // In-memory local-clock slicing matches SQL lineup bit-for-bit across timezones & midnight wraparound
    const markiza = (await getChannel("markiza24"))!;
    const allMarkiza = await allChannelItems(markiza, false);
    for (const tzOffset of [0, -60, 300, -540]) {
      const sqlSlots = await lineup(markiza, now, tzOffset, 4, false);
      const memSlots = slotsFromItems(markiza, allMarkiza, now, tzOffset, 4, false);
      expect(memSlots).toEqual(sqlSlots);
    }
  });

  test("catalogStats and credits aggregate seeded catalog cleanly", async () => {
    const stats = await catalogStats();
    expect(stats.channels).toBe(3);
    expect(stats.items).toBe(32);
    expect(stats.sources.archive.items).toBe(27);
    expect(stats.sources.stvr.items).toBe(5);

    const creditData = await credits();
    expect(creditData.archive.length).toBeGreaterThan(0);
    expect(creditData.stvr).toHaveLength(1);
    expect(creditData.stvr[0].episodes).toBe(5);
    expect(creditData.fanSubtitles).toHaveLength(1);
  });
});

describe("API routes /api/guide and /api/channels/:slug", () => {
  test("GET /api/guide returns compact wire JSON, hydrates cleanly, and splits cache by localClock", async () => {
    db.resetQueryCount();
    const first = await callApi(getGuideApi, "https://archiza.tv/api/guide?tz=-60&hours=4");
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toContain("application/json");
    expect(first.headers.get("cache-control")).toBe("private, no-cache");
    expect(first.headers.get("server-timing")).toMatch(/^worker;dur=\d+\.\d{2}$/);

    // Cold guide: 1 query for channels + 1 for global channels + 1 for local_clock channel = 3 queries total
    expect(db.queryCount).toBe(3);

    const body = (await first.json()) as { now: number; rows: WireGuideRow[] };
    expect(typeof body.now).toBe("number");
    expect(body.rows).toHaveLength(3);
    expect(body.rows.map((row) => row.channel.slug)).toEqual(["kino", "markiza24", "stvr-duel"]);

    // Verify server-only channel fields are stripped on wire
    const wireChannel = body.rows[0].channel as unknown as Record<string, unknown>;
    expect(wireChannel.epochMs).toBeUndefined();
    expect(wireChannel.startS).toBeUndefined();
    expect(wireChannel.totalS).toBeUndefined();
    expect(wireChannel.worldStartS).toBeUndefined();

    // Live slot carries playable ref/pos; future guide slots stay slim without ref/file/sk/en
    const markizaWireSlots = body.rows[1].slots;
    expect(markizaWireSlots[0].item.ref).toBeDefined();
    expect(markizaWireSlots[0].item.pos).toBeDefined();
    expect(markizaWireSlots[3].item.ref).toBeUndefined();
    expect(markizaWireSlots[3].item.file).toBeUndefined();
    expect(markizaWireSlots[3].item.meta).toBeUndefined();

    // Hydrated rows reconstruct endMs and defaults accurately
    const hydrated = hydrateGuideRows(body.rows);
    for (const row of hydrated) {
      expect(row.slots.length).toBeGreaterThan(0);
      for (const slot of row.slots) {
        expect(slot.endMs).toBe(slot.startMs + slot.item.durationS * 1000);
      }
    }

    // Warm repeat hit: 0 D1 queries!
    const second = await callApi(getGuideApi, "https://archiza.tv/api/guide?tz=-60&hours=4");
    expect(second.status).toBe(200);
    expect(db.queryCount).toBe(3);

    // Different timezone: reuses BOTH cached global channels AND cached local-clock channel items -> 0 D1 queries!
    const differentTz = await callApi(getGuideApi, "https://archiza.tv/api/guide?tz=300&hours=4");
    expect(differentTz.status).toBe(200);
    expect(db.queryCount).toBe(3);

    const utcGuide = (await differentTz.json()) as { now: number; rows: WireGuideRow[] };
    expect(utcGuide.rows[1].slots[0].item.title).not.toBe(body.rows[1].slots[0].item.title);
  });

  test("GET /api/guide respects krajina=US world timeline", async () => {
    const response = await callApi(getGuideApi, "https://archiza.tv/api/guide?tz=0&hours=4&krajina=US");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { now: number; rows: WireGuideRow[] };
    const duelRow = body.rows.find((row) => row.channel.slug === "stvr-duel")!;
    expect(duelRow.slots.map((slot) => slot.item.title)).not.toContain("Duel #2 (SK only)");
  });

  test("GET /api/channels/:slug returns playable wire slots, caches across tz for global channels, and 404s unknown slugs", async () => {
    db.resetQueryCount();
    const okResponse = await callApi(getChannelApi, "https://archiza.tv/api/channels/kino?tz=-60&hours=2", {
      params: { slug: "kino" },
    });
    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("cache-control")).toBe("private, no-cache");

    const body = (await okResponse.json()) as { now: number; slots: WireSlot[] };
    expect(typeof body.now).toBe("number");
    expect(body.slots.length).toBeGreaterThan(0);

    // Every channel slot carries playable ref and hydrates endMs
    const hydrated = hydrateSlots(body.slots);
    for (const slot of hydrated) {
      expect(slot.item.ref.length).toBeGreaterThan(0);
      expect(slot.endMs).toBe(slot.startMs + slot.item.durationS * 1000);
    }

    const queriesAfterFirst = db.queryCount;
    // Different tz on non-localClock channel hits cache with 0 D1 queries!
    const otherTz = await callApi(getChannelApi, "https://archiza.tv/api/channels/kino?tz=300&hours=2", {
      params: { slug: "kino" },
    });
    expect(otherTz.status).toBe(200);
    expect(db.queryCount).toBe(queriesAfterFirst);

    const missingResponse = await callApi(getChannelApi, "https://archiza.tv/api/channels/does-not-exist", {
      params: { slug: "does-not-exist" },
    });
    expect(missingResponse.status).toBe(404);
  });
});
