import { cachedGuide, cachedLineup } from "./lineups";
import { outsideSlovakia } from "./region";
import { catalogStats } from "./stats";
import type { GuideRow, Slot } from "./types";
import { visitorOffset } from "./zone";

export async function initialTv(request: Request, url: URL, slug?: string) {
  const serverTime = Date.now();
  const tz = visitorOffset(request, serverTime);
  const world = outsideSlovakia(request, url);
  const rows: GuideRow[] = JSON.parse(await cachedGuide(tz, 4, world));
  const row = rows.find((r) => r.channel.slug === slug) ?? rows[0];
  const schedule: Slot[] = JSON.parse(await cachedLineup(row.channel, tz, 12, world));
  const stats = await catalogStats();
  return { rows, schedule, slug: row.channel.slug, tz, serverTime, stats };
}
