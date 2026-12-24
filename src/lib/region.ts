export function viewerCountry(request: Request, url: URL): string {
  const forced = url.searchParams.get("krajina");
  if (forced && /^[a-z]{2}$/i.test(forced)) return forced.toUpperCase();
  const country = (request as { cf?: { country?: string } }).cf?.country ?? request.headers.get("cf-ipcountry");
  // Local dev has no country; XX and T1 are Cloudflare's unknown and Tor codes.
  return country && !["XX", "T1"].includes(country) ? country : "SK";
}

export const outsideSlovakia = (request: Request, url: URL) => viewerCountry(request, url) !== "SK";
