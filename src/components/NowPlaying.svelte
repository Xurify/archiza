<script lang="ts">
  import { duration, minutes, pad2, printedTime } from "../lib/format";
  import { captionLanguages, captionTitle, isBeta, isBetaItem, sourceName, sourcePageUrl, subtitlesLabel } from "../lib/sources";
  import type { ChannelSummary, Slot } from "../lib/types";

  let { channel, slot, next, now }: { channel: ChannelSummary; slot?: Slot; next: Slot[]; now: number } = $props();

  const item = $derived(slot?.item);
  const elapsed = $derived(slot ? (now - slot.startMs) / 1000 : 0);
  const langs = $derived(item ? captionLanguages(item) : []);
</script>

<div class="now">
  <p class="now-channel"><b>{pad2(channel.id)}</b> {channel.name}{#if isBeta(channel)} <span class="beta">BETA</span>{/if}</p>

  <h2>{item?.title ?? "—"}</h2>

  {#if item}
    <p class="now-meta">
      {#if item.year}<span>{item.year}</span>{/if}
      {#if langs.length}<span title={captionTitle(item)}>{subtitlesLabel(langs)}</span>{/if}
      {#if item.meta.burned}<span>{subtitlesLabel([item.meta.burned])} v obraze</span>{/if}
      {#if item.meta.dir}<span>{item.meta.dir}</span>{/if}
      <span><a href={sourcePageUrl(item)} target="_blank" rel="noopener">{sourceName(item)}</a>{#if isBetaItem(item) && !isBeta(channel)}<span class="beta">BETA</span>{/if}</span>
    </p>
    {#if item.meta.sk}<p class="desc" title={item.meta.en}>{item.meta.sk}</p>{/if}
  {/if}

  {#if slot && item}
    <div class="now-time">
      <div class="bar"><i style:transform="scaleX({elapsed / item.durationS})"></i></div>
      <p>
        <span>
          <span data-ms={slot.startMs} data-dot>{printedTime(slot.startMs)}</span>–<span data-ms={slot.startMs + item.durationS * 1000} data-dot>{printedTime(slot.startMs + item.durationS * 1000)}</span>
        </span>
        <span>{duration(elapsed)} z {duration(item.durationS)}</span>
      </p>
    </div>
  {/if}

  <h3 class="upnext-label">Potom</h3>
  <ol class="upnext">
    {#each next as { item: upcoming, startMs } (startMs)}
      <li>
        <span class="t" data-ms={startMs} data-dot>{printedTime(startMs)}</span>
        <span class="title" title={upcoming.title}>{upcoming.title}</span>
        {#if upcoming.meta.cc?.length}<abbr class="cc" title={captionTitle(upcoming)}>CC</abbr>{/if}
        <span class="ln">{minutes(upcoming.durationS)}</span>
      </li>
    {/each}
  </ol>
</div>
