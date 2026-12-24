import { staticNoise, type Noise } from "./noise";

let noise: Noise;

onmessage = ({ data }) => {
  if (data.canvas) noise = staticNoise(data.canvas);
  if (data.ratio) noise.resize(data.ratio);
  if ("on" in data) noise.toggle(data.on);
};
