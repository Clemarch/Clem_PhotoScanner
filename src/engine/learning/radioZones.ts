// C-RADIO 2 (point 86) : la photo est posée sans être déformée dans un carré de 336 pixels (bandes grises autour), et
// chaque visage est lu dans les zones de l'image (carrés de 16 pixels) qu'il couvre. Géométrie seulement, moteur pur.

import type { Box } from '../types';

/** Côté du carré donné à C-RADIO 2, et taille d'une zone. */
export const RADIO_SIDE = 336;
export const RADIO_PATCH = 16;

/** Place de la photo dans le carré : taille dessinée et décalage (pixels du carré). */
export function letterbox(width: number, height: number, side = RADIO_SIDE): { w: number; h: number; x: number; y: number } {
  const scale = side / Math.max(width, height, 1);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { w, h, x: Math.floor((side - w) / 2), y: Math.floor((side - h) / 2) };
}

/** Boîte d'un visage (proportions de la photo) → proportions du carré. */
export function boxInSquare(box: Box, place: { w: number; h: number; x: number; y: number }, side = RADIO_SIDE): Box {
  return {
    x: (place.x + box.x * place.w) / side,
    y: (place.y + box.y * place.h) / side,
    width: (box.width * place.w) / side,
    height: (box.height * place.h) / side,
  };
}

/**
 * Moyenne des zones dont le centre tombe dans la boîte du visage élargie d'un huitième de chaque côté ; au moins la zone
 * du centre du visage. `zones` : gh × gw zones de `dim` valeurs, ligne par ligne ; `box` en proportions du carré.
 */
export function poolFace(zones: ArrayLike<number>, gw: number, gh: number, dim: number, box: Box): number[] {
  const grow = 0.125;
  const x0 = box.x - box.width * grow;
  const x1 = box.x + box.width * (1 + grow);
  const y0 = box.y - box.height * grow;
  const y1 = box.y + box.height * (1 + grow);
  const out = new Float64Array(dim);
  let count = 0;
  const add = (r: number, c: number) => {
    const o = (r * gw + c) * dim;
    for (let k = 0; k < dim; k++) out[k]! += zones[o + k]!;
    count++;
  };
  for (let r = 0; r < gh; r++)
    for (let c = 0; c < gw; c++) {
      const cx = (c + 0.5) / gw;
      const cy = (r + 0.5) / gh;
      if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) add(r, c);
    }
  if (count === 0)
    add(Math.min(gh - 1, Math.max(0, Math.floor((box.y + box.height / 2) * gh))), Math.min(gw - 1, Math.max(0, Math.floor((box.x + box.width / 2) * gw))));
  return Array.from(out, (v) => v / count);
}
