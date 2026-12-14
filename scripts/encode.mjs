// Run from the project root. Only the fixed, lowercase ASCII prompts are supported.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import * as ort from '../extension/vendor/ort.wasm.min.mjs';

function checked(file, digest) {
  const data = readFileSync(file);
  assert.equal(createHash('sha256').update(data).digest('hex'), digest, file);
  return data;
}
const { model } = JSON.parse(checked('.build/tokenizer.json',
  '72ed5c96db5729294468543e4bc75fce14ca63f58e37300290189ba1c1e52b85'));
const ranks = new Map(model.merges.map((pair, i) => [pair, i]));

function tokenize(word) {
  let pieces = [...word];
  pieces[pieces.length - 1] += '</w>';
  while (pieces.length > 1) {
    let rank = Infinity;
    for (let i = 1; i < pieces.length; i++) {
      const r = ranks.get(pieces[i - 1] + ' ' + pieces[i]);
      if (r < rank) rank = r;
    }
    if (rank === Infinity) break;
    const pair = model.merges[rank];
    const merged = [];
    for (let i = 0; i < pieces.length; i++) {
      if (pieces[i] + ' ' + pieces[i + 1] === pair) merged.push(pieces[i] + pieces[++i]);
      else merged.push(pieces[i]);
    }
    pieces = merged;
  }
  return pieces.map(p => model.vocab[p]);
}
assert.deepEqual(tokenize('dog'), [1929]);
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmBinary = readFileSync('extension/vendor/ort-wasm-simd-threaded.wasm');
const encoder = await ort.InferenceSession.create(checked('.build/text_model_quantized.onnx',
  'b8557b10e5c23a0126c6d2e6eba48d240484979007917d128953b31618a04211'));
const groups = JSON.parse(readFileSync('scripts/prompts.json'));
for (const prompts of Object.values(groups)) {
  for (const [index, text] of prompts.entries()) {
    assert.match(text, /^[a-z]+(?: [a-z]+)*$/);
    const ids = [49406, ...text.split(' ').flatMap(tokenize), 49407];
    assert.ok(ids.length <= 77);
    const input = new BigInt64Array(77);
    input.set(ids.map(BigInt));
    const output = await encoder.run({input_ids: new ort.Tensor('int64', input, [1, 77])});
    const vector = output.text_embeds.data;
    const norm = Math.hypot(...vector);
    assert.ok(vector.length === 512 && norm > 0 && Number.isFinite(norm));
    prompts[index] = Array.from(vector, x => Math.round(x / norm * 1e6) / 1e6);
  }
}
await encoder.release();
writeFileSync('extension/model/prompts.json', JSON.stringify(groups) + '\n');
