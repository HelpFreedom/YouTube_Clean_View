# YouTube Clean View

[Русский](README.md) · **English**

<p>
  <a href="https://www.youtube.com/@Black_Triangle"><img src=".github/channels/youtube.svg" alt="YouTube · Black Triangle" width="132" height="36"></a>
  <a href="https://t.me/black_triangle_tg"><img src=".github/channels/telegram.svg" alt="Telegram · Black Triangle" width="132" height="36"></a>
  <a href="https://max.ru/black_triangle_tg"><img src=".github/channels/max.svg" alt="MAX · Black Triangle" width="132" height="36"></a>
  <a href="https://vkvideo.ru/@club236684424"><img src=".github/channels/vk-video-en.svg" alt="VK Video · Black Triangle" width="132" height="36"></a>
</p>

A desktop Chrome extension that detects sexualized thumbnails on YouTube. Blur the image, replace it with a placeholder, or remove the entire video card from the feed. You can adjust sensitivity while looking at the same page.

**MobileCLIP-S0** runs on your computer. You don't need a cloud API, a subscription, a separate server, or a labeled dataset. The extension evaluates static thumbnails. It doesn't analyze video frames, audio, titles, or comments.

> **Version 0.1.0 · research prototype.** The bundled Apple model weights are restricted to research use. Review the [model license](extension/model/LICENSE_MODELS) before running the extension.

## Installation

Use **Chrome 148 or later** on a desktop computer. The [extension folder](extension/) contains everything needed to run the filter. Installation requires no build step, Node.js, or Python.

