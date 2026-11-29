/// <reference lib="webworker" />
// C-RADIO en coulisse (jalon 9, étape 3, point 81), dans son propre fil : l'œil plus puissant de NVIDIA regarde
// l'aperçu gardé de chaque photo (ramené à 256 × 256, comme SigLIP ramène l'image à un carré) et rend son empreinte dans
// l'espace du grand SigLIP 2 (1152 valeurs). Il ne décide rien : le Labo le compare à l'œil actuel. Modèle chargé une
// fois (deux morceaux recollés), mémoire plafonnée à 1 Go, fil fermé à la fin.

import { CRADIO_SET, readModel } from '../storage/models';
import { capSharedWasmMemory } from './eye';

capSharedWasmMemory();

type Ort = typeof import('onnxruntime-web/wasm');
type Session = import('onnxruntime-web/wasm').InferenceSession;

const SIZE = 256;

export type CradioRequest = { type: 'init'; base: string } | { type: 'photo'; key: string; image: Blob };

export type CradioResponse =
  | { type: 'ready'; loadMs: number }
  | { type: 'result'; key: string; ok: true; vector: number[]; ms: number }
  | { type: 'result'; key: string; ok: false; error: string }
  | { type: 'error'; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let session: Session | null = null;
let ort: Ort | null = null;

async function load(base: string): Promise<void> {
  const t = performance.now();
  ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const parts: Uint8Array[] = [];
  for (const m of CRADIO_SET.files) {
    const bytes = await readModel(base, m.file, CRADIO_SET.cache);
    if (!bytes) throw new Error(`fichier ${m.file} pas encore téléchargé`);
    parts.push(bytes);
  }
  const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((o, p) => (whole.set(p, o), o + p.length), 0);
  parts.length = 0;
  session = await ort.InferenceSession.create(whole, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  scope.postMessage({ type: 'ready', loadMs: performance.now() - t } satisfies CradioResponse);
}

/** Aperçu → 3 × 256 × 256, valeurs de 0 à 1 (le modèle normalise lui-même). */
async function pixels(image: Blob): Promise<Float32Array> {
  const bitmap = await createImageBitmap(image, { resizeWidth: SIZE, resizeHeight: SIZE, resizeQuality: 'high' });
  try {
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
    const data = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const out = new Float32Array(3 * SIZE * SIZE);
    for (let i = 0; i < SIZE * SIZE; i++) {
      out[i] = data[i * 4]! / 255;
      out[SIZE * SIZE + i] = data[i * 4 + 1]! / 255;
      out[2 * SIZE * SIZE + i] = data[i * 4 + 2]! / 255;
    }
    canvas.width = 0;
    canvas.height = 0;
    return out;
  } finally {
    bitmap.close();
  }
}

scope.onmessage = async (event: MessageEvent<CradioRequest>) => {
  const m = event.data;
  if (m.type === 'init') {
    try {
      await load(m.base);
    } catch (e) {
      scope.postMessage({ type: 'error', error: e instanceof Error ? e.message : String(e) } satisfies CradioResponse);
    }
    return;
  }
  try {
    if (!session || !ort) throw new Error('modèle pas chargé');
    const t = performance.now();
    const input = new ort.Tensor('float32', await pixels(m.image), [1, 3, SIZE, SIZE]);
    const out = await session.run({ pixels: input });
    const vector = Array.from(out[session.outputNames[1]!]!.data as Float32Array);
    scope.postMessage({ type: 'result', key: m.key, ok: true, vector, ms: performance.now() - t } satisfies CradioResponse);
  } catch (e) {
    scope.postMessage({ type: 'result', key: m.key, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies CradioResponse);
  }
};
