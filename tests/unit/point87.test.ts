import { describe, expect, it } from 'vitest';
import { analyzeDay, type MediaItem } from '../../src/engine';
import { staleEmbeddings } from '../../src/engine/analysis/embedding';

const base = { kind: 'photo', isRaw: false, sharpness: 400, focal35: 24, orientation: 1, faces: [], objects: [], tiltDeg: 0, tiltStrength: 0.01, exposure: null, color: null, segmentation: null, labels: null, obstruction: null, camera: true, hands: null } as unknown as MediaItem;
const vec = (seed: number) => Array.from({ length: 16 }, (_, i) => Math.sin(seed * 7 + i));
const photo = (id: string, at: number, embedding: number[], gray: number) =>
  ({ ...base, id, fileName: `${id}.jpg`, capturedAt: at, embedding, signature: Array(64).fill(gray) }) as MediaItem;

describe('point 87 : empreinte recopiée', () => {
  it('repère deux photos aux couleurs différentes avec la même empreinte, pas une même photo choisie deux fois', () => {
    const beach = photo('plage', 0, vec(1), 120);
    const shop = photo('rayon', 86 * 60_000, vec(1), 60);
    const twin = photo('plage-bis', 1000, vec(2), 100);
    const twin2 = photo('plage-ter', 2000, vec(2), 101);
    expect([...staleEmbeddings([beach, shop, twin, twin2])].sort()).toEqual(['plage', 'rayon']);
  });

  it('la plage et le rayon de supermarché ne finissent plus dans la même pose', () => {
    const t0 = 1_800_000_000_000;
    const day = analyzeDay([photo('plage', t0, vec(1), 120), photo('rayon', t0 + 86 * 60_000, vec(1), 60)], 60, {}, new Set(), true);
    const poses = day.packs.flatMap((p) => p.poses.map((pose) => pose.items.map((it) => it.id)));
    expect(poses.some((ids) => ids.includes('plage') && ids.includes('rayon'))).toBe(false);
  });
});
