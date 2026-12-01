/// <reference lib="webworker" />
// Essai des nouveaux moteurs (jalon 9, étape 0, point 78), dans son propre fil : un moteur par fil (Kumo, puis
// C-RADIO dans un fil neuf), mémoire plafonnée à 1 Go comme le nouvel œil, fil fermé à la fin (mémoire rendue).
// Aucune photo de l'utilisateur : un tableau et une image fabriqués par une formule, comparés au corrigé.

import { BENCH_TABLE, benchImage, benchTable, cosineOf, rankAgreement } from '../../engine';
import { kumoEngine, loadKumo } from './kumoModel';
import { CRADIO_SET, ENGINE_TEST_SET, kumoFile, readModel } from '../storage/models';
import { capSharedWasmMemory } from './eye';

// Mémoire du moteur suivie : chaque mémoire WebAssembly créée est gardée pour lire sa taille (elle ne fait que
// grandir, sa taille finale est donc son maximum).
const memories: WebAssembly.Memory[] = [];
capSharedWasmMemory();
{
  const Inner = WebAssembly.Memory;
  const Tracked = function (d: WebAssembly.MemoryDescriptor) {
    const m = new Inner(d);
    memories.push(m);
    return m;
  } as unknown as typeof WebAssembly.Memory;
  Tracked.prototype = Inner.prototype;
  WebAssembly.Memory = Tracked;
}
const wasmMB = () => Math.round(memories.reduce((n, m) => n + m.buffer.byteLength, 0) / 1048576);

export type EngineName = 'kumo' | 'radio';
export interface EngineTestRequest {
  engine: EngineName;
  /** Adresse complète du dossier des modèles. */
  base: string;
}
export interface KumoResult {
  loadMs: number;
  runMs: number;
  /** Paires rangées dans le même ordre que le corrigé (1 = identique). */
  agreement: number;
  /** Règle cachée retrouvée (part des 88 lignes bien jugées). */
  accuracy: number;
  maxDiff: number;
  memMB: number;
}
export interface RadioResult {
  loadMs: number;
  firstMs: number;
  nextMs: number;
  /** Ressemblance avec le corrigé (1 = identique). */
  cosine: number;
  memMB: number;
}
export type EngineTestMessage =
  | { type: 'step'; text: string }
  | { type: 'done'; engine: 'kumo'; result: KumoResult }
  | { type: 'done'; engine: 'radio'; result: RadioResult }
  | { type: 'error'; error: string; memMB: number };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const step = (text: string) => scope.postMessage({ type: 'step', text } satisfies EngineTestMessage);

type Ort = typeof import('onnxruntime-web/wasm');
type Session = import('onnxruntime-web/wasm').InferenceSession;
const CACHE = ENGINE_TEST_SET.cache;

async function file(base: string, name: string): Promise<Uint8Array> {
  const bytes = await readModel(base, name, CACHE);
  if (!bytes) throw new Error(`fichier ${name} pas téléchargé`);
  return bytes;
}

async function reference(base: string): Promise<{ kumo: number[]; radio: number[] }> {
  return JSON.parse(new TextDecoder().decode(await file(base, 'essai/reference.json'))) as { kumo: number[]; radio: number[] };
}

async function engine(): Promise<{ ort: Ort; options: import('onnxruntime-web/wasm').InferenceSession.SessionOptions }> {
  const ort: Ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  return { ort, options: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } };
}

/** Kumo (moteur partagé avec Kumo en coulisse, `kumoModel.ts`) sur le tableau d'essai. */
async function kumo(base: string): Promise<KumoResult> {
  const ort = await kumoEngine();
  const ref = await reference(base);
  const t0 = performance.now();
  const model = await loadKumo(ort, (stage) => file(base, kumoFile(stage)), step);
  try {
    const loadMs = performance.now() - t0;
    const t1 = performance.now();
    const table = benchTable();
    const probs = Array.from(await model.predict(table.context, table.labels, table.query, step));
    const runMs = performance.now() - t1;
    let maxDiff = 0;
    let right = 0;
    probs.forEach((p, q) => {
      maxDiff = Math.max(maxDiff, Math.abs(p - ref.kumo[q]!));
      if ((p > 0.5 ? 1 : 0) === table.queryLabels[q]) right++;
    });
    return { loadMs, runMs, agreement: rankAgreement(probs, ref.kumo), accuracy: right / BENCH_TABLE.queryRows, maxDiff, memMB: wasmMB() };
  } finally {
    await model.release();
  }
}

/** C-RADIO 2 à 336 × 336 : le fichier arrive en morceaux, recollés ici ; deux passages (le premier prépare le moteur). */
async function radio(base: string): Promise<RadioResult> {
  const { ort, options } = await engine();
  const ref = await reference(base);
  step('C-RADIO : chargement');
  const t0 = performance.now();
  let s: Session;
  {
    const parts: Uint8Array[] = [];
    for (const m of CRADIO_SET.files) parts.push(await file(base, m.file));
    const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((o, p) => (whole.set(p, o), o + p.length), 0);
    parts.length = 0;
    s = await ort.InferenceSession.create(whole, options);
  }
  try {
    const loadMs = performance.now() - t0;
    const pixels = new ort.Tensor('float32', benchImage(336), [1, 3, 336, 336]);
    step('C-RADIO : 1re image');
    let t = performance.now();
    await s.run({ pixels });
    const firstMs = performance.now() - t;
    step('C-RADIO : 2e image');
    t = performance.now();
    const o = await s.run({ pixels });
    const nextMs = performance.now() - t;
    const emb = o[s.outputNames[0]!]!.data as Float32Array;
    return { loadMs, firstMs, nextMs, cosine: cosineOf(emb, ref.radio), memMB: wasmMB() };
  } finally {
    await s.release();
  }
}

scope.onmessage = async (event: MessageEvent<EngineTestRequest>) => {
  const { engine: which, base } = event.data;
  try {
    if (which === 'kumo') scope.postMessage({ type: 'done', engine: 'kumo', result: await kumo(base) } satisfies EngineTestMessage);
    else scope.postMessage({ type: 'done', engine: 'radio', result: await radio(base) } satisfies EngineTestMessage);
  } catch (e) {
    scope.postMessage({ type: 'error', error: e instanceof Error ? e.message : String(e), memMB: wasmMB() } satisfies EngineTestMessage);
  }
};
