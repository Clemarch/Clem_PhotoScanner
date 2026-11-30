// Vocabulaire de contexte du nouvel œil (jalon 8, point 62) : pour chaque photo déjà regardée par SigLIP 2, à quel point
// elle correspond à chacune des idées du vocabulaire (« méditation », « quelqu'un regarde ailleurs », « lumière dorée »…).
// Les phrases ont été converties une fois en nombres (`tools/vocab/build.py`) : aucun modèle de plus sur l'iPhone, et tout
// l'historique en profite dès qu'une idée est ajoutée. Moteur pur.

import { config } from '../config';
import type { ChoiceRecord } from '../types';
import { decodeEmbedding } from './embeddingCodec';
import { VOCAB } from './vocab.generated';

export interface ContextIdea {
  id: string;
  label: string;
  family: string;
}

let ideas: ContextIdea[] | null = null;
/** Les idées du vocabulaire (lues à la demande : l'écran principal n'embarque pas le vocabulaire). */
export function contextIdeas(): readonly ContextIdea[] {
  ideas ??= VOCAB.map(([id, label, family]) => ({ id, label, family }));
  return ideas;
}

let directions: Float32Array[] | null = null;
/** Directions du texte, normalisées (décodées une fois). */
function textDirections(): Float32Array[] {
  if (!directions)
    directions = VOCAB.map(([, , , v]) => {
      const raw = decodeEmbedding(v)!;
      const n = Math.hypot(...raw) || 1;
      return Float32Array.from(raw, (x) => x / n);
    });
  return directions;
}

const cache = new Map<string, Float32Array | null>();

/** Ressemblance (cosinus) de la photo avec chaque idée, ou null si le nouvel œil ne l'a pas encore regardée. */
export function contextScores(r: Pick<ChoiceRecord, 'key' | 'clip'>): Float32Array | null {
  const cacheKey = `${r.key}|${r.clip?.length ?? 0}|${r.clip?.slice(0, 16) ?? ''}`;
  const hit = cache.get(cacheKey);
  if (hit !== undefined) return hit;
  const clip = decodeEmbedding(r.clip);
  let out: Float32Array | null = null;
  if (clip && clip.length === config.ranker.eyeDims) {
    const n = Math.hypot(...clip) || 1;
    const dirs = textDirections();
    out = new Float32Array(dirs.length);
    for (let j = 0; j < dirs.length; j++) {
      const d = dirs[j]!;
      let s = 0;
      for (let i = 0; i < clip.length; i++) s += clip[i]! * d[i]!;
      out[j] = s / n;
    }
  }
  if (cache.size > 20000) cache.clear();
  cache.set(cacheKey, out);
  return out;
}

const radioCache = new Map<string, Float32Array | null>();

let radioVocab: readonly (readonly [id: string, vector: string])[] | null = null;
/**
 * Vocabulaire de C-RADIO (`vocabRadio.generated.ts`, 375 Ko) : donné par les fils qui s'en servent (Labo, Kumo), pour
 * que l'écran principal ne l'embarque pas. Sans lui, les idées de C-RADIO restent vides (le candidat est la formule).
 */
export function setRadioVocab(vocab: readonly (readonly [id: string, vector: string])[]): void {
  radioVocab = vocab;
  radioDirs = null;
  radioCache.clear();
}

let radioDirs: Float32Array[] | null = null;
/** Directions du texte pour C-RADIO (grand SigLIP 2, point 82), dans l'ordre des idées de `VOCAB`. */
function radioDirections(): Float32Array[] | null {
  if (!radioVocab) return null;
  if (!radioDirs) {
    const byId = new Map(radioVocab.map(([id, v]) => [id, v]));
    radioDirs = VOCAB.map(([id]) => {
      const raw = decodeEmbedding(byId.get(id));
      if (!raw) throw new Error(`idée ${id} absente du vocabulaire de C-RADIO : relancer tools/vocab/build_radio.py`);
      const n = Math.hypot(...raw) || 1;
      return Float32Array.from(raw, (x) => x / n);
    });
  }
  return radioDirs;
}

/** Comme `contextScores`, avec l'empreinte de C-RADIO (point 82) ; null si C-RADIO n'a pas encore vu la photo (ou sans vocabulaire). */
export function radioContextScores(r: Pick<ChoiceRecord, 'key' | 'rclip'>): Float32Array | null {
  const cacheKey = `${r.key}|${r.rclip?.length ?? 0}|${r.rclip?.slice(0, 16) ?? ''}`;
  const hit = radioCache.get(cacheKey);
  if (hit !== undefined) return hit;
  const dirs = radioDirections();
  if (!dirs) return null;
  const emb = decodeEmbedding(r.rclip);
  let out: Float32Array | null = null;
  if (emb && emb.length === config.ranker.radioDims) {
    const n = Math.hypot(...emb) || 1;
    out = new Float32Array(dirs.length);
    for (let j = 0; j < dirs.length; j++) {
      const d = dirs[j]!;
      let s = 0;
      for (let i = 0; i < emb.length; i++) s += emb[i]! * d[i]!;
      out[j] = s / n;
    }
  }
  if (radioCache.size > 20000) radioCache.clear();
  radioCache.set(cacheKey, out);
  return out;
}

/** Idées retenues pour classer les photos d'une même pose (`config.context.families`). */
export function rankingIdeas(): number[] {
  const keep = new Set<string>(config.context.families);
  return contextIdeas().flatMap((idea, i) => (keep.has(idea.family) ? [i] : []));
}

