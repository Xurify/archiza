import type { APIRoute } from "astro";
import { withNow } from "../../lib/cache";
import { cachedGuide } from "../../lib/lineups";
import { numberParam } from "../../lib/params";
import { outsideSlovakia } from "../../lib/region";

export const GET: APIRoute = async ({ request, url }) => {
  const tz = numberParam(url, "tz", 0, -840, 840);
  const hours = numberParam(url, "hours", 4, 1, 6);
  return withNow("rows", await cachedGuide(tz, hours, outsideSlovakia(request, url)));
};
