// Fiche des défauts d'une photo (jalon 9, point 86) : ce que la formule a repéré, photo par photo, donné tel quel à
// Kumo (et à C-RADIO pour apprendre à les voir). Avant, Kumo ne recevait que la note de la formule, calculée AVANT
// qu'elle écarte une photo ratée (yeux fermés, visage coupé…) : une photo ratée avait l'air d'une bonne photo.
// Moteur pur : aucune image, seulement les mesures et la décision de la formule.

import { config } from '../config';
import { mainFaces } from '../analysis/faces';
import type { Decision, MediaItem, PhotoScore, ReasonCode } from '../types';

/** Raisons de la formule reprises une à une (0 ou 1). */
const REASONS: readonly ReasonCode[] = [
  'yeux-fermes',
  'yeux-plisses',
  'visage-coupe',
  'visage-cache',
  'visage-masque',
  'membre-coupe',
  'bords-masques',
  'tres-floue',
  'bouge',
  'devant',
  'visage-sombre',
  'surexposee',
  'sous-exposee',
  'aucun-visage',
  'visage-non-analyse',
  'parle',
  'pose',
  'geste',
  'regard-ailleurs',
  'erreur-probable',
  'arriere-plan',
  'objet',
  'horizon',
  'visage-flou',
  'moins-nette',
  'sourire',
  'couleurs-vives',
  'couleurs-ternes',
];

/** Gestes de la main qui gênent la photo (main ouverte, poing, doigt pointé, pouce en bas) : le contraire d'un geste voulu. */
export const UNWANTED_GESTURES: readonly string[] = ['Open_Palm', 'Closed_Fist', 'Pointing_Up', 'Thumb_Down'];

/** Nom de chaque valeur de la fiche, dans l'ordre (figé : Kumo lit les colonnes dans cet ordre). */
export const DEFECT_NAMES: readonly string[] = [
  'ratee',
  'veto',
  'erreur',
  'app-garde',
  'app-presque',
  'app-doublon',
  'app-differente',
  ...REASONS.map((r) => `r:${r}`),
  'yeux-min',
  'regard-min',
  'parle-max',
  'sourire-min',
  'expression-min',
  'visages-vus',
  'visages-attendus',
  'masquage',
  'devant',
  'lumiere-visage',
  'peau-bord',
  'bords-caches',
  'bouge-local',
  'bouge-net',
  'technique',
  'note-visages',
  'geste-voulu',
  'geste-genant',
  'main-visage',
];
export const DEFECT_COUNT = DEFECT_NAMES.length;
/** À augmenter si le sens d'une valeur change (les fiches d'une autre version sont ignorées). */
export const DEFECTS_VERSION = 1;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

function overlap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1e-9, Math.min(a.width * a.height, b.width * b.height));
}

/**
 * Fiche des défauts : `DEFECT_COUNT` valeurs entre 0 et 1, ou null quand une mesure manque (pas de visage pour les
 * mesures de visage, pas de bougé mesuré…). `decision` : celle de la formule (null si inconnue).
 */
export function photoDefects(item: MediaItem, score: PhotoScore, decision: Decision | null): (number | null)[] {
  const out: (number | null)[] = [];
  const reasons = new Set(score.reasons.map((r) => r.code));
  const b = (v: boolean) => (v ? 1 : 0);
  out.push(b(score.failed), b(score.vetoed), b(!!score.accidental));
  if (decision) {
    out.push(b(decision.keep), b(decision.code === 'presque' || decision.review === true), b(decision.code === 'trop-proche'), b(decision.code === 'differente'));
  } else out.push(null, null, null, null);
  for (const r of REASONS) out.push(b(reasons.has(r)));
  const faces = mainFaces(item.faces);
  const pick = (f: (x: (typeof faces)[number]) => number, agg: (a: number[]) => number) => (faces.length ? clamp01(agg(faces.map(f))) : null);
  const min = (a: number[]) => Math.min(...a);
  const max = (a: number[]) => Math.max(...a);
  out.push(
    pick((f) => f.eyesOpen, min),
    pick((f) => f.gaze, min),
    pick((f) => f.talking, max),
    pick((f) => f.smile, min),
    pick((f) => f.expression, min),
  );
  out.push(score.expectedFaces > 0 ? clamp01(score.faceCount / score.expectedFaces) : null, clamp01(score.expectedFaces / 6));
  out.push(clamp01(score.occlusion), clamp01(score.front), clamp01(score.faceBrightness / 1.5));
  out.push(clamp01(score.extraEdgeSkin * 5), clamp01(score.extraObstruction * 2));
  out.push(item.motion ? clamp01(item.motion.local) : null, item.motion ? clamp01(item.motion.coherence) : null);
  out.push(clamp01(score.technique), score.faceScore === null ? null : clamp01(score.faceScore));
  const hands = item.hands ?? [];
  const g = config.gestures;
  out.push(
    clamp01(Math.max(0, ...hands.filter((h) => g.intended.includes(h.gesture)).map((h) => h.score))),
    clamp01(Math.max(0, ...hands.filter((h) => UNWANTED_GESTURES.includes(h.gesture)).map((h) => h.score))),
    faces.length ? clamp01(Math.max(0, ...hands.flatMap((h) => faces.map((f) => overlap(h.box, f.box))))) : null,
  );
  return out;
}

/** Fiche codée pour l'appareil et la sauvegarde : entiers de 0 à 1000, -1 pour une mesure absente. */
export function encodeDefects(values: readonly (number | null)[]): number[] {
  return values.map((v) => (v === null || !Number.isFinite(v) ? -1 : Math.round(clamp01(v) * 1000)));
}

/** Fiche relue (NaN pour une mesure absente), ou null si elle manque ou date d'une autre version. */
export function decodeDefects(codes: readonly number[] | undefined): Float32Array | null {
  if (!codes || codes.length !== DEFECT_COUNT) return null;
  return Float32Array.from(codes, (c) => (c < 0 ? NaN : c / 1000));
}
