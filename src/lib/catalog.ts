import { env } from "cloudflare:workers";
import { cachedValue, clearMemoryCache } from "./cache";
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

interface WindowItemRow extends ItemRow {
  channel_id: number;
  part: number;
}

interface WindowSpec {
  channel: Channel;
  offset: number;
  until: number;
  wrapUntil: number;
  fullLoop: boolean;
}

const CHANNELS_CACHE_KEY = "channels-v1";
const CHANNELS_CACHE_TTL_S = 300;
const MAX_ROWS = 500;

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
  return cachedValue(CHANNELS_CACHE_KEY, CHANNELS_CACHE_TTL_S, async () => {
    const { results } = await env.DB.prepare("SELECT * FROM channels ORDER BY id").all<ChannelRow>();
    return results.map(toChannel);
  });
}

export async function getChannel(slug: string): Promise<Channel | null> {
  if (!slug) return null;
  const channels = await listChannels();
  return channels.find((channel) => channel.slug === slug) ?? null;
}

const worldTimeline = (channel: Channel, world: boolean): boolean => world && channel.worldTotalS > 0;

const timeline = (channel: Channel, world: boolean): Channel =>
  worldTimeline(channel, world) ? { ...channel, startS: channel.worldStartS, totalS: channel.worldTotalS } : channel;

function buildWindowSpec(channel: Channel, ms: number, tzOffsetMin: number, windowS: number, world: boolean): WindowSpec {
  const effective = timeline(channel, world);
  const offset = offsetAt(effective, ms, tzOffsetMin);
  const until = offset + windowS;
  const fullLoop = effective.totalS > 0 && windowS >= effective.totalS;
  const wrapUntil = !fullLoop && until > effective.totalS ? until - effective.totalS : 0;
  return { channel, offset, until, wrapUntil, fullLoop };
}

function buildSingleWindowQuery(column: "start_s" | "world_start_s", spec: WindowSpec): D1PreparedStatement {
  const notNullClause = column === "world_start_s" ? "AND world_start_s IS NOT NULL" : "";
  if (spec.fullLoop) {
    return env.DB.prepare(
      `SELECT channel_id, 2 AS part, pos, ${column} AS start_s, duration_s, source, ref, file, title, year, meta
       FROM items
       WHERE channel_id = ? ${notNullClause}`,
    ).bind(spec.channel.id);
  }

  const mainSql = `
    SELECT channel_id, 0 AS part, pos, ${column} AS start_s, duration_s, source, ref, file, title, year, meta
    FROM items
    WHERE channel_id = ?
      ${notNullClause}
      AND ${column} >= (
        SELECT MAX(${column}) FROM items
        WHERE channel_id = ? ${notNullClause} AND ${column} <= ?
      )
      AND ${column} < ?`;

  if (spec.wrapUntil <= 0) {
    return env.DB.prepare(mainSql).bind(spec.channel.id, spec.channel.id, spec.offset, spec.until);
  }

  const wrappedSql = `
    UNION ALL
    SELECT channel_id, 1 AS part, pos, ${column} AS start_s, duration_s, source, ref, file, title, year, meta
    FROM items
    WHERE channel_id = ?
      ${notNullClause}
      AND ${column} < ?`;

  return env.DB.prepare(`${mainSql}${wrappedSql}`).bind(
    spec.channel.id,
    spec.channel.id,
    spec.offset,
    spec.until,
    spec.channel.id,
    spec.wrapUntil,
  );
}

