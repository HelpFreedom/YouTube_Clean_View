import * as ort from './vendor/ort.wasm.min.mjs';
import { scoreImage } from './score.mjs';

const size = 256;
const area = size * size;
const canvas = new OffscreenCanvas(size, size);
const context = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
const pixels = new Float32Array(3 * area);
const tensor = new ort.Tensor('float32', pixels, [1, 3, size, size]);
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(4, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2))) : 1;

const ready = Promise.all([
  ort.InferenceSession.create('model/vision.onnx', { executionProviders: ['wasm'] }),
  fetch('model/prompts.json').then(response => response.json())
]);
// Handle failures even during warmup before the first image arrives.
ready.catch(() => postMessage({ fatal: true }));

function prepare(image) {
  // Keep more of both edges than a square center crop on 16:9 cards.
  const w = Math.min(image.width, image.height * 4 / 3);
  const h = Math.min(image.height, image.width * 4 / 3);
  context.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  for (let i = 0; i < area; i++) {
    pixels[i] = data[4 * i] / 255;
    pixels[area + i] = data[4 * i + 1] / 255;
    pixels[2 * area + i] = data[4 * i + 2] / 255;
  }
}

// Reuse the tensor and avoid concurrent calls on one inference session.
let tail = Promise.resolve();
self.onmessage = ({ data: { key, bytes } }) => {
  tail = tail.then(async () => {
    const [model, prompts] = await ready;
    let image;
    try {
      image = await createImageBitmap(new Blob([bytes]));
      if (image.width * image.height > 4096 * 2160) throw new Error('Image too large');
      prepare(image);
    } catch {
      postMessage({ key, error: 'image' });
      return;
    } finally {
      image?.close();
    }
    const started = performance.now();
    const result = await model.run({ pixel_values: tensor });
    const score = scoreImage(result.image_embeds.data, prompts);
    postMessage({ key, score, ms: Math.round(performance.now() - started) });
  }).catch(() => postMessage({ key, error: 'model' }));
};
