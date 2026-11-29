// Lance Kumo en coulisse (jalon 9, étape 1, point 79) dans un fil neuf, fermé à la fin ; garde le dernier résultat
// pour le rapport. Une marque « en cours » restée en place à l'ouverture suivante = iOS a fermé l'app pendant Kumo.

import type { KumoRequest, KumoResponse, KumoStats } from './kumo.worker';

export type { KumoStats } from './kumo.worker';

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

const RESULT_KEY = 'photo-triage.kumo';
const RUNNING_KEY = 'photo-triage.kumo.en-cours';
const TIMEOUT_MS = 15 * 60_000;

export function readKumoOutcome(): KumoOutcome | null {
  try {
    // Marque laissée par une page précédente seulement (pas par le calcul en cours).
    const running = current ? null : localStorage.getItem(RUNNING_KEY);
    if (running) {
      localStorage.removeItem(RUNNING_KEY);
      const crashed: KumoOutcome = { sessionId: running, at: Date.now(), error: "l'app s'est fermée pendant le calcul de Kumo (sans doute la mémoire de l'iPhone)" };
      localStorage.setItem(RESULT_KEY, JSON.stringify(crashed));
      return crashed;
    }
    return JSON.parse(localStorage.getItem(RESULT_KEY) ?? 'null') as KumoOutcome | null;
  } catch {
    return null;
  }
}

function save(outcome: KumoOutcome): void {
  try {
    localStorage.setItem(RESULT_KEY, JSON.stringify(outcome));
  } catch {
    // stockage plein : le résultat est perdu, sans conséquence sur le tri
  }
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
  if (!outcome) return 'Kumo (en coulisse) : pas encore lancé';
  const other = sessionId && outcome.sessionId !== sessionId ? ' (séance précédente)' : '';
  if (outcome.error) return `Kumo (en coulisse)${other} : ${outcome.skipped ? 'pas lancé' : 'ÉCHEC'} (${outcome.error})`;
  const s = outcome.stats!;
  const own = s.pairs ? ` · sur les poses déjà validées de cette séance : Kumo ${pct(s.kumoOk / s.pairs)}, formule ${pct(s.formulaOk / s.pairs)} (${s.pairs} paires)` : '';
  return `Kumo (en coulisse)${other} : ${s.contextRows} photos d'exemples (${s.contextPoses} poses), ${s.queryRows} à juger · tableau ${sec(s.tableMs)}, chargement ${sec(s.loadMs)}, calcul ${sec(s.runMs)} · mémoire ${s.memMB} Mo${own}`;
}
