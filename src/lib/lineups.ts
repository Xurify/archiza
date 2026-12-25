import {
  cachedJson,
  cachedValue,
  getMemoryJson,
  getMemoryValue,
  setMemoryJson,
  setMemoryValue,
  type WaitUntil,
} from "./cache";
import { allChannelItems, guideForChannels, lineup, listChannels, slotsFromItems } from "./catalog";
import type { Channel, Item, Slot, WireGuideRow, WireSlot } from "./types";
import { compactChannelSlots, compactGuideRow } from "./wire";
import { bratislavaOffset } from "./zone";

const GUIDE_TTL_S = 60;
const LOCAL_ITEMS_TTL_S = 300;
const region = (world: boolean): string => (world ? "world" : "sk");

function cachedLocalItems(channel: Channel, world: boolean, waitUntil?: WaitUntil): Promise<Item[]> {
  return cachedValue<Item[]>(
    `local-items-v1/${channel.id}/${region(world)}`,
    LOCAL_ITEMS_TTL_S,
    () => allChannelItems(channel, world),
    waitUntil,
  );
}

async function buildGuideWire(tz: number, hours: number, world: boolean, waitUntil?: WaitUntil): Promise<WireGuideRow[]> {
  const channels = await listChannels();
  const globalChannels = channels.filter((channel) => !channel.localClock);
  const localChannels = channels.filter((channel) => channel.localClock);

  const [globalRows, localItemLists] = await Promise.all([
    cachedValue<WireGuideRow[]>(
      `guide-global-v2/${region(world)}/${hours}`,
      GUIDE_TTL_S,
      async () => {
        const rows = await guideForChannels(globalChannels, Date.now(), 0, hours, world);
        return rows.map((row) => compactGuideRow(row.channel, row.slots));
      },
      waitUntil,
    ),
    Promise.all(localChannels.map((channel) => cachedLocalItems(channel, world, waitUntil))),
  ]);

  const now = Date.now();
  const byId = new Map<number, WireGuideRow>();
  for (const row of globalRows) byId.set(row.channel.id, row);
  for (let index = 0; index < localChannels.length; index++) {
    const channel = localChannels[index];
    const slots = slotsFromItems(channel, localItemLists[index], now, tz, hours, world);
    byId.set(channel.id, compactGuideRow(channel, slots));
  }

  return channels.map((channel) => byId.get(channel.id)!).filter(Boolean);
}

export async function cachedGuide(tz: number, hours: number, world = false, waitUntil?: WaitUntil): Promise<string> {
  const assembledKey = `guide-v2/${region(world)}/${tz}/${hours}`;
  const memoryHit = getMemoryJson(assembledKey);
  if (memoryHit !== undefined) return memoryHit;

  const rows = await buildGuideWire(tz, hours, world, waitUntil);
  const json = JSON.stringify(rows);
  setMemoryValue(assembledKey, rows, GUIDE_TTL_S);
  setMemoryJson(assembledKey, json, GUIDE_TTL_S);
  return json;
}

export async function cachedGuideWire(tz: number, hours: number, world = false, waitUntil?: WaitUntil): Promise<WireGuideRow[]> {
  const assembledKey = `guide-v2/${region(world)}/${tz}/${hours}`;
  const memoryHit = getMemoryValue<WireGuideRow[]>(assembledKey);
  if (memoryHit !== undefined) return memoryHit;

  const rows = await buildGuideWire(tz, hours, world, waitUntil);
  setMemoryValue(assembledKey, rows, GUIDE_TTL_S);
  return rows;
}

function lineupCacheKey(channel: Channel, tz: number, hours: number, world: boolean): string {
  const tzKey = channel.localClock ? String(tz) : "global";
  return `channels-v2/${channel.slug}/${region(world)}/${tzKey}/${hours}`;
}

async function computeCompactLineup(
  channel: Channel,
  tz: number,
  hours: number,
  world: boolean,
  waitUntil?: WaitUntil,
): Promise<WireSlot[]> {
  if (channel.localClock) {
    const items = await cachedLocalItems(channel, world, waitUntil);
    return compactChannelSlots(slotsFromItems(channel, items, Date.now(), tz, hours, world));
  }
  return compactChannelSlots(await lineup(channel, Date.now(), tz, hours, world));
}

export async function cachedLineup(channel: Channel, tz: number, hours: number, world = false, waitUntil?: WaitUntil): Promise<string> {
  const key = lineupCacheKey(channel, tz, hours, world);
  if (channel.localClock) {
    const memoryHit = getMemoryJson(key);
    if (memoryHit !== undefined) return memoryHit;
    const slots = await computeCompactLineup(channel, tz, hours, world, waitUntil);
    const json = JSON.stringify(slots);
    setMemoryValue(key, slots, GUIDE_TTL_S);
    setMemoryJson(key, json, GUIDE_TTL_S);
    return json;
  }
  return cachedJson(key, GUIDE_TTL_S, () => computeCompactLineup(channel, tz, hours, world, waitUntil), waitUntil);
}

export async function cachedLineupWire(channel: Channel, tz: number, hours: number, world = false, waitUntil?: WaitUntil): Promise<WireSlot[]> {
  const key = lineupCacheKey(channel, tz, hours, world);
  if (channel.localClock) {
    const memoryHit = getMemoryValue<WireSlot[]>(key);
    if (memoryHit !== undefined) return memoryHit;
    const slots = await computeCompactLineup(channel, tz, hours, world, waitUntil);
    setMemoryValue(key, slots, GUIDE_TTL_S);
    return slots;
  }
  return cachedValue(key, GUIDE_TTL_S, () => computeCompactLineup(channel, tz, hours, world, waitUntil), waitUntil);
}

export async function dayLineup(channel: Channel, dayStart: number, world = false, waitUntil?: WaitUntil): Promise<Slot[]> {
  const dayEnd = dayStart + 24 * 3600 * 1000;
  const slots = await cachedValue<Slot[]>(
    `day/${channel.slug}/${region(world)}/${dayStart}`,
    600,
    () => lineup(channel, dayStart, bratislavaOffset(dayStart), 24, world),
    waitUntil,
  );
  return slots.filter((slot) => slot.startMs < dayEnd);
}
