// Kumo Tabular découpé en 11 étapes ONNX (jalon 9, docs/jalon-9.md) : exécution partagée par l'essai des moteurs
// (point 78) et Kumo en coulisse (point 79). Les étapes tournent par paquets de 64 lignes (taille fixe : les poids en
// 8 bits « dynamiques » donnent des résultats qui dépendent de la taille du paquet) et 16 colonnes à la fois.
// Depuis le point 86, le nombre de colonnes est libre (fichiers « 2 » refaits avec une largeur variable) : l'essai des
// moteurs garde les fichiers d'origine, à 159 colonnes.

import { contextMeans, prepareKumoTable } from '../../engine';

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
   * Probabilité « gardée » de chaque ligne à juger. `context` et `query` : lignes brutes à la suite (`columns`
   * valeurs par ligne, cases vides en NaN) ; `labels` : 1 gardée, 0 supprimée, pour chaque ligne de contexte.
   */
  predict(context: Float32Array, labels: Int32Array, query: Float32Array, onStep?: (text: string) => void, columns?: number): Promise<Float32Array>;
  release(): Promise<void>;
}

/**
 * Charge les 11 étapes. `read(nom)` rend les octets de `kumo_<nom>.onnx`. `columns` : largeur du tableau par défaut
 * (159 pour les fichiers d'origine, figés ; les fichiers du point 86 acceptent toute largeur passée à `predict`).
 */
export async function loadKumo(ort: Ort, read: (stage: string) => Promise<Uint8Array>, onStep?: (text: string) => void, columns = 159): Promise<KumoModel> {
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
  const F = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims);
  const out0 = (s: Session, o: Record<string, Tensor>) => o[s.outputNames[0]!]!.data as Float32Array;
  return {
    async predict(context, labels, query, onStep, width) {
      const C = width ?? columns;
      const T = K + C;
      const Rt = labels.length;
      const Rq = query.length / C;
      const R = Rt + Rq;
      if (context.length !== Rt * C || !Number.isInteger(Rq)) throw new Error('tableau de Kumo mal formé');
      const yOf = (from: number, n: number) => new ort.Tensor('int64', BigInt64Array.from({ length: n }, (_, k) => BigInt(labels[from + k]!)), [n]);
      const x = prepareKumoTable(context, query, C);
      const im = contextMeans(x, Rt, C);
      onStep?.('Kumo : lecture du tableau');
      let st = new Float32Array(R * T * D);
      // Fichiers du point 86 : les cases sont complétées et regroupées ici (chaque colonne lue avec la suivante et la
      // 3e suivante, en boucle), comme le fait Kumo lui-même ; le fichier n'a plus à connaître le nombre de colonnes.
      const grouped = S.embed!.inputNames.includes('xg');
      for (let i = 0; i < R; i += CH) {
        const r = Math.min(CH, R - i);
        const feeds = grouped ? groupCells(x.subarray(i * C, (i + r) * C), im, r, C, F) : { x: F(x.subarray(i * C, (i + r) * C), [r, C]), impute_mean: F(im, [1, C]) };
        st.set(out0(S.embed!, await S.embed!.run(feeds)), i * T * D);
      }
      for (let i = 0; i < Rt; i += CH) {
        const r = Math.min(CH, Rt - i);
        st.set(out0(S.addy!, await S.addy!.run({ st: F(st.slice(i * T * D, (i + r) * T * D), [r, T, D]), y: yOf(i, r) })), i * T * D);
      }
      for (let l = 0; l < LAYERS; l++) {
        onStep?.(`Kumo : réflexion ${l + 1}/${LAYERS}`);
        // Cases du contexte rangées par colonne [cc, Rt, D], 16 colonnes à la fois : résumé de chaque colonne (« points
        // d'induction »). Point 87 : rangées morceau par morceau (avant : tout le tableau recopié d'un coup, ~190 Mo).
        const induce = S[`induce${l}`]!;
        const H = new Float32Array(C * 128 * D);
        const ctxT = new Float32Array(Math.min(CC, C) * Rt * D);
        for (let c = 0, off = 0; c < C; c += CC) {
          const cc = Math.min(CC, C - c);
          for (let k = 0; k < cc; k++)
            for (let r = 0; r < Rt; r++) ctxT.set(st.subarray((r * T + K + c + k) * D, (r * T + K + c + k + 1) * D), (k * Rt + r) * D);
          const h = out0(induce, await induce.run({ ctxt: F(ctxT.subarray(0, cc * Rt * D), [cc, Rt, D]) }));
          H.set(h, off);
          off += h.length;
        }
        const layer = S[`layerh${l}`]!;
        const width = l === LAYERS - 1 ? K * D : T * D;
        // Chaque paquet de lignes ne dépend que de ses lignes et des résumés : écrit à la place des lignes lues (point 87,
        // avant : un 2e tableau de la même taille, ~200 Mo de plus).
        const next = width === T * D ? st : new Float32Array(R * width);
        for (let i = 0; i < R; i += CH) {
          const r = Math.min(CH, R - i);
          next.set(out0(layer, await layer.run({ st: F(st.slice(i * T * D, (i + r) * T * D), [r, T, D]), h: F(H, [C, 128, D]) })), i * width);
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

/** Décalages du regroupement des colonnes de Kumo (2^g − 1 pour g = 0, 1, 2). */
const GROUP = [0, 1, 3];

/** Cases d'un paquet de lignes, complétées par la moyenne du contexte et regroupées : `xg` valeurs, `mg` cases vides. */
export function groupCells(x: Float32Array, im: Float32Array, r: number, C: number, F: (data: Float32Array, dims: number[]) => Tensor): Record<string, Tensor> {
  const G = GROUP.length;
  const xg = new Float32Array(r * C * G);
  const mg = new Float32Array(r * C * G);
  for (let i = 0; i < r; i++)
    for (let c = 0; c < C; c++)
      for (let g = 0; g < G; g++) {
        const v = x[i * C + ((c + GROUP[g]!) % C)]!;
        const o = (i * C + c) * G + g;
        if (Number.isNaN(v)) {
          xg[o] = im[(c + GROUP[g]!) % C]!;
          mg[o] = 1;
        } else xg[o] = v;
      }
  return { xg: F(xg, [r, C, G]), mg: F(mg, [r, C, G]) };
}

/** Moteur onnxruntime-web, un fil, sans proxy (dans un fil de calcul dédié). */
export async function kumoEngine(): Promise<Ort> {
  const ort: Ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  return ort;
}
