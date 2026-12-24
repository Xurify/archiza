const WIDTH = 320;
const FRAME_MS = 1000 / 60;
const FADE_MS = 300;

const nextFrame: (callback: (time: number) => void) => unknown =
  globalThis.requestAnimationFrame?.bind(globalThis) ?? ((callback) => setTimeout(() => callback(performance.now()), FRAME_MS));

export interface Noise {
  toggle(on: boolean): void;
  resize(ratio: number): void;
}

export function staticNoise(canvas: HTMLCanvasElement | OffscreenCanvas): Noise {
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  let image: ImageData;
  let pixels: Uint32Array;
  let running = false;
  let last = 0;
  let stopAt = Infinity;

  function draw() {
    const { width, height } = image;
    let i = 0;
    for (let y = 0; y < height; y++) {
      const gain = 0.9 + Math.random() * 0.2;
      let level = 0.5;
      for (let x = 0; x < width; x++) {
        level = level * 0.35 + (Math.random() + Math.random() + Math.random()) * 0.2167;
        const value = Math.min(255, Math.max(0, ((level - 0.5) * 2.3 + 0.5) * gain * 255)) | 0;
        pixels[i++] = 0xff000000 | (value * 0x010101);
      }
    }
    context.putImageData(image, 0, 0);
  }

  function loop(time: number) {
    if (time >= stopAt) return void (running = false);
    nextFrame(loop);
    if (time - last < FRAME_MS - 2) return;
    last = time;
    draw();
  }

  function resize(ratio: number) {
    canvas.width = WIDTH;
    canvas.height = Math.max(1, Math.round(WIDTH * ratio));
    image = context.createImageData(canvas.width, canvas.height);
    pixels = new Uint32Array(image.data.buffer);
    if (running) draw();
  }

  function toggle(on: boolean) {
    stopAt = on ? Infinity : performance.now() + FADE_MS;
    if (on && !running) {
      running = true;
      draw();
      nextFrame(loop);
    }
  }

  resize(canvas.height / canvas.width);
  return { toggle, resize };
}
