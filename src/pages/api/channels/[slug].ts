import type { APIRoute } from "astro";
import { withNow } from "../../../lib/cache";
import { getChannel } from "../../../lib/catalog";
import { cachedLineup } from "../../../lib/lineups";
import { numberParam } from "../../../lib/params";
import { outsideSlovakia } from "../../../lib/region";

export const GET: APIRoute = async ({ params, request, url }) => {
  const channel = await getChannel(params.slug ?? "");
  if (!channel) return new Response("not found", { status: 404 });
  const tz = numberParam(url, "tz", 0, -840, 840);
  const hours = numberParam(url, "hours", 12, 1, 24);
  return withNow("slots", await cachedLineup(channel, tz, hours, outsideSlovakia(request, url)));
};
