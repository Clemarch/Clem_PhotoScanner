// Essai des nouveaux moteurs (jalon 9, étape 0, point 78) : un tableau et une image fabriqués par une formule, les
// mêmes que ceux du corrigé calculé de mon côté (`tools/jalon9/make_reference.py`). Aucune donnée de l'utilisateur :
// l'essai vérifie que l'iPhone calcule juste, et combien de temps et de mémoire il lui faut.

/** Générateur pseudo-aléatoire « mulberry32 » : même suite de nombres en TypeScript et en Python. */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Taille du tableau d'essai : celle d'une vraie séance (800 photos apprises, 88 à juger, 159 colonnes). */
export const BENCH_TABLE = { columns: 159, contextRows: 800, queryRows: 88 } as const;

/**
 * Tableau d'essai : valeurs régulières, 5 % de cases vides, et une règle cachée (garder si la colonne 0 plus la moitié
 * de la colonne 1 est positive) que Kumo doit retrouver à partir des 800 exemples.
 */
export function benchTable(): { context: Float32Array; query: Float32Array; labels: Int32Array; queryLabels: Int32Array } {
  const { columns: C, contextRows: RT, queryRows: RQ } = BENCH_TABLE;
  const rand = mulberry32(20261129);
  const x = new Float32Array((RT + RQ) * C);
  for (let i = 0; i < RT + RQ; i++)
    for (let c = 0; c < C; c++) {
      const u = rand();
      const m = rand();
      x[i * C + c] = m < 0.05 ? NaN : (u * 2 - 1) * (1 + (c % 5));
    }
  const label = (i: number) => {
    const a = x[i * C]!;
    const b = x[i * C + 1]!;
    return (Number.isNaN(a) ? 0 : a) + 0.5 * (Number.isNaN(b) ? 0 : b) > 0 ? 1 : 0;
  };
  return {
    context: x.slice(0, RT * C),
    query: x.slice(RT * C),
    labels: Int32Array.from({ length: RT }, (_, i) => label(i)),
    queryLabels: Int32Array.from({ length: RQ }, (_, i) => label(RT + i)),
  };
}

/** Image d'essai (3 couleurs × size × size, valeurs de 0 à 1) : ondulations régulières, même formule qu'en Python. */
export function benchImage(size = 256): Float32Array {
  const out = new Float32Array(3 * size * size);
  for (let c = 0; c < 3; c++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) out[(c * size + y) * size + x] = 0.5 + 0.5 * Math.sin(0.07 * x * (c + 1) + 0.05 * y * (3 - c));
  return out;
}

/** Part des paires de photos à juger rangées dans le même ordre par l'iPhone et par le corrigé (1 = identique). */
export function rankAgreement(got: ArrayLike<number>, expected: ArrayLike<number>): number {
  let same = 0;
  let total = 0;
  for (let i = 0; i < got.length; i++)
    for (let j = i + 1; j < got.length; j++) {
      const e = expected[i]! - expected[j]!;
      if (Math.abs(e) < 1e-3) continue;
      total++;
      if (Math.sign(got[i]! - got[j]!) === Math.sign(e)) same++;
    }
  return total ? same / total : 1;
}

/** Ressemblance (cosinus) entre deux empreintes. */
export function cosineOf(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
