<script lang="ts">
  import type Hls from "hls.js/light";
  import { onMount, untrack } from "svelte";
  import { serverNow } from "../lib/clock";
  import { fetchStvrClip, fileUrl, hlsUrl, type StvrClip } from "../lib/sources";
  import type { Stats } from "../lib/stats";
  import type { ChannelSummary, Slot } from "../lib/types";
  import { CHANNELS, counted, HOURS, pad2, PROGRAMMES } from "../lib/format";
  import { hiss, powerThump } from "../lib/sound";
  import { loadYouTube, type YtPlayer } from "../lib/youtube";
  import Captions from "./Captions.svelte";
  import Noise from "./Noise.svelte";

  interface Props {
    channel: ChannelSummary;
    slot?: Slot;
    powered: boolean;
    muted: boolean;
    volume: number;
    crt: boolean;
    captionLang?: string;
    captionDelay: number;
    osd?: { number?: string; text: string };
    stats: Stats;
    onpower: () => void;
  }

  let { channel, slot, powered, muted = $bindable(), volume = $bindable(), crt, captionLang, captionDelay, osd, stats, onpower }: Props = $props();

  $effect(() => {
    if (powered) untrack(() => !muted && powerThump(volume));
  });

  $effect(() => {
    if (noisy && powered && !muted) return untrack(() => hiss(volume));
  });

  const shortcuts: [string[], string][] = [
    [["↑", "↓"], "kanál"],
    [["01–99"], "číslo kanála"],
    [["M"], "zvuk"],
    [["C"], "titulky"],
    [["[", "]"], "posun titulkov"],
    [["V"], "veľký obraz"],
    [["F"], "celá obrazovka"],
  ];

  let screen: HTMLDivElement;
  let video: HTMLVideoElement;
  let hls: Hls | null = null;
  let ytHost: HTMLDivElement;
  let yt: YtPlayer | null = null;
  let ytReady = false;
  let ytActive = $state(false);
  let clip = $state<StvrClip>();
  let noisy = $state(false);
  let fault = $state(false);
  let watchdog: ReturnType<typeof setTimeout>;

  const key = $derived(powered && slot ? `${channel.id}:${slot.item.pos}:${Math.round(slot.startMs / 1000)}` : "");
  const liveOffset = () => (slot ? (serverNow() - slot.startMs) / 1000 + (slot.item.meta.from ?? 0) : 0);

  export function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else screen.requestFullscreen?.().catch(() => {});
  }

  function fail() {
    clearTimeout(watchdog);
    noisy = false;
    fault = true;
    if (yt) dropYouTube();
  }

  function dropYouTube() {
    yt?.destroy();
    yt = null;
    ytReady = false;
    ytActive = false;
  }

  function moreThanHalfVisible() {
    const box = screen.getBoundingClientRect();
    const width = Math.min(box.right, innerWidth) - Math.max(box.left, 0);
    const height = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
    return width > 0 && height > 0 && width * height > (box.width * box.height) / 2;
  }

  const whenMoreThanHalfVisible = () =>
    new Promise<void>((resolve) => {
      if (moreThanHalfVisible()) return resolve();
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.intersectionRatio <= 0.5) return;
          observer.disconnect();
          resolve();
        },
        { threshold: 0.51 },
      );
      observer.observe(screen);
    });

  function applyVolume() {
    if (!yt || !ytReady) return;
    yt.setVolume(Math.round(volume * 100));
    if (muted) yt.mute();
    else yt.unMute();
  }

  $effect(() => {
    void [volume, muted];
    untrack(applyVolume);
  });

  // YouTube's embed rules forbid anything drawn over the player, so the player is only mounted once our
  // static has run and the screen is more than half on view, and nothing of ours is layered on it after that.
  async function loadYouTubeItem(loading: string, item: Slot["item"]) {
    clearTimeout(watchdog);
    try {
      const [YT] = await Promise.all([loadYouTube(), new Promise((resolve) => setTimeout(resolve, 900))]);
      if (key !== loading) return;
      await whenMoreThanHalfVisible();
      if (key !== loading) return;
      noisy = false;
      ytActive = true;
      const mount = document.createElement("div");
      ytHost.replaceChildren(mount);
      const player: YtPlayer = new YT.Player(mount, {
        width: "100%",
        height: "100%",
        videoId: item.ref,
        playerVars: { autoplay: 1, mute: 1, controls: 0, playsinline: 1, rel: 0, disablekb: 1, iv_load_policy: 3, start: Math.floor(liveOffset()) },
        events: {
          onReady: () => {
            if (yt !== player) return;
            ytReady = true;
            clearTimeout(watchdog);
            applyVolume();
            player.playVideo();
            setTimeout(() => {
              if (yt !== player || ![YT.PlayerState.UNSTARTED, YT.PlayerState.CUED].includes(player.getPlayerState())) return;
              muted = true;
              player.mute();
              player.playVideo();
            }, 2500);
          },
          onStateChange: ({ data }: { data: number }) => {
            if (yt === player && data === YT.PlayerState.PLAYING) fault = false;
          },
          onError: () => yt === player && fail(),
        },
      });
      yt = player;
      watchdog = setTimeout(() => yt === player && !ytReady && fail(), 15000);
    } catch {
      if (key === loading) fail();
    }
  }

  async function load(loading: string, item: Slot["item"]) {
    hls?.destroy();
    hls = null;
    dropYouTube();
    clip = undefined;
    fault = false;
    noisy = true;
    clearTimeout(watchdog);
    watchdog = setTimeout(() => video.readyState < 2 && fail(), 15000);

    if (item.source === "archive" || item.source === "lindat") {
      video.src = fileUrl(item);
      return;
    }

    video.removeAttribute("src");
    if (item.source === "yt") {
      video.load();
      return loadYouTubeItem(loading, item);
    }
    try {
      const loaded = await fetchStvrClip(item);
      const src = hlsUrl(loaded);
      if (!src) throw new Error("no stream");
      const { default: Hls } = await import("hls.js/light");
      if (key !== loading) return;
      clip = loaded;
      if (Hls.isSupported()) {
        hls = new Hls({ maxBufferLength: 30 });
        hls.on(Hls.Events.ERROR, (_, data) => data.fatal && fail());
        hls.loadSource(src);
        hls.attachMedia(video);
      } else {
        video.src = src;
      }
    } catch {
      if (key === loading) fail();
    }
  }

  $effect(() => {
    if (key) untrack(() => load(key, slot!.item));
  });

  function seekToLive() {
    const offset = liveOffset();
    video.currentTime = Math.min(offset, (video.duration || offset + 1) - 0.5);
    video.play().catch(() => {
      muted = true;
      video.play().catch(() => {});
    });
  }

  function keepYouTubeInSync(player: YtPlayer) {
    const offset = liveOffset();
    if (Math.abs(player.getCurrentTime() - offset) > 8 && offset < (player.getDuration() || Infinity)) player.seekTo(offset, true);
    if (player.getPlayerState() === window.YT?.PlayerState.PAUSED) player.playVideo();
  }

  function keepInSync() {
    if (yt && ytReady) return key && keepYouTubeInSync(yt);
    if (!key || video.readyState < 2 || video.seeking) return;
    const offset = liveOffset();
    if (Math.abs(video.currentTime - offset) > 8 && offset < (video.duration || Infinity)) video.currentTime = offset;
    if (video.paused && !video.ended) video.play().catch(() => {});
  }

  onMount(() => {
    const timer = setInterval(keepInSync, 1000);
    return () => {
      clearInterval(timer);
      clearTimeout(watchdog);
      hls?.destroy();
      yt?.destroy();
    };
  });
