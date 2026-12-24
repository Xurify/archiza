import { cachedJson } from "./cache";
import { guide, lineup } from "./catalog";
import type { Channel, Slot } from "./types";
import { bratislavaOffset } from "./zone";

const region = (world: boolean) => (world ? "world" : "sk");

export const cachedGuide = (tz: number, hours: number, world = false) =>
  cachedJson(`guide/${region(world)}/${tz}/${hours}`, 60, () => guide(Date.now(), tz, hours, world));

export const cachedLineup = (channel: Channel, tz: number, hours: number, world = false) =>
  cachedJson(`channels/${channel.slug}/${region(world)}/${tz}/${hours}`, 60, () => lineup(channel, Date.now(), tz, hours, world));

export async function dayLineup(channel: Channel, dayStart: number, world = false): Promise<Slot[]> {
  const dayEnd = dayStart + 24 * 3600 * 1000;
  const json = await cachedJson(`day/${channel.slug}/${region(world)}/${dayStart}`, 600, () =>
    lineup(channel, dayStart, bratislavaOffset(dayStart), 24, world),
  );
  return (JSON.parse(json) as Slot[]).filter((slot) => slot.startMs < dayEnd);
}
