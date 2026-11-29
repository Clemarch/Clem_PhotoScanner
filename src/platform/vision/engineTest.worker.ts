/// <reference lib="webworker" />
// Essai des nouveaux moteurs (jalon 9, étape 0, point 78), dans son propre fil : un moteur par fil (Kumo, puis
// C-RADIO dans un fil neuf), mémoire plafonnée à 1 Go comme le nouvel œil, fil fermé à la fin (mémoire rendue).
// Aucune photo de l'utilisateur : un tableau et une image fabriqués par une formule, comparés au corrigé.

import { BENCH_TABLE, benchImage, benchTable, contextMeans, cosineOf, prepareKumoTable, rankAgreement } from '../../engine';
import { ENGINE_TEST_SET, readModel } from '../storage/models';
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

/** Kumo découpé en 11 étapes (docs/jalon-9.md) : paquets de 64 lignes (taille fixe : les poids en 8 bits
 *  « dynamiques » donnent des résultats qui dépendent de la taille du paquet), 16 colonnes à la fois. */
async function kumo(base: string): Promise<KumoResult> {
  const { ort, options } = await engine();
  const K = 4;
  const D = 128;
  const CH = 64;
  const CC = 16;
  const C = BENCH_TABLE.columns;
  const T = K + C;
  const ref = await reference(base);
  const t0 = performance.now();
  const names = ['embed', 'addy', 'head', 'induce0', 'induce1', 'induce2', 'induce3', 'layerh0', 'layerh1', 'layerh2', 'layerh3'];
  const S: Record<string, Session> = {};
  try {
    for (const n of names) {
      step(`Kumo : chargement (${Object.keys(S).length + 1}/${names.length})`);
      S[n] = await ort.InferenceSession.create(await file(base, `essai/kumo_${n}.onnx`), options);
    }
    const loadMs = performance.now() - t0;
    const t1 = performance.now();
    const table = benchTable();
    const Rt = BENCH_TABLE.contextRows;
    const Rq = BENCH_TABLE.queryRows;
    const R = Rt + Rq;
    const x = prepareKumoTable(table.context, table.query, C);
    const im = contextMeans(x, Rt, C);
    const F = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims);
    const out0 = (s: Session, o: Record<string, import('onnxruntime-web/wasm').Tensor>) => o[s.outputNames[0]!]!.data as Float32Array;
    const yOf = (from: number, n: number) => new ort.Tensor('int64', BigInt64Array.from({ length: n }, (_, k) => BigInt(table.labels[from + k]!)), [n]);
    step('Kumo : lecture du tableau');
    let st = new Float32Array(R * T * D);
    for (let i = 0; i < R; i += CH) {
      const r = Math.min(CH, R - i);
      st.set(out0(S.embed!, await S.embed!.run({ x: F(x.subarray(i * C, (i + r) * C), [r, C]), impute_mean: F(im, [1, C]) })), i * T * D);
    }
    for (let i = 0; i < Rt; i += CH) {
      const r = Math.min(CH, Rt - i);
      st.set(out0(S.addy!, await S.addy!.run({ st: F(st.slice(i * T * D, (i + r) * T * D), [r, T, D]), y: yOf(i, r) })), i * T * D);
    }
    for (let l = 0; l < 4; l++) {
      step(`Kumo : réflexion ${l + 1}/4`);
      const ctxT = new Float32Array(C * Rt * D);
      for (let r = 0; r < Rt; r++)
        for (let c = 0; c < C; c++) ctxT.set(st.subarray((r * T + K + c) * D, (r * T + K + c + 1) * D), (c * Rt + r) * D);
      const induce = S[`induce${l}`]!;
      const H = new Float32Array(C * 128 * D);
      for (let c = 0, off = 0; c < C; c += CC) {
        const cc = Math.min(CC, C - c);
        const h = out0(induce, await induce.run({ ctxt: F(ctxT.subarray(c * Rt * D, (c + cc) * Rt * D), [cc, Rt, D]) }));
        H.set(h, off);
        off += h.length;
      }
      const layer = S[`layerh${l}`]!;
      const width = l === 3 ? K * D : T * D;
      const next = new Float32Array(R * width);
      for (let i = 0; i < R; i += CH) {
        const r = Math.min(CH, R - i);
        next.set(out0(layer, await layer.run({ st: F(st.subarray(i * T * D, (i + r) * T * D), [r, T, D]), h: F(H, [C, 128, D]) })), i * width);
      }
      st = next;
    }
    step('Kumo : verdict');
    const lo = out0(S.head!, await S.head!.run({ rows: F(st, [R, K * D]), y: yOf(0, Rt) }));
    const probs = Array.from({ length: Rq }, (_, q) => 1 / (1 + Math.exp(lo[q * 10]! - lo[q * 10 + 1]!)));
    const runMs = performance.now() - t1;
    let maxDiff = 0;
    let right = 0;
    probs.forEach((p, q) => {
      maxDiff = Math.max(maxDiff, Math.abs(p - ref.kumo[q]!));
      if ((p > 0.5 ? 1 : 0) === table.queryLabels[q]) right++;
    });
    return { loadMs, runMs, agreement: rankAgreement(probs, ref.kumo), accuracy: right / Rq, maxDiff, memMB: wasmMB() };
  } finally {
    for (const s of Object.values(S)) await s.release();
  }
}

/** C-RADIO à 256 × 256 : le fichier arrive en deux morceaux, recollés ici ; deux passages (le premier prépare le moteur). */
async function radio(base: string): Promise<RadioResult> {
  const { ort, options } = await engine();
  const ref = await reference(base);
  step('C-RADIO : chargement');
  const t0 = performance.now();
  let s: Session;
  {
    const a = await file(base, 'essai/cradio_b256.onnx.part0');
    const b = await file(base, 'essai/cradio_b256.onnx.part1');
    const whole = new Uint8Array(a.length + b.length);
    whole.set(a);
    whole.set(b, a.length);
    s = await ort.InferenceSession.create(whole, options);
  }
  try {
    const loadMs = performance.now() - t0;
    const pixels = new ort.Tensor('float32', benchImage(256), [1, 3, 256, 256]);
    step('C-RADIO : 1re image');
    let t = performance.now();
    await s.run({ pixels });
    const firstMs = performance.now() - t;
    step('C-RADIO : 2e image');
    t = performance.now();
    const o = await s.run({ pixels });
    const nextMs = performance.now() - t;
    const emb = o[s.outputNames[1]!]!.data as Float32Array;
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