</script>

<div class="screen" class:crt class:yt={ytActive} bind:this={screen}>
  <video
    bind:this={video}
    hidden={ytActive}
    bind:muted
    bind:volume
    playsinline
    preload="auto"
    onloadedmetadata={seekToLive}
    onplaying={() => {
      clearTimeout(watchdog);
      fault = false;
      noisy = false;
    }}
    onwaiting={() => (noisy = true)}
    onended={() => (noisy = true)}
    onerror={() => key && fail()}
  ></video>
  <div class="yt-player" hidden={!ytActive} bind:this={ytHost}></div>
  {#if !ytActive}
    <Noise on={noisy} />
    {#if powered}<div class="poweron" aria-hidden="true"></div>{/if}
  {/if}

  {#if fault}
    <div class="fault">
      <div class="testcard">
        <div class="circle">
          <div><strong>PORUCHA</strong><span>Porucha nie je na vašom prijímači.<br />Prepnite kanál alebo chvíľu počkajte.</span></div>
        </div>
      </div>
    </div>
  {/if}

  {#if slot && captionLang}
    <Captions item={slot.item} {clip} lang={captionLang} {video} delay={captionDelay} />
  {/if}

  {#if !ytActive}
    <div class="bug"><b>●</b> {pad2(channel.id)} {channel.name}</div>
    <div class="osd" class:on={osd}>
      {osd?.number ?? ""}<small>{osd?.text ?? ""}</small>
    </div>
  {/if}

  {#if !powered}
    <div class="power">
      <div>
        <div class="ptop">VITAJTE · welcome</div>
        <h1>Zapnite televízor</h1>
        <div class="pstats">{counted(stats.channels, CHANNELS)} · {counted(stats.items, PROGRAMMES)} · {counted(stats.hours, HOURS)}</div>
        <p>
          Kanály slovenských a českých filmov, seriálov, večerníčkov, správ, starých reklám, súťaží a dabovaných kreslených seriálov.
          Vysiela sa nonstop.
          <span class="en">Turn on the TV. Slovak and Czech films, series, bedtime cartoons, news, old ads and game shows. Always live.</span>
        </p>
        <button class="btn-power" onclick={onpower}>
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0" /></svg>
          ZAPNÚŤ
        </button>
        <ul class="keys" aria-label="Klávesové skratky">
          {#each shortcuts as [keys, label]}
            <li>{#each keys as key}<kbd>{key}</kbd>{/each}<span>{label}</span></li>
          {/each}
        </ul>
      </div>
    </div>
  {/if}
</div>
