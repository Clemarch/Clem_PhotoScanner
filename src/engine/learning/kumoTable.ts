// Tableau de Kumo Tabular (jalon 9, étape 1, point 79) : les 159 colonnes mesurées le 29/11 sur les choix de
// l'utilisateur (68,7 % contre 64,4 % pour la formule, docs/jalon-9.md). Moteur pur.
//
// Pour chaque photo, 78 mesures « absolues » :
//   note de la formule (1), 18 critères, 6 émotions des visages, 21 traits du visage (point 65),
//   16 composantes des idées de contexte et 16 de l'empreinte de l'œil (résumés par ACP, voir `kumoBasis`).
//   L'œil est C-RADIO depuis le point 84 (`config.kumo.eye`) : mêmes 159 colonnes, Kumo n'a pas à être refabriqué.
// Puis, dans sa pose : les 78 mesures moins la moyenne de la pose, les 78 mesures telles quelles, et 3 repères
// (écart de note à la meilleure de la pose, rang de la note de 0 à 1, nombre de photos de la pose). Total 159.
// Jamais la place dans la rafale (utilisateur, 27/11).
//
// 2e tableau (point 86) : les 159 colonnes d'origine, à la même place, puis la fiche des défauts vus par la formule
// (`defects.ts` : photo ratée, yeux fermés, visage coupé, bougé, gestes…), telle quelle puis en écart à la moyenne de la
// pose pour les mesures (pas pour les simples oui/non). Les fichiers ONNX du point 86 acceptent toute largeur ; ceux
// d'origine (essai des moteurs) restent à 159. Enfin ce que C-RADIO donne en plus (`radioSkills.ts`) : résumé « DINOv2 »,
// vue du plus grand visage, et les défauts qu'il a appris à reconnaître auprès de la formule ; tels quels et en écart à
// la pose.

import { config } from '../config';
import { FEATURE_NAMES, type ChoiceRecord } from '../types';
import { DEFECT_COUNT, DEFECT_NAMES, decodeDefects } from './defects';
import { RADIO_BLOCK, radioBasis, radioColumns, type RadioBasis } from './radioSkills';
import { contextScores, faceTraits, radioContextScores } from './context';
import { decodeEmbedding } from './embeddingCodec';
import { mulberry32 } from './engineBench';
import { pairId, redundantPairs } from './twins';
import { unusable, type PoseValidation } from '../triage/calibration';

/** Ce que Kumo lit d'une photo (une fiche de choix, ou une photo de la séance pas encore choisie). */
export type KumoPhoto = Pick<ChoiceRecord, 'key' | 'features' | 'baseScore' | 'emo' | 'clip' | 'fclip' | 'rclip' | 'dfx' | 'rdino' | 'rface'>;
export type KumoEye = 'radio' | 'siglip';

export const KUMO_ABSOLUTE = 1 + FEATURE_NAMES.length + 6 + 21 + 16 + 16;
/** Largeur du tableau d'origine (points 79 à 85). */
export const KUMO_COLUMNS_V1 = 2 * KUMO_ABSOLUTE + 3;
/** Valeurs de la fiche des défauts reprises aussi en écart à la pose : décision de la formule, photo ratée, et mesures. */
const DEFECT_RELATIVE: readonly number[] = DEFECT_NAMES.flatMap((n, i) => (/^(ratee|veto|app-|yeux-|regard-|parle-|sourire-|expression-|visages-vus|masquage|devant|lumiere|peau|bords|bouge|technique|note|geste|main)/.test(n) ? [i] : []));
export const KUMO_COLUMNS = KUMO_COLUMNS_V1 + DEFECT_COUNT + DEFECT_RELATIVE.length + 2 * RADIO_BLOCK;

/**
 * Colonnes qui donnent à Kumo le verdict de la formule (point 87) : sa note (telle quelle et en écart à la pose), l'écart
 * à la meilleure, le rang de la note, et sa décision (gardée, presque, doublon, différente). Avec elles, Kumo apprenait
 * surtout à recopier la formule. Vidées quand `config.kumo.formulaVerdict` est faux ; les mesures (critères, défauts
 * vus : yeux fermés, bougé…) restent.
 */
