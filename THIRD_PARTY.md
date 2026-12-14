# Third-party components

| Component | Version | Licence | Source |
| --- | --- | --- | --- |
| React, React DOM | 18.3.1 | MIT | https://react.dev |
| Zustand | 4.5.5 | MIT | https://github.com/pmndrs/zustand |
| Workbox (precaching, routing) | 7.3.0 | MIT | https://developer.chrome.com/docs/workbox |
| vite-plugin-pwa | 0.21.1 | MIT | https://vite-pwa-org.netlify.app |
| Vite | 5.4.11 | MIT | https://vitejs.dev |
| Inter (via @fontsource/inter) | 5.1.0 | SIL OFL 1.1 | https://rsms.me/inter |
| Unbounded (via @fontsource/unbounded) | 5.1.0 | SIL OFL 1.1 | https://github.com/googlefonts/unbounded |
| JetBrains Mono (via @fontsource/jetbrains-mono) | 5.1.0 | SIL OFL 1.1 | https://www.jetbrains.com/lp/mono |
| libraw-wasm | 1.6.0 | ISC | https://github.com/ybouane/LibRaw-Wasm |
| LibRaw (inside libraw-wasm) | 0.21 | LGPL 2.1 or CDDL 1.0 (used under LGPL) | https://www.libraw.org |
| ag-psd (PSD read / write) | 34.2.6 | MIT | https://github.com/Agamnentzar/ag-psd |
| mp4-muxer (MP4 export) | 5.2.2 | MIT | https://github.com/Vanilagy/mp4-muxer |
| ONNX Runtime Web | 1.22.0 | MIT | https://github.com/microsoft/onnxruntime |
| U²-Net-p model (subject / background selection) | 2020 weights, ONNX export | Apache 2.0 | https://github.com/xuebinqin/U-2-Net (ONNX: https://huggingface.co/BritishWerewolf/U-2-Netp) |
| MediaPipe Selfie Multiclass Segmentation (people and their parts) | 256 × 256 float32, converted to ONNX | Apache 2.0 | https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter |
| EfficientDet-Lite0 (MediaPipe object detector, telling people apart) | float32, converted to ONNX | Apache 2.0 | https://ai.google.dev/edge/mediapipe/solutions/vision/object_detector |
| MediaPipe Face Detector (BlazeFace) and Face Mesh V2 (478 landmarks) | converted to ONNX | Apache 2.0 | https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker |
| MI-GAN (object removal, Picsart AI Research) | pipeline v2 ONNX | MIT | https://github.com/Picsart-AI-Research/MI-GAN (ONNX: https://huggingface.co/andraniksargsyan/migan) |
| DeepLabV3 MobileNetV2, ADE20K (sky selection) | TF model zoo 2018-12-03, converted to ONNX | Apache 2.0 | https://github.com/tensorflow/models/tree/master/research/deeplab |

The AI models run entirely on the device (WebAssembly, single thread). They are served from the app's own origin,
downloaded only when an AI selection is first used, checked against a SHA-256 hash, and cached for offline use.
No photo data leaves the device.

Development only: TypeScript (Apache 2.0), Vitest (MIT), Playwright (Apache 2.0).

Optional: generative face looks use Google's Gemini API with the user's own API key (bring your own key); nothing is sent without an explicit confirmation.
