// C-RADIO en coulisse (jalon 9, étape 3, point 81) : une photo à la fois, dans un fil neuf, fermé à la fin.

import type { CradioRequest, CradioResponse } from './cradio.worker';

export interface CradioJob {
  key: string;
  image: Blob;
  /** Boîtes des visages principaux (proportions de l'image), du plus grand au plus petit (point 86). */
  faces?: { x: number; y: number; width: number; height: number }[];
}

/** Ce que rend C-RADIO pour une photo (2e version, point 86). */
export interface CradioOutput {
  /** Empreinte façon SigLIP 2 (1152). */
  vector: number[];
  /** Résumé « DINOv2 » de C-RADIO (768). */
  dino: number[];
  /** Vue de chaque visage principal (768 chacun), dans l'ordre des boîtes. */
  faces: number[][];
}

export interface CradioRun {
  cancel(): void;
}

let current: CradioRun | null = null;

/** Vrai pendant que C-RADIO regarde des photos (un seul gros calcul à la fois). */
export function cradioRunning(): boolean {
  return current !== null;
}

export function stopCradio(): void {
  current?.cancel();
}

/** Regarde les photos une à une ; `onResult` reçoit chaque empreinte dès qu'elle est prête (rien n'est perdu si iOS
 *  ferme l'app). `onDone(error)` : fin normale (null) ou panne ; jamais appelé après `cancel()`. */
export function runCradio(
  jobs: readonly CradioJob[],
  onResult: (key: string, output: CradioOutput, ms: number) => void,
  onDone: (error: string | null, stats: { loadMs: number; done: number; failed: number }) => void,
): CradioRun {
  current?.cancel();
  const base = new URL('./models/onnx/', document.baseURI).href;
  let worker: Worker | null = null;
  let finished = false;
  let next = 0;
  let failed = 0;
  let loadMs = 0;
  const finish = (error: string | null, notify = true) => {
    if (finished) return;
    finished = true;
    worker?.terminate();
    worker = null;
    if (current === run) current = null;
    if (notify) onDone(error, { loadMs, done: next - failed, failed });
  };
  const run: CradioRun = { cancel: () => finish(null, false) };
  current = run;
  const send = () => {
    if (!worker) return;
    if (next >= jobs.length) return finish(null);
    const job = jobs[next]!;
    worker.postMessage({ type: 'photo', key: job.key, image: job.image, ...(job.faces?.length ? { faces: job.faces } : {}) } satisfies CradioRequest);
  };
  try {
    worker = new Worker(new URL('./cradio.worker.ts', import.meta.url), { type: 'module' });
  } catch (e) {
    queueMicrotask(() => finish(e instanceof Error ? e.message : String(e)));
    return run;
  }
  worker.onmessage = (event: MessageEvent<CradioResponse>) => {
    const m = event.data;
    if (m.type === 'ready') {
      loadMs = m.loadMs;
      send();
    } else if (m.type === 'error') finish(m.error);
    else {
      next++;
      if (m.ok) onResult(m.key, { vector: m.vector, dino: m.dino, faces: m.faces }, m.ms);
      else failed++;
      send();
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    finish(event.message || 'le fil de C-RADIO s’est arrêté');
  };
  worker.postMessage({ type: 'init', base } satisfies CradioRequest);
  return run;
}