export const KUMO_VERDICT_COLUMNS: readonly number[] = [
  0,
  KUMO_ABSOLUTE,
  2 * KUMO_ABSOLUTE,
  2 * KUMO_ABSOLUTE + 1,
  ...DEFECT_NAMES.flatMap((n, i) =>
    n.startsWith('app-') ? [KUMO_COLUMNS_V1 + i, ...(DEFECT_RELATIVE.includes(i) ? [KUMO_COLUMNS_V1 + DEFECT_COUNT + DEFECT_RELATIVE.indexOf(i)] : [])] : [],
  ),
];
const PCS = 16;

/** Repère commun aux lignes de contexte et aux photos à juger : deux résumés par ACP, appris sans les décisions. */
export interface KumoBasis {
  /** L'œil lu (C-RADIO ou SigLIP 2) : le même pour les exemples et les photos à juger. */
  eye: KumoEye;
  ctxMean: Float64Array;
  ctxSd: Float64Array;
  /** 16 directions × nombre d'idées. */
  ctxAxes: Float64Array[];
  clipMean: Float64Array;
  /** 16 directions × taille de l'empreinte (768 pour SigLIP 2, 1152 pour C-RADIO). */
  clipAxes: Float64Array[];
  /** Ce que C-RADIO donne en plus (point 86) ; null s'il n'a vu presque aucune photo. */
  radio?: RadioBasis | null;
}

function unitClip(p: Pick<KumoPhoto, 'clip' | 'rclip'>, eye: KumoEye): Float64Array | null {
  const v = decodeEmbedding(eye === 'radio' ? p.rclip : p.clip);
  if (!v || v.length !== (eye === 'radio' ? config.ranker.radioDims : config.ranker.eyeDims)) return null;
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return Float64Array.from(v, (x) => x / n);
}

/**
 * Les `k` premières directions principales des lignes de `rows` (déjà centrées), par la méthode « aléatoire » de
 * Halko (projection sur 32 directions, 6 passes, puis petit calcul exact). Signe fixé : la plus grande valeur
 * de chaque direction est positive.
 */
