export type Source = "archive" | "stvr" | "yt" | "lindat";

export interface ChannelSummary {
  id: number;
  slug: string;
  name: string;
  en: string;
  source: Source;
}

export interface Channel extends ChannelSummary {
  tag: string;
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
  channel: ChannelSummary;
  slots: Slot[];
}

export interface WireItem {
  pos?: number;
  durationS: number;
  source?: Source;
  ref?: string;
  file?: string;
  title: string;
  year?: number;
  meta?: ItemMeta;
}

export interface WireSlot {
  startMs: number;
  item: WireItem;
}

export interface WireGuideRow {
  channel: ChannelSummary;
  slots: WireSlot[];
}
