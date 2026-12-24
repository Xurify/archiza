import { env } from "cloudflare:workers";
import { offsetAt, toSlots } from "./schedule";
import type { Channel, GuideRow, Item, Slot } from "./types";

interface ChannelRow {
  id: number;
  slug: string;
  name: string;
  en: string;
  tag: string;
  source: Channel["source"];
  local_clock: number;
  epoch_ms: number;
  start_s: number;
  total_s: number;
  world_start_s: number;
  world_total_s: number;
}

interface ItemRow {
  pos: number;
  start_s: number;
  duration_s: number;
  source: Item["source"];
  ref: string;
  file: string;
  title: string;
  year: number | null;
  meta: string;
}

const toChannel = (row: ChannelRow): Channel => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  en: row.en,
  tag: row.tag,
  source: row.source,
  localClock: row.local_clock === 1,
  epochMs: row.epoch_ms,
  startS: row.start_s,
  totalS: row.total_s,
  worldStartS: row.world_start_s,
  worldTotalS: row.world_total_s,
});

const toItem = (row: ItemRow): Item => ({
  pos: row.pos,
  startS: row.start_s,
  durationS: row.duration_s,
  source: row.source,
  ref: row.ref,
  file: row.file,
  title: row.title,
  year: row.year,
  meta: JSON.parse(row.meta),
});

const ITEM_COLUMNS = "pos, start_s, duration_s, source, ref, file, title, year, meta";

export async function listChannels(): Promise<Channel[]> {
  const { results } = await env.DB.prepare("SELECT * FROM channels ORDER BY id").all<ChannelRow>();
  return results.map(toChannel);
}

export async function getChannel(slug: string): Promise<Channel | null> {
  const row = await env.DB.prepare("SELECT * FROM channels WHERE slug = ?").bind(slug).first<ChannelRow>();
  return row ? toChannel(row) : null;
}

const MAX_ROWS = 500;

const worldTimeline = (channel: Channel, world: boolean) => world && channel.worldTotalS > 0;

const timeline = (channel: Channel, world: boolean): Channel =>
  worldTimeline(channel, world) ? { ...channel, startS: channel.worldStartS, totalS: channel.worldTotalS } : channel;

function lineupStatements(channel: Channel, offset: number, windowS: number, world: boolean) {
  const until = offset + windowS;
  const start = worldTimeline(channel, world) ? "world_start_s" : "start_s";
  const columns = ITEM_COLUMNS.replace("start_s", `${start} AS start_s`);
  const { totalS } = timeline(channel, world);
  return [
    env.DB.prepare(`SELECT ${columns} FROM items WHERE channel_id = ? AND ${start} <= ? ORDER BY ${start} DESC LIMIT 1`).bind(channel.id, offset),
    env.DB.prepare(`SELECT ${columns} FROM items WHERE channel_id = ? AND ${start} > ? AND ${start} < ? ORDER BY ${start} LIMIT ?`).bind(channel.id, offset, until, MAX_ROWS),
    env.DB.prepare(`SELECT ${columns} FROM items WHERE channel_id = ? AND ${start} < ? ORDER BY ${start} LIMIT ?`).bind(channel.id, until - totalS, MAX_ROWS),
  ];
}

function slotsFrom(results: D1Result<ItemRow>[], offset: number, ms: number): Slot[] {
  const [[current], after, wrapped] = results.map((r) => r.results.map(toItem));
  return toSlots(current, [...after, ...wrapped], offset, ms);
}

export async function lineup(channel: Channel, ms: number, tzOffsetMin: number, hours: number, world = false): Promise<Slot[]> {
  const offset = offsetAt(timeline(channel, world), ms, tzOffsetMin);
  const results = await env.DB.batch<ItemRow>(lineupStatements(channel, offset, hours * 3600, world));
  return slotsFrom(results, offset, ms);
}

export async function guide(ms: number, tzOffsetMin: number, hours: number, world = false): Promise<GuideRow[]> {
  const channels = await listChannels();
  const offsets = channels.map((channel) => offsetAt(timeline(channel, world), ms, tzOffsetMin));
  const results = await env.DB.batch<ItemRow>(channels.flatMap((channel, i) => lineupStatements(channel, offsets[i], hours * 3600, world)));
  return channels.map((channel, i) => ({
    channel,
    slots: slotsFrom(results.slice(i * 3, i * 3 + 3), offsets[i], ms),
  }));
}

export async function appendItems(channelId: number, items: Omit<Item, "pos" | "startS">[], ms = Date.now()) {
  const row = await env.DB.prepare("SELECT * FROM channels WHERE id = ?").bind(channelId).first<ChannelRow>();
  if (!row || items.length === 0) return;
  const channel = toChannel(row);
  const last = await env.DB.prepare("SELECT MAX(pos) AS pos FROM items WHERE channel_id = ?").bind(channelId).first<{ pos: number }>();

  let pos = (last?.pos ?? -1) + 1;
  let startS = channel.totalS;
  let worldStartS = channel.worldTotalS;
  const inserts = items.map((item) => {
    const statement = env.DB.prepare(`INSERT INTO items (channel_id, ${ITEM_COLUMNS}, world_start_s) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      channelId, pos++, startS, item.durationS, item.source, item.ref, item.file, item.title, item.year, JSON.stringify(item.meta),
      item.meta.geo ? null : worldStartS,
    );
    startS += item.durationS;
    if (!item.meta.geo) worldStartS += item.durationS;
    return statement;
  });

  const worldOffset = channel.worldTotalS > 0 ? offsetAt(timeline(channel, true), ms) : 0;
  const rebase = env.DB.prepare(
    "UPDATE channels SET epoch_ms = ?, start_s = ?, total_s = ?, world_start_s = ?, world_total_s = ? WHERE id = ?",
  ).bind(ms, offsetAt(channel, ms), startS, worldOffset, worldStartS, channelId);
  await env.DB.batch([...inserts, rebase]);
}

export async function knownRefs(source: string, refs: string[]): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const marks = refs.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT ref FROM items WHERE source = ? AND ref IN (${marks})`).bind(source, ...refs).all<{ ref: string }>();
  return new Set(results.map((r) => r.ref));
}