export function principalAxes(rows: readonly Float64Array[], k: number, seed = 1): Float64Array[] {
  const n = rows.length;
  if (n === 0) return [];
  const d = rows[0]!.length;
  const l = Math.min(n, d, k + 16);
  const rand = mulberry32(seed);
  // Y = X Ω (n × l)
  let Y: Float64Array[] = Array.from({ length: l }, () => {
    const w = Float64Array.from({ length: d }, () => rand() * 2 - 1);
    return Float64Array.from(rows, (r) => dot(r, w));
  });
  Y = orthonormalize(Y);
  for (let q = 0; q < 6; q++) {
    // Y = X (Xᵀ Y)
    const Z = Y.map((y) => {
      const z = new Float64Array(d);
      for (let i = 0; i < n; i++) if (y[i]) axpy(z, rows[i]!, y[i]!);
      return z;
    });
    Y = orthonormalize(Z.map((z) => Float64Array.from(rows, (r) => dot(r, z))));
  }
  // B = Qᵀ X (l × d), puis B Bᵀ (l × l) diagonalisée exactement (Jacobi).
  const B = Y.map((y) => {
    const z = new Float64Array(d);
    for (let i = 0; i < n; i++) if (y[i]) axpy(z, rows[i]!, y[i]!);
    return z;
  });
  const m = B.length;
  const G = B.map((a) => Float64Array.from(B, (b) => dot(a, b)));
  const { values, vectors } = jacobi(G);
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]);
  const out: Float64Array[] = [];
  for (const [v, i] of order.slice(0, Math.min(k, m))) {
    const s = Math.sqrt(Math.max(v, 0)) || 1;
    const axis = new Float64Array(d);
    for (let j = 0; j < m; j++) axpy(axis, B[j]!, vectors[j]![i]! / s);
    let big = 0;
    for (const x of axis) if (Math.abs(x) > Math.abs(big)) big = x;
    if (big < 0) for (let j = 0; j < d; j++) axis[j] = -axis[j]!;
    out.push(axis);
  }
  return out;
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}
function axpy(out: Float64Array, x: ArrayLike<number>, a: number): void {
  for (let i = 0; i < out.length; i++) out[i]! += a * x[i]!;
}
function orthonormalize(vs: Float64Array[]): Float64Array[] {
  const out: Float64Array[] = [];
  for (const v0 of vs) {
    const v = Float64Array.from(v0);
    for (let pass = 0; pass < 2; pass++) for (const u of out) axpy(v, u, -dot(v, u));
    const n = Math.sqrt(dot(v, v));
    if (n > 1e-12) out.push(v.map((x) => x / n));
  }
  return out;
}
/** Valeurs et vecteurs propres d'une petite matrice symétrique (vecteurs en colonnes : vectors[ligne][colonne]). */
function jacobi(A0: Float64Array[]): { values: number[]; vectors: Float64Array[] } {
  const n = A0.length;
  const A = A0.map((r) => Float64Array.from(r));
  const V = Array.from({ length: n }, (_, i) => Float64Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p]![q]! ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        const apq = A[p]![q]!;
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (A[q]![q]! - A[p]![p]!) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k]![p]!;
          const akq = A[k]![q]!;
          A[k]![p] = c * akp - s * akq;
          A[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p]![k]!;
          const aqk = A[q]![k]!;
          A[p]![k] = c * apk - s * aqk;
          A[q]![k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k]![p]!;
          const vkq = V[k]![q]!;
          V[k]![p] = c * vkp - s * vkq;
          V[k]![q] = s * vkp + c * vkq;
        }
      }
  }
  return { values: A.map((r, i) => r[i]!), vectors: V };
}

/** Idées lues dans l'image par l'œil choisi (null si l'œil n'a pas vu la photo, ou sans vocabulaire de C-RADIO). */
function eyeIdeas(p: Pick<KumoPhoto, 'key' | 'clip' | 'rclip'>, eye: KumoEye): Float32Array | null {
  return eye === 'radio' ? radioContextScores(p) : contextScores(p);
}

/**
 * Repère des deux résumés, appris sur toutes les photos regardées par l'œil (contexte et séance à juger : aucune
 * décision n'y entre). Null si moins de 20 photos ont une empreinte.
 */
export function kumoBasis(photos: Iterable<KumoPhoto>, eye: KumoEye = config.kumo.eye): KumoBasis | null {
  const ctx: Float64Array[] = [];
  const clips: Float64Array[] = [];
  const seen = new Set<string>();
  const all = new Map<string, KumoPhoto>();
  for (const p of photos) {
    if (!all.has(p.key)) all.set(p.key, p);
    if (seen.has(p.key)) continue;
    const c = unitClip(p, eye);
    const s = eyeIdeas(p, eye);
    if (!c || !s) continue;
    seen.add(p.key);
    clips.push(c);
    ctx.push(Float64Array.from(s));
  }
  if (clips.length < 20) return null;
  const meanOf = (rows: Float64Array[]) => {
    const m = new Float64Array(rows[0]!.length);
    for (const r of rows) axpy(m, r, 1 / rows.length);
    return m;
  };
  const ctxMean = meanOf(ctx);
  const ctxSd = new Float64Array(ctxMean.length);
  for (const r of ctx) for (let j = 0; j < r.length; j++) ctxSd[j]! += (r[j]! - ctxMean[j]!) ** 2 / ctx.length;
  for (let j = 0; j < ctxSd.length; j++) ctxSd[j] = Math.sqrt(ctxSd[j]!) + 1e-6;
  const ctxZ = ctx.map((r) => r.map((x, j) => (x - ctxMean[j]!) / ctxSd[j]!));
  const clipMean = meanOf(clips);
  const clipC = clips.map((r) => r.map((x, j) => x - clipMean[j]!));
  const radio = eye === 'radio' ? radioBasis([...all.values()], principalAxes) : null;
  return { eye, ctxMean, ctxSd, ctxAxes: principalAxes(ctxZ, PCS, 7), clipMean, clipAxes: principalAxes(clipC, PCS, 11), radio };
}

