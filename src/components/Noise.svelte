<script lang="ts">
  import { onMount } from "svelte";
  import { staticNoise, type Noise } from "../lib/noise";

  let { on }: { on: boolean } = $props();
  let canvas: HTMLCanvasElement;
  let noise = $state<Noise>();

  function inWorker(): Noise & { stop(): void } {
    const offscreen = canvas.transferControlToOffscreen();
    const worker = new Worker(new URL("../lib/noise.worker.ts", import.meta.url), { type: "module" });
    worker.postMessage({ canvas: offscreen }, [offscreen]);
    return {
      toggle: (on) => worker.postMessage({ on }),
      resize: (ratio) => worker.postMessage({ ratio }),
      stop: () => worker.terminate(),
    };
  }

  onMount(() => {
    const worker = "transferControlToOffscreen" in canvas ? inWorker() : undefined;
    const current = worker ?? staticNoise(canvas);
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) current.resize(height / width);
    });
    observer.observe(canvas);
    noise = current;
    return () => {
      observer.disconnect();
      current.toggle(false);
      worker?.stop();
    };
  });

  $effect(() => noise?.toggle(on));
</script>

<canvas class="noise" class:on bind:this={canvas} width="320" height="180" aria-hidden="true"></canvas>
