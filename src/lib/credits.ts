import { env } from "cloudflare:workers";

export interface ArchiveCredit {
  number: number;
  channel: string;
  ref: string;
  title: string;
  year: number | null;
}

export interface StvrCredit {
  number: number;
  channel: string;
  slug: string;
  programmes: number;
  episodes: number;
}

export interface LindatCredit {
  ref: string;
  title: string;
  year: number | null;
  by: string | null;
  seconds: number;
}

export interface FanSubtitle {
  ref: string;
  title: string;
  year: number | null;
}

export async function credits() {
  const [archive, stvr, lindat, fanSubtitles] = await env.DB.batch([
    env.DB.prepare(
      `SELECT c.id AS number, c.name AS channel, i.ref, MIN(i.title) AS title, MIN(i.year) AS year
       FROM items i JOIN channels c ON c.id = i.channel_id
       WHERE i.source = 'archive' GROUP BY c.id, i.ref ORDER BY c.id, title`,
    ),
    env.DB.prepare(
      `SELECT c.id AS number, c.name AS channel, c.slug,
         (SELECT COUNT(*) FROM stvr_programmes p WHERE p.channel_id = c.id) AS programmes,
         (SELECT COUNT(*) FROM items i WHERE i.channel_id = c.id) AS episodes
       FROM channels c WHERE c.source = 'stvr' ORDER BY c.id`,
    ),
    env.DB.prepare(
      `SELECT ref, title, year, json_extract(meta, '$.dir') AS by, duration_s AS seconds FROM items WHERE source = 'lindat' ORDER BY year, title`,
    ),
    env.DB.prepare(
      `SELECT DISTINCT ref, title, year FROM items WHERE meta LIKE '%OpenSubtitles%' ORDER BY title`,
    ),
  ]);
  return {
    archive: archive.results as unknown as ArchiveCredit[],
    stvr: stvr.results as unknown as StvrCredit[],
    lindat: lindat.results as unknown as LindatCredit[],
    fanSubtitles: fanSubtitles.results as unknown as FanSubtitle[],
  };
}
