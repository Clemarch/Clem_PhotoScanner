import { describe, expect, it } from 'vitest';
import {
  avoidablePairs,
  boxInSquare,
  decodeBackup,
  decodeDefects,
  DEFECT_COUNT,
  DEFECT_NAMES,
  encodeBackup,
  encodeDefects,
  encodeEmbedding,
  FEATURE_NAMES,
  KUMO_COLUMNS,
  KUMO_COLUMNS_V1,
  kumoGuard,
  kumoPoseRows,
  letterbox,
  mergeChoices,
  photoDefects,
  poolFace,
  principalAxes,
  RADIO_BLOCK,
  RADIO_SKILLS,
  radioBasis,
  radioColumns,
  type ChoiceRecord,
  type Decision,
  type KumoPhoto,
  type MediaItem,
  type PhotoScore,
} from '../../src/engine';
import { groupCells } from '../../src/platform/vision/kumoModel';

const face = (eyesOpen: number, box = { x: 0.4, y: 0.2, width: 0.2, height: 0.2 }) => ({
  box,
  areaRatio: 0.04,
  eyesOpen,
  gaze: 0.9,
  expression: 0.8,
  smile: 0.6,
  sharpness: 300,
  cut: false,
  yawDeg: 0,
  pitchDeg: 0,
  offAxisHDeg: 0,
  offAxisVDeg: 0,
  eyeH: 0,
  eyeV: 0,
  talking: 0.1,
  pout: 0,
  upperColor: null,
  lowerColor: null,
  bodyColor: null,
});

const item = (over: Partial<MediaItem> = {}): MediaItem =>
  ({ id: 'a', faces: [face(0.1), face(0.9, { x: 0.1, y: 0.2, width: 0.2, height: 0.2 })], hands: [], motion: { coherence: 0.5, local: 0.2, angleDeg: 10 }, ...over }) as unknown as MediaItem;

const score = (over: Partial<PhotoScore> = {}): PhotoScore =>
  ({
    id: 'a',
    score: 0.8,
    rank: 1,
    vetoed: true,
    failed: true,
    reasons: [{ code: 'yeux-fermes', tone: 'veto' }],
    faceCount: 2,
    expectedFaces: 2,
    faceScore: 0.7,
    technique: 0.9,
    background: 0,
    distraction: 0,
    occlusion: 0,
    front: 0,
    faceBrightness: 1,
    baseScore: 0.8,
    learned: 0,
    features: {},
    extraEdgeSkin: 0,
    extraObstruction: 0,
    ...over,
  }) as PhotoScore;

const at = (name: string) => DEFECT_NAMES.indexOf(name);

describe('Fiche des défauts (point 86)', () => {
  it('reprend la décision, les raisons et le pire visage', () => {
    const d = photoDefects(item(), score(), { keep: false, code: 'veto', pose: 'A' } as Decision);
    expect(d).toHaveLength(DEFECT_COUNT);
    expect(d[at('ratee')]).toBe(1);
    expect(d[at('veto')]).toBe(1);
    expect(d[at('app-garde')]).toBe(0);
    expect(d[at('r:yeux-fermes')]).toBe(1);
    expect(d[at('r:visage-coupe')]).toBe(0);
    expect(d[at('yeux-min')]).toBeCloseTo(0.1);
    expect(d[at('bouge-local')]).toBeCloseTo(0.2);
  });

  it('gestes : voulu, gênant, main devant un visage', () => {
    const it2 = item({
      hands: [
        { gesture: 'Thumb_Up', score: 0.8, box: { x: 0.8, y: 0.8, width: 0.1, height: 0.1 } },
        { gesture: 'Open_Palm', score: 0.7, box: { x: 0.45, y: 0.25, width: 0.1, height: 0.1 } },
      ],
    });
    const d = photoDefects(it2, score({ failed: false, vetoed: false, reasons: [] }), null);
    expect(d[at('geste-voulu')]).toBeCloseTo(0.8);
    expect(d[at('geste-genant')]).toBeCloseTo(0.7);
    expect(d[at('main-visage')]).toBe(1);
    expect(d[at('app-garde')]).toBeNull();
  });

  it('sans visage : mesures de visage absentes ; codage aller-retour', () => {
    const d = photoDefects(item({ faces: [], motion: null }), score({ expectedFaces: 0, faceCount: 0, faceScore: null, reasons: [] }), null);
    expect(d[at('yeux-min')]).toBeNull();
    expect(d[at('bouge-local')]).toBeNull();
    const back = decodeDefects(encodeDefects(d))!;
    expect(back).toHaveLength(DEFECT_COUNT);
    expect(Number.isNaN(back[at('yeux-min')]!)).toBe(true);
    expect(back[at('ratee')]).toBe(1);
    expect(decodeDefects([1, 2, 3])).toBeNull();
  });
});

