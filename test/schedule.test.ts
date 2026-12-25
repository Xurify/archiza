import { describe, expect, test } from "bun:test";
import { numberParam } from "../src/lib/params";
import { outsideSlovakia, viewerCountry } from "../src/lib/region";
import { offsetAt, slotAt, toSlots } from "../src/lib/schedule";
import type { Channel, Item } from "../src/lib/types";
import { bratislavaDayStart, bratislavaOffset, visitorOffset, zoneOffset } from "../src/lib/zone";

const EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);

function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 1,
    slug: "kino",
    name: "KINO NA KORZE",
    en: "Slovak Cinema",
    tag: "Filmy",
    source: "archive",
    localClock: false,
    epochMs: EPOCH_MS,
    startS: 0,
    totalS: 3600,
    worldStartS: 0,
    worldTotalS: 3600,
    ...overrides,
  };
}

function makeItem(pos: number, startS: number, durationS: number, title = `Item ${pos}`): Item {
  return {
    pos,
    startS,
    durationS,
    source: "archive",
    ref: `ref-${pos}`,
    file: `file-${pos}.mp4`,
    title,
    year: 1980,
    meta: {},
  };
}

describe("offsetAt deterministic clock-sync schedule math", () => {
  test("computes exact offset = (start_s + (now - epoch_ms) / 1000) mod total_s", () => {
    const channel = makeChannel({ startS: 120, totalS: 1000 });
    expect(offsetAt(channel, EPOCH_MS)).toBe(120);
    expect(offsetAt(channel, EPOCH_MS + 50_000)).toBe(170);
    expect(offsetAt(channel, EPOCH_MS + 50_500)).toBeCloseTo(170.5, 6);
  });

  test("wraps cleanly across single and multiple loop boundaries", () => {
    const channel = makeChannel({ startS: 950, totalS: 1000 });
    expect(offsetAt(channel, EPOCH_MS + 49_000)).toBe(999);
    expect(offsetAt(channel, EPOCH_MS + 50_000)).toBe(0);
    expect(offsetAt(channel, EPOCH_MS + 51_000)).toBe(1);
    // Multi-year elapsed time (10,000 full loops + 234.5s)
    expect(offsetAt(channel, EPOCH_MS + (10_000 * 1000 + 234.5) * 1000)).toBeCloseTo(184.5, 6);
  });

  test("handles timestamps earlier than epoch_ms with non-negative modulo", () => {
    const channel = makeChannel({ startS: 10, totalS: 1000 });
    expect(offsetAt(channel, EPOCH_MS - 10_000)).toBe(0);
    expect(offsetAt(channel, EPOCH_MS - 11_000)).toBe(999);
    expect(offsetAt(channel, EPOCH_MS - 2_015_000)).toBe(995);
  });

  test("ignores tzOffsetMin when localClock is false", () => {
    const channel = makeChannel({ localClock: false, startS: 200, totalS: 3600 });
    const now = EPOCH_MS + 500_000;
    expect(offsetAt(channel, now, 0)).toBe(offsetAt(channel, now, -60));
    expect(offsetAt(channel, now, -120)).toBe(offsetAt(channel, now, 480));
  });

  test("shifts localClock channel by viewer timezone and wraps across midnight", () => {
    // 24-hour local-clock channel (86,400s), starting at 00:00:00
    const markiza = makeChannel({
      slug: "markiza24",
      localClock: true,
      startS: 0,
      totalS: 86_400,
    });

    // 23:30:00 UTC
    const utc2330 = Date.UTC(2026, 0, 1, 23, 30, 0);
    expect(offsetAt(markiza, utc2330, 0)).toBe(23 * 3600 + 30 * 60);

    // In Bratislava (CET = UTC+1 -> getTimezoneOffset() = -60), 23:30 UTC is 00:30 next day!
    expect(offsetAt(markiza, utc2330, -60)).toBe(30 * 60);

    // Exact midnight in Bratislava: 23:00:00 UTC -> 00:00:00 local -> offset 0
    const utc2300 = Date.UTC(2026, 0, 1, 23, 0, 0);
    expect(offsetAt(markiza, utc2300, -60)).toBe(0);

    // One second before local midnight in Bratislava: 22:59:59 UTC -> 86399s
    expect(offsetAt(markiza, utc2300 - 1000, -60)).toBe(86_399);

    // In New York (EST = UTC-5 -> getTimezoneOffset() = +300), 01:00 UTC is 20:00 previous day
    const utc0100 = Date.UTC(2026, 0, 2, 1, 0, 0);
    expect(offsetAt(markiza, utc0100, 300)).toBe(20 * 3600);
  });

  test("48-hour localClock loop preserves 24h day rhythm across midnight", () => {
    const markiza48 = makeChannel({
      slug: "markiza24",
      localClock: true,
      startS: 0,
      totalS: 172_800,
    });
    // Day 2 23:59:59 local in CET (22:59:59 UTC) -> 172,799s
    const endOfDay2Utc = Date.UTC(2026, 0, 2, 22, 59, 59);
    expect(offsetAt(markiza48, endOfDay2Utc, -60)).toBe(172_799);
    // One second later -> wraps to 0
    expect(offsetAt(markiza48, endOfDay2Utc + 1000, -60)).toBe(0);
  });
});

