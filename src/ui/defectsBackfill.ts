// Rattrapage de la fiche des défauts (point 86) : vos anciens choix n'avaient que la note de la formule. Les séances
// gardées sur l'iPhone contiennent toutes leurs mesures : la formule est refaite séance par séance (quelques
// millisecondes, sans image) et chaque choix reçoit sa fiche. Une fois, puis seulement pour les nouveaux manques.

import { analyzeDay, config, DEFECT_COUNT, photoKey, type ChoiceRecord, type LearnedWeights } from '../engine';
import { listSessions, loadSessionPlan } from '../platform/storage/sessionStore';
import { defectsOf } from './choices';

/** Choix sans fiche des défauts (ou d'une autre version). */
export function needsDefects(r: ChoiceRecord): boolean {
  return r.dfx?.length !== DEFECT_COUNT;
}

/**
 * Fiches retrouvées pour les choix qui n'en ont pas, à partir des séances gardées (les plus récentes d'abord : la
 * dernière analyse d'une photo l'emporte). `stop()` vrai : arrêt propre (l'app passe en arrière-plan).
 */
export async function backfillDefects(
  records: readonly ChoiceRecord[],
  learned: LearnedWeights,
  linkMap: ReadonlyMap<string, string>,
  stop: () => boolean = () => false,
): Promise<Map<string, number[]>> {
  const missing = new Set(records.filter(needsDefects).map((r) => r.key));
  const found = new Map<string, number[]>();
  if (missing.size === 0) return found;
  for (const s of await listSessions()) {
    if (stop() || found.size === missing.size) break;
    const plan = await loadSessionPlan(s.sessionId);
    if (!plan.items.some((it) => missing.has(photoKey(it)) && !found.has(photoKey(it)))) continue;
    const day = analyzeDay(plan.items, plan.settings?.gap ?? config.grouping.packGapSeconds, learned, new Set(plan.settings?.joined ?? []), true, linkMap);
    for (const pack of day.packs)
      for (const item of pack.pack.items) {
        const k = photoKey(item);
        if (!missing.has(k) || found.has(k)) continue;
        const dfx = defectsOf(item, pack);
        if (dfx) found.set(k, dfx);
      }
    // Laisse respirer l'écran entre deux séances.
    await new Promise((r) => setTimeout(r, 0));
  }
  return found;
}