/**
 * Moyenne et écart de chaque idée sur des photos : les scores bruts n'ont pas la même échelle d'une idée à l'autre.
 * Calculés sur les photos d'apprentissage seulement (rien n'est appris sur la séance testée).
 */
export function contextStats<R extends Pick<ChoiceRecord, 'key' | 'clip'>>(
  records: Iterable<R>,
  score: (r: R) => Float32Array | null = contextScores,
): { mean: Float32Array; sd: Float32Array } | null {
  const n = VOCAB.length;
  const sum = new Float64Array(n);
  const sq = new Float64Array(n);
  let count = 0;
  for (const r of records) {
    const s = score(r);
    if (!s) continue;
    count++;
    for (let j = 0; j < n; j++) {
      sum[j]! += s[j]!;
      sq[j]! += s[j]! * s[j]!;
    }
  }
  if (count < 2) return null;
  const mean = Float32Array.from(sum, (v) => v / count);
  const sd = Float32Array.from(sq, (v, j) => Math.sqrt(Math.max(v / count - mean[j]! * mean[j]!, 0)) + 1e-6);
  return { mean, sd };
}

/** Les idées qui décrivent le mieux une photo (pour l'écran « ce que l'œil voit »). */
export function topIdeas(r: Pick<ChoiceRecord, 'key' | 'clip'>, stats: { mean: Float32Array; sd: Float32Array }, count = 6): { idea: ContextIdea; z: number }[] {
  const s = contextScores(r);
  if (!s) return [];
  return contextIdeas().map((idea, j) => ({ idea, z: (s[j]! - stats.mean[j]!) / stats.sd[j]! }))
    .sort((a, b) => b.z - a.z)
    .slice(0, count);
}

// --- Visages recadrés (point 63) ---

/** Idées lues sur les visages recadrés (famille « visage »). */
export function faceIdeas(): number[] {
  return contextIdeas().flatMap((idea, i) => (idea.family === 'visage' ? [i] : []));
}

/** Scores des idées « visage » pour chaque visage principal de la photo (vide si non regardés). */
export function faceScores(r: Pick<ChoiceRecord, 'key' | 'fclip'>): Float32Array[] {
  const ideas = faceIdeas();
  return (r.fclip ?? []).flatMap((code, k) => {
    const all = contextScores({ key: `${r.key}#v${k}`, clip: code });
    return all ? [Float32Array.from(ideas, (j) => all[j]!)] : [];
  });
}

export interface FaceStats {
  mean: Float32Array;
  sd: Float32Array;
}

/** Moyenne et écart de chaque idée « visage » sur tous les visages des photos données. */
export function faceStats(records: Iterable<Pick<ChoiceRecord, 'key' | 'fclip'>>): FaceStats | null {
  const n = faceIdeas().length;
  const sum = new Float64Array(n);
  const sq = new Float64Array(n);
  let count = 0;
  for (const r of records)
    for (const s of faceScores(r)) {
      count++;
      for (let j = 0; j < n; j++) {
        sum[j]! += s[j]!;
        sq[j]! += s[j]! * s[j]!;
      }
    }
  if (count < 2) return null;
  const mean = Float32Array.from(sum, (v) => v / count);
  const sd = Float32Array.from(sq, (v, j) => Math.sqrt(Math.max(v / count - mean[j]! * mean[j]!, 0)) + 1e-6);
  return { mean, sd };
}

/**
 * Pour chaque idée « visage » : la moyenne sur les visages principaux et la valeur la plus basse (en groupe, un seul
 * visage raté suffit à gâcher la photo). Écarts à la normale ; null si les visages n'ont pas été regardés.
 */
export function faceFeatures(r: Pick<ChoiceRecord, 'key' | 'fclip'>, stats: FaceStats): number[] | null {
  const faces = faceScores(r);
  if (faces.length === 0) return null;
  const n = stats.mean.length;
  const mean: number[] = [];
  const low: number[] = [];
  for (let j = 0; j < n; j++) {
    let sum = 0;
    let min = Infinity;
    for (const f of faces) {
      const z = (f[j]! - stats.mean[j]!) / stats.sd[j]!;
      sum += z;
      min = Math.min(min, z);
    }
    mean.push(sum / faces.length);
    low.push(min);
  }
  return [...mean, ...low];
}

/** Photo sans visage regardé : valeurs moyennes (ni bonus, ni pénalité). */
export function faceNeutral(): number[] {
  return new Array<number>(2 * faceIdeas().length).fill(0);
}

/**
 * Les traits du visage retenus (`config.context.faceTraits`, point 65) : pour chacun, la moyenne des visages et le
 * visage le moins marqué, puis 1 si les visages ont été regardés. Chaque trait est lu par rapport aux autres idées du
 * même visage. Photo sans visage regardé : zéros (ni bonus, ni pénalité).
 */
export function faceTraits(r: Pick<ChoiceRecord, 'key' | 'fclip'>): number[] {
  const all = faceIdeas();
  const ids = contextIdeas();
  const pick = config.context.faceTraits.map((id) => all.findIndex((j) => ids[j]!.id === id)).filter((k) => k >= 0);
  const faces = faceScores(r);
  if (faces.length === 0) return new Array<number>(2 * pick.length + 1).fill(0);
  const k = config.context.faceTraitScale;
  const rel = faces.map((f) => {
    let m = 0;
    for (const x of f) m += x;
    m /= f.length;
    return pick.map((j) => (f[j]! - m) * k);
  });
  const mean = pick.map((_, t) => rel.reduce((a, r2) => a + r2[t]!, 0) / rel.length);
  const low = pick.map((_, t) => Math.min(...rel.map((r2) => r2[t]!)));
  return [...mean, ...low, 1];
}
