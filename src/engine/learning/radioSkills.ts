// Ce que C-RADIO donne à Kumo (point 86). Moteur pur, aucune image.
//
// 1. Trois lectures de C-RADIO résumées chacune en quelques grandes directions (apprises sur toutes les photos vues,
//    sans aucun choix) : l'empreinte façon SigLIP 2, le résumé « DINOv2 » (2e version) et la vue du plus grand visage
//    (2e version).
// 2. « C-RADIO formé par la formule » (étape 3) : sur toutes les photos dont la formule a fait la fiche des défauts,
//    C-RADIO apprend à reconnaître lui-même ces défauts (yeux fermés, flou, bougé, gestes…) à partir de ce qu'il voit.
//    Vos choix n'y entrent pas : rien n'est appris de la réponse attendue. Ses lectures donnent à Kumo un deuxième avis
//    là où les détecteurs de la formule se trompent ou ne voient rien (visage non trouvé, petit visage…).
//    Mesuré le 01/12 avec la 1re version de C-RADIO (818 paires, chaque séance jugée avec les autres) : Kumo passe de
//    68,3 % à 69,6 %.

import { config } from '../config';
import { DEFECT_NAMES, decodeDefects } from './defects';
import { decodeEmbedding } from './embeddingCodec';
import type { KumoPhoto } from './kumoTable';

/** Défauts que C-RADIO apprend à reconnaître (noms de `DEFECT_NAMES`). */
export const RADIO_SKILLS: readonly string[] = [
  'ratee',
  'veto',
  'yeux-min',
  'regard-min',
  'parle-max',
  'sourire-min',
  'expression-min',
  'masquage',
  'devant',
  'bouge-local',
  'technique',
  'geste-voulu',
  'geste-genant',
  'main-visage',
  'r:yeux-fermes',
  'r:visage-flou',
];
const SKILL_INDEX = RADIO_SKILLS.map((n) => DEFECT_NAMES.indexOf(n));

/** Directions gardées par lecture pour Kumo, et pour l'apprentissage des défauts. */
const SHOWN = 8;
const LEARN = 40;
/** Colonnes données à Kumo par photo : 8 directions « DINOv2 », 8 du visage, puis les défauts lus par C-RADIO. */
export const RADIO_BLOCK = 2 * SHOWN + RADIO_SKILLS.length;

type Source = 'rclip' | 'rdino' | 'rface';
const SOURCES: readonly Source[] = ['rclip', 'rdino', 'rface'];

interface Axes {
  mean: Float64Array;
  axes: Float64Array[];
}

export interface RadioBasis {
  sources: Record<Source, Axes | null>;
  /** Poids des défauts lus : [défaut][entrée], entrées = directions des trois lectures puis présence de chacune. */
  weights: Float64Array[];
  intercepts: Float64Array;
  inputs: number;
}

function unit(text: string | undefined): Float64Array | null {
  const v = decodeEmbedding(text);
  if (!v) return null;
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n);
  return n > 0 ? Float64Array.from(v, (x) => x / n) : null;
}

/** Lecture brute d'une photo (le plus grand visage pour `rface`). */
export function radioVector(p: Pick<KumoPhoto, 'rclip' | 'rdino' | 'rface'>, source: Source): Float64Array | null {
  if (source === 'rface') return unit(p.rface?.[0]);
  const v = unit(p[source]);
  if (!v) return null;
  if (source === 'rclip' && v.length !== config.ranker.radioDims) return null;
  return v;
}

function project(v: Float64Array, a: Axes, count: number): Float64Array {
  const out = new Float64Array(count);
  for (let k = 0; k < Math.min(count, a.axes.length); k++) {
    const axis = a.axes[k]!;
    let s = 0;
    for (let j = 0; j < axis.length; j++) s += (v[j]! - a.mean[j]!) * axis[j]!;
    out[k] = s * 10;
  }
  return out;
}

/** Entrées de l'apprentissage des défauts : directions des trois lectures (0 si absente) et présence de chacune. */
function inputsOf(p: Pick<KumoPhoto, 'rclip' | 'rdino' | 'rface'>, sources: Record<Source, Axes | null>): Float64Array | null {
  const out = new Float64Array(SOURCES.length * LEARN + SOURCES.length);
  let any = false;
  SOURCES.forEach((s, i) => {
    const a = sources[s];
    const v = a ? radioVector(p, s) : null;
    if (!a || !v || v.length !== a.mean.length) return;
    any = true;
    out.set(project(v, a, LEARN), i * LEARN);
    out[SOURCES.length * LEARN + i] = 1;
  });
  return any ? out : null;
}

