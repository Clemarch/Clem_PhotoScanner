import { describe, expect, it } from 'vitest';
import { FEATURE_NAMES, KUMO_COLUMNS, KUMO_COLUMNS_V1, kumoAbsolute, kumoLabJobs, strictPairs, kumoContextPoses, kumoContextTable, kumoPoseRows, pairAccuracy, principalAxes, pairId, type KumoPhoto, type PoseValidation } from '../../src/engine';

const photo = (key: string, base: number, extra: Partial<KumoPhoto> = {}): KumoPhoto => ({
  key,
  baseScore: base,
  features: Object.fromEntries(FEATURE_NAMES.map((n, i) => [n, (i % 7) / 10])) as KumoPhoto['features'],
  ...extra,
});

const validation = (id: string, sessionId: string, keys: string[], kept: string[], at = 0): PoseValidation =>
  ({ id, sessionId, keys, kept, proposed: kept, at, ms: 5000 }) as unknown as PoseValidation;

describe('Kumo : tableau (points 79 et 86)', () => {
  it('les 159 colonnes d’origine en tête : 78 mesures relatives, 78 absolues, 3 repères ; puis défauts et C-RADIO', () => {
    expect(KUMO_COLUMNS_V1).toBe(159);
    expect(KUMO_COLUMNS).toBe(301);
    const a = kumoAbsolute(photo('a', 0.7), null);
    expect(a).toHaveLength(78);
    expect(a[0]).toBeCloseTo(0.7);
    // Sans émotions : cases vides (Kumo les complète) ; sans visage regardé : traits à 0 ; sans empreinte : vides.
    expect(Number.isNaN(a[1 + FEATURE_NAMES.length]!)).toBe(true);
    expect(a[1 + FEATURE_NAMES.length + 6]).toBe(0);
    expect(Number.isNaN(a[77]!)).toBe(true);
  });

  it('relatif à la pose : écart à la moyenne, écart à la meilleure, rang, taille', () => {
    const rows = kumoPoseRows([photo('a', 0.6), photo('b', 0.8), photo('c', 0.7)], null);
    expect(rows).toHaveLength(3 * KUMO_COLUMNS);
    const at = (r: number, c: number) => rows[r * KUMO_COLUMNS + c]!;
    expect(at(0, 0)).toBeCloseTo(-0.1); // 0,6 − moyenne 0,7
    expect(at(0, 78)).toBeCloseTo(0.6);
    expect(at(0, 156)).toBeCloseTo(-0.2); // écart à la meilleure
    expect(at(1, 157)).toBe(0); // la meilleure : rang 0
    expect(at(0, 157)).toBe(1); // la moins bonne : rang 1
    expect(at(2, 158)).toBe(3);
  });

  it('axes principaux : retrouve la direction dominante', () => {
    const rows = Array.from({ length: 200 }, (_, i) => {
      const t = Math.sin(i) * 5;
      const u = Math.cos(i * 1.7);
      return Float64Array.from([t, t, u, 0]);
    });
    const [first] = principalAxes(rows, 2);
    expect(Math.abs(first![0]!)).toBeCloseTo(Math.SQRT1_2, 2);
    expect(Math.abs(first![1]!)).toBeCloseTo(Math.SQRT1_2, 2);
    expect(Math.abs(first![2]!)).toBeLessThan(0.05);
  });

  it('contexte : dernière validation par pose, séance jugée écartée, plafond de lignes', () => {
    const byKey = new Map(['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => [k, photo(k, i / 10)]));
    const vals = [
      validation('p1', 's1', ['a', 'b'], ['a'], 1),
      validation('p1', 's1', ['a', 'b'], ['b'], 2),
      validation('p2', 's2', ['c', 'd'], ['d'], 3),
      validation('p3', 's3', ['e', 'f'], ['e'], 4),
    ];
    const poses = kumoContextPoses(vals, byKey, new Set(), 's3');
    expect(poses.map((p) => p.sessionId).sort()).toEqual(['s1', 's2']);
    expect([...poses.find((p) => p.sessionId === 's1')!.kept]).toEqual(['b']);
    const table = kumoContextTable(poses, byKey, null, 2);
    // Plafond de 2 photos : seule la pose la plus récente (p2).
    expect(table.labels).toEqual(Int32Array.from([0, 1]));
    expect(table.rows).toHaveLength(2 * KUMO_COLUMNS);
  });

  it('justesse sur les paires (égalité = ½)', () => {
    const poses = [{ sessionId: 's', at: 0, keys: ['a', 'b', 'c'], kept: new Set(['a']) }];
    expect(pairAccuracy(poses, new Map([['a', 0.9], ['b', 0.1], ['c', 0.9]]))).toEqual({ ok: 1.5, pairs: 2 });
  });

  it('Labo : égalité comptée fausse ; séances dans l’ordre, photos partagées écartées, « avant » seulement pour la courbe', () => {
    const poses = [{ sessionId: 's', at: 0, keys: ['a', 'b'], kept: new Set(['a']) }];
    expect(strictPairs(poses, new Map([['a', 0.5], ['b', 0.5]]))).toEqual({ right: 0, total: 1 });
    // Paire « doublon d'une gardée » (point 82) : jamais comptée.
    const skipped = [{ sessionId: 's', at: 0, keys: ['a', 'b', 'c'], kept: new Set(['a', 'c']), skip: new Set([pairId('c', 'b')]) }];
    expect(strictPairs(skipped, new Map([['a', 0.9], ['b', 0.5], ['c', 0.1]]))).toEqual({ right: 1, total: 1 });
    expect(pairAccuracy(skipped, new Map([['a', 0.9], ['b', 0.5], ['c', 0.1]]))).toEqual({ ok: 1, pairs: 1 });
    const byKey = new Map(['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => [k, photo(k, i / 10)]));
    const vals = [
      validation('p1', 's1', ['a', 'b'], ['a'], 1),
      validation('p2', 's2', ['c', 'd'], ['d'], 2),
      validation('p3', 's3', ['e', 'f'], ['e'], 3),
      validation('p4', 's3', ['a', 'c'], ['a'], 4),
    ];
    const jobs = kumoLabJobs(vals, byKey);
    expect(jobs.map((j) => `${j.sessionId}:${j.mode}`)).toEqual(['s1:honest', 's1:curve', 's2:honest', 's2:curve', 's3:honest', 's3:curve']);
    // s3 contient a et c : les poses p1 (a) et p2 (c) des autres séances sortent de ses exemples.
    expect(jobs.find((j) => j.sessionId === 's3' && j.mode === 'honest')!.context).toHaveLength(0);
    // s2, courbe : seulement s1 (avant), sans photo partagée.
    expect(jobs.find((j) => j.sessionId === 's2' && j.mode === 'curve')!.context.map((p) => p.sessionId)).toEqual(['s1']);
    expect(jobs.find((j) => j.sessionId === 's1' && j.mode === 'curve')!.context).toHaveLength(0);
  });
});

describe('Kumo avec l’œil C-RADIO (point 84)', () => {
  // Empreintes de test : directions différentes selon la photo, de la bonne taille pour chaque œil.
  const vec = (dims: number, seed: number) => Array.from({ length: dims }, (_, i) => Math.sin(i * 0.31 + seed) + 0.3 * Math.cos(i * seed * 0.07));

  it('le repère lit l’œil choisi : C-RADIO (1152 valeurs) ou SigLIP 2 (768), jamais l’un pour l’autre', async () => {
    const { VOCAB_RADIO } = await import('../../src/engine/learning/vocabRadio.generated');
    const { encodeEmbedding, kumoBasis, setRadioVocab } = await import('../../src/engine');
    setRadioVocab(VOCAB_RADIO);
    const photos = Array.from({ length: 30 }, (_, i) =>
      photo(`p${i}`, 0.5, { rclip: encodeEmbedding(vec(1152, i + 1))!, clip: encodeEmbedding(vec(768, i + 1))! }),
    );
    const radio = kumoBasis(photos, 'radio')!;
    expect(radio.eye).toBe('radio');
    expect(radio.clipAxes[0]).toHaveLength(1152);
    const siglip = kumoBasis(photos, 'siglip')!;
    expect(siglip.clipAxes[0]).toHaveLength(768);
    // Les 32 colonnes de l'œil sont remplies avec C-RADIO, vides pour une photo qu'il n'a pas vue.
    const seen = kumoAbsolute(photos[0]!, radio);
    expect(seen.slice(46).every((x) => Number.isFinite(x))).toBe(true);
    const unseen = kumoAbsolute(photo('x', 0.5, { clip: encodeEmbedding(vec(768, 3))! }), radio);
    expect(unseen.slice(46).every((x) => Number.isNaN(x))).toBe(true);
    // Moins de 20 photos vues par l'œil : pas de repère.
    expect(kumoBasis(photos.slice(0, 10), 'radio')).toBeNull();
  });

  it('ce que Kumo garderait : toutes celles au-dessus du seuil, au moins une, rien s’il manque un avis', async () => {
    const { kumoKeeps } = await import('../../src/engine');
    const p = new Map([['a', 0.9], ['b', 0.7], ['c', 0.2]]);
    expect([...kumoKeeps(['a', 'b', 'c'], p)!]).toEqual(['a', 'b']);
    expect([...kumoKeeps(['c', 'a'], new Map([['a', 0.3], ['c', 0.1]]))!]).toEqual(['a']);
    expect(kumoKeeps(['a', 'z'], p)).toBeNull();
  });

  it('l’empreinte de l’œil entre dans l’empreinte des calculs du Labo : changer d’œil les refait', () => {
    const byKey = new Map(['a', 'b', 'c', 'd'].map((k, i) => [k, photo(k, i / 10)]));
    const jobs = kumoLabJobs([validation('p1', 's1', ['a', 'b'], ['a'], 1), validation('p2', 's2', ['c', 'd'], ['d'], 2)], byKey);
    expect(jobs.every((j) => j.fingerprint.startsWith('v4-radio|'))).toBe(true);
  });
});
