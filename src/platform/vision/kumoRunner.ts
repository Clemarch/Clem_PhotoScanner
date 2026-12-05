// Lance Kumo en coulisse (jalon 9, étape 1, point 79) dans un fil neuf, fermé à la fin ; garde le dernier résultat
// pour le rapport. Une marque « en cours » restée en place à l'ouverture suivante = iOS a fermé l'app pendant Kumo.

import type { KumoRequest, KumoResponse, KumoStats } from './kumo.worker';
import type { KumoLabItem, KumoLabMessage, KumoLabRequest } from './kumoLab.worker';

export type { KumoStats } from './kumo.worker';
export type { KumoLabItem } from './kumoLab.worker';

export interface KumoOutcome {
  sessionId: string;
  at: number;
  stats?: KumoStats;
  /** Probabilité « gardée » de chaque photo des poses de la séance (clé de photo → 0 à 1). */
  probabilities?: [string, number][];
  error?: string;
  /** Pas lancé faute d'exemples : pas une panne. */
  skipped?: boolean;
}

// v2 (29/11) : résultats gardés séance par séance ; les anciens (photos déjà triées restées dans les exemples) sont
// abandonnés et recalculés. v4 (point 86) : 2e tableau et garde-fou, chaque séance est recalculée une fois.
const RESULT_KEY = 'photo-triage.kumo.v4';
const RUNNING_KEY = 'photo-triage.kumo.en-cours';
const TIMEOUT_MS = 15 * 60_000;
const KEEP = 40;

function readAll(): Record<string, KumoOutcome> {
  try {
    return (JSON.parse(localStorage.getItem(RESULT_KEY) ?? '{}') as Record<string, KumoOutcome>) ?? {};
  } catch {
    return {};
  }
}

function save(outcome: KumoOutcome): void {
  try {
    const all = readAll();
    all[outcome.sessionId] = outcome;
    // Seulement les plus récents (les probabilités prennent un peu de place).
    const kept = Object.values(all).sort((a, b) => b.at - a.at).slice(0, KEEP);
    localStorage.setItem(RESULT_KEY, JSON.stringify(Object.fromEntries(kept.map((o) => [o.sessionId, o]))));
  } catch {
    // stockage plein : le résultat est perdu, sans conséquence sur le tri
  }
}

/** Résultat de Kumo pour une séance. Une marque « en cours » laissée par une page précédente = iOS a fermé l'app. */
export function readKumoOutcome(sessionId: string): KumoOutcome | null {
  try {
    const running = current ? null : localStorage.getItem(RUNNING_KEY);
    if (running) {
      localStorage.removeItem(RUNNING_KEY);
      save({ sessionId: running, at: Date.now(), error: "l'app s'est fermée pendant le calcul de Kumo (sans doute la mémoire de l'iPhone)" });
    }
  } catch {
    // rien
  }
  return readAll()[sessionId] ?? null;
}

export interface KumoRun {
  cancel(): void;
}

let current: KumoRun | null = null;
/** Vrai pendant le calcul de Kumo (un seul gros calcul à la fois). */
export function kumoRunning(): boolean {
  return current !== null;
}
export function stopKumo(): void {
  current?.cancel();
}

export function runKumoInBackground(request: Omit<KumoRequest, 'base'>, onDone: (outcome: KumoOutcome) => void): KumoRun {
  current?.cancel();
  const base = new URL('./models/onnx/', document.baseURI).href;
  let worker: Worker | null = null;
  let finished = false;
  const clearFlag = () => {
    try {
      localStorage.removeItem(RUNNING_KEY);
    } catch {
      // rien
    }
  };
  const finish = (outcome: KumoOutcome | null) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    clearFlag();
    if (current === run) current = null;
    if (outcome) {
      save(outcome);
      onDone(outcome);
    }
  };
  const run: KumoRun = { cancel: () => finish(null) };
  const timer = setTimeout(() => finish({ sessionId: request.sessionId, at: Date.now(), error: 'trop long (plus de 15 min)' }), TIMEOUT_MS);
  current = run;
  try {
    localStorage.setItem(RUNNING_KEY, request.sessionId);
  } catch {
    // sans stockage, une fermeture par iOS ne sera pas repérée
  }
  try {
    worker = new Worker(new URL('./kumo.worker.ts', import.meta.url), { type: 'module' });
  } catch (e) {
    queueMicrotask(() => finish({ sessionId: request.sessionId, at: Date.now(), error: e instanceof Error ? e.message : String(e) }));
    return run;
  }
  worker.onmessage = (event: MessageEvent<KumoResponse>) => {
    const m = event.data;
    if ('step' in m) return;
    if (m.ok) finish({ sessionId: request.sessionId, at: Date.now(), stats: m.stats, probabilities: m.probabilities });
    else finish({ sessionId: request.sessionId, at: Date.now(), error: m.error + (m.memMB ? ` (mémoire ${m.memMB} Mo)` : ''), ...(m.skipped ? { skipped: true } : {}) });
  };
  worker.onerror = (event) => {
    event.preventDefault();
    finish({ sessionId: request.sessionId, at: Date.now(), error: event.message || 'le fil de Kumo s’est arrêté' });
  };
  worker.postMessage({ ...request, base } satisfies KumoRequest);
  return run;
}

const sec = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const pct = (v: number) => `${(v * 100).toFixed(1).replace('.', ',')} %`;

