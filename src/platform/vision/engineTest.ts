// Essai des nouveaux moteurs (jalon 9, étape 0, point 78) : lancé à la main depuis Réglages, il ne change rien au tri.
// Un fil par moteur (Kumo, puis C-RADIO dans un fil neuf : la mémoire du premier est rendue avant le second).
// Si iOS ferme l'app pendant l'essai (mémoire), la marque « en cours » restée en place le dit à l'ouverture suivante.

import type { EngineName, EngineTestMessage, EngineTestRequest, KumoResult, RadioResult } from './engineTest.worker';

export type { KumoResult, RadioResult } from './engineTest.worker';

export type Outcome<T> = { ok: true; result: T } | { ok: false; error: string; memMB?: number };

export interface EngineTestReport {
  at: number;
  kumo?: Outcome<KumoResult>;
  radio?: Outcome<RadioResult>;
}

const RESULT_KEY = 'photo-triage.essai-moteurs';
const RUNNING_KEY = 'photo-triage.essai-moteurs.en-cours';
/** Au-delà, le moteur est jugé bloqué (Kumo ~30 s et C-RADIO ~5 s en navigateur d'ordinateur ; iPhone plus lent). */
const TIMEOUT_MS = 10 * 60_000;

const ENGINE_LABEL: Record<EngineName, string> = { kumo: 'Kumo', radio: 'C-RADIO' };

function save(report: EngineTestReport): void {
  try {
    localStorage.setItem(RESULT_KEY, JSON.stringify(report));
  } catch {
    // stockage plein : le résultat reste affiché à l'écran
  }
}

/** Dernier essai enregistré. Une marque « en cours » restée en place = l'app a été fermée pendant ce moteur. */
export function readEngineTest(): EngineTestReport | null {
  try {
    const report = JSON.parse(localStorage.getItem(RESULT_KEY) ?? 'null') as EngineTestReport | null;
    // Marque laissée par une page précédente seulement (pas par l'essai en cours).
    const running = current ? null : (localStorage.getItem(RUNNING_KEY) as EngineName | null);
    if (running === 'kumo' || running === 'radio') {
      localStorage.removeItem(RUNNING_KEY);
      const fixed: EngineTestReport = { ...(report ?? { at: Date.now() }) };
      fixed[running] = { ok: false, error: "l'app s'est fermée pendant ce calcul (sans doute la mémoire de l'iPhone)" };
      save(fixed);
      return fixed;
    }
    return report;
  } catch {
    return null;
  }
}

export function clearEngineTest(): void {
  try {
    localStorage.removeItem(RESULT_KEY);
    localStorage.removeItem(RUNNING_KEY);
  } catch {
    // rien à effacer
  }
}

/** Fait tourner un moteur dans un fil neuf, fermé à la fin. */
function runOne<T>(engine: EngineName, base: string, onStep: (text: string) => void, signal: AbortSignal): Promise<Outcome<T>> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./engineTest.worker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    const end = (outcome: Outcome<T>) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.terminate();
      resolve(outcome);
    };
    const abort = () => end({ ok: false, error: 'essai arrêté' });
    const timer = setTimeout(() => end({ ok: false, error: 'trop long (plus de 10 min)' }), TIMEOUT_MS);
    signal.addEventListener('abort', abort);
    worker.onmessage = (event: MessageEvent<EngineTestMessage>) => {
      const m = event.data;
      if (m.type === 'step') onStep(m.text);
      else if (m.type === 'done') end({ ok: true, result: m.result as T });
      else end({ ok: false, error: m.error, memMB: m.memMB });
    };
    worker.onerror = (event) => {
      event.preventDefault();
      end({ ok: false, error: event.message || `le fil de ${ENGINE_LABEL[engine]} s'est arrêté` });
    };
    worker.postMessage({ engine, base } satisfies EngineTestRequest);
  });
}

let current: AbortController | null = null;

/** Vrai pendant l'essai : le nouvel œil attend (un seul gros calcul à la fois). */
export function engineTestRunning(): boolean {
  return current !== null;
}

/** Arrête l'essai (une analyse commence : elle passe avant, l'essai pourra être relancé). */
export function stopEngineTest(): void {
  current?.abort();
}

/** Kumo puis C-RADIO ; le résultat est enregistré au fur et à mesure (relu dans Réglages et le rapport). */
export async function runEngineTest(onStep: (text: string) => void): Promise<EngineTestReport> {
  current?.abort();
  const controller = new AbortController();
  current = controller;
  try {
    return await runBoth(onStep, controller.signal);
  } finally {
    if (current === controller) current = null;
  }
}

async function runBoth(onStep: (text: string) => void, signal: AbortSignal): Promise<EngineTestReport> {
  const base = new URL('./models/onnx/', document.baseURI).href;
  const report: EngineTestReport = { at: Date.now() };
  for (const engine of ['kumo', 'radio'] as const) {
    if (signal.aborted) break;
    try {
      localStorage.setItem(RUNNING_KEY, engine);
    } catch {
      // sans stockage, la fermeture par iOS ne sera simplement pas repérée
    }
    const outcome = await runOne<KumoResult & RadioResult>(engine, base, onStep, signal);
    try {
      localStorage.removeItem(RUNNING_KEY);
    } catch {
      // idem
    }
    if (engine === 'kumo') report.kumo = outcome;
    else report.radio = outcome;
    save(report);
  }
  return report;
}

const sec = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const pct = (v: number) => `${(v * 100).toFixed(1).replace('.', ',')} %`;

/** Résultat lisible, une ligne par moteur (écran Réglages, rapport, bouton « Copier »). */
export function describeEngineTest(report: EngineTestReport): string[] {
  const lines: string[] = [];
  const k = report.kumo;
  if (k?.ok)
    lines.push(
      `Kumo : ${k.result.agreement >= 0.98 ? 'calcul juste' : 'calcul différent du corrigé'} (accord ${pct(k.result.agreement)}, règle retrouvée ${pct(k.result.accuracy)}, écart max ${k.result.maxDiff.toFixed(3).replace('.', ',')}) ; chargement ${sec(k.result.loadMs)}, calcul ${sec(k.result.runMs)} pour 888 lignes ; mémoire ${k.result.memMB} Mo`,
    );
  else if (k) lines.push(`Kumo : échec (${k.error}${k.memMB ? `, mémoire ${k.memMB} Mo` : ''})`);
  const r = report.radio;
  if (r?.ok)
    lines.push(
      `C-RADIO : ${r.result.cosine >= 0.98 ? 'calcul juste' : 'calcul différent du corrigé'} (ressemblance ${r.result.cosine.toFixed(3).replace('.', ',')}) ; chargement ${sec(r.result.loadMs)}, 1re image ${sec(r.result.firstMs)}, suivante ${sec(r.result.nextMs)} ; mémoire ${r.result.memMB} Mo`,
    );
  else if (r) lines.push(`C-RADIO : échec (${r.error}${r.memMB ? `, mémoire ${r.memMB} Mo` : ''})`);
  return lines;
}
