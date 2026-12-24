export type Source = "archive" | "stvr" | "yt" | "lindat";

export interface Channel {
  id: number;
  slug: string;
  name: string;
  en: string;
  tag: string;
  source: Source;
  localClock: boolean;
  epochMs: number;
  startS: number;
  totalS: number;
  worldStartS: number;
  worldTotalS: number;
}

export interface ItemMeta {
  cc?: [lang: string, src: string][];
  ccNote?: string;
  geo?: string;
  dir?: string;
  burned?: string;
  sk?: string;
  en?: string;
  nfd?: boolean;
  from?: number;
}

export interface Item {
  pos: number;
  startS: number;
  durationS: number;
  source: Source;
  ref: string;
  file: string;
  title: string;
  year: number | null;
  meta: ItemMeta;
}

export interface Slot {
  item: Item;
  startMs: number;
  endMs: number;
}

export interface GuideRow {
  channel: Channel;
  slots: Slot[];
}
