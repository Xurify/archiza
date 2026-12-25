<script lang="ts">
  import { pad2 } from "../lib/format";
  import type { ChannelSummary } from "../lib/types";

  interface Props {
    channel: ChannelSummary;
    muted: boolean;
    volume: number;
    crt: boolean;
    bigPicture: boolean;
    captionsOn: boolean;
    captionLangs: string[];
    captionLang?: string;
    onchannel: (step: number) => void;
    oncaptions: () => void;
    oncaptionlang: (lang: string) => void;
    onfullscreen: () => void;
    onbigpicture: () => void;
  }

  let {
    channel,
    muted = $bindable(),
    volume = $bindable(),
    crt = $bindable(),
    bigPicture,
    captionsOn,
    captionLangs,
    captionLang,
    onchannel,
    oncaptions,
    oncaptionlang,
    onfullscreen,
    onbigpicture,
  }: Props = $props();

  const hasCaptions = $derived(captionLangs.length > 0);
</script>

<div class="controls" role="toolbar" aria-label="Ovládanie televízora">
  <div class="group group-channel">
    <button type="button" class="btn" aria-label="Predchádzajúci kanál" title="Predchádzajúci kanál (↓)" onclick={() => onchannel(-1)}>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    <span class="tuned" aria-live="polite"><b>{pad2(channel.id)}</b><span class="tuned-name">{channel.name}</span></span>
    <button type="button" class="btn" aria-label="Ďalší kanál" title="Ďalší kanál (↑)" onclick={() => onchannel(1)}>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6" /></svg>
    </button>
  </div>

  <div class="group group-actions">
    <button
      type="button"
      class="btn"
      aria-label="Titulky"
      aria-pressed={captionsOn && hasCaptions}
      aria-disabled={!hasCaptions}
      title={hasCaptions ? "Titulky (C)" : "Titulky nie sú k dispozícii"}
      onclick={oncaptions}
    >
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" /></svg>
    </button>
    {#if captionLangs.length > 1}
      <select class="cc-lang" aria-label="Jazyk titulkov" value={captionLang} onchange={(event) => oncaptionlang(event.currentTarget.value)}>
        {#each captionLangs as lang}<option value={lang}>{lang.toUpperCase()}</option>{/each}
      </select>
    {/if}
    <button type="button" class="btn" aria-label={muted ? "Zapnúť zvuk" : "Stlmiť"} title="Zvuk (M)" onclick={() => (muted = !muted)}>
      {#if muted}
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5zM22 9l-6 6M16 9l6 6" /></svg>
      {:else}
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></svg>
      {/if}
    </button>
    <input class="vol" style:--level="{muted ? 0 : volume * 100}%" type="range" min="0" max="1" step="0.05" aria-label="Hlasitosť" bind:value={volume} oninput={() => volume > 0 && (muted = false)} />
    <button type="button" class="btn text" aria-pressed={crt} title="CRT riadky" onclick={() => (crt = !crt)}>CRT</button>
    <button type="button" class="btn btn-theater" aria-label="Veľký obraz" aria-pressed={bigPicture} title="Veľký obraz (V)" onclick={onbigpicture}>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2" /></svg>
    </button>
    <button type="button" class="btn" aria-label="Celá obrazovka" title="Celá obrazovka (F)" onclick={onfullscreen}>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>
    </button>
  </div>
</div>
