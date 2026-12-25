import { afterEach, describe, expect, test } from "bun:test";
import type { APIContext } from "astro";
import { GET as getStvr } from "../src/pages/stvr";
import { GET as getStvrHls } from "../src/pages/stvr/hls";

const originalFetch = globalThis.fetch;

function callRoute(handler: (context: APIContext) => Response | Promise<Response>, urlString: string): Promise<Response> {
  const url = new URL(urlString);
  const request = new Request(url.href);
  const context = { request, url, params: {} } as unknown as APIContext;
  return Promise.resolve(handler(context));
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("GET /stvr clip relay", () => {
  test("rejects missing, non-numeric, and overlong ids with 400", async () => {
    for (const invalidUrl of [
      "https://archiza.tv/stvr",
      "https://archiza.tv/stvr?id=",
      "https://archiza.tv/stvr?id=abc",
      "https://archiza.tv/stvr?id=1234567890",
      "https://archiza.tv/stvr?id=123;drop",
      "https://archiza.tv/stvr?id=-5",
    ]) {
      const response = await callRoute(getStvr, invalidUrl);
      expect(response.status).toBe(400);
    }
  });

  test("returns 502 with CORS header when upstream fails, throws, or omits clip", async () => {
    globalThis.fetch = (async () => new Response("upstream error", { status: 500 })) as unknown as typeof fetch;
    const serverError = await callRoute(getStvr, "https://archiza.tv/stvr?id=12345");
    expect(serverError.status).toBe(502);
    expect(serverError.headers.get("access-control-allow-origin")).toBe("*");

    globalThis.fetch = (async () => Response.json({})) as unknown as typeof fetch;
    const missingClip = await callRoute(getStvr, "https://archiza.tv/stvr?id=12345");
    expect(missingClip.status).toBe(502);
    expect(missingClip.headers.get("access-control-allow-origin")).toBe("*");

    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const networkFail = await callRoute(getStvr, "https://archiza.tv/stvr?id=12345");
    expect(networkFail.status).toBe(502);
    expect(networkFail.headers.get("access-control-allow-origin")).toBe("*");
  });

  test("relays clip JSON with CORS and cache headers without rewriting sources by default", async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return Response.json({
        clip: {
          length: "00:42:10",
          sources: [{ src: "https://cdn.stv.livebox.sk/stream/master.m3u8", type: "application/x-mpegURL" }],
        },
      });
    }) as unknown as typeof fetch;

    const response = await callRoute(getStvr, "https://archiza.tv/stvr?id=987654");
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toContain("max-age=1200");
    expect(requestedUrls[0]).toBe("https://www.stvr.sk/json/archive5f.json?id=987654");

    const body = (await response.json()) as { clip: { sources: { src: string }[] } };
    expect(body.clip.sources[0].src).toBe("https://cdn.stv.livebox.sk/stream/master.m3u8");
  });

  test("rewrites all clip source URLs through /stvr/hls when ?proxy is present", async () => {
    globalThis.fetch = (async () =>
      Response.json({
        clip: {
          sources: [
            { src: "https://cdn.stv.livebox.sk/a/master.m3u8?token=abc&v=1", type: "application/x-mpegURL" },
            { src: "https://stv.livebox.sk/b/fallback.m3u8", type: "application/vnd.apple.mpegurl" },
          ],
        },
      })) as unknown as typeof fetch;

    const response = await callRoute(getStvr, "https://archiza.tv/stvr?id=42&proxy");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { clip: { sources: { src: string }[] } };
    expect(body.clip.sources[0].src).toBe(
      "https://archiza.tv/stvr/hls?u=https%3A%2F%2Fcdn.stv.livebox.sk%2Fa%2Fmaster.m3u8%3Ftoken%3Dabc%26v%3D1",
    );
    expect(body.clip.sources[1].src).toBe(
      "https://archiza.tv/stvr/hls?u=https%3A%2F%2Fstv.livebox.sk%2Fb%2Ffallback.m3u8",
    );
  });
});

