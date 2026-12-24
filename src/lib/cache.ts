export async function cachedJson(key: string, seconds: number, compute: () => Promise<unknown>): Promise<string> {
  const request = new Request(`https://cache.archiza/${key}`);
  const cache = await caches.open("archiza");
  const hit = await cache.match(request);
  if (hit) return hit.text();
  const body = JSON.stringify(await compute());
  await cache.put(request, new Response(body, { headers: { "cache-control": `max-age=${seconds}` } }));
  return body;
}

export const withNow = (key: string, json: string) =>
  new Response(`{"now":${Date.now()},"${key}":${json}}`, { headers: { "content-type": "application/json" } });
