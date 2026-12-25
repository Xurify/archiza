import type { APIRoute } from "astro";
import { extractWaitUntil, withNow } from "../../../lib/cache";
import { getChannel } from "../../../lib/catalog";
import { cachedLineup } from "../../../lib/lineups";
import { numberParam } from "../../../lib/params";
import { outsideSlovakia } from "../../../lib/region";

export const GET: APIRoute = async ({ params, request, url, locals }) => {
  const startedMs = performance.now();
  const channel = await getChannel(params.slug ?? "");
  if (!channel) return new Response("not found", { status: 404 });
  const tz = numberParam(url, "tz", 0, -840, 840);
  const hours = numberParam(url, "hours", 12, 1, 24);
  const waitUntil = extractWaitUntil(locals);
  return withNow("slots", await cachedLineup(channel, tz, hours, outsideSlovakia(request, url), waitUntil), startedMs);
};