const photo = (key: string, base: number, failed: boolean | null): KumoPhoto => ({
  key,
  baseScore: base,
  features: Object.fromEntries(FEATURE_NAMES.map((n) => [n, 0.5])) as KumoPhoto['features'],
  ...(failed === null ? {} : { dfx: encodeDefects(DEFECT_NAMES.map((n) => (n === 'ratee' ? (failed ? 1 : 0) : 0))) }),
});

describe('Kumo : 2e tableau et garde-fou (point 86)', () => {
  it('fiche des défauts après les 159 colonnes, puis en écart à la pose ; vide sans fiche', () => {
    const rows = kumoPoseRows([photo('a', 0.6, true), photo('b', 0.8, false), photo('c', 0.7, null)], null);
    const C = KUMO_COLUMNS;
    expect(C).toBe(KUMO_COLUMNS_V1 + DEFECT_COUNT + 24 + 2 * RADIO_BLOCK);
    expect(rows[0 * C + KUMO_COLUMNS_V1]).toBe(1);
    expect(rows[1 * C + KUMO_COLUMNS_V1]).toBe(0);
    expect(Number.isNaN(rows[2 * C + KUMO_COLUMNS_V1]!)).toBe(true);
    // « ratée » en écart à la pose : 1 − moyenne (0,5) pour la photo ratée.
    expect(rows[0 * C + KUMO_COLUMNS_V1 + DEFECT_COUNT]).toBeCloseTo(0.5);
  });

  it('une photo ratée passe derrière les autres, sauf si toutes sont ratées', () => {
    const pose = [photo('a', 0.6, true), photo('b', 0.8, false)];
    const g = kumoGuard([pose], new Map([['a', 0.9], ['b', 0.3]]));
    expect(g.get('a')!).toBeLessThan(g.get('b')!);
    expect(g.get('a')!).toBeLessThan(0.5);
    expect(g.get('b')).toBe(0.3);
    const all = [photo('a', 0.6, true), photo('b', 0.8, true)];
    expect(kumoGuard([all], new Map([['a', 0.9], ['b', 0.3]])).get('a')).toBe(0.9);
    const none = [photo('a', 0.6, null), photo('b', 0.8, null)];
    expect(kumoGuard([none], new Map([['a', 0.9], ['b', 0.3]])).get('a')).toBe(0.9);
  });

  it('erreurs évitables : la ratée supprimée mise devant la gardée', () => {
    const byKey = new Map([photo('a', 0.6, false), photo('b', 0.8, true), photo('c', 0.5, false)].map((p) => [p.key, p]));
    const poses = [{ sessionId: 's', at: 0, keys: ['a', 'b', 'c'], kept: new Set(['a']) }];
    expect(avoidablePairs(poses, new Map([['a', 0.4], ['b', 0.9], ['c', 0.1]]), byKey)).toEqual({ errors: 1, total: 1 });
    expect(avoidablePairs(poses, new Map([['a', 0.9], ['b', 0.4], ['c', 0.1]]), byKey)).toEqual({ errors: 0, total: 1 });
  });
});

