// Kumo Tabular découpé en 11 étapes ONNX (jalon 9, docs/jalon-9.md) : exécution partagée par l'essai des moteurs
// (point 78) et Kumo en coulisse (point 79). Les étapes tournent par paquets de 64 lignes (taille fixe : les poids en
// 8 bits « dynamiques » donnent des résultats qui dépendent de la taille du paquet) et 16 colonnes à la fois.

import { contextMeans, KUMO_COLUMNS, prepareKumoTable } from '../../engine';

type Ort = typeof import('onnxruntime-web/wasm');
type Session = import('onnxruntime-web/wasm').InferenceSession;
type Tensor = import('onnxruntime-web/wasm').Tensor;

const STAGES = ['embed', 'addy', 'head', 'induce0', 'induce1', 'induce2', 'induce3', 'layerh0', 'layerh1', 'layerh2', 'layerh3'] as const;
const K = 4;
const D = 128;
const CH = 64;
const CC = 16;
const LAYERS = 4;

export interface KumoModel {
  /**
   * Probabilité « gardée » de chaque ligne à juger. `context` et `query` : lignes brutes à la suite (`KUMO_COLUMNS`
   * valeurs par ligne, cases vides en NaN) ; `labels` : 1 gardée, 0 supprimée, pour chaque ligne de contexte.
   */
  predict(context: Float32Array, labels: Int32Array, query: Float32Array, onStep?: (text: string) => void): Promise<Float32Array>;
  release(): Promise<void>;
}

/** Charge les 11 étapes. `read(nom)` rend les octets de `kumo_<nom>.onnx`. */
export async function loadKumo(ort: Ort, read: (stage: string) => Promise<Uint8Array>, onStep?: (text: string) => void): Promise<KumoModel> {
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' as const };
  const S: Record<string, Session> = {};
  try {
    for (const name of STAGES) {
      onStep?.(`Kumo : chargement (${Object.keys(S).length + 1}/${STAGES.length})`);
      S[name] = await ort.InferenceSession.create(await read(name), options);
    }
  } catch (e) {
    for (const s of Object.values(S)) await s.release();
    throw e;
  }
  const C = KUMO_COLUMNS;
  const T = K + C;
  const F = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims);
  const out0 = (s: Session, o: Record<string, Tensor>) => o[s.outputNames[0]!]!.data as Float32Array;
  return {
    async predict(context, labels, query, onStep) {
      const Rt = labels.length;
      const Rq = query.length / C;
      const R = Rt + Rq;
      if (context.length !== Rt * C || !Number.isInteger(Rq)) throw new Error('tableau de Kumo mal formé');
      const yOf = (from: number, n: number) => new ort.Tensor('int64', BigInt64Array.from({ length: n }, (_, k) => BigInt(labels[from + k]!)), [n]);
      const x = prepareKumoTable(context, query, C);
      const im = contextMeans(x, Rt, C);
      onStep?.('Kumo : lecture du tableau');
      let st = new Float32Array(R * T * D);
      for (let i = 0; i < R; i += CH) {
        const r = Math.min(CH, R - i);
        st.set(out0(S.embed!, await S.embed!.run({ x: F(x.subarray(i * C, (i + r) * C), [r, C]), impute_mean: F(im, [1, C]) })), i * T * D);
      }
      for (let i = 0; i < Rt; i += CH) {
        const r = Math.min(CH, Rt - i);
        st.set(out0(S.addy!, await S.addy!.run({ st: F(st.slice(i * T * D, (i + r) * T * D), [r, T, D]), y: yOf(i, r) })), i * T * D);
      }
      for (let l = 0; l < LAYERS; l++) {
        onStep?.(`Kumo : réflexion ${l + 1}/${LAYERS}`);
        // Cases du contexte rangées par colonne [C, Rt, D] : résumé de chaque colonne (« points d'induction »).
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
        const width = l === LAYERS - 1 ? K * D : T * D;
        const next = new Float32Array(R * width);
        for (let i = 0; i < R; i += CH) {
          const r = Math.min(CH, R - i);
          next.set(out0(layer, await layer.run({ st: F(st.subarray(i * T * D, (i + r) * T * D), [r, T, D]), h: F(H, [C, 128, D]) })), i * width);
        }
        st = next;
      }
      onStep?.('Kumo : verdict');
      const lo = out0(S.head!, await S.head!.run({ rows: F(st, [R, K * D]), y: yOf(0, Rt) }));
      return Float32Array.from({ length: Rq }, (_, q) => 1 / (1 + Math.exp(lo[q * 10]! - lo[q * 10 + 1]!)));
    },
    async release() {
      for (const s of Object.values(S)) await s.release();
    },
  };
}

/** Moteur onnxruntime-web, un fil, sans proxy (dans un fil de calcul dédié). */
export async function kumoEngine(): Promise<Ort> {
  const ort: Ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  return ort;
}
