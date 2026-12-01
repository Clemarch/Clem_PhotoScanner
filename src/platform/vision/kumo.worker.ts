/// <reference lib="webworker" />
// Kumo en coulisse (jalon 9, étape 1, point 79), dans son propre fil : il apprend des poses validées des autres
// séances et donne une probabilité « gardée » à chaque photo des poses de la séance. Il ne décide rien : le résultat
// sert au rapport, puis au Labo (étape 2). Mémoire plafonnée à 1 Go comme le nouvel œil ; fil fermé à la fin.

import { config, KUMO_COLUMNS, kumoBasis, kumoContextPoses, kumoContextTable, kumoGuard, kumoPoseRows, pairAccuracy, type KumoPhoto, type PoseValidation, setRadioVocab } from '../../engine';
import { VOCAB_RADIO } from '../../engine/learning/vocabRadio.generated';
import { KUMO_SET, kumoFile, readModel } from '../storage/models';
import { capSharedWasmMemory } from './eye';
import { kumoEngine, loadKumo } from './kumoModel';

// Idées lues par C-RADIO, l'œil de Kumo (point 84) : vocabulaire chargé dans ce fil seulement.
setRadioVocab(VOCAB_RADIO);

const memories: WebAssembly.Memory[] = [];
capSharedWasmMemory();
{
  const Inner = WebAssembly.Memory;
  const Tracked = function (d: WebAssembly.MemoryDescriptor) {
    const m = new Inner(d);
    memories.push(m);
    return m;
  } as unknown as typeof WebAssembly.Memory;
  Tracked.prototype = Inner.prototype;
  WebAssembly.Memory = Tracked;
}
const wasmMB = () => Math.round(memories.reduce((n, m) => n + m.buffer.byteLength, 0) / 1048576);

export interface KumoRequest {
  /** Adresse complète du dossier des modèles. */
  base: string;
  sessionId: string;
  /** Toutes les fiches de choix (exemples) ; validations ; séances hors statistiques. */
  records: KumoPhoto[];
  validations: PoseValidation[];
  excluded: string[];
  /** Poses de la séance (au moins deux photos), photos décrites comme des fiches. */
  poses: KumoPhoto[][];
}

export interface KumoStats {
  /** Œil lu par Kumo (point 84) ; absent dans les résultats d'avant. */
  eye?: 'radio' | 'siglip';
  contextRows: number;
  contextPoses: number;
  /** Poses d'autres séances écartées des exemples parce qu'elles contiennent des photos de cette séance. */
  sharedPoses: number;
  queryRows: number;
  /** Préparation du tableau, chargement, calcul (ms). */
  tableMs: number;
  loadMs: number;
  runMs: number;
  memMB: number;
  /** Mesure honnête sur les poses de cette séance déjà validées (jamais dans le contexte) : paires bien rangées. */
  kumoOk: number;
  formulaOk: number;
  pairs: number;
  /** 2e tableau (point 86) : largeur, et photos ratées passées derrière les autres par le garde-fou. */
  columns?: number;
  guarded?: number;
}

export type KumoResponse =
  | { ok: true; stats: KumoStats; probabilities: [string, number][] }
  | { ok: false; error: string; skipped?: true; memMB: number }
  | { step: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<KumoRequest>) => {
  const { base, sessionId, records, validations, excluded, poses } = event.data;
  try {
    const t0 = performance.now();
    const byKey = new Map(records.map((r) => [r.key, r]));
    const basis = kumoBasis([...records, ...poses.flat()]);
    // Photos déjà triées dans une autre séance puis reprises ici (29/11, utilisateur : « des poses déjà traitées
    // peuvent fausser les résultats ») : leurs poses sortent des exemples, sinon Kumo jugerait des photos dont il a
    // déjà vu la réponse. Même règle que la mesure honnête faite sur ordinateur.
    const judged = new Set(poses.flat().map((p) => p.key));
    const allContext = kumoContextPoses(validations, byKey, new Set(excluded), sessionId);
    const contextPoses = allContext.filter((p) => !p.keys.some((k) => judged.has(k)));
    const context = kumoContextTable(contextPoses, byKey, basis);
    if (context.labels.length < config.kumo.minContextRows) {
      scope.postMessage({ ok: false, skipped: true, error: `trop peu d'exemples (${context.labels.length} photos de poses validées)`, memMB: 0 } satisfies KumoResponse);
      return;
    }
    const rows = poses.map((p) => kumoPoseRows(p, basis));
    const query = new Float32Array(rows.reduce((n, r) => n + r.length, 0));
    rows.reduce((o, r) => (query.set(r, o), o + r.length), 0);
    const tableMs = performance.now() - t0;
    const t1 = performance.now();
    const ort = await kumoEngine();
    const model = await loadKumo(
      ort,
      async (stage) => {
        const bytes = await readModel(base, kumoFile(stage), KUMO_SET.cache);
        if (!bytes) throw new Error(`fichier ${kumoFile(stage)} pas encore téléchargé`);
        return bytes;
      },
      undefined,
      KUMO_COLUMNS,
    );
    const loadMs = performance.now() - t1;
    const t2 = performance.now();
    let prob: Float32Array;
    try {
      prob = await model.predict(context.rows, context.labels, query, (step) => scope.postMessage({ step } satisfies KumoResponse));
    } finally {
      await model.release();
    }
    const runMs = performance.now() - t2;
    const raw = new Map<string, number>();
    let i = 0;
    for (const p of poses) for (const photo of p) raw.set(photo.key, prob[i++]!);
    // Garde-fou (point 86) : une photo ratée selon la formule passe derrière les autres photos de sa pose.
    const guardedMap = kumoGuard(poses, raw);
    const guarded = [...guardedMap].filter(([k, v]) => v !== raw.get(k)).length;
    const probabilities: [string, number][] = [...guardedMap];
    // Poses de cette séance déjà validées : Kumo face à la formule, sur les mêmes paires.
    const own = kumoContextPoses(validations, byKey, new Set(excluded)).filter((p) => p.sessionId === sessionId);
    const kumoScore = new Map(probabilities);
    const formula = new Map([...byKey].map(([k, r]) => [k, r.baseScore]));
    const k = pairAccuracy(own, kumoScore);
    const f = pairAccuracy(
      own.map((p) => ({ ...p, keys: p.keys.filter((key) => kumoScore.has(key)) })),
      formula,
    );
    scope.postMessage({
      ok: true,
      stats: { eye: basis?.eye, contextRows: context.labels.length, contextPoses: context.poses, sharedPoses: allContext.length - contextPoses.length, queryRows: query.length / KUMO_COLUMNS, tableMs, loadMs, runMs, memMB: wasmMB(), kumoOk: k.ok, formulaOk: f.ok, pairs: k.pairs, columns: KUMO_COLUMNS, guarded },
      probabilities,
    } satisfies KumoResponse);
  } catch (e) {
    scope.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e), memMB: wasmMB() } satisfies KumoResponse);
  }
};