1. Select **Code → Download ZIP** on GitHub and extract the repository to a permanent location. You can also use an existing checkout.
2. Enter `chrome://extensions/` in the address bar and enable **Developer mode**.
3. Click **Load unpacked** and select the **`extension/`** directory. It should contain [manifest.json](extension/manifest.json) directly.
4. Reload any open [YouTube](https://www.youtube.com/) tabs. Pin YouTube Clean View in Chrome’s extensions menu for quick access to the slider.

Keep the selected folder in place. To update the extension after changing its files, click the reload icon on its card in `chrome://extensions/`, then refresh YouTube. You can disable or remove the extension on the same Chrome page.

## Getting started

<img src="docs/menu.png" width="300" align="right" alt="Russian popup with sensitivity set to 65 percent and blur mode selected">

The interface is currently in Russian. Open a feed or search page with a mix of thumbnails, click the extension icon, and wait for the first results. Move the slider while watching the same cards.

- **Чувствительность** means sensitivity. Start at **65%**. The percentage controls the decision threshold and does not represent a probability.
- Move **left** if too many ordinary videos disappear. Move **right** if the filter misses images you'd prefer to hide.
- **Скрыто N из M** counts hidden cards out of the cards scored in the current tab. This may include cards just outside the viewport. **В очереди** counts pending items. **Без оценки** counts items the extension could not score.

Previously scored cards update without another model run. Chrome stores preferences in the local profile and applies them across open YouTube tabs.

Use the **top switch** to pause filtering. **Сбросить** restores the defaults and turns the filter back on.

<br clear="right">

### Choosing an action

| Popup label | What stays in the feed | How to restore the thumbnail |
| --- | --- | --- |
| **Размыть** · Blur, default | Blurred image, title, and link | Click **Показать** (Show) |
| **Заглушка** · Placeholder | Solid background, title, and link | Click **Показать** (Show) |
| **Скрыть ролик** · Hide video | The entire card disappears, freeing up space | Lower sensitivity, change modes, or turn off filtering |

Three additional options are on by default.

- **Прикрывать до проверки** covers thumbnails during analysis. If processing fails, a placeholder reads **Не удалось проверить** (Could not check). With this option off, the original stays visible while the filter runs and if a check fails.
- **Кнопка «Показать» на превью** lets you reveal a single thumbnail until the card or image changes or you reload the page. The button is unavailable when the entire card is hidden.
- **Скрывать анимацию при наведении** suppresses hover previews for covered cards. The main video player remains available.

## Data and permissions

The content script runs only on `https://www.youtube.com/*`. The [manifest](extension/manifest.json) requests two permissions.

| Permission | Purpose |
| --- | --- |
| `storage` | Save preferences in `chrome.storage.local` and apply changes to open tabs |
| `offscreen` | Share a model worker across tabs and keep inference off the page's main thread |

The extension includes the model, text embeddings, and ONNX Runtime Web. It does not upload images or scores to an external classification service, send telemetry, or download executable code at runtime.

**YouTube still receives network requests.** To read pixels, the extension may request the thumbnail again from `i.ytimg.com` or `i1.ytimg.com` through `i4.ytimg.com`. Only specific HTTPS video thumbnail paths and JPEG, WebP, or AVIF images up to 2 MiB are accepted. Requests omit credentials and the Referer header. Redirects are rejected.

Each tab caches up to 1,500 scores by URL in memory for up to ten minutes. A shared cache holds up to 3,000 scores keyed by the SHA-256 digest of the image bytes. The extension does not persist thumbnails, browsing history, or scores. Chrome may use its own HTTP cache.

## How filtering works

1. The [content script](extension/content.js) detects new cards and image changes. It prioritizes visible thumbnails and looks slightly beyond the viewport.
2. An [offscreen document](extension/offscreen.js) checks the image digest against the shared cache and combines duplicate requests across tabs.
3. A [worker](extension/inference.mjs) crops the image around its center, resizes it to 256 × 256, and computes a 512-dimensional embedding. ONNX Runtime Web runs on the CPU via WebAssembly using up to four threads. The worker unloads after five minutes of inactivity.
4. The [scoring function](extension/score.mjs) compares the embedding with [text descriptions](scripts/prompts.json) of poses, framing, and ordinary scenes. It combines the three closest descriptions in each group. Strong matches to ordinary scenes reduce the score.
5. The slider sets the [decision threshold](extension/shared.js). Changing sensitivity or display mode reapplies the decision to already scored cards.

### Limitations and evaluation

The filter can hide an ordinary portrait or miss suggestive framing. Sports and fashion thumbnails can be particularly sensitive to cropping. A thumbnail may also misrepresent the contents of the video.

Testing covered search results, scrolling, Shorts cards, a channel page, and sidebar recommendations in Chrome 158. Mobile YouTube, embedded players, moving video frames, and nonstandard background images are outside the tested scope. YouTube layout changes can affect detection.

In a small check at 65% sensitivity, the filter hid one ordinary portrait among 64 additional public thumbnails. Median inference time was 86 ms per image. The first result including startup took about 550 ms, excluding network time. These are observations from one run. Performance and error rates vary with hardware, load, and the feed.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| Chrome can't find the manifest | Select the repository's nested `extension/` folder. If you used the project packaging script, the extracted archive already has its manifest at the top level |
| The counter stays empty | Reload the tab after installation. Check that the filter is on, it has access to `www.youtube.com`, and the page contains video cards |
| **Без оценки** keeps increasing | Check access to YouTube thumbnail hosts, then verify the bundled files as described below. Replace damaged files from a trusted copy |
| Blank spaces appear during fast scrolling | Let the queue finish. If you accept seeing the original image briefly, turn off **Прикрывать до проверки** |

## Development and packaging

Run these commands from the repository root. Tested on Linux with Node.js 26, Python 3.14, and `google-chrome-stable`. No npm installation is required.

```bash
(cd extension && sha256sum -c ../scripts/assets.sha256)
node tests/filter.test.mjs
node tests/smoke.mjs
python3 -IB scripts/package.py
(cd dist && sha256sum -c YouTube-Clean-View.zip.sha256)
```

- [Unit tests](tests/filter.test.mjs) cover permissions, thumbnail URLs, preferences, the threshold, and text embeddings.
- The [browser test](tests/smoke.mjs) starts a temporary Chrome profile and serves local fixtures in place of live YouTube responses. For additional coverage of all three actions and the reveal button, supply a JPEG expected to trigger the filter at 65% with `node tests/smoke.mjs .build/example.jpg`. The test saves the popup screenshot to `.build/popup.png`.
- The [packaging script](scripts/package.py) verifies [asset digests](scripts/assets.sha256), the file list, and ZIP integrity. It produces `dist/YouTube-Clean-View.zip` and a SHA-256 checksum file. Extract the ZIP and select the folder containing the manifest in Chrome.

### Changing the text descriptions

The text encoder is only needed to regenerate the embeddings. Skip this step when installing an existing build.

1. From the [pinned model revision](https://huggingface.co/Xenova/mobileclip_s0/tree/757d59c9c6870a76a4b0306f05f5061bca15c39f), place `tokenizer.json` and `onnx/text_model_quantized.onnx` directly in `.build/`.
2. Edit [scripts/prompts.json](scripts/prompts.json). Use lowercase English letters and single spaces. Keep at least three descriptions per group.
3. Run `node scripts/encode.mjs`. It verifies the input hashes and regenerates `extension/model/prompts.json`.
4. Rerun the tests and check representative images. If the embedding changes are intentional, update only the `model/prompts.json` entry in `scripts/assets.sha256` using the output of `sha256sum extension/model/prompts.json`.

## Model and third-party components

- [Apple MobileCLIP-S0](https://huggingface.co/apple/MobileCLIP-S0) is bundled as an [ONNX export by Xenova](https://huggingface.co/Xenova/mobileclip_s0/tree/757d59c9c6870a76a4b0306f05f5061bca15c39f/onnx). The FP32 vision encoder is unchanged and stored as `vision.onnx`. The [Apple model license](extension/model/LICENSE_MODELS) applies.
- [ONNX Runtime Web 1.31.1](https://registry.npmjs.org/onnxruntime-web/1.31.1) is distributed under the [MIT license](extension/vendor/LICENSE). The runtime files come from `package/dist/` in the npm package.
- [Component provenance](extension/NOTICE.txt) · [MobileCLIP acknowledgements](extension/model/ACKNOWLEDGEMENTS) · [ONNX Runtime notices](extension/vendor/ThirdPartyNotices.txt)

## Contributors

- **Black Triangle** — project owner, concept, and filter requirements.
- **Codex** — OpenAI's AI assistant for implementation, testing, and documentation.
