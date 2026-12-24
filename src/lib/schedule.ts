import type { Channel, Item, Slot } from "./types";

const mod = (a: number, b: number) => ((a % b) + b) % b;

export function offsetAt(channel: Channel, ms: number, tzOffsetMin = 0): number {
  const clockShift = channel.localClock ? -tzOffsetMin * 60 : 0;
  return mod(channel.startS + (ms - channel.epochMs) / 1000 + clockShift, channel.totalS);
}

export function toSlots(current: Item, following: Item[], offset: number, ms: number): Slot[] {
  let startMs = Math.round(ms - (offset - current.startS) * 1000);
  return [current, ...following].map((item) => {
    const slot = { item, startMs, endMs: startMs + item.durationS * 1000 };
    startMs = slot.endMs;
    return slot;
  });
}

export const slotAt = (slots: Slot[], ms: number) => slots.find((slot) => slot.startMs <= ms && ms < slot.endMs);
