import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const EPOCH_MS = Date.UTC(2026, 0, 1);
const ROWS_PER_INSERT = 200;

const channels = JSON.parse(readFileSync("data/channels.json", "utf8"));
const watch = JSON.parse(readFileSync("data/stvr-programmes.json", "utf8"));
const series = JSON.parse(readFileSync("data/series.json", "utf8"));

const sql = (value) =>
  value === null || value === undefined ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`;

const toItem = ([id, file, duration, title, year, extra = {}]) => {
  const { stvr, yt, lindat, s, en, ...meta } = extra;
  const description = series[s] ?? {};
  meta.sk ??= description.sk;
  meta.en = typeof en === "string" ? en : description.en;
  if (meta.cc) meta.cc = meta.cc.map(([lang, src]) => [lang, src.startsWith("@") ? `/subs/${src.slice(1)}.srt` : src]);
  if (stvr) return { source: "stvr", ref: String(stvr), file: "", duration, title, year, meta };
  if (yt) return { source: "yt", ref: yt, file: "", duration, title, year, meta };
  if (lindat) return { source: "lindat", ref: id, file: lindat, duration, title, year, meta };
  return { source: "archive", ref: id, file, duration, title, year, meta };
};

const lines = ["DELETE FROM stvr_programmes;", "DELETE FROM items;", "DELETE FROM channels;"];

channels.forEach((channel, index) => {
  const items = channel.items.map(toItem);
  const total = items.reduce((sum, item) => sum + item.duration, 0);
  const worldTotal = items.reduce((sum, item) => sum + (item.meta.geo ? 0 : item.duration), 0);
  const startS = channel.clock ? 0 : (index * 977) % total;
  const worldStartS = channel.clock || !worldTotal ? 0 : (index * 977) % worldTotal;
  const source = channel.stvr ? "stvr" : items[0]?.source === "yt" ? "yt" : "archive";
  lines.push(
    `INSERT INTO channels VALUES (${[channel.num, channel.slug, channel.name, channel.en, channel.tag, source, channel.clock ? 1 : 0, EPOCH_MS, startS, total, worldStartS, worldTotal].map(sql).join(",")});`,
  );

  let start = 0;
  let worldStart = 0;
  const rows = items.map((item, pos) => {
    const row = [channel.num, pos, start, item.duration, item.source, item.ref, item.file, item.title, item.year, JSON.stringify(item.meta), item.meta.geo ? null : worldStart];
    start += item.duration;
    if (!item.meta.geo) worldStart += item.duration;
    return `(${row.map(sql).join(",")})`;
  });
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    lines.push(`INSERT INTO items VALUES ${rows.slice(i, i + ROWS_PER_INSERT).join(",")};`);
  }

  for (const programme of watch[channel.slug.replace(/^stvr-/, "")] ?? []) {
    if (channel.stvr) lines.push(`INSERT OR IGNORE INTO stvr_programmes (programme_id, channel_id) VALUES (${programme}, ${channel.num});`);
  }
});

mkdirSync(".seed", { recursive: true });
writeFileSync(".seed/seed.sql", lines.join("\n"));
console.log(`${channels.length} channels, ${lines.length} statements`);
