/// <reference lib="webworker" />
// Kumo dans le Labo (jalon 9, étape 2, point 80), dans son propre fil : chaque séance est jugée par ce que Kumo a
// appris sur les autres (« honest ») et sur celles d'avant seulement (« curve »). Les résultats déjà gardés (même
// empreinte) sont sautés ; chaque nouveau résultat est envoyé dès qu'il est prêt (rien n'est perdu si iOS ferme l'app).
// Modèle chargé une fois ; mémoire plafonnée à 1 Go ; fil fermé à la fin.

import { avoidablePairs, config, KUMO_COLUMNS, kumoBasis, kumoContextTable, kumoGuard, kumoLabJobs, kumoPoseRows, strictPairs, type KumoPhoto, type PoseValidation, setRadioVocab } from '../../engine';
import { VOCAB_RADIO } from '../../engine/learning/vocabRadio.generated';
import { KUMO_SET, kumoFile, readModel } from '../storage/models';
import { capSharedWasmMemory } from './eye';
import { kumoEngine, loadKumo, type KumoModel } from './kumoModel';

// Idées lues par C-RADIO, l'œil de Kumo (point 84) : vocabulaire chargé dans ce fil seulement.
setRadioVocab(VOCAB_RADIO);

capSharedWasmMemory();

export interface KumoLabRequest {
  base: string;
  records: KumoPhoto[];
  validations: PoseValidation[];
  excluded: string[];
  /** Empreintes des résultats déjà gardés. */
  known: string[];
  /**
   * Calculs pendant lesquels iOS a fermé l'app (point 87, empreinte → nombre de fermetures) : refaits avec deux fois
   * moins d'exemples à chaque fermeture, pour ne pas retomber au même endroit.
   */
  crashed?: Record<string, number>;
}

export interface KumoLabItem {
  fingerprint: string;
  sessionId: string;
  mode: 'honest' | 'curve';
  right: number;
  total: number;
  /** Trop peu d'exemples : Kumo n'a pas tourné, la formule a servi (comme le ferait l'app). */
  fallback: boolean;
  contextRows: number;
  ms: number;
  /** Erreurs évitables (point 86) : Kumo, puis la formule, sur `avoidTotal` paires où la supprimée est ratée. */
  kumoAvoid?: number;
  formulaAvoid?: number;
  avoidTotal?: number;
}

export type KumoLabMessage =
  | { type: 'progress'; done: number; total: number }
  /** Calcul commencé (point 87) : sa marque est gardée tant qu'il n'est pas fini. */
  | { type: 'start'; fingerprint: string }
  | { type: 'item'; item: KumoLabItem }
  | { type: 'done' }
  | { type: 'error'; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<KumoLabRequest>) => {
  const { base, records, validations, excluded, known, crashed = {} } = event.data;
  let model: KumoModel | null = null;
  try {
    const byKey = new Map(records.map((r) => [r.key, r]));
    const done = new Set(known);
    const all = kumoLabJobs(validations, byKey, new Set(excluded));
    const jobs = all.filter((j) => !done.has(j.fingerprint));
    // Avancement compté sur toutes les séances (point 87) : celles déjà calculées ne repartent pas de zéro à l'écran.
    const already = all.length - jobs.length;
    // Repère des résumés appris sur toutes les photos regardées (sans les décisions), comme Kumo en coulisse.
    const basis = jobs.length ? kumoBasis(records) : null;
    const formula = new Map(records.map((r) => [r.key, r.baseScore]));
    for (let i = 0; i < jobs.length; i++) {
      scope.postMessage({ type: 'progress', done: already + i, total: all.length } satisfies KumoLabMessage);
      const job = jobs[i]!;
      scope.postMessage({ type: 'start', fingerprint: job.fingerprint } satisfies KumoLabMessage);
      const t = performance.now();
      const shrink = 2 ** Math.min(3, crashed[job.fingerprint] ?? 0);
      const context = kumoContextTable(job.context, byKey, basis, Math.floor(config.kumo.maxContextRows / shrink));
      let score: ReadonlyMap<string, number> = formula;
      let fallback = true;
      if (context.labels.length >= config.kumo.minContextRows) {
        if (!model) {
          const ort = await kumoEngine();
          model = await loadKumo(
            ort,
            async (stage) => {
              const bytes = await readModel(base, kumoFile(stage), KUMO_SET.cache);
              if (!bytes) throw new Error(`fichier ${kumoFile(stage)} pas encore téléchargé`);
              return bytes;
            },
            undefined,
            KUMO_COLUMNS,
          );
        }
        const rows = job.test.map((p) => kumoPoseRows(p.keys.map((k) => byKey.get(k)!), basis));
        const query = new Float32Array(rows.reduce((n, r) => n + r.length, 0));
        rows.reduce((o, r) => (query.set(r, o), o + r.length), 0);
        const prob = await model.predict(context.rows, context.labels, query);
        const keys = job.test.flatMap((p) => p.keys);
        // Garde-fou (point 86), comme Kumo en coulisse.
        score = kumoGuard(
          job.test.map((p) => p.keys.map((k) => byKey.get(k)!)),
          new Map(keys.map((k, n) => [k, prob[n]!])),
        );
        fallback = false;
      }
      const s = strictPairs(job.test, score);
      const av = avoidablePairs(job.test, score, byKey);
      const fav = avoidablePairs(job.test, formula, byKey);
      scope.postMessage({
        type: 'item',
        item: { fingerprint: job.fingerprint, sessionId: job.sessionId, mode: job.mode, right: s.right, total: s.total, fallback, contextRows: context.labels.length, ms: performance.now() - t, kumoAvoid: av.errors, formulaAvoid: fav.errors, avoidTotal: av.total },
      } satisfies KumoLabMessage);
    }
    scope.postMessage({ type: 'done' } satisfies KumoLabMessage);
  } catch (e) {
    scope.postMessage({ type: 'error', error: e instanceof Error ? e.message : String(e) } satisfies KumoLabMessage);
  } finally {
    await model?.release();
  }
};
