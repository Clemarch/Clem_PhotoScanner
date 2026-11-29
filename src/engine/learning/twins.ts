// Paires « doublon d'une gardée » (point 82, utilisateur, 30/11) : dans une pose, vous gardez souvent la meilleure de
// deux photos quasi identiques, plus une autre, moins bien notée, pour ce qu'elle a de différent (geste, arrière-plan).
// La jumelle supprimée l'a été parce qu'elle doublait la gardée, pas parce qu'elle était moins bonne que l'autre photo
// gardée : comparer ces deux-là jugerait l'app sur une question que vous ne vous êtes pas posée. Ces paires sont donc
// écartées de la mesure et de l'apprentissage du Labo. Moteur pur.

import { config } from '../config';
import { decodeEmbedding } from './embeddingCodec';

function unit(code: string | undefined): Float32Array | null {
  const v = decodeEmbedding(code);
  if (!v || v.length !== config.ranker.eyeDims) return null;
  const n = Math.hypot(...v) || 1;
  return Float32Array.from(v, (x) => x / n);
}

/** Identifiant d'une paire (gardée, supprimée). */
export const pairId = (keep: string, drop: string): string => `${keep}\n${drop}`;

/**
 * Paires (gardée a, supprimée d) d'une pose où d est quasi identique (empreinte SigLIP 2, `config.lab.twinCosine`) à
 * une AUTRE photo gardée sans l'être à a. Une photo sans empreinte n'est jamais tenue pour une jumelle.
 */
export function redundantPairs(keys: readonly string[], kept: ReadonlySet<string>, clipOf: (key: string) => string | undefined): Set<string> {
  const out = new Set<string>();
  const keptKeys = keys.filter((k) => kept.has(k));
  if (keptKeys.length < 2) return out;
  const emb = new Map<string, Float32Array | null>(keys.map((k) => [k, unit(clipOf(k))]));
  const twin = (x: string, y: string): boolean => {
    const a = emb.get(x);
    const b = emb.get(y);
    if (!a || !b) return false;
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
    return s >= config.lab.twinCosine;
  };
  for (const d of keys) {
    if (kept.has(d)) continue;
    const doubles = keptKeys.filter((k) => twin(k, d));
    if (doubles.length === 0) continue;
    for (const a of keptKeys) if (!doubles.includes(a)) out.add(pairId(a, d));
  }
  return out;
}