describe('C-RADIO formé par la formule (point 86)', () => {
  it('apprend à lire un défaut qui se voit dans l’empreinte', () => {
    // Empreinte de 1152 valeurs dont une direction suit « yeux-min ».
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const photos: KumoPhoto[] = Array.from({ length: 160 }, (_, i) => {
      const eyes = (i % 10) / 10;
      const v = Array.from({ length: 1152 }, () => rnd() * 0.2);
      v[0] = eyes * 3;
      return {
        key: `p${i}`,
        baseScore: 0.5,
        features: {} as KumoPhoto['features'],
        rclip: encodeEmbedding(v)!,
        dfx: encodeDefects(DEFECT_NAMES.map((n) => (n === 'yeux-min' ? eyes : 0))),
      };
    });
    const basis = radioBasis(photos, principalAxes)!;
    expect(basis).not.toBeNull();
    const t = 2 * 8 + RADIO_SKILLS.indexOf('yeux-min');
    const low = radioColumns(photos[1]!, basis)[t]!;
    const high = radioColumns(photos[9]!, basis)[t]!;
    expect(high - low).toBeGreaterThan(0.4);
    // Photo que C-RADIO n'a pas vue : cases vides.
    expect(radioColumns({ key: 'x', baseScore: 0.5, features: {} as KumoPhoto['features'] }, basis).every(Number.isNaN)).toBe(true);
  });

  it('carré de 336 : photo non déformée, visage lu dans ses zones', () => {
    const place = letterbox(1080, 810);
    expect(place).toEqual({ w: 336, h: 252, x: 0, y: 42 });
    const box = boxInSquare({ x: 0.5, y: 0.5, width: 0.1, height: 0.1 }, place);
    expect(box.y).toBeCloseTo((42 + 126) / 336);
    // 2 × 2 zones de 1 valeur : seule la zone en bas à droite est sous le visage.
    expect(poolFace([1, 2, 3, 4], 2, 2, 1, { x: 0.7, y: 0.7, width: 0.1, height: 0.1 })).toEqual([4]);
  });
});

describe('Kumo à largeur libre (point 86)', () => {
  it('cases regroupées comme Kumo : chaque colonne avec la suivante et la 3e suivante, en boucle', () => {
    const F = (data: Float32Array, dims: number[]) => ({ data, dims }) as never;
    const x = Float32Array.from([1, NaN, 3, 4]);
    const out = groupCells(x, Float32Array.from([0, 9, 0, 0]), 1, 4, F) as unknown as Record<string, { data: Float32Array }>;
    // colonne 0 : (0, 1, 3) → 1, 9 (moyenne, case vide), 4
    expect(Array.from(out.xg!.data.slice(0, 3))).toEqual([1, 9, 4]);
    expect(Array.from(out.mg!.data.slice(0, 3))).toEqual([0, 1, 0]);
    // colonne 2 : (2, 3, 1) → 3, 4, 9
    expect(Array.from(out.xg!.data.slice(6, 9))).toEqual([3, 4, 9]);
  });
});

describe('Sauvegarde : nouvelles mesures (point 86)', () => {
  const rec: ChoiceRecord = {
    key: 'k',
    packKey: 'p',
    choice: 'garder',
    features: Object.fromEntries(FEATURE_NAMES.map((n) => [n, 0.5])) as ChoiceRecord['features'],
    baseScore: 0.7,
    at: 1,
    dfx: encodeDefects(DEFECT_NAMES.map(() => 0.5)),
    rdino: 'AQID',
    rface: ['BAUG'],
    kumo: 0.625,
  };

  it('aller-retour', () => {
    const back = decodeBackup(JSON.parse(JSON.stringify(encodeBackup([rec], 0)))).records[0]!;
    expect(back.dfx).toEqual(rec.dfx);
    expect(back.rdino).toBe('AQID');
    expect(back.rface).toEqual(['BAUG']);
    expect(back.kumo).toBeCloseTo(0.625);
  });

  it('fusion : un choix plus récent garde les mesures de l’ancien', () => {
    const fresh: ChoiceRecord = { ...rec, at: 2, dfx: undefined, rdino: undefined, rface: undefined, kumo: undefined, choice: 'supprimer' };
    const { merged } = mergeChoices([rec], [fresh]);
    expect(merged[0]!.choice).toBe('supprimer');
    expect(merged[0]!.rdino).toBe('AQID');
    expect(merged[0]!.dfx).toEqual(rec.dfx);
  });
});
