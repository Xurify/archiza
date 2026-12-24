import { syncClock } from "./clock";
import type { GuideRow, Slot } from "./types";

export const tz = () => new Date().getTimezoneOffset();

const country = () => new URLSearchParams(location.search).get("krajina");

async function get<T extends { now: number }>(path: string): Promise<T> {
  const forced = country();
  const response = await fetch(forced ? `${path}&krajina=${encodeURIComponent(forced)}` : path);
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  const body: T = await response.json();
  syncClock(body.now);
  return body;
}

export const fetchGuide = async (hours = 4) => (await get<{ now: number; rows: GuideRow[] }>(`/api/guide?tz=${tz()}&hours=${hours}`)).rows;

export const fetchSchedule = async (slug: string, hours = 12) =>
  (await get<{ now: number; slots: Slot[] }>(`/api/channels/${slug}?tz=${tz()}&hours=${hours}`)).slots;
