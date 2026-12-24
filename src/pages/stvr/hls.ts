import type { APIRoute } from "astro";
import { hlsResponse } from "../../lib/stvr";

export const GET: APIRoute = ({ url }) => hlsResponse(url.searchParams.get("u") ?? "", url.origin);