/** Ligne du rapport. */
export function kumoLine(outcome: KumoOutcome | null, sessionId: string | null): string {
  if (!outcome) return `Kumo (en coulisse) : pas encore calculé pour cette séance${sessionId ? " (il passe après le nouvel œil et C-RADIO, environ 1 min, app ouverte)" : ''}`;
  if (outcome.error) return `Kumo (en coulisse) : ${outcome.skipped ? 'pas lancé' : 'ÉCHEC'} (${outcome.error})`;
  const s = outcome.stats!;
  const own = s.pairs ? ` · sur les poses déjà validées de cette séance : Kumo ${pct(s.kumoOk / s.pairs)}, formule ${pct(s.formulaOk / s.pairs)} (${s.pairs} paires)` : '';
  const shared = s.sharedPoses ? `, ${s.sharedPoses} poses écartées car leurs photos sont aussi dans cette séance` : '';
  const v2 = s.columns ? ` · ${s.columns} mesures par photo, garde-fou sur ${s.guarded ?? 0} photo(s) ratée(s)` : '';
  return `Kumo (en coulisse, œil ${s.eye === 'radio' ? 'C-RADIO' : 'SigLIP 2'}) : ${s.contextRows} photos d'exemples (${s.contextPoses} poses des autres séances${shared}), ${s.queryRows} à juger${v2} · tableau ${sec(s.tableMs)}, chargement ${sec(s.loadMs)}, calcul ${sec(s.runMs)} · mémoire ${s.memMB} Mo${own}`;
}

// --- Kumo dans le Labo (étape 2, point 80) ---


const LAB_KEY = 'photo-triage.kumo.labo.v1';
/** Calcul du Labo en cours (point 87) : une marque restée en place à l'ouverture suivante = iOS a fermé l'app. */
const LAB_RUNNING_KEY = 'photo-triage.kumo.labo.en-cours';
const LAB_CRASHED_KEY = 'photo-triage.kumo.labo.fermetures';

/** Fermetures de l'app pendant un calcul du Labo, par empreinte ; la marque laissée en place est comptée une fois. */
function labCrashes(): Record<string, number> {
  try {
    const counts = (JSON.parse(localStorage.getItem(LAB_CRASHED_KEY) ?? '{}') as Record<string, number>) ?? {};
    const running = current ? null : localStorage.getItem(LAB_RUNNING_KEY);
    if (running) {
      counts[running] = (counts[running] ?? 0) + 1;
      localStorage.removeItem(LAB_RUNNING_KEY);
      localStorage.setItem(LAB_CRASHED_KEY, JSON.stringify(counts));
    }
    return counts;
  } catch {
    return {};
  }
}
function markLab(fingerprint: string | null): void {
  try {
    if (fingerprint) localStorage.setItem(LAB_RUNNING_KEY, fingerprint);
    else localStorage.removeItem(LAB_RUNNING_KEY);
  } catch {
    // sans stockage, une fermeture par iOS ne sera pas repérée
  }
}

/** Résultats gardés du Labo, par empreinte (une séance, un mode, des exemples donnés). */
export function readKumoLab(): Record<string, KumoLabItem> {
  try {
    return (JSON.parse(localStorage.getItem(LAB_KEY) ?? '{}') as Record<string, KumoLabItem>) ?? {};
  } catch {
    return {};
  }
}

function saveLabItem(item: KumoLabItem): void {
  try {
    const all = readKumoLab();
    // Une seule empreinte par séance et par mode : l'ancienne (exemples d'alors) est remplacée.
    for (const [k, v] of Object.entries(all)) if (v.sessionId === item.sessionId && v.mode === item.mode) delete all[k];
    all[item.fingerprint] = item;
    localStorage.setItem(LAB_KEY, JSON.stringify(all));
  } catch {
    // stockage plein : recalculé la prochaine fois
  }
}

/** Calcule en arrière-plan les séances du Labo qui manquent ; chaque résultat est gardé dès qu'il arrive. */
export function runKumoLab(
  request: Omit<KumoLabRequest, 'base' | 'known' | 'crashed'>,
  onProgress: (done: number, total: number) => void,
  onDone: (error: string | null) => void,
): KumoRun {
  const crashed = labCrashes();
  current?.cancel();
  const base = new URL('./models/onnx/', document.baseURI).href;
  let worker: Worker | null = null;
  let finished = false;
  const finish = (error: string | null, notify = true) => {
    if (finished) return;
    finished = true;
    markLab(null);
    worker?.terminate();
    worker = null;
    if (current === run) current = null;
    if (notify) onDone(error);
  };
  const run: KumoRun = { cancel: () => finish(null, false) };
  current = run;
  try {
    worker = new Worker(new URL('./kumoLab.worker.ts', import.meta.url), { type: 'module' });
  } catch (e) {
    queueMicrotask(() => finish(e instanceof Error ? e.message : String(e)));
    return run;
  }
  worker.onmessage = (event: MessageEvent<KumoLabMessage>) => {
    const m = event.data;
    if (m.type === 'progress') onProgress(m.done, m.total);
    else if (m.type === 'start') markLab(m.fingerprint);
    else if (m.type === 'item') {
      markLab(null);
      saveLabItem(m.item);
    }
    else if (m.type === 'done') finish(null);
    else finish(m.error);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    finish(event.message || 'le fil de Kumo (Labo) s’est arrêté');
  };
  worker.postMessage({ ...request, base, known: Object.keys(readKumoLab()), crashed } satisfies KumoLabRequest);
  return run;
}
