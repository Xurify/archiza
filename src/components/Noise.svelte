<script lang="ts">
  import { onMount } from "svelte";
  import { staticNoise, type Noise } from "../lib/noise";

  let { on }: { on: boolean } = $props();
  let canvas: HTMLCanvasElement;
  let noise = $state<Noise>();
  let reducedMotion = $state(false);

  function inWorker(): Noise & { stop(): void } {
    const offscreen = canvas.transferControlToOffscreen();
    const worker = new Worker(new URL("../lib/noise.worker.ts", import.meta.url), { type: "module" });
    worker.postMessage({ canvas: offscreen }, [offscreen]);
    return {
      toggle: (active) => worker.postMessage({ on: active }),
      resize: (ratio) => worker.postMessage({ ratio }),
      stop: () => worker.terminate(),
    };
  }

  onMount(() => {
    const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = motionQuery.matches;
    const handleMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
    };
    motionQuery.addEventListener("change", handleMotionChange);

    const worker = "transferControlToOffscreen" in canvas ? inWorker() : undefined;
    const current = worker ?? staticNoise(canvas);
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) current.resize(height / width);
    });
    observer.observe(canvas);
    noise = current;
    return () => {
      motionQuery.removeEventListener("change", handleMotionChange);
      observer.disconnect();
      current.toggle(false);
      worker?.stop();
    };
  });

  $effect(() => noise?.toggle(on && !reducedMotion));
</script>

<canvas class="noise" class:on={on && !reducedMotion} bind:this={canvas} width="320" height="180" aria-hidden="true"></canvas>
