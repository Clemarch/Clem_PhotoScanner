// Kumo dans le Labo (jalon 9, étape 2, point 80) : ses résultats, gardés séance par séance, mis sous la forme d'un
// candidat du Labo. Il n'apparaît qu'une fois toutes les séances calculées (avant : progression seulement).

import { config, kumoLabJobs, type ChoiceRecord, type LabCandidateResult, type LabResult, type PoseValidation } from '../engine';
import type { KumoLabItem } from '../platform/vision/kumoRunner';

export const KUMO_ID = 'kumo';

export interface KumoLabView {
  candidate: LabCandidateResult | null;
  done: number;
  total: number;
  /** Séances où Kumo n'a pas eu assez d'exemples (la formule a servi à sa place). */
  fallbacks: number;
  /** Kumo bat nettement la formule (même règle que les autres candidats : +3 points sur 300 paires). */
  wins: boolean;
}

export function kumoLabView(
  lab: LabResult,
  validations: readonly PoseValidation[],
  records: readonly ChoiceRecord[],
  excluded: ReadonlySet<string>,
  items: Record<string, KumoLabItem>,
): KumoLabView {
  const jobs = kumoLabJobs(validations, new Map(records.map((r) => [r.key, r])), excluded);
  const found = jobs.map((j) => items[j.fingerprint]).filter((x): x is KumoLabItem => !!x);
  const view: KumoLabView = { candidate: null, done: found.length, total: jobs.length, fallbacks: 0, wins: false };
  if (!jobs.length || found.length < jobs.length) return view;
  const formula = lab.candidates.find((c) => c.id === 'formule');
  const pick = (mode: KumoLabItem['mode'], s: string, fallback: { right: number; total: number } | undefined) => {
    const it = found.find((x) => x.mode === mode && x.sessionId === s);
    return { sessionId: s, right: it?.right ?? fallback?.right ?? 0, total: it?.total ?? fallback?.total ?? 0 };
  };
  const bySession = lab.sessions.map((s) => pick('honest', s, formula?.bySession.find((b) => b.sessionId === s)));
  const curve = lab.sessions.map((s) => pick('curve', s, formula?.curve.find((b) => b.sessionId === s)));
  const honest = bySession.reduce((a, b) => ({ right: a.right + b.right, total: a.total + b.total }), { right: 0, total: 0 });
  view.fallbacks = found.filter((x) => x.mode === 'honest' && x.fallback).length;
  view.candidate = {
    id: KUMO_ID,
    label: 'Kumo',
    description: 'Juge de NVIDIA qui apprend vos choix d’un coup, sur les mesures de la formule et ce que voit C-RADIO, l’œil le plus puissant (159 mesures par photo).',
    honest,
    bySession,
    curve,
  };
  const rate = (s: { right: number; total: number }) => (s.total ? s.right / s.total : 0);
  view.wins = !!formula && honest.total >= config.lab.minPairs && rate(honest) - rate(formula.honest) >= config.lab.minGain;
  return view;
}
