/// <reference lib="webworker" />
// Kumo dans le Labo (jalon 9, étape 2, point 80), dans son propre fil : chaque séance est jugée par ce que Kumo a
// appris sur les autres (« honest ») et sur celles d'avant seulement (« curve »). Les résultats déjà gardés (même
// empreinte) sont sautés ; chaque nouveau résultat est envoyé dès qu'il est prêt (rien n'est perdu si iOS ferme l'app).
// Modèle chargé une fois ; mémoire plafonnée à 1 Go ; fil fermé à la fin.

import { config, kumoBasis, kumoContextTable, kumoLabJobs, kumoPoseRows, strictPairs, type KumoPhoto, type PoseValidation, setRadioVocab } from '../../engine';
import { VOCAB_RADIO } from '../../engine/learning/vocabRadio.generated';
import { KUMO_SET, readModel } from '../storage/models';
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
}

export type KumoLabMessage =
  | { type: 'progress'; done: number; total: number }
  | { type: 'item'; item: KumoLabItem }
  | { type: 'done' }
  | { type: 'error'; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<KumoLabRequest>) => {
  const { base, records, validations, excluded, known } = event.data;
  let model: KumoModel | null = null;
  try {
    const byKey = new Map(records.map((r) => [r.key, r]));
    const done = new Set(known);
    const jobs = kumoLabJobs(validations, byKey, new Set(excluded)).filter((j) => !done.has(j.fingerprint));
    // Repère des résumés appris sur toutes les photos regardées (sans les décisions), comme Kumo en coulisse.
    const basis = jobs.length ? kumoBasis(records) : null;
    const formula = new Map(records.map((r) => [r.key, r.baseScore]));
    for (let i = 0; i < jobs.length; i++) {
      scope.postMessage({ type: 'progress', done: i, total: jobs.length } satisfies KumoLabMessage);
      const job = jobs[i]!;
      const t = performance.now();
      const context = kumoContextTable(job.context, byKey, basis);
      let score: ReadonlyMap<string, number> = formula;
      let fallback = true;
      if (context.labels.length >= config.kumo.minContextRows) {
        if (!model) {
          const ort = await kumoEngine();
          model = await loadKumo(ort, async (stage) => {
            const bytes = await readModel(base, `kumo/kumo_${stage}.onnx`, KUMO_SET.cache);
            if (!bytes) throw new Error(`fichier kumo_${stage}.onnx pas encore téléchargé`);
            return bytes;
          });
        }
        const rows = job.test.map((p) => kumoPoseRows(p.keys.map((k) => byKey.get(k)!), basis));
        const query = new Float32Array(rows.reduce((n, r) => n + r.length, 0));
        rows.reduce((o, r) => (query.set(r, o), o + r.length), 0);
        const prob = await model.predict(context.rows, context.labels, query);
        const keys = job.test.flatMap((p) => p.keys);
        score = new Map(keys.map((k, n) => [k, prob[n]!]));
        fallback = false;
      }
      const s = strictPairs(job.test, score);
      scope.postMessage({
        type: 'item',
        item: { fingerprint: job.fingerprint, sessionId: job.sessionId, mode: job.mode, right: s.right, total: s.total, fallback, contextRows: context.labels.length, ms: performance.now() - t },
      } satisfies KumoLabMessage);
    }
    scope.postMessage({ type: 'done' } satisfies KumoLabMessage);
  } catch (e) {
    scope.postMessage({ type: 'error', error: e instanceof Error ? e.message : String(e) } satisfies KumoLabMessage);
  } finally {
    await model?.release();
  }
};
