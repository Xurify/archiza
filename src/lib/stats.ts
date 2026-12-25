import { env } from "cloudflare:workers";
import { cachedValue } from "./cache";
import type { Source } from "./types";

export interface Totals {
  items: number;
  hours: number;
}

export interface Stats extends Totals {
  channels: number;
  sources: Record<Source, Totals>;
}

const hours = (seconds: number): number => Math.round(seconds / 3600);

async function computeStats(): Promise<Stats> {
  const [channels, sources] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(*) AS n FROM channels"),
    env.DB.prepare("SELECT source, COUNT(*) AS items, SUM(duration_s) AS seconds FROM items GROUP BY source"),
  ]);
  const rows = sources.results as { source: Source; items: number; seconds: number }[];
  const bySource: Record<Source, Totals> = {
    archive: { items: 0, hours: 0 },
    stvr: { items: 0, hours: 0 },
    yt: { items: 0, hours: 0 },
    lindat: { items: 0, hours: 0 },
  };
  for (const row of rows) bySource[row.source] = { items: row.items, hours: hours(row.seconds) };
  return {
    channels: (channels.results[0] as { n: number }).n,
    items: rows.reduce((sum, row) => sum + row.items, 0),
    hours: hours(rows.reduce((sum, row) => sum + row.seconds, 0)),
    sources: bySource,
  };
}

export const catalogStats = (): Promise<Stats> => cachedValue("stats-v3", 3600, computeStats);
