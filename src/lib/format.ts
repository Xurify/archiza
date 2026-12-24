export const pad2 = (n: number) => String(n).padStart(2, "0");

const timeZone = import.meta.env.SSR ? "Europe/Bratislava" : undefined;

export const clockTime = (ms: number) =>
  new Date(ms).toLocaleTimeString("sk-SK", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const hourMinute = (ms: number) => new Date(ms).toLocaleTimeString("sk-SK", { timeZone, hour: "2-digit", minute: "2-digit" });

export const dayName = (ms: number) =>
  new Date(ms).toLocaleDateString("sk-SK", { timeZone, weekday: "long", day: "numeric", month: "numeric" });

export const printedTime = (ms: number) => hourMinute(ms).replace(":", ".");

export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min.`;

export function duration(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${pad2(m)}` : m}:${pad2(s % 60)}`;
}

export const count = (n: number) => n.toLocaleString("sk-SK");

export type Forms = [one: string, few: string, many: string];

export const word = (n: number, [one, few, many]: Forms) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

export const counted = (n: number, forms: Forms) => `${count(n)} ${word(n, forms)}`;

export const CHANNELS: Forms = ["kanál", "kanály", "kanálov"];
export const PROGRAMMES: Forms = ["program", "programy", "programov"];
export const HOURS: Forms = ["hodina", "hodiny", "hodín"];
