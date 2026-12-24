<script lang="ts">
  import { cueAt, cueLines, fetchCues, type Cue } from "../lib/captions";
  import { captionUrl, type StvrClip } from "../lib/sources";
  import type { Item } from "../lib/types";

  let { item, clip, lang, video, delay }: { item: Item; clip?: StvrClip; lang?: string; video: HTMLVideoElement; delay: number } = $props();

  let cues = $state<Cue[]>([]);
  let failed = $state(false);
  let time = $state(0);

  const src = $derived(item.meta.cc?.find(([l]) => l === lang)?.[1]);
  const url = $derived(src && captionUrl(item, src, clip));
  const cue = $derived(cueAt(cues, time - delay));

  $effect(() => {
    cues = [];
    failed = false;
    if (!url) return;
    let current = true;
    fetchCues(url)
      .then((loaded) => current && (cues = loaded))
      .catch(() => current && (failed = true));
    return () => (current = false);
  });

  $effect(() => {
    let frame = requestAnimationFrame(function read() {
      time = video.currentTime;
      frame = requestAnimationFrame(read);
    });
    return () => cancelAnimationFrame(frame);
  });
</script>

{#if failed}
  <div class="subs"><span>Titulky sa nepodarilo načítať. (Subtitles failed to load.)</span></div>
{:else if cue}
  <div class="subs">
    {#each cueLines(cue.text) as line, i}
      {#if i}<br />{/if}<span>{line}</span>
    {/each}
  </div>
{/if}
