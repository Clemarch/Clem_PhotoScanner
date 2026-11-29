import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BENCH_TABLE, benchImage, benchTable, mulberry32, prepareKumoTable, rankAgreement } from '../../src/engine';

// Essai des nouveaux moteurs (jalon 9, étape 0, point 78).
describe('essai des moteurs', () => {
  it('le tableau d’essai est celui du corrigé (même générateur qu’en Python)', () => {
    const r = mulberry32(1);
    expect(r()).toBeCloseTo(0.6270739405881613, 12);
    const t = benchTable();
    expect(t.context.length).toBe(BENCH_TABLE.contextRows * BENCH_TABLE.columns);
    // Valeurs relevées dans make_reference.py.
    expect(t.context[0]).toBeCloseTo(0.05648934, 6);
    expect(t.context[1]).toBeCloseTo(1.0550982, 6);
    expect(t.context[2]).toBeCloseTo(-0.7424142, 6);
    expect([...t.labels, ...t.queryLabels].reduce((a, b) => a + b, 0)).toBe(449);
    expect(benchImage(4)).toHaveLength(48);
  });

  it('préparation des colonnes : mise à l’échelle sur le contexte, écrêtage doux, cases vides gardées', () => {
    const ctx = Float32Array.from([1, NaN, 2, 5, 3, 5, 4, 5, 1000, 5]);
    const out = prepareKumoTable(ctx, Float32Array.from([2.5, 7]), 2);
    expect(out).toHaveLength(12);
    expect(Number.isNaN(out[1]!)).toBe(true);
    // Colonne 1 constante (5) : écart-type remplacé par 1, valeurs ramenées à 0 ; la nouvelle valeur 7 → 2, puis
    // l'écrêtage (bornes nulles pour une colonne constante) la ramène à log(1 + 2), comme la recette de NVIDIA.
    expect(out[3]).toBe(0);
    expect(out[11]).toBeCloseTo(Math.log1p(2), 5);
    // La valeur extrême (1000) est fortement écrêtée.
    expect(Math.abs(out[8]!)).toBeLessThan(10);
  });

  it('accord de rang : 1 si même ordre, 0 si ordre inverse', () => {
    expect(rankAgreement([0.1, 0.5, 0.9], [0.2, 0.4, 0.8])).toBe(1);
    expect(rankAgreement([0.9, 0.5, 0.1], [0.2, 0.4, 0.8])).toBe(0);
  });

  it('le corrigé est livré avec l’app, et la règle cachée y est retrouvée', () => {
    const ref = JSON.parse(readFileSync('public/models/onnx/essai/reference.json', 'utf8')) as { kumo: number[]; radio: number[]; kumoAccuracy: number };
    expect(ref.kumo).toHaveLength(BENCH_TABLE.queryRows);
    expect(ref.radio).toHaveLength(1152);
    expect(ref.kumoAccuracy).toBeGreaterThan(0.95);
  });
});
