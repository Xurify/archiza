<script lang="ts">
  import { flushSync, onMount } from "svelte";
  import { fetchGuide, fetchSchedule, tz } from "../lib/api";
  import { everySecond, syncClock } from "../lib/clock";
  import { pad2 } from "../lib/format";
  import { captionLanguages } from "../lib/sources";
  import { load, save } from "../lib/storage";
  import type { Stats } from "../lib/stats";
  import type { GuideRow, Slot, WireGuideRow, WireSlot } from "../lib/types";
  import { hydrateGuideRows, hydrateSlots } from "../lib/wire";
  import Controls from "./Controls.svelte";
  import Guide from "./Guide.svelte";
  import NowPlaying from "./NowPlaying.svelte";
  import Screen from "./Screen.svelte";
  import Tuning from "./Tuning.svelte";

  type Props = { rows: WireGuideRow[]; schedule: WireSlot[]; slug: string; tz: number; serverTime: number; stats: Stats };
  const initial: Props = $props();

  syncClock(initial.serverTime);

  const hydratedRows = hydrateGuideRows(initial.rows);
  const indexOf = (wanted: string) => rows.findIndex((row) => row.channel.slug === wanted);

  let rows = $state<GuideRow[]>(hydratedRows);
  let index = $state(Math.max(0, hydratedRows.findIndex((row) => row.channel.slug === initial.slug)));
  let schedule = $state<Slot[]>(hydrateSlots(initial.schedule));
  let now = $state(initial.serverTime);
  let powered = $state(false);
  let muted = $state(false);
  let volume = $state(load("volume", 0.8));
  let crt = $state(load("crt", true));
  let captionsOn = $state(load("captions", false));
  let captionPref = $state(load("captionLang", "sk"));
  let captionDelay = $state(0);
  let bigPicture = $state(false);
  let osd = $state<{ number?: string; text: string }>();
  let screen: Screen;
  let setElement: HTMLDivElement;

  const channel = $derived(rows[index].channel);
  const upcoming = $derived(rows[index].slots.filter((entry) => entry.endMs > now));
  const scheduleNow = $derived(schedule.filter((entry) => entry.endMs > now));
  const activeSlots = $derived(scheduleNow.length ? scheduleNow : upcoming);
  const slot = $derived(activeSlots[0]?.startMs <= now ? activeSlots[0] : undefined);
  const captionLangs = $derived(slot ? captionLanguages(slot.item) : []);
  const captionLang = $derived(captionLangs.includes(captionPref) ? captionPref : captionLangs[0]);
  const minute = $derived(Math.floor(now / 60000) * 60000);
  const loading = $derived(rows[index].slots.length === 0);

  $effect(() => save("volume", volume));
  $effect(() => save("crt", crt));
  $effect(() => save("captions", captionsOn));
  $effect(() => save("captionLang", captionPref));

  let osdTimer: ReturnType<typeof setTimeout>;
  function showOsd(text: string, number?: string, ms = 1800) {
    osd = { text, number };
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => (osd = undefined), ms);
  }

  async function refreshGuide() {
    rows = await fetchGuide();
  }

  async function refreshSchedule() {
    const wanted = channel.slug;
    const slots = await fetchSchedule(wanted);
    if (channel.slug === wanted) schedule = slots;
  }

  function tune(next: number) {
    index = (next + rows.length) % rows.length;
    schedule = [];
    captionDelay = 0;
    document.cookie = `channel=${channel.slug}; path=/; max-age=31536000; samesite=lax`;
    history.replaceState(null, "", `/kanal/${channel.slug}${location.search}`);
    document.title = `${channel.name} · Archíza`;
    if (powered) showOsd(channel.name, pad2(channel.id), 2600);
    refreshSchedule();
  }

  function toggleBigPicture(on = !bigPicture) {
    const apply = () => flushSync(() => (bigPicture = on));
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
    document.startViewTransition(apply);
  }

  function powerOn() {
    if (powered) return;
    powered = true;
    muted = false;
    showOsd(channel.name, pad2(channel.id), 2600);
  }

  function tuneAndPower(next: number, scrollToSet = false) {
    powerOn();
    tune(next);
    if (scrollToSet && setElement && setElement.getBoundingClientRect().top < -24) {
      const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
      setElement.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    }
  }

  function toggleCaptions() {
    if (!captionLangs.length) return showOsd("Titulky nie sú k dispozícii");
    captionsOn = !captionsOn;
    showOsd(captionsOn ? `Titulky: ${captionLang?.toUpperCase()}` : "Titulky vypnuté");
  }

  function nudgeCaptions(seconds: number) {
    if (!captionsOn || !captionLang) return;
    captionDelay = Math.round((captionDelay + seconds) * 10) / 10;
    showOsd(`Posun titulkov ${captionDelay > 0 ? "+" : ""}${captionDelay.toFixed(1)} s`);
  }

  let digits = "";
  let digitTimer: ReturnType<typeof setTimeout>;
  function typeDigit(digit: string) {
    digits = (digits + digit).slice(-2);
    clearTimeout(digitTimer);
    showOsd("", digits.padEnd(2, "-"), 1500);
    const go = () => {
      const target = rows.findIndex((r) => r.channel.id === Number(digits));
      digits = "";
      if (target >= 0) tuneAndPower(target);
    };
    if (digits.length === 2 || Number(digits) * 10 > rows.length) go();
    else digitTimer = setTimeout(go, 1300);
  }

  function onkeydown(event: KeyboardEvent) {
    if ((event.target as HTMLElement).closest("input, textarea, select")) return;
    const key = event.key;
    if (!powered && (key === "Enter" || key === " ")) powerOn();
    else if (key === "ArrowUp" || key === "PageUp") tuneAndPower(index + 1);
    else if (key === "ArrowDown" || key === "PageDown") tuneAndPower(index - 1);
    else if (/^[0-9]$/.test(key)) typeDigit(key);
    else if (key === "m" || key === "M") muted = !muted;
    else if (key === "c" || key === "C") toggleCaptions();
    else if (key === "[") nudgeCaptions(-0.5);
    else if (key === "]") nudgeCaptions(0.5);
    else if (key === "f" || key === "F") screen.toggleFullscreen();
    else if (key === "v" || key === "V") toggleBigPicture();
    else if (key === "Escape" && bigPicture) toggleBigPicture(false);
    else return;
    event.preventDefault();
  }

  onMount(() => {
    if (tz() !== initial.tz || loading) {
      refreshSchedule();
      refreshGuide();
    }
    const stopTicking = everySecond((ms) => (now = ms));
    const refresh = setInterval(() => {
      refreshGuide();
      refreshSchedule();
    }, 15 * 60 * 1000);
    return () => {
      stopTicking();
      clearInterval(refresh);
    };
  });
