import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { gzipSync } from "node:zlib";

interface EndpointStats {
  name: string;
  url: string;
  samples: number;
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
  bytes: number;
  gzipBytes: number;
  cacheControl: string;
  serverTiming: string;
}

interface PayloadBreakdown {
  totalBytes: number;
  gzipBytes: number;
  channelCount: number;
  slotCount: number;
  bytesBySection: Record<string, number>;
}

interface BenchReport {
  timestamp: string;
  endpoints: EndpointStats[];
  guideBreakdown: PayloadBreakdown;
}

function percentile(sorted: number[], ratio: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1));
  return Number(sorted[index].toFixed(2));
}

async function waitForServer(baseUrl: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/guide?tz=0&hours=1`);
      if (response.ok) return;
    } catch {
      // Server still booting.
    }
    await delay(250);
  }
  throw new Error(`wrangler dev did not become ready at ${baseUrl} within ${timeoutMs}ms`);
}

async function measureEndpoint(
  name: string,
  baseUrl: string,
  buildPath: (iteration: number) => string,
  samples: number,
  warmup = 2,
): Promise<{ stats: EndpointStats; sampleBody: string }> {
  for (let iteration = 0; iteration < warmup; iteration++) {
    const response = await fetch(`${baseUrl}${buildPath(-1 - iteration)}`);
    if (!response.ok) {
      throw new Error(`Warmup failed for ${name}: ${response.status} ${await response.text()}`);
    }
    await response.arrayBuffer();
  }

  const timings: number[] = [];
  let lastBody = "";
  let lastCacheControl = "";
  let lastServerTiming = "";

  for (let iteration = 0; iteration < samples; iteration++) {
    const started = performance.now();
    const response = await fetch(`${baseUrl}${buildPath(iteration)}`);
    const body = await response.text();
    const elapsed = performance.now() - started;
    if (!response.ok) {
      throw new Error(`Request failed for ${name}: ${response.status} ${body.slice(0, 200)}`);
    }
    timings.push(elapsed);
    lastBody = body;
    lastCacheControl = response.headers.get("cache-control") ?? "";
    lastServerTiming = response.headers.get("server-timing") ?? "";
  }

  const sorted = [...timings].sort((left, right) => left - right);
  const rawBuffer = Buffer.from(lastBody, "utf8");
  const rawBytes = rawBuffer.byteLength;
  const gzipBytes = gzipSync(rawBuffer).byteLength;

  return {
    stats: {
      name,
      url: buildPath(0),
      samples,
      p50Ms: percentile(sorted, 0.5),
      p95Ms: percentile(sorted, 0.95),
      minMs: Number(sorted[0].toFixed(2)),
      maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
      bytes: rawBytes,
      gzipBytes,
      cacheControl: lastCacheControl,
      serverTiming: lastServerTiming,
    },
    sampleBody: lastBody,
  };
}

function analyzeGuidePayload(body: string): PayloadBreakdown {
  const parsed = JSON.parse(body) as {
    now: number;
    rows?: Array<{
      channel: Record<string, unknown>;
      slots: Array<{
        startMs: number;
        endMs?: number;
        item: Record<string, unknown>;
      }>;
    }>;
  };

  const rows = parsed.rows ?? [];
  let channelBytes = 0;
  let slotTimingBytes = 0;
  let itemCoreBytes = 0;
  let itemMetaBytes = 0;
  let slotCount = 0;

  for (const row of rows) {
    channelBytes += Buffer.byteLength(JSON.stringify(row.channel), "utf8");
    for (const slot of row.slots) {
      slotCount += 1;
      const timing: Record<string, unknown> = { startMs: slot.startMs };
      if (slot.endMs !== undefined) timing.endMs = slot.endMs;
      slotTimingBytes += Buffer.byteLength(JSON.stringify(timing), "utf8");
      const { meta, ...rest } = slot.item ?? {};
      itemCoreBytes += Buffer.byteLength(JSON.stringify(rest), "utf8");
      if (meta !== undefined) {
        itemMetaBytes += Buffer.byteLength(JSON.stringify(meta), "utf8");
      }
    }
  }

  const rawBuffer = Buffer.from(body, "utf8");
  return {
    totalBytes: rawBuffer.byteLength,
    gzipBytes: gzipSync(rawBuffer).byteLength,
    channelCount: rows.length,
    slotCount,
    bytesBySection: {
      channels: channelBytes,
      slotTiming: slotTimingBytes,
      itemCore: itemCoreBytes,
      itemMeta: itemMetaBytes,
    },
  };
}

function formatTable(endpoints: EndpointStats[]): string {
  const header = ["Endpoint", "p50 (ms)", "p95 (ms)", "min (ms)", "Raw bytes", "Gzip bytes", "Server-Timing", "Cache-Control"];
  const rows = endpoints.map((entry) => [
    entry.name,
    entry.p50Ms.toFixed(2),
    entry.p95Ms.toFixed(2),
    entry.minMs.toFixed(2),
    entry.bytes.toLocaleString("en-US"),
    entry.gzipBytes.toLocaleString("en-US"),
    entry.serverTiming || "-",
    entry.cacheControl || "(none)",
  ]);

  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => row[column].length)),
  );
  const renderRow = (columns: string[]): string =>
    columns.map((column, index) => column.padEnd(widths[index])).join("  ");

  return [
    renderRow(header),
    widths.map((width) => "-".repeat(width)).join("  "),
    ...rows.map(renderRow),
  ].join("\n");
}

function stopServer(server: ChildProcess): void {
  if (process.platform === "win32" && server.pid) {
    spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  server.kill("SIGTERM");
}

async function run(): Promise<void> {
  const args = process.argv.slice(2);
  const jsonIndex = args.indexOf("--json");
  const jsonOutputPath = jsonIndex >= 0 ? args[jsonIndex + 1] : undefined;
  const port = Number(process.env.BENCH_PORT ?? 8791);
  const existingUrl = process.env.BENCH_URL;
  const baseUrl = existingUrl ?? `http://127.0.0.1:${port}`;

  let server: ChildProcess | null = null;
  if (!existingUrl) {
    server = spawn("bunx", ["wrangler", "dev", "--port", String(port), "--show-interactive-dev-session=false"], {
      stdio: "ignore",
      shell: process.platform === "win32",
    });
  }

  try {
    await waitForServer(baseUrl, 45_000);

    const endpoints: EndpointStats[] = [];

    const guideCold = await measureEndpoint(
      "GET /api/guide (cold, unique tz)",
      baseUrl,
      (iteration) => `/api/guide?tz=${-600 + iteration * 7}&hours=4`,
      20,
      2,
    );
    endpoints.push(guideCold.stats);

    const guideTrueCold = await measureEndpoint(
      "GET /api/guide (true cold D1, all 31 ch)",
      baseUrl,
      (iteration) => `/api/guide?tz=-60&hours=${(4 + (iteration + 3) * 0.0001).toFixed(4)}`,
      20,
      2,
    );
    endpoints.push(guideTrueCold.stats);

    const guideWarm = await measureEndpoint(
      "GET /api/guide (warm, tz=-60)",
      baseUrl,
      () => "/api/guide?tz=-60&hours=4",
      30,
      3,
    );
    endpoints.push(guideWarm.stats);

    const guideWorldCold = await measureEndpoint(
      "GET /api/guide?krajina=US (cold)",
      baseUrl,
      (iteration) => `/api/guide?tz=${-500 + iteration * 7}&hours=4&krajina=US`,
      15,
      1,
    );
    endpoints.push(guideWorldCold.stats);

    const channelCold = await measureEndpoint(
      "GET /api/channels/kino (cold)",
      baseUrl,
      (iteration) => `/api/channels/kino?tz=${-400 + iteration * 7}&hours=12`,
      20,
      2,
    );
    endpoints.push(channelCold.stats);

    const channelWarm = await measureEndpoint(
      "GET /api/channels/kino (warm)",
      baseUrl,
      () => "/api/channels/kino?tz=-60&hours=12",
      30,
      3,
    );
    endpoints.push(channelWarm.stats);

    const heavyChannelCold = await measureEndpoint(
      "GET /api/channels/prestavka (cold)",
      baseUrl,
      (iteration) => `/api/channels/prestavka?tz=${-300 + iteration * 7}&hours=12`,
      20,
      2,
    );
    endpoints.push(heavyChannelCold.stats);

    const homeSsr = await measureEndpoint(
      "GET / (SSR warm)",
      baseUrl,
      () => "/",
      20,
      3,
    );
    endpoints.push(homeSsr.stats);

    const channelSsr = await measureEndpoint(
      "GET /kanal/kino (SSR warm)",
      baseUrl,
      () => "/kanal/kino",
      20,
      3,
    );
    endpoints.push(channelSsr.stats);

    const programSsr = await measureEndpoint(
      "GET /program/kino (SSR warm)",
      baseUrl,
      () => "/program/kino",
      20,
      3,
    );
    endpoints.push(programSsr.stats);

    const howSsr = await measureEndpoint(
      "GET /ako-to-funguje (SSR warm)",
      baseUrl,
      () => "/ako-to-funguje",
      15,
      2,
    );
    endpoints.push(howSsr.stats);

    const sourcesSsr = await measureEndpoint(
      "GET /zdroje (SSR warm)",
      baseUrl,
      () => "/zdroje",
      15,
      2,
    );
    endpoints.push(sourcesSsr.stats);

    const guideBreakdown = analyzeGuidePayload(guideWarm.sampleBody);
    const report: BenchReport = {
      timestamp: new Date().toISOString(),
      endpoints,
      guideBreakdown,
    };

    console.log("\n=== Archiza Local D1 / Wrangler Benchmark ===");
    console.log(formatTable(endpoints));
    console.log("\n=== /api/guide?tz=-60&hours=4 Payload Breakdown ===");
    console.log(JSON.stringify(guideBreakdown, null, 2));

    if (jsonOutputPath) {
      await writeFile(jsonOutputPath, JSON.stringify(report, null, 2), "utf8");
      console.log(`\nSaved JSON report to ${jsonOutputPath}`);
    }
  } finally {
    if (server) {
      stopServer(server);
    }
  }
}

run().catch((error) => {
  console.error("Benchmark failed:", error);
  process.exit(1);
});
