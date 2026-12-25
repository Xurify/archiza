import { env } from "cloudflare:workers";
import { appendItems, knownRefs } from "./catalog";

const STVR = "https://www.stvr.sk";
const STREAM_HOST = /(^|\.)stv\.livebox\.sk$/;
const HEADERS = { "user-agent": "Mozilla/5.0 (Archiza)", referer: `${STVR}/televizia/archiv` };
const CORS = { "access-control-allow-origin": "*" };

interface Clip {
  length?: string;
  sources?: { src: string; type: string }[];
  subtitles?: { tracks?: { lang: string; src: string }[] };
}

interface Episode {
  ID: number;
  name: string;
  subtitle: string;
  air: string;
  accessibility_cc: string;
}

export async function fetchClip(id: string): Promise<Clip | null> {
  const response = await fetch(`${STVR}/json/archive5f.json?id=${id}`, { headers: HEADERS });
  if (!response.ok) return null;
  const json = (await response.json()) as { clip?: Clip };
  return json.clip ?? null;
}

async function isGeolocked(clip: Clip): Promise<boolean> {
  const master = clip.sources?.find((source) => /mpegurl/i.test(source.type))?.src;
  if (!master) return false;
  const playlist = await (await fetch(master, { headers: { referer: `${STVR}/` } })).text();
  const variant = playlist.split("\n").find((line) => line.trim() && !line.startsWith("#"));
  if (!variant) return false;
  const chunks = await (await fetch(new URL(variant.trim(), master), { headers: { referer: `${STVR}/` } })).text();
  return chunks.includes("geolock");
}

export async function clipResponse(id: string, proxied: boolean, origin: string): Promise<Response> {
  const clip = await fetchClip(id).catch(() => null);
  if (!clip) return new Response("unavailable", { status: 502, headers: CORS });
  if (proxied) {
    for (const source of clip.sources ?? []) source.src = `${origin}/stvr/hls?u=${encodeURIComponent(source.src)}`;
  }
  return Response.json(
    { clip },
    { headers: { ...CORS, "cache-control": "public, max-age=1200, s-maxage=1200, stale-while-revalidate=600" } },
  );
}

export async function hlsResponse(target: string, origin: string): Promise<Response> {
  const url = URL.canParse(target) ? new URL(target) : null;
  if (!url || url.protocol !== "https:" || !STREAM_HOST.test(url.hostname)) return new Response("not allowed", { status: 403, headers: CORS });

  const upstream = await fetch(url, { headers: { referer: `${STVR}/` } });
  const type = upstream.headers.get("content-type") ?? "";
  if (!/mpegurl/i.test(type) && !url.pathname.endsWith(".m3u8")) {
    const segmentHeaders: Record<string, string> = { ...CORS, "content-type": type || "video/mp2t" };
    if (upstream.ok) segmentHeaders["cache-control"] = "public, max-age=300, s-maxage=300";
    return new Response(upstream.body, { status: upstream.status, headers: segmentHeaders });
  }

  const wrap = (uri: string) => `${origin}/stvr/hls?u=${encodeURIComponent(new URL(uri, url).href)}`;
  const playlist = (await upstream.text())
    .split("\n")
    .map((line) => (line.startsWith("#") ? line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${wrap(uri)}"`) : line.trim() ? wrap(line.trim()) : line))
    .join("\n");
  const playlistHeaders: Record<string, string> = { ...CORS, "content-type": "application/vnd.apple.mpegurl" };
  if (upstream.ok) playlistHeaders["cache-control"] = "public, max-age=30, s-maxage=30";
  return new Response(playlist, { status: upstream.status, headers: playlistHeaders });
}

const seconds = (length = "0:0:0") => length.split(":").reduce((total, part) => total * 60 + Number(part), 0);

const formatDate = (air: string) => {
  const [y, m, d] = air.slice(0, 10).split("-").map(Number);
  return `${d}. ${m}. ${y}`;
};

const episodeTitle = (episode: Episode) =>
  episode.subtitle && episode.subtitle !== episode.name ? `${episode.name}: ${episode.subtitle}` : `${episode.name} (${formatDate(episode.air)})`;

async function newEpisodes(programmeId: number): Promise<Episode[]> {
  const response = await fetch(`${STVR}/json/tv/archiv?e=1&archive=1&s=${programmeId}&p=1&l=20&o=desc`, { headers: HEADERS });
  if (!response.ok) return [];
  const { program = [] } = (await response.json()) as { program?: Episode[] };
  const known = await knownRefs("stvr", program.map((e) => String(e.ID)));
  return program.filter((e) => !known.has(String(e.ID))).reverse();
}

export async function refreshCatalog(programmesPerRun = 6, clipBudget = 30) {
  const { results: due } = await env.DB.prepare(
    "SELECT programme_id, channel_id FROM stvr_programmes ORDER BY checked_at LIMIT ?",
  ).bind(programmesPerRun).all<{ programme_id: number; channel_id: number }>();

  for (const { programme_id, channel_id } of due) {
    const items = [];
    for (const episode of await newEpisodes(programme_id)) {
      if (clipBudget-- <= 0) break;
      const clip = await fetchClip(String(episode.ID));
      const durationS = seconds(clip?.length);
      if (!clip?.sources?.length || durationS <= 0) continue;
      items.push({
        durationS,
        source: "stvr" as const,
        ref: String(episode.ID),
        file: "",
        title: episodeTitle(episode),
        year: Number(episode.air.slice(0, 4)),
        meta: {
          ...(episode.accessibility_cc === "Y" ? { cc: [["sk", "stvr"]] as [string, string][] } : {}),
          ...((await isGeolocked(clip)) ? { geo: "sk" } : {}),
        },
      });
    }
    await appendItems(channel_id, items);
    await env.DB.prepare("UPDATE stvr_programmes SET checked_at = ? WHERE programme_id = ? AND channel_id = ?").bind(Date.now(), programme_id, channel_id).run();
  }
}
