// Copies the ONNX Runtime Web WebAssembly files next to the app (served from our own origin, so the strict CSP holds).
import { copyFileSync, mkdirSync } from 'node:fs';
const src = 'node_modules/onnxruntime-web/dist/', out = 'public/ort/';
mkdirSync(out, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) copyFileSync(src + f, out + f);
console.log('ort files copied');