function buildWindowQuery(column: "start_s" | "world_start_s", specs: WindowSpec[]): D1PreparedStatement {
  if (specs.length === 1) {
    return buildSingleWindowQuery(column, specs[0]);
  }

  const notNullClause = column === "world_start_s" ? "AND i.world_start_s IS NOT NULL" : "";
  const subNotNullClause = column === "world_start_s" ? "AND world_start_s IS NOT NULL" : "";

  const normalSpecs = specs.filter((spec) => !spec.fullLoop);
  const wrapSpecs = normalSpecs.filter((spec) => spec.wrapUntil > 0);
  const fullLoopSpecs = specs.filter((spec) => spec.fullLoop);

  const branches: string[] = [];
  const binds: unknown[] = [];

  if (normalSpecs.length > 0) {
    branches.push(`
      SELECT
        CAST(json_extract(w.value, '$[0]') AS INTEGER) AS channel_id,
        0 AS part,
        i.pos, i.${column} AS start_s, i.duration_s, i.source, i.ref, i.file, i.title, i.year, i.meta
      FROM json_each(?) AS w
      JOIN items i
        ON i.channel_id = CAST(json_extract(w.value, '$[0]') AS INTEGER)
        ${notNullClause}
        AND i.${column} >= (
          SELECT MAX(${column}) FROM items
          WHERE channel_id = CAST(json_extract(w.value, '$[0]') AS INTEGER)
            ${subNotNullClause}
            AND ${column} <= CAST(json_extract(w.value, '$[1]') AS REAL)
        )
        AND i.${column} < CAST(json_extract(w.value, '$[2]') AS REAL)
    `);
    binds.push(JSON.stringify(normalSpecs.map((spec) => [spec.channel.id, spec.offset, spec.until])));
  }

  if (wrapSpecs.length > 0) {
    branches.push(`
      SELECT
        CAST(json_extract(w.value, '$[0]') AS INTEGER) AS channel_id,
        1 AS part,
        i.pos, i.${column} AS start_s, i.duration_s, i.source, i.ref, i.file, i.title, i.year, i.meta
      FROM json_each(?) AS w
      JOIN items i
        ON i.channel_id = CAST(json_extract(w.value, '$[0]') AS INTEGER)
        ${notNullClause}
        AND i.${column} < CAST(json_extract(w.value, '$[1]') AS REAL)
    `);
    binds.push(JSON.stringify(wrapSpecs.map((spec) => [spec.channel.id, spec.wrapUntil])));
  }

  if (fullLoopSpecs.length > 0) {
    branches.push(`
      SELECT
        CAST(w.value AS INTEGER) AS channel_id,
        2 AS part,
        i.pos, i.${column} AS start_s, i.duration_s, i.source, i.ref, i.file, i.title, i.year, i.meta
      FROM json_each(?) AS w
      JOIN items i
        ON i.channel_id = CAST(w.value AS INTEGER)
        ${notNullClause}
    `);
    binds.push(JSON.stringify(fullLoopSpecs.map((spec) => spec.channel.id)));
  }

  return env.DB.prepare(branches.join("\nUNION ALL\n")).bind(...binds);
}

function slotsFromFullLoop(items: Item[], offset: number, ms: number, windowS: number): Slot[] {
  if (items.length === 0) return [];
  items.sort((left, right) => left.startS - right.startS);

  let currentIndex = 0;
  for (let index = 0; index < items.length; index++) {
    if (items[index].startS <= offset) currentIndex = index;
    else break;
  }

  const endLimitMs = ms + windowS * 1000;
  let startMs = Math.round(ms - (offset - items[currentIndex].startS) * 1000);
  const slots: Slot[] = [];
  let cursor = currentIndex;

  while (startMs < endLimitMs && slots.length < MAX_ROWS) {
    const item = items[cursor];
    const endMs = startMs + item.durationS * 1000;
    slots.push({ item, startMs, endMs });
    startMs = endMs;
    cursor = (cursor + 1) % items.length;
  }

  return slots;
}

function assembleSlots(spec: WindowSpec, rows: WindowItemRow[], ms: number, windowS: number): Slot[] {
  if (rows.length === 0) return [];

  if (spec.fullLoop) {
    const items = rows.map(toItem);
    return slotsFromFullLoop(items, spec.offset, ms, windowS);
  }

  const mainItems: Item[] = [];
  const wrappedItems: Item[] = [];

  for (const row of rows) {
    if (row.part === 0) mainItems.push(toItem(row));
    else if (row.part === 1) wrappedItems.push(toItem(row));
  }

  mainItems.sort((left, right) => left.startS - right.startS);
  wrappedItems.sort((left, right) => left.startS - right.startS);

  const [current, ...after] = mainItems;
  if (!current) return [];
  const following = [...after.slice(0, MAX_ROWS), ...wrappedItems.slice(0, MAX_ROWS)];
  return toSlots(current, following, spec.offset, ms);
}