describe("toSlots and slotAt", () => {
  test("aligns current item startMs to exact elapsed offset and chains following items contiguously", () => {
    const first = makeItem(0, 0, 600);
    const second = makeItem(1, 600, 1200);
    const wrapped = makeItem(0, 0, 600);

    const now = Date.UTC(2026, 5, 1, 12, 5, 0);
    const offset = 150; // 150s into first item (starts at 0s)
    const slots = toSlots(first, [second, wrapped], offset, now);

    expect(slots).toHaveLength(3);
    expect(slots[0].startMs).toBe(now - 150_000);
    expect(slots[0].endMs).toBe(now + 450_000);
    expect(slots[1].startMs).toBe(slots[0].endMs);
    expect(slots[1].endMs).toBe(slots[1].startMs + 1_200_000);
    expect(slots[2].startMs).toBe(slots[1].endMs);
    expect(slots[2].endMs).toBe(slots[2].startMs + 600_000);
  });

  test("slotAt uses half-open [startMs, endMs) boundaries", () => {
    const first = makeItem(0, 0, 300);
    const second = makeItem(1, 300, 300);
    const now = Date.UTC(2026, 5, 1, 10, 0, 0);
    const slots = toSlots(first, [second], 0, now);

    expect(slotAt(slots, now - 1)).toBeUndefined();
    expect(slotAt(slots, now)?.item.pos).toBe(0);
    expect(slotAt(slots, now + 299_999)?.item.pos).toBe(0);
    expect(slotAt(slots, now + 300_000)?.item.pos).toBe(1);
    expect(slotAt(slots, now + 600_000)).toBeUndefined();
  });
});

describe("timezone, params, and region helpers", () => {
  test("computes Bratislava CET (-60) and CEST (-120) offsets and midnight boundaries", () => {
    const winterMs = Date.UTC(2026, 0, 15, 12, 0, 0);
    const summerMs = Date.UTC(2026, 6, 15, 12, 0, 0);

    expect(bratislavaOffset(winterMs)).toBe(-60);
    expect(bratislavaOffset(summerMs)).toBe(-120);
    expect(zoneOffset(winterMs, "UTC")).toBe(0);
    expect(zoneOffset(winterMs, "America/New_York")).toBe(300);

    // Winter midnight in Bratislava is 23:00 UTC the previous day
    expect(bratislavaDayStart(winterMs, 0)).toBe(Date.UTC(2026, 0, 14, 23, 0, 0));
    // Summer midnight in Bratislava is 22:00 UTC the previous day
    expect(bratislavaDayStart(summerMs, 0)).toBe(Date.UTC(2026, 6, 14, 22, 0, 0));
    expect(bratislavaDayStart(winterMs, 1) - bratislavaDayStart(winterMs, 0)).toBe(86_400_000);
  });

  test("visitorOffset uses cf.timezone and falls back to Bratislava on missing or invalid zone", () => {
    const winterMs = Date.UTC(2026, 0, 15, 12, 0, 0);
    const nyRequest = Object.assign(new Request("https://archiza.tv/"), {
      cf: { timezone: "America/New_York" },
    });
    const invalidRequest = Object.assign(new Request("https://archiza.tv/"), {
      cf: { timezone: "Mars/Olympus" },
    });
    const plainRequest = new Request("https://archiza.tv/");

    expect(visitorOffset(nyRequest, winterMs)).toBe(300);
    expect(visitorOffset(invalidRequest, winterMs)).toBe(-60);
    expect(visitorOffset(plainRequest, winterMs)).toBe(-60);
  });

  test("numberParam clamps valid numbers and falls back on missing or NaN", () => {
    const url = new URL("https://archiza.tv/api/guide?hours=99&tz=-9999&bad=abc");
    expect(numberParam(url, "hours", 4, 1, 6)).toBe(6);
    expect(numberParam(url, "tz", 0, -840, 840)).toBe(-840);
    expect(numberParam(url, "bad", 4, 1, 6)).toBe(4);
    expect(numberParam(url, "missing", 12, 1, 24)).toBe(12);
  });

  test("viewerCountry and outsideSlovakia handle query override, headers, and Cloudflare special codes", () => {
    const makeRequest = (headerCountry?: string): Request =>
      new Request("https://archiza.tv/api/guide", {
        headers: headerCountry ? { "cf-ipcountry": headerCountry } : {},
      });

    expect(viewerCountry(makeRequest(), new URL("https://archiza.tv/"))).toBe("SK");
    expect(viewerCountry(makeRequest("XX"), new URL("https://archiza.tv/"))).toBe("SK");
    expect(viewerCountry(makeRequest("T1"), new URL("https://archiza.tv/"))).toBe("SK");
    expect(viewerCountry(makeRequest("CZ"), new URL("https://archiza.tv/"))).toBe("CZ");
    expect(outsideSlovakia(makeRequest("CZ"), new URL("https://archiza.tv/"))).toBe(true);
    expect(outsideSlovakia(makeRequest("SK"), new URL("https://archiza.tv/"))).toBe(false);

    // krajina override takes precedence when valid 2-letter code, ignored when invalid
    expect(viewerCountry(makeRequest("SK"), new URL("https://archiza.tv/?krajina=us"))).toBe("US");
    expect(viewerCountry(makeRequest("US"), new URL("https://archiza.tv/?krajina=sk"))).toBe("SK");
    expect(viewerCountry(makeRequest("DE"), new URL("https://archiza.tv/?krajina=invalid"))).toBe("DE");
  });
});
