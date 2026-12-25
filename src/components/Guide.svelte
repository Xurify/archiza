<script lang="ts">
  import { hourMinute, pad2 } from "../lib/format";
  import { captionTitle, isBeta } from "../lib/sources";
  import type { GuideRow, Slot } from "../lib/types";

  let { rows, current, now, ontune }: { rows: GuideRow[]; current: number; now: number; ontune: (index: number) => void } = $props();

  let scroller: HTMLDivElement;

  const HALF_HOUR = 30 * 60 * 1000;
  const SPAN = 6 * HALF_HOUR;

  const start = $derived(Math.floor(now / HALF_HOUR) * HALF_HOUR);
  const ticks = $derived(Array.from({ length: 6 }, (_, i) => start + i * HALF_HOUR));
  const percent = (ms: number) => ((ms - start) / SPAN) * 100;

  const MIN_WIDTH = 1.2;

  function cells(row: GuideRow) {
    const result: { slot: Slot; left: number; width: number; live: boolean }[] = [];
    let carriedLeft: number | undefined;
    for (const slot of row.slots) {
      if (slot.endMs <= start || slot.startMs >= start + SPAN) continue;
      const left = Math.max(0, percent(slot.startMs));
      const right = Math.min(100, percent(slot.endMs));
      const live = slot.startMs <= now && now < slot.endMs;
      const last = result.at(-1);
      if (right - left < MIN_WIDTH) {
        if (last) {
          last.width = right - last.left;
          last.live ||= live;
        } else carriedLeft ??= left;
        continue;
      }
      const from = carriedLeft ?? left;
      result.push({ slot, left: from, width: right - from, live });
      carriedLeft = undefined;
    }
    return result;
  }

  let mounted = false;
  $effect(() => {
    const row = scroller.querySelectorAll<HTMLElement>(".grow")[current];
    if (mounted && row) {
      const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
      scroller.scrollTo({
        top: row.offsetTop - scroller.clientHeight / 2 + row.offsetHeight / 2,
        behavior: reducedMotion ? "auto" : "smooth",
      });
    }
    mounted = true;
  });
</script>

<section class="guide" aria-label="Televízny program">
  <div class="gwrap" bind:this={scroller}>
    <div class="grid">
      <div class="gtimes">
        <div class="gcorner" aria-hidden="true"></div>
        <div class="track">
          {#each ticks as tick}<span style:left="{percent(tick)}%" data-ms={tick}>{hourMinute(tick)}</span>{/each}
        </div>
      </div>
      {#each rows as row, rowIndex (row.channel.id)}
        <div class="grow" class:on={rowIndex === current}>
          <button
            type="button"
            class="glabel"
            aria-pressed={rowIndex === current}
            title={row.channel.en}
            onclick={() => ontune(rowIndex)}
          >
            <span class="chnum">{pad2(row.channel.id)}</span><span class="chname">{row.channel.name}</span>{#if isBeta(row.channel)}<span class="beta">BETA</span>{/if}
          </button>
          <div class="gtrack" onclick={() => ontune(rowIndex)}>
            {#if row.slots.length === 0}<div class="gnoise"></div>{/if}
            {#each cells(row) as { slot, left, width, live } (slot.startMs)}
              <div class="gcell" class:cur={live} style:left="{left}%" style:width="calc({width}% - 2px)" title={[`${hourMinute(slot.startMs)} ${slot.item.title}`, slot.item.meta.cc?.length && captionTitle(slot.item)].filter(Boolean).join("\n")}>
                {#if width >= 2.6}<span class="gt" data-ms={slot.startMs}>{hourMinute(slot.startMs)}{#if slot.item.meta.cc?.length}<i class="gcc">CC</i>{/if}</span>{slot.item.title}{/if}
              </div>
            {/each}
          </div>
        </div>
      {/each}
      <div class="nowline" style:left="calc(var(--label) + (100% - var(--label)) * {percent(now) / 100})"></div>
    </div>
  </div>
</section>
