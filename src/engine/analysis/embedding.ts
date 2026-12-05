// Empreinte fine (vecteur produit par le modèle d'empreinte) : ressemblance entre deux photos.

import { config } from '../config';
import { signatureDistance } from './color';
import type { MediaItem } from '../types';

/** Ressemblance (cosinus) entre deux empreintes : 1 = identiques, 0 = sans rapport. null si l'une manque. */
export function embeddingSimilarity(a: readonly number[] | null, b: readonly number[] | null): number | null {
  if (!a || !b || a.length !== b.length || a.length === 0) return null;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? null : dot / Math.sqrt(na * nb);
}

/**
 * Empreintes recopiées d'une autre photo (point 87, 05/12 : une plage et un rayon de supermarché pris 1 h 26 plus tard
 * avaient exactement la même empreinte, ressemblance 1,000, et se sont retrouvés dans la même pose). Deux photos
 * différentes n'ont jamais une empreinte identique au bit près ; si leurs couleurs (calculées par l'app elle-même)
 * diffèrent nettement, le modèle a rendu le résultat d'une autre photo. Ces empreintes ne sont pas crues : les photos
 * sont regroupées par le temps et les couleurs, comme sans modèle. Renvoie les identifiants des photos concernées.
 */
export function staleEmbeddings(items: readonly MediaItem[]): Set<string> {
  const byVector = new Map<string, MediaItem[]>();
  for (const item of items) {
    if (!item.embedding?.length) continue;
    const id = item.embedding.join(',');
    const list = byVector.get(id);
    if (list) list.push(item);
    else byVector.set(id, [item]);
  }
  const out = new Set<string>();
  for (const list of byVector.values())
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const d = signatureDistance(list[i]!.signature, list[j]!.signature);
        if (d !== Infinity && d >= config.poses.staleSignature) {
          out.add(list[i]!.id);
          out.add(list[j]!.id);
        }
      }
  return out;
}
