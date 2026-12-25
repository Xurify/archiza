const zone = "Europe/Bratislava";

export function zoneOffset(ms: number, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(ms)
    .find((part) => part.type === "timeZoneName")?.value;
  const [, sign, hours, minutes] = name?.match(/([+-])(\d\d):(\d\d)/) ?? [];
  if (!sign) return 0;
  const totalMinutes = Number(hours) * 60 + Number(minutes);
  if (totalMinutes === 0) return 0;
  return (sign === "+" ? -1 : 1) * totalMinutes;
}

export const bratislavaOffset = (ms: number) => zoneOffset(ms, zone);

export function visitorOffset(request: Request, ms: number) {
  const timeZone = (request as { cf?: { timezone?: string } }).cf?.timezone;
  try {
    return timeZone ? zoneOffset(ms, timeZone) : bratislavaOffset(ms);
  } catch {
    return bratislavaOffset(ms);
  }
}

export function bratislavaDayStart(ms: number, daysAhead = 0) {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(ms).split("-").map(Number);
  const midnight = Date.UTC(year, month - 1, day + daysAhead);
  return midnight + bratislavaOffset(midnight) * 60000;
}