/** Les 78 mesures absolues d'une photo (cases vides : NaN, que Kumo complète lui-même). */
export function kumoAbsolute(p: KumoPhoto, basis: KumoBasis | null): Float32Array {
  const out = new Float32Array(KUMO_ABSOLUTE).fill(NaN);
  let i = 0;
  out[i++] = p.baseScore;
  for (const name of FEATURE_NAMES) {
    const v = p.features[name];
    out[i++] = typeof v === 'number' && Number.isFinite(v) ? v : NaN;
  }
  for (let k = 0; k < 6; k++) out[i++] = p.emo && p.emo.length === 6 ? p.emo[k]! : NaN;
  // Traits du visage : zéros (et repère 0) si les visages n'ont pas été regardés, comme mesuré le 29/11.
  const traits = faceTraits(p);
  for (let k = 0; k < 21; k++) out[i++] = traits[k] ?? 0;
  const c = basis ? unitClip(p, basis.eye) : null;
  const s = basis && c ? eyeIdeas(p, basis.eye) : null;
  if (basis && c && s) {
    for (let k = 0; k < PCS; k++) {
      const a = basis.ctxAxes[k];
      let v = 0;
      if (a) for (let j = 0; j < a.length; j++) v += ((s[j]! - basis.ctxMean[j]!) / basis.ctxSd[j]!) * a[j]!;
      out[i + k] = a ? v : NaN;
    }
    for (let k = 0; k < PCS; k++) {
      const a = basis.clipAxes[k];
      let v = 0;
      if (a) for (let j = 0; j < a.length; j++) v += (c[j]! - basis.clipMean[j]!) * a[j]!;
      out[i + PCS + k] = a ? v * 10 : NaN;
    }
  }
  return out;
}

