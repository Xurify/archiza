import { syncClock } from "./clock";
import type { GuideRow, Slot, WireGuideRow, WireSlot } from "./types";
import { hydrateGuideRows, hydrateSlots } from "./wire";

export const tz = (): number => new Date().getTimezoneOffset();

const country = (): string | null => new URLSearchParams(location.search).get("krajina");

async function get<T extends { now: number }>(path: string): Promise<T> {
  const forced = country();
  const response = await fetch(forced ? `${path}&krajina=${encodeURIComponent(forced)}` : path);
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  const body: T = await response.json();
  syncClock(body.now);
  return body;
}

export async function fetchGuide(hours = 4): Promise<GuideRow[]> {
  const body = await get<{ now: number; rows: WireGuideRow[] }>(`/api/guide?tz=${tz()}&hours=${hours}`);
  return hydrateGuideRows(body.rows);
}

export async function fetchSchedule(slug: string, hours = 12): Promise<Slot[]> {
  const body = await get<{ now: number; slots: WireSlot[] }>(`/api/channels/${slug}?tz=${tz()}&hours=${hours}`);
  return hydrateSlots(body.slots);
}
