import type { APIRoute } from "astro";
import { clipResponse } from "../lib/stvr";

export const GET: APIRoute = ({ url }) => {
  const id = url.searchParams.get("id") ?? "";
  if (!/^\d{1,9}$/.test(id)) return new Response("missing id", { status: 400 });
  return clipResponse(id, url.searchParams.has("proxy"), url.origin);
};
