<script lang="ts">
  import { cueAt, cueLines, fetchCues, type Cue } from "../lib/captions";
  import { captionUrl, type StvrClip } from "../lib/sources";
  import type { Item } from "../lib/types";

  let { item, clip, lang, video, delay }: { item: Item; clip?: StvrClip; lang?: string; video: HTMLVideoElement; delay: number } = $props();

  let cues = $state.raw<Cue[]>([]);
  let failed = $state(false);
  let activeCue = $state<Cue>();

  const captionSource = $derived(item.meta.cc?.find(([language]) => language === lang)?.[1]);
  const url = $derived(captionSource && captionUrl(item, captionSource, clip));

  $effect(() => {
    cues = [];
    failed = false;
    activeCue = undefined;
    if (!url) return;
    let current = true;
    fetchCues(url)
      .then((loaded) => {
        if (current) cues = loaded;
      })
      .catch(() => {
        if (current) failed = true;
      });
    return () => {
      current = false;
    };
  });

  $effect(() => {
    const loadedCues = cues;
    const activeDelay = delay;
    if (!loadedCues.length) {
      activeCue = undefined;
      return;
    }
    const syncCue = () => {
      const nextCue = cueAt(loadedCues, video.currentTime - activeDelay);
      if (nextCue !== activeCue) activeCue = nextCue;
    };
    syncCue();
    let frame = requestAnimationFrame(function read() {
      syncCue();
      frame = requestAnimationFrame(read);
    });
    return () => cancelAnimationFrame(frame);
  });
</script>

{#if failed}
  <div class="subs" role="status" aria-live="polite" aria-atomic="true"><span>Titulky sa nepodarilo načítať. (Subtitles failed to load.)</span></div>
{:else if activeCue}
  <div class="subs" role="status" aria-live="polite" aria-atomic="true">
    {#each cueLines(activeCue.text) as line, lineIndex}
      {#if lineIndex}<br />{/if}<span>{line}</span>
    {/each}
  </div>
{/if}