describe("GET /stvr/hls CORS proxy and playlist rewriter", () => {
  test("blocks missing, malformed, non-HTTPS, and disallowed hosts with 403 and CORS", async () => {
    const disallowedTargets = [
      "",
      "not-a-url",
      "http://cdn.stv.livebox.sk/master.m3u8",
      "file:///etc/passwd",
      "https://evil.example/master.m3u8",
      "https://stv.livebox.sk.evil.example/master.m3u8",
      "https://fakestv.livebox.sk/master.m3u8",
      "https://127.0.0.1/master.m3u8",
    ];

    for (const target of disallowedTargets) {
      const response = await callRoute(getStvrHls, `https://archiza.tv/stvr/hls?u=${encodeURIComponent(target)}`);
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
    }
  });

  test("rewrites relative URLs, absolute URLs, and URI attributes inside m3u8 playlists", async () => {
    const upstreamCalls: Array<{ url: string; referer: string | null }> = [];
    const samplePlaylist = [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      '#EXT-X-KEY:METHOD=AES-128,URI="keys/enc.key?id=1"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="SK",URI="../subs/sk.m3u8"',
      "#EXTINF:6.0,",
      "chunk_001.ts?tok=xyz",
      "",
      "#EXTINF:6.0,",
      "https://cdn2.stv.livebox.sk/abs/chunk_002.ts",
    ].join("\n");

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      upstreamCalls.push({ url: String(input), referer: headers.get("referer") });
      return new Response(samplePlaylist, {
        status: 200,
        headers: { "content-type": "application/vnd.apple.mpegurl" },
      });
    }) as unknown as typeof fetch;

    const target = "https://cdn1.stv.livebox.sk/vod/ep1/index.m3u8";
    const response = await callRoute(getStvrHls, `https://archiza.tv/stvr/hls?u=${encodeURIComponent(target)}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    expect(response.headers.get("cache-control")).toContain("max-age=30");
    expect(upstreamCalls).toHaveLength(1);
    expect(upstreamCalls[0].referer).toBe("https://www.stvr.sk/");

    const rewritten = (await response.text()).split("\n");
    expect(rewritten[0]).toBe("#EXTM3U");
    expect(rewritten[2]).toBe(
      '#EXT-X-KEY:METHOD=AES-128,URI="https://archiza.tv/stvr/hls?u=https%3A%2F%2Fcdn1.stv.livebox.sk%2Fvod%2Fep1%2Fkeys%2Fenc.key%3Fid%3D1"',
    );
    expect(rewritten[3]).toBe(
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="SK",URI="https://archiza.tv/stvr/hls?u=https%3A%2F%2Fcdn1.stv.livebox.sk%2Fvod%2Fsubs%2Fsk.m3u8"',
    );
    expect(rewritten[5]).toBe(
      "https://archiza.tv/stvr/hls?u=https%3A%2F%2Fcdn1.stv.livebox.sk%2Fvod%2Fep1%2Fchunk_001.ts%3Ftok%3Dxyz",
    );
    expect(rewritten[6]).toBe("");
    expect(rewritten[8]).toBe(
      "https://archiza.tv/stvr/hls?u=https%3A%2F%2Fcdn2.stv.livebox.sk%2Fabs%2Fchunk_002.ts",
    );
  });

  test("streams binary TS segments without modifying bytes and defaults missing content-type to video/mp2t", async () => {
    const payload = new Uint8Array([0x47, 0x40, 0x00, 0x10, 0xde, 0xad, 0xbe, 0xef]);
    globalThis.fetch = (async () => new Response(payload, { status: 200 })) as unknown as typeof fetch;

    const target = "https://stv.livebox.sk/vod/chunk_001.ts";
    const response = await callRoute(getStvrHls, `https://archiza.tv/stvr/hls?u=${encodeURIComponent(target)}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("content-type")).toBe("video/mp2t");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(payload);
  });

  test("propagates upstream non-200 status with CORS header", async () => {
    globalThis.fetch = (async () =>
      new Response("not found", {
        status: 404,
        headers: { "content-type": "text/plain" },
      })) as unknown as typeof fetch;

    const target = "https://cdn.stv.livebox.sk/vod/missing.ts";
    const response = await callRoute(getStvrHls, `https://archiza.tv/stvr/hls?u=${encodeURIComponent(target)}`);
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });
});
