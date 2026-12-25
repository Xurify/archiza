import type { ChannelSummary, Item } from "./types";

export interface StvrClip {
  sources?: { src: string; type: string }[];
  subtitles?: { tracks?: { lang: string; src: string }[] };
}

const archivePath = (item: Item, file: string) =>
  (item.meta.nfd ? file.normalize("NFD") : file).split("/").map(encodeURIComponent).join("/");

const archiveFileUrl = (item: Item) =>
  `https://archive.org/download/${encodeURIComponent(item.ref)}/${archivePath(item, item.file)}`;

const lindatFileUrl = (item: Item) =>
  `https://lindat.mff.cuni.cz/repository/server/api/core/bitstreams/${encodeURIComponent(item.file)}/content`;

export const fileUrl = (item: Item) => (item.source === "lindat" ? lindatFileUrl(item) : archiveFileUrl(item));

export const lindatPageUrl = (ref: string) => `https://hdl.handle.net/20.500.12801/${encodeURIComponent(ref)}`;

export function sourcePageUrl(item: Item) {
  if (item.source === "stvr") return `https://www.stvr.sk/televizia/archiv/1/${item.ref}`;
  if (item.source === "yt") return `https://www.youtube.com/watch?v=${encodeURIComponent(item.ref)}`;
  if (item.source === "lindat") return lindatPageUrl(item.ref);
  return `https://archive.org/details/${encodeURIComponent(item.ref)}`;
}

export const sourceName = (item: Item) =>
  ({ stvr: "Archív STVR", yt: "YouTube · Filmová klasika", lindat: "NFA · LINDAT · CC BY-NC-ND 4.0", archive: "Internet Archive" })[item.source];

export const isBeta = (channel: ChannelSummary): boolean => channel.source === "yt" || channel.source === "stvr";

export const isBetaItem = (item: Item) => item.source === "lindat";

export async function fetchStvrClip(item: Item): Promise<StvrClip> {
  const response = await fetch(`/stvr?id=${item.ref}`);
  if (!response.ok) throw new Error(`STVR ${response.status}`);
  const body: { clip: StvrClip } = await response.json();
  return body.clip;
}

export const hlsUrl = (clip: StvrClip) => clip.sources?.find((s) => /mpegurl/i.test(s.type))?.src;

export function captionUrl(item: Item, src: string, clip?: StvrClip): string | undefined {
  if (src === "stvr") return clip?.subtitles?.tracks?.find((t) => t.lang === "sk")?.src;
  if (src.startsWith("/") || /^https?:/.test(src)) return src;
  return `https://archive.org/cors/${encodeURIComponent(item.ref)}/${archivePath(item, src)}`;
}

export const captionLanguages = (item: Item) => (item.meta.cc ?? []).map(([lang]) => lang);

const languageNames: Record<string, string> = { sk: "slovenské", en: "anglické", cs: "české" };

export function subtitlesLabel(langs: string[]) {
  const label = `${langs.map((lang) => languageNames[lang] ?? lang).join(" a ")} titulky`;
  return label[0].toUpperCase() + label.slice(1);
}

export function captionTitle(item: Item) {
  const names = captionLanguages(item).map((lang) => languageNames[lang] ?? lang);
  return [`Titulky: ${names.join(", ")}`, item.meta.ccNote].filter(Boolean).join(" · ");
}
