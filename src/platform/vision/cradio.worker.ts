/// <reference lib="webworker" />
// C-RADIO en coulisse (jalon 9, étape 3, point 81), dans son propre fil : l'œil plus puissant de NVIDIA regarde
// l'aperçu gardé de chaque photo. Il ne décide rien : le Labo le compare à l'œil actuel. Modèle chargé une fois
// (morceaux recollés), mémoire plafonnée à 1 Go, fil fermé à la fin.
//
// 2e version (point 86) : avant, l'image était écrasée en carré de 256 × 256 et seule l'empreinte « façon SigLIP 2 »
// était gardée ; tout le reste de ce que voit C-RADIO était jeté. Maintenant : l'image garde sa forme (posée dans un
// carré de 336, bandes grises autour), et trois lectures sortent du même passage : l'empreinte façon SigLIP 2 (1152 valeurs, comme avant),
// le résumé « DINOv2 » propre à C-RADIO (768 valeurs : formes, posture, détails fins) et, pour chaque visage principal,
// la moyenne des zones de l'image sous ce visage (768 valeurs).

import { CRADIO_SET, readModel } from '../storage/models';
import { capSharedWasmMemory } from './eye';
import { boxInSquare, letterbox, poolFace, RADIO_PATCH as PATCH, RADIO_SIDE as SIDE } from '../../engine';

capSharedWasmMemory();

type Ort = typeof import('onnxruntime-web/wasm');
type Session = import('onnxruntime-web/wasm').InferenceSession;


export type CradioRequest =
  | { type: 'init'; base: string }
  /** `faces` : boîtes des visages principaux (proportions de l'image), du plus grand au plus petit. */
  | { type: 'photo'; key: string; image: Blob; faces?: { x: number; y: number; width: number; height: number }[] };

export type CradioResponse =
  | { type: 'ready'; loadMs: number }
  | { type: 'result'; key: string; ok: true; vector: number[]; dino: number[]; faces: number[][]; ms: number }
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

/** Aperçu → carré 3 × 336 × 336, valeurs de 0 à 1 (le modèle normalise lui-même), photo non déformée, bandes grises. */
async function pixels(image: Blob): Promise<{ data: Float32Array; place: ReturnType<typeof letterbox> }> {
  const probe = await createImageBitmap(image);
  const place = letterbox(probe.width, probe.height);
  probe.close();
  const bitmap = await createImageBitmap(image, { resizeWidth: place.w, resizeHeight: place.h, resizeQuality: 'high' });
  try {
    const canvas = new OffscreenCanvas(SIDE, SIDE);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = 'rgb(128,128,128)';
    ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.drawImage(bitmap, place.x, place.y, place.w, place.h);
    const data = ctx.getImageData(0, 0, SIDE, SIDE).data;
    const n = SIDE * SIDE;
    const out = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      out[i] = data[i * 4]! / 255;
      out[n + i] = data[i * 4 + 1]! / 255;
      out[2 * n + i] = data[i * 4 + 2]! / 255;
    }
    canvas.width = 0;
    canvas.height = 0;
    return { data: out, place };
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
    const px = await pixels(m.image);
    const input = new ort.Tensor('float32', px.data, [1, 3, SIDE, SIDE]);
    const out = await session.run({ [session.inputNames[0]!]: input });
    const [nSig, nDino, nZones] = session.outputNames;
    const vector = Array.from(out[nSig!]!.data as Float32Array);
    const dino = Array.from(out[nDino!]!.data as Float32Array);
    const zones = out[nZones!]!.data as Float32Array;
    const g = SIDE / PATCH;
    const dim = zones.length / (g * g);
    const faces = (m.faces ?? []).slice(0, 4).map((box) => poolFace(zones, g, g, dim, boxInSquare(box, px.place)));
    for (const o of Object.values(out)) o.dispose?.();
    scope.postMessage({ type: 'result', key: m.key, ok: true, vector, dino, faces, ms: performance.now() - t } satisfies CradioResponse);
  } catch (e) {
    scope.postMessage({ type: 'result', key: m.key, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies CradioResponse);
  }
};