/** Lignes d'une pose (photos à la suite, `KUMO_COLUMNS` valeurs par photo). */
export function kumoPoseRows(photos: readonly KumoPhoto[], basis: KumoBasis | null): Float32Array {
  const n = photos.length;
  const A = KUMO_ABSOLUTE;
  const abs = photos.map((p) => kumoAbsolute(p, basis));
  const mean = columnMeans(abs, A);
  const base = photos.map((p) => p.baseScore);
  const best = Math.max(...base);
  // Rang de la note (0 = la meilleure), à égalité dans l'ordre des photos.
  const order = base.map((b, i) => [b, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const rank = new Array<number>(n);
  order.forEach(([, i], r) => (rank[i] = r));
  // Fiche des défauts (point 86) : cases vides si la photo n'en a pas encore (Kumo les complète).
  const dfx = photos.map((p) => decodeDefects(p.dfx) ?? new Float32Array(DEFECT_COUNT).fill(NaN));
  const dMean = columnMeans(dfx, DEFECT_COUNT);
  const radio = photos.map((p) => radioColumns(p, basis?.radio ?? null));
  const rMean = columnMeans(radio, RADIO_BLOCK);
  const R0 = KUMO_COLUMNS_V1 + DEFECT_COUNT + DEFECT_RELATIVE.length;
  const out = new Float32Array(n * KUMO_COLUMNS);
  abs.forEach((x, i) => {
    const o = i * KUMO_COLUMNS;
    for (let j = 0; j < A; j++) out[o + j] = x[j]! - mean[j]!;
    out.set(x, o + A);
    out[o + 2 * A] = base[i]! - best;
    out[o + 2 * A + 1] = rank[i]! / Math.max(1, n - 1);
    out[o + 2 * A + 2] = n;
    const d = dfx[i]!;
    out.set(d, o + KUMO_COLUMNS_V1);
    DEFECT_RELATIVE.forEach((j, k) => (out[o + KUMO_COLUMNS_V1 + DEFECT_COUNT + k] = d[j]! - dMean[j]!));
    const rc = radio[i]!;
    out.set(rc, o + R0);
    for (let j = 0; j < RADIO_BLOCK; j++) out[o + R0 + RADIO_BLOCK + j] = rc[j]! - rMean[j]!;
    if (!config.kumo.formulaVerdict) for (const j of KUMO_VERDICT_COLUMNS) out[o + j] = NaN;
  });
  return out;
}

/** Moyenne de chaque colonne sur les photos qui ont la mesure (NaN si aucune). */
function columnMeans(rows: readonly Float32Array[], width: number): Float64Array {
  const mean = new Float64Array(width);
  const count = new Float64Array(width);
  for (const x of rows)
    for (let j = 0; j < width; j++)
      if (!Number.isNaN(x[j]!)) {
        mean[j]! += x[j]!;
        count[j]!++;
      }
  for (let j = 0; j < width; j++) mean[j] = count[j] ? mean[j]! / count[j]! : NaN;
  return mean;
}

/**
 * Garde-fou de Kumo (point 86) : dans une pose où au moins une photo n'est pas ratée, une photo que la formule juge
 * ratée (yeux fermés, visage coupé, bougé…) passe derrière toutes les autres et n'est pas gardée. Mesuré le 01/12 sur
 * 818 paires (chaque séance jugée avec les autres) : Kumo préférait une photo ratée dans 11 des 34 paires où c'était
 * possible, 0 avec le garde-fou, et gagne un point. Sans fiche des défauts : rien ne change.
 */
export function kumoGuard(poses: readonly (readonly KumoPhoto[])[], probs: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map(probs);
  for (const pose of poses) {
    const failed = failedPhoto;
    const good = pose.filter((p) => !failed(p) && probs.has(p.key));
    if (good.length === 0 || good.length === pose.length) continue;
    const floor = Math.min(...good.map((p) => probs.get(p.key)!));
    for (const p of pose) {
      const v = probs.get(p.key);
      if (v !== undefined && failed(p)) out.set(p.key, Math.min(v, floor * 0.99, config.kumo.keepThreshold * 0.99));
    }
  }
  return out;
}

export interface KumoContextPose {
  sessionId: string;
  at: number;
  keys: string[];
  kept: Set<string>;
  /** Paires « doublon d'une gardée », jamais comptées (point 82, `twins.ts`). */
  skip?: Set<string>;
}

/**
 * Poses validées utilisables (dernière validation de chaque pose, mêmes règles que la justesse et le Labo), dont au
 * moins deux photos ont leur fiche. `skipSession` : séance à juger, jamais dans le contexte (mesure honnête).
 */
export function kumoContextPoses(
  validations: readonly PoseValidation[],
  byKey: ReadonlyMap<string, KumoPhoto>,
  excluded: ReadonlySet<string> = new Set(),
  skipSession: string | null = null,
): KumoContextPose[] {
  const last = new Map<string, PoseValidation>();
  for (const v of validations) if (!excluded.has(v.sessionId) && v.sessionId !== skipSession) last.set(v.id, v);
  const out: KumoContextPose[] = [];
  for (const v of last.values()) {
    if (unusable(v)) continue;
    const keys = v.keys.filter((k) => byKey.has(k));
    if (keys.length < 2) continue;
    const kept = new Set(v.kept);
    out.push({ sessionId: v.sessionId, at: v.at, keys, kept, skip: redundantPairs(keys, kept, (k) => byKey.get(k)?.clip) });
  }
  return out;
}

/**
 * Tableau de contexte : les poses les plus récentes d'abord retenues, jusqu'à `maxRows` lignes (temps et mémoire
 * de Kumo à peu près proportionnels au nombre de lignes), puis remises dans l'ordre du temps.
 */
export function kumoContextTable(
  poses: readonly KumoContextPose[],
  byKey: ReadonlyMap<string, KumoPhoto>,
  basis: KumoBasis | null,
  maxRows: number = config.kumo.maxContextRows,
): { rows: Float32Array; labels: Int32Array; poses: number } {
  const chosen: KumoContextPose[] = [];
  let total = 0;
  for (const p of [...poses].sort((a, b) => b.at - a.at)) {
    if (total + p.keys.length > maxRows) continue;
    chosen.push(p);
    total += p.keys.length;
  }
  chosen.sort((a, b) => a.at - b.at);
  const rows = new Float32Array(total * KUMO_COLUMNS);
  const labels = new Int32Array(total);
  let r = 0;
  for (const p of chosen) {
    rows.set(kumoPoseRows(p.keys.map((k) => byKey.get(k)!), basis), r * KUMO_COLUMNS);
    p.keys.forEach((k, i) => (labels[r + i] = p.kept.has(k) ? 1 : 0));
    r += p.keys.length;
  }
  return { rows, labels, poses: chosen.length };
}

/** Justesse sur des paires (gardée, supprimée) : part des paires où la gardée a la plus haute valeur (égalité = ½). */
export function pairAccuracy(poses: readonly KumoContextPose[], score: ReadonlyMap<string, number>): { ok: number; pairs: number } {
  let ok = 0;
  let pairs = 0;
  for (const p of poses)
    for (const a of p.keys)
      if (p.kept.has(a))
        for (const b of p.keys) {
          if (p.kept.has(b) || p.skip?.has(pairId(a, b))) continue;
          const sa = score.get(a);
          const sb = score.get(b);
          if (sa === undefined || sb === undefined) continue;
          pairs++;
          ok += sa > sb ? 1 : sa === sb ? 0.5 : 0;
        }
  return { ok, pairs };
}

/** Paires (gardée, supprimée) bien rangées, égalité comptée fausse : même règle que le Labo (`lab.ts`). */
export function strictPairs(poses: readonly KumoContextPose[], score: ReadonlyMap<string, number>): { right: number; total: number } {
  let right = 0;
  let total = 0;
  for (const p of poses)
    for (const a of p.keys)
      if (p.kept.has(a))
        for (const b of p.keys) {
          if (p.kept.has(b) || p.skip?.has(pairId(a, b))) continue;
          const sa = score.get(a);
          const sb = score.get(b);
          if (sa === undefined || sb === undefined) continue;
          total++;
          if (sa > sb) right++;
        }
  return { right, total };
}

/** Photo ratée selon la formule (fiche des défauts : ratée ou écartée d'office). */
export function failedPhoto(p: Pick<KumoPhoto, 'dfx'> | undefined): boolean {
  const d = decodeDefects(p?.dfx);
  return !!d && (d[0] === 1 || d[1] === 1);
}

/**
 * Erreurs évitables (point 86) : paires (gardée, supprimée) où la supprimée est ratée selon la formule et la gardée ne
 * l'est pas ; une erreur quand le juge met la ratée devant (ou à égalité).
 */
export function avoidablePairs(poses: readonly KumoContextPose[], score: ReadonlyMap<string, number>, byKey: ReadonlyMap<string, Pick<KumoPhoto, 'dfx'>>): { errors: number; total: number } {
  let errors = 0;
  let total = 0;
  for (const p of poses)
    for (const a of p.keys)
      if (p.kept.has(a) && !failedPhoto(byKey.get(a)))
        for (const b of p.keys) {
          if (p.kept.has(b) || p.skip?.has(pairId(a, b)) || !failedPhoto(byKey.get(b))) continue;
          const sa = score.get(a);
          const sb = score.get(b);
          if (sa === undefined || sb === undefined) continue;
          total++;
          if (sb >= sa) errors++;
        }
  return { errors, total };
}

/** Un calcul du Labo pour Kumo (étape 2, point 80) : une séance testée, avec les exemples permis. */
export interface KumoLabJob {
  sessionId: string;
  /** « honest » : appris sur toutes les autres séances ; « curve » : seulement sur celles d'avant (ordre du temps). */
  mode: 'honest' | 'curve';
  test: KumoContextPose[];
  context: KumoContextPose[];
  /** Change dès que les exemples ou la séance testée changent : sinon, le résultat gardé est réutilisé. */
  fingerprint: string;
}

/**
 * Les calculs du Labo pour Kumo, dans l'ordre du temps. Exemples : poses validées des autres séances (ou des séances
 * d'avant), sans celles qui partagent une photo avec la séance testée (même règle que le Labo et que Kumo en coulisse).
 */
export function kumoLabJobs(validations: readonly PoseValidation[], byKey: ReadonlyMap<string, KumoPhoto>, excluded: ReadonlySet<string> = new Set()): KumoLabJob[] {
  const poses = kumoContextPoses(validations, byKey, excluded);
  const hasPair = (p: KumoContextPose) => p.keys.some((k) => p.kept.has(k)) && p.keys.some((k) => !p.kept.has(k));
  const sessions = [...new Set(poses.filter(hasPair).map((p) => p.sessionId))].sort();
  const jobs: KumoLabJob[] = [];
  // Avancement des rattrapages (fiche des défauts, C-RADIO 2) : à mi-chemin puis presque fini, tout est recalculé une fois.
  const level = (share: number) => (share >= 0.9 ? 2 : share >= 0.5 ? 1 : 0);
  const photos = [...new Set(poses.flatMap((p) => p.keys))].map((k) => byKey.get(k));
  const share = (has: (p: KumoPhoto) => boolean) => (photos.length ? photos.filter((p) => p && has(p)).length / photos.length : 0);
  const coverage = `d${level(share((p) => !!p.dfx))}r${level(share((p) => !!p.rdino))}`;
  sessions.forEach((s, i) => {
    const test = poses.filter((p) => p.sessionId === s);
    const keys = new Set(test.flatMap((p) => p.keys));
    const usable = (p: KumoContextPose) => !p.keys.some((k) => keys.has(k));
    const before = new Set(sessions.slice(0, i));
    for (const mode of ['honest', 'curve'] as const) {
      const context = poses.filter((p) => p.sessionId !== s && (mode === 'honest' || before.has(p.sessionId)) && usable(p));
      // Empreinte : la séance testée (ses poses) et le nombre de séances d'exemples. Des poses ajoutées à une autre
      // séance déjà présente ne relancent pas tout (calcul de ~40 s par séance) ; une nouvelle séance, si. « v2 » : paires
      // « doublon d'une gardée » écartées (point 82) ; « v3-œil » : œil de Kumo (point 84) ; « v4 » : 2e tableau, fiche des
      // défauts, C-RADIO 2 et garde-fou (point 86). Recalculés une fois.
      const sessionsIn = new Set(context.map((p) => p.sessionId)).size;
      jobs.push({ sessionId: s, mode, test, context, fingerprint: `v4-${config.kumo.eye}|${mode}|${s}|${test.length}:${test.reduce((n, p) => n + p.keys.length, 0)}|${sessionsIn}|${coverage}` });
    }
  });
  return jobs;
}

/**
 * Ce que Kumo garderait dans une pose (point 84) : chaque photo dont la chance d'être gardée dépasse le seuil, sans
 * nombre fixé ; au moins une (la plus probable). Null si une photo de la pose n'a pas d'avis de Kumo.
 */
export function kumoKeeps(keys: readonly string[], probs: ReadonlyMap<string, number>, threshold: number = config.kumo.keepThreshold): Set<string> | null {
  if (keys.length === 0 || keys.some((k) => !probs.has(k))) return null;
  const keep = new Set(keys.filter((k) => probs.get(k)! > threshold));
  if (keep.size === 0) keep.add(keys.reduce((a, b) => (probs.get(b)! > probs.get(a)! ? b : a)));
  return keep;
}