/** Résout (A + λI) w = b (A symétrique positive), par Cholesky. */
function ridgeSolve(A: Float64Array[], b: Float64Array, lambda: number): Float64Array {
  const n = b.length;
  const L = A.map((row, i) => Float64Array.from(row, (v, j) => v + (i === j ? lambda : 0)));
  for (let j = 0; j < n; j++) {
    let d = L[j]![j]!;
    for (let k = 0; k < j; k++) d -= L[j]![k]! ** 2;
    d = Math.sqrt(Math.max(d, 1e-12));
    L[j]![j] = d;
    for (let i = j + 1; i < n; i++) {
      let s = L[i]![j]!;
      for (let k = 0; k < j; k++) s -= L[i]![k]! * L[j]![k]!;
      L[i]![j] = s / d;
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i]!;
    for (let k = 0; k < i; k++) s -= L[i]![k]! * y[k]!;
    y[i] = s / L[i]![i]!;
  }
  const w = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]!;
    for (let k = i + 1; k < n; k++) s -= L[k]![i]! * w[k]!;
    w[i] = s / L[i]![i]!;
  }
  return w;
}

/**
 * Repère de C-RADIO pour Kumo, appris sur toutes les photos données (contexte et séance à juger : aucune décision de
 * l'utilisateur n'y entre, seulement ce que voient C-RADIO et la formule). `principalAxes` : celle de `kumoTable`.
 */
export function radioBasis(photos: readonly KumoPhoto[], principalAxes: (rows: readonly Float64Array[], k: number, seed?: number) => Float64Array[]): RadioBasis | null {
  const sources = {} as Record<Source, Axes | null>;
  SOURCES.forEach((s, i) => {
    const rows = photos.flatMap((p) => radioVector(p, s) ?? []);
    const width = rows[0]?.length ?? 0;
    const same = rows.filter((r) => r.length === width);
    if (same.length < 20) {
      sources[s] = null;
      return;
    }
    const mean = new Float64Array(width);
    for (const r of same) for (let j = 0; j < width; j++) mean[j]! += r[j]! / same.length;
    sources[s] = { mean, axes: principalAxes(same.map((r) => r.map((x, j) => x - mean[j]!)), LEARN, 21 + i) };
  });
  if (!SOURCES.some((s) => sources[s])) return null;
  // Défauts appris : chaque photo vue par C-RADIO et dont la formule a fait la fiche.
  const X: Float64Array[] = [];
  const Y: Float32Array[] = [];
  for (const p of photos) {
    const d = decodeDefects(p.dfx);
    const x = d ? inputsOf(p, sources) : null;
    if (d && x) {
      X.push(x);
      Y.push(d);
    }
  }
  const n = SOURCES.length * LEARN + SOURCES.length;
  const weights: Float64Array[] = [];
  const intercepts = new Float64Array(RADIO_SKILLS.length);
  SKILL_INDEX.forEach((col, t) => {
    const rows = X.flatMap((x, i) => (Number.isNaN(Y[i]![col]!) ? [] : [[x, Y[i]![col]!] as const]));
    if (rows.length < 50) {
      weights.push(new Float64Array(n));
      intercepts[t] = NaN;
      return;
    }
    const yMean = rows.reduce((s, [, y]) => s + y, 0) / rows.length;
    const xMean = new Float64Array(n);
    for (const [x] of rows) for (let j = 0; j < n; j++) xMean[j]! += x[j]! / rows.length;
    const A = Array.from({ length: n }, () => new Float64Array(n));
    const b = new Float64Array(n);
    for (const [x, y] of rows)
      for (let i = 0; i < n; i++) {
        const xi = x[i]! - xMean[i]!;
        if (xi === 0) continue;
        b[i]! += xi * (y - yMean);
        const Ai = A[i]!;
        for (let j = 0; j < n; j++) Ai[j]! += xi * (x[j]! - xMean[j]!);
      }
    // Régularisation à l'échelle des données : 5 % de la variance moyenne d'une entrée.
    let trace = 0;
    for (let i = 0; i < n; i++) trace += A[i]![i]!;
    const w = ridgeSolve(A, b, Math.max(1e-6, (0.05 * trace) / n));
    weights.push(w);
    let off = yMean;
    for (let j = 0; j < n; j++) off -= w[j]! * xMean[j]!;
    intercepts[t] = off;
  });
  return { sources, weights, intercepts, inputs: n };
}

/** Les `RADIO_BLOCK` colonnes d'une photo (NaN quand C-RADIO ne l'a pas vue, ou sans la lecture concernée). */
export function radioColumns(p: KumoPhoto, basis: RadioBasis | null): Float32Array {
  const out = new Float32Array(RADIO_BLOCK).fill(NaN);
  if (!basis) return out;
  (['rdino', 'rface'] as const).forEach((s, i) => {
    const a = basis.sources[s];
    const v = a ? radioVector(p, s) : null;
    if (a && v && v.length === a.mean.length) out.set(project(v, a, SHOWN), i * SHOWN);
  });
  const x = inputsOf(p, basis.sources);
  if (x)
    basis.weights.forEach((w, t) => {
      if (Number.isNaN(basis.intercepts[t]!)) return;
      let s = basis.intercepts[t]!;
      for (let j = 0; j < w.length; j++) s += w[j]! * x[j]!;
      out[2 * SHOWN + t] = s;
    });
  return out;
}
