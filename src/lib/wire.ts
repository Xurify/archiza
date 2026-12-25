import type { Channel, ChannelSummary, GuideRow, Item, ItemMeta, Slot, Source, WireGuideRow, WireItem, WireSlot } from "./types";

function compactMeta(meta: ItemMeta, playable: boolean): ItemMeta | undefined {
  const result: ItemMeta = {};
  if (meta.cc && meta.cc.length > 0) result.cc = meta.cc;
  if (meta.ccNote) result.ccNote = meta.ccNote;
  if (playable) {
    if (meta.dir) result.dir = meta.dir;
    if (meta.burned) result.burned = meta.burned;
    if (meta.sk) result.sk = meta.sk;
    if (meta.en) result.en = meta.en;
    if (meta.nfd) result.nfd = meta.nfd;
    if (meta.from !== undefined) result.from = meta.from;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function toChannelSummary(channel: Channel | ChannelSummary): ChannelSummary {
  return {
    id: channel.id,
    slug: channel.slug,
    name: channel.name,
    en: channel.en,
    source: channel.source,
  };
}

export function compactSlot(slot: Slot, playable: boolean, defaultSource?: Source): WireSlot {
  const { item } = slot;
  const meta = compactMeta(item.meta, playable);
  const wireItem: WireItem = {
    durationS: item.durationS,
    title: item.title,
  };

  if (playable) {
    wireItem.pos = item.pos;
    if (!defaultSource || item.source !== defaultSource) {
      wireItem.source = item.source;
    }
    wireItem.ref = item.ref;
    if (item.file) wireItem.file = item.file;
    if (item.year !== null) wireItem.year = item.year;
  }

  if (meta) wireItem.meta = meta;

  return {
    startMs: slot.startMs,
    item: wireItem,
  };
}

export function compactGuideRow(channel: Channel | ChannelSummary, slots: Slot[]): WireGuideRow {
  return {
    channel: toChannelSummary(channel),
    slots: slots.map((slot, index) => compactSlot(slot, index < 2, channel.source)),
  };
}

export function compactChannelSlots(slots: Slot[]): WireSlot[] {
  return slots.map((slot) => compactSlot(slot, true));
}

export function hydrateSlot(slot: WireSlot, defaultSource: Source = "archive"): Slot {
  const wireItem = slot.item;
  const item: Item = {
    pos: wireItem.pos ?? 0,
    startS: 0,
    durationS: wireItem.durationS,
    source: wireItem.source ?? defaultSource,
    ref: wireItem.ref ?? "",
    file: wireItem.file ?? "",
    title: wireItem.title,
    year: wireItem.year ?? null,
    meta: wireItem.meta ?? {},
  };
  return {
    item,
    startMs: slot.startMs,
    endMs: slot.startMs + wireItem.durationS * 1000,
  };
}

export function hydrateSlots(slots: WireSlot[], defaultSource: Source = "archive"): Slot[] {
  return slots.map((slot) => hydrateSlot(slot, defaultSource));
}

export function hydrateGuideRows(rows: WireGuideRow[]): GuideRow[] {
  return rows.map((row) => ({
    channel: row.channel,
    slots: hydrateSlots(row.slots, row.channel.source),
  }));
}