</script>

<svelte:window {onkeydown} />

<main class="app" class:theater={bigPicture}>
  <section class="stage">
    <div class="set" bind:this={setElement}>
      <div class="bezel">
        <Screen
          bind:this={screen}
          bind:muted
          bind:volume
          {channel}
          {slot}
          {powered}
          {crt}
          captionLang={captionsOn ? captionLang : undefined}
          {captionDelay}
          {osd}
          stats={initial.stats}
          onpower={powerOn}
        />
      </div>
      <Controls
        {channel}
        bind:muted
        bind:volume
        bind:crt
        {bigPicture}
        {captionsOn}
        {captionLangs}
        {captionLang}
        onchannel={(step) => tuneAndPower(index + step)}
        oncaptions={toggleCaptions}
        oncaptionlang={(lang) => {
          captionPref = lang;
          captionsOn = true;
        }}
        onfullscreen={() => screen.toggleFullscreen()}
        onbigpicture={() => toggleBigPicture()}
      />
    </div>
    {#if !bigPicture}
      <div class="info paper">
        {#if loading}
          <Tuning />
        {:else}
          <NowPlaying {channel} {slot} next={(scheduleNow.length ? scheduleNow : upcoming).slice(1)} {now} />
        {/if}
      </div>
    {/if}
  </section>

  <Guide {rows} current={index} now={minute} ontune={(next) => tuneAndPower(next, true)} />
</main>
