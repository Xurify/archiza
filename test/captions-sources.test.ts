import { afterEach, describe, expect, test } from "bun:test";
import { cueAt, cueLines, fetchCues, parseCues } from "../src/lib/captions";
import { captionTitle, captionUrl, fileUrl, sourcePageUrl, subtitlesLabel } from "../src/lib/sources";
import type { Item } from "../src/lib/types";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("captions parser and decoder", () => {
  test("parses SRT and WebVTT with BOM, CRLF, and cue settings", () => {
    const srt = "\uFEFF1\r\n00:00:01,500 --> 00:00:04,000\r\nPrvý riadok\r\nDruhý riadok\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,250\r\nDruhý titulok";
    const cues = parseCues(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ start: 1.5, end: 4, text: "Prvý riadok\nDruhý riadok" });
    expect(cues[1]).toEqual({ start: 60, end: 62.25, text: "Druhý titulok" });

    const vtt = "WEBVTT - Slovak\n\n00:02.000 --> 00:05.500 align:center\n<i>Ahoj</i>\n{\\an8}Svet";
    const vttCues = parseCues(vtt);
    expect(vttCues).toHaveLength(1);
    expect(vttCues[0].start).toBe(2);
    expect(vttCues[0].end).toBe(5.5);
    expect(cueLines(vttCues[0].text)).toEqual(["Ahoj", "Svet"]);
  });

  test("cueAt finds active cue and handles boundaries", () => {
    const cues = [
      { start: 1, end: 3, text: "A" },
      { start: 5, end: 8, text: "B" },
    ];
    expect(cueAt(cues, 0.5)).toBeUndefined();
    expect(cueAt(cues, 1)?.text).toBe("A");
    expect(cueAt(cues, 2.99)?.text).toBe("A");
    expect(cueAt(cues, 3)).toBeUndefined();
    expect(cueAt(cues, 6)?.text).toBe("B");
  });

  test("fetchCues falls back to windows-1250 for legacy Slovak subtitles", async () => {
    // "00:00:01,000 --> 00:00:02,000\nČo je nové?" in Windows-1250 (Č = 0xC8, é = 0xE9)
    const header = Buffer.from("1\n00:00:01,000 --> 00:00:02,000\n", "ascii");
    const win1250Text = Buffer.from([0xc8, 0x6f, 0x20, 0x6a, 0x65, 0x20, 0x6e, 0x6f, 0x76, 0xe9, 0x3f]);
    const combined = Buffer.concat([header, win1250Text]);

    globalThis.fetch = (async () => new Response(combined, { status: 200 })) as unknown as typeof fetch;

    const cues = await fetchCues("https://archiza.tv/subs/legacy.srt");
    expect(cues).toHaveLength(1);
    expect(cues[0].text).toBe("Čo je nové?");
  });
});

describe("sources URL and caption helpers", () => {
  const baseItem: Item = {
    pos: 0,
    startS: 0,
    durationS: 600,
    source: "archive",
    ref: "slovak-film",
    file: "Večerníček/Časť 1.mp4",
    title: "Test",
    year: 1975,
    meta: { cc: [["sk", "/subs/boxer.srt"], ["en", "subs/en.srt"]], ccNote: "fan" },
  };

  test("encodes Internet Archive URLs and applies NFD normalization when flagged", () => {
    const nfcUrl = fileUrl(baseItem);
    const nfdUrl = fileUrl({ ...baseItem, meta: { nfd: true } });

    expect(nfcUrl).toContain("https://archive.org/download/slovak-film/");
    expect(nfcUrl).not.toBe(nfdUrl);
    expect(decodeURIComponent(nfdUrl)).toContain("Večerníček".normalize("NFD"));
  });

  test("builds source page and LINDAT/YouTube/STVR URLs", () => {
    expect(fileUrl({ ...baseItem, source: "lindat", file: "uuid-123" })).toBe(
      "https://lindat.mff.cuni.cz/repository/server/api/core/bitstreams/uuid-123/content",
    );
    expect(sourcePageUrl({ ...baseItem, source: "stvr", ref: "555" })).toBe("https://www.stvr.sk/televizia/archiv/1/555");
    expect(sourcePageUrl({ ...baseItem, source: "yt", ref: "dQw4w9WgXcQ" })).toBe(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    expect(sourcePageUrl({ ...baseItem, source: "lindat", ref: "handle-9" })).toBe(
      "https://hdl.handle.net/20.500.12801/handle-9",
    );
  });

  test("resolves local, STVR, and archive caption URLs and labels", () => {
    expect(captionUrl(baseItem, "/subs/boxer.srt")).toBe("/subs/boxer.srt");
    expect(captionUrl(baseItem, "subs/en.srt")).toBe("https://archive.org/cors/slovak-film/subs/en.srt");
    expect(
      captionUrl(baseItem, "stvr", {
        subtitles: { tracks: [{ lang: "sk", src: "https://www.stvr.sk/subs/1.vtt" }] },
      }),
    ).toBe("https://www.stvr.sk/subs/1.vtt");
    expect(subtitlesLabel(["sk", "en"])).toBe("Slovenské a anglické titulky");
    expect(captionTitle(baseItem)).toBe("Titulky: slovenské, anglické · fan");
  });
});
