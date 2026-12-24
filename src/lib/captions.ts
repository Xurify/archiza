export interface Cue {
  start: number;
  end: number;
  text: string;
}

const parseTime = (value: string) => {
  const parts = value.trim().replace(",", ".").split(":").map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
};

export function parseCues(source: string): Cue[] {
  const text = source.replace(/\r/g, "").replace(/^﻿/, "").replace(/^WEBVTT[^\n]*\n/, "");
  const cues: Cue[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n").filter((line) => line.trim());
    const timing = lines.findIndex((line) => line.includes("-->"));
    if (timing < 0) continue;
    const [start, end] = lines[timing].split("-->");
    const body = lines.slice(timing + 1).join("\n");
    if (body) cues.push({ start: parseTime(start), end: parseTime(end.trim().split(" ")[0]), text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export async function fetchCues(url: string): Promise<Cue[]> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`captions ${response.status}`);
  const buffer = await response.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder("windows-1250").decode(buffer);
  }
  return parseCues(text);
}

export function cueAt(cues: Cue[], time: number): Cue | undefined {
  let found: Cue | undefined;
  for (const cue of cues) {
    if (cue.start > time) break;
    if (time < cue.end) found = cue;
  }
  return found;
}

export const cueLines = (text: string) =>
  text
    .replace(/<\/?[^>]+>/g, "")
    .replace(/\{[^}]*\}/g, "")
    .split("\n");
