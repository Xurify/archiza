import { extractWaitUntil } from "./cache";
import { listChannels } from "./catalog";
import { cachedGuideWire, cachedLineupWire } from "./lineups";
import { outsideSlovakia } from "./region";
import { catalogStats } from "./stats";
import type { Stats } from "./stats";
import type { WireGuideRow, WireSlot } from "./types";
import { visitorOffset } from "./zone";

export interface InitialTvProps {
  rows: WireGuideRow[];
  schedule: WireSlot[];
  slug: string;
  tz: number;
  serverTime: number;
  stats: Stats;
}

export async function initialTv(request: Request, url: URL, slug?: string, locals?: unknown): Promise<InitialTvProps> {
  const serverTime = Date.now();
  const tz = visitorOffset(request, serverTime);
  const world = outsideSlovakia(request, url);
  const waitUntil = extractWaitUntil(locals);

  const [rows, channels, stats] = await Promise.all([
    cachedGuideWire(tz, 4, world, waitUntil),
    listChannels(),
    catalogStats(),
  ]);

  const matched = slug ? channels.find((channel) => channel.slug === slug) : undefined;
  const activeChannel = matched ?? channels[0];
  const schedule = await cachedLineupWire(activeChannel, tz, 12, world, waitUntil);

  return { rows, schedule, slug: activeChannel.slug, tz, serverTime, stats };
}