export async function guideForChannels(
  channels: Channel[],
  ms: number,
  tzOffsetMin: number,
  hours: number,
  world = false,
): Promise<GuideRow[]> {
  if (channels.length === 0) return [];
  const windowS = hours * 3600;
  const specs = channels.map((channel) => buildWindowSpec(channel, ms, tzOffsetMin, windowS, world));

  const worldSpecs: WindowSpec[] = [];
  const skSpecs: WindowSpec[] = [];
  for (const spec of specs) {
    if (worldTimeline(spec.channel, world)) worldSpecs.push(spec);
    else skSpecs.push(spec);
  }

  const statements: D1PreparedStatement[] = [];
  if (skSpecs.length > 0) statements.push(buildWindowQuery("start_s", skSpecs));
  if (worldSpecs.length > 0) statements.push(buildWindowQuery("world_start_s", worldSpecs));

  const batchResults =
    statements.length === 1
      ? [await statements[0].all<WindowItemRow>()]
      : await env.DB.batch<WindowItemRow>(statements);

  const rowsByChannel = new Map<number, WindowItemRow[]>();
  for (const result of batchResults) {
    for (const row of result.results) {
      let bucket = rowsByChannel.get(row.channel_id);
      if (!bucket) {
        bucket = [];
        rowsByChannel.set(row.channel_id, bucket);
      }
      bucket.push(row);
    }
  }

  return specs.map((spec) => ({
    channel: spec.channel,
    slots: assembleSlots(spec, rowsByChannel.get(spec.channel.id) ?? [], ms, windowS),
  }));
}

export function slotsFromItems(
  channel: Channel,
  items: Item[],
  ms: number,
  tzOffsetMin: number,
  hours: number,
  world = false,
): Slot[] {
  if (items.length === 0) return [];
  const effective = timeline(channel, world);
  const offset = offsetAt(effective, ms, tzOffsetMin);
  return slotsFromFullLoop(items, offset, ms, hours * 3600);
}

export async function allChannelItems(channel: Channel, world = false): Promise<Item[]> {
  const useWorld = worldTimeline(channel, world);
  const column = useWorld ? "world_start_s" : "start_s";
  const where = useWorld ? "AND world_start_s IS NOT NULL" : "";
  const { results } = await env.DB.prepare(
    `SELECT pos, ${column} AS start_s, duration_s, source, ref, file, title, year, meta
     FROM items
     WHERE channel_id = ? ${where}
     ORDER BY ${column}`,
  )
    .bind(channel.id)
    .all<ItemRow>();
  return results.map(toItem);
}

export async function lineup(channel: Channel, ms: number, tzOffsetMin: number, hours: number, world = false): Promise<Slot[]> {
  const [row] = await guideForChannels([channel], ms, tzOffsetMin, hours, world);
  return row ? row.slots : [];
}

export async function guide(ms: number, tzOffsetMin: number, hours: number, world = false): Promise<GuideRow[]> {
  const channels = await listChannels();
  return guideForChannels(channels, ms, tzOffsetMin, hours, world);
}

export async function appendItems(channelId: number, items: Omit<Item, "pos" | "startS">[], ms = Date.now()): Promise<void> {
  const row = await env.DB.prepare("SELECT * FROM channels WHERE id = ?").bind(channelId).first<ChannelRow>();
  if (!row || items.length === 0) return;
  const channel = toChannel(row);
  const last = await env.DB.prepare("SELECT MAX(pos) AS pos FROM items WHERE channel_id = ?").bind(channelId).first<{ pos: number }>();

  let pos = (last?.pos ?? -1) + 1;
  let startS = channel.totalS;
  let worldStartS = channel.worldTotalS;
  const inserts = items.map((item) => {
    const statement = env.DB.prepare(`INSERT INTO items (channel_id, ${ITEM_COLUMNS}, world_start_s) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      channelId,
      pos++,
      startS,
      item.durationS,
      item.source,
      item.ref,
      item.file,
      item.title,
      item.year,
      JSON.stringify(item.meta),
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

  clearMemoryCache();
  const cache = await caches.open("archiza");
  await Promise.all([
    cache.delete(new Request(`https://cache.archiza/${CHANNELS_CACHE_KEY}`)),
    cache.delete(new Request(`https://cache.archiza/local-items-v1/${channelId}/sk`)),
    cache.delete(new Request(`https://cache.archiza/local-items-v1/${channelId}/world`)),
  ]);
}

export async function knownRefs(source: string, refs: string[]): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const marks = refs.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT ref FROM items WHERE source = ? AND ref IN (${marks})`).bind(source, ...refs).all<{ ref: string }>();
  return new Set(results.map((row) => row.ref));
}
