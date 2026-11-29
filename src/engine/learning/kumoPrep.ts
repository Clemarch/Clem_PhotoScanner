// Préparation des colonnes pour Kumo Tabular (jalon 9, point 78). Version la plus simple, mesurée aussi juste que la
// recette complète de NVIDIA sur les choix de l'utilisateur (68,7 % contre 67,3 à 68,7 %, docs/jalon-9.md) :
// 1. mise à l'échelle sur les lignes de contexte (moyenne 0, écart-type 1), bornée à ±100 ;
// 2. écrêtage doux à 4 écarts-types (bornes du contexte), élargi de log(1 + |x|).
// Les cases vides (NaN) restent vides : Kumo les complète lui-même avec la moyenne du contexte.

/**
 * `context` : lignes de contexte (rangées à la suite, `columns` valeurs par ligne), `query` : lignes à juger.
 * Renvoie le tableau préparé : contexte puis lignes à juger, à la suite.
 */
export function prepareKumoTable(context: Float32Array, query: Float32Array, columns: number): Float32Array {
  const rows = context.length / columns;
  const qrows = query.length / columns;
  const { mean, sd } = stats(context, columns, 0);
  const scale = (data: Float32Array, n: number): Float32Array => {
    const out = new Float32Array(n * columns);
    for (let i = 0; i < n * columns; i++) {
      const c = i % columns;
      const v = (data[i]! - mean[c]!) / sd[c]!;
      out[i] = Number.isNaN(v) ? NaN : Math.max(-100, Math.min(100, v));
    }
    return out;
  };
  const a = scale(context, rows);
  const b = scale(query, qrows);
  const { mean: m2, sd: s2 } = stats(a, columns, 1);
  const clip = (data: Float32Array) => {
    for (let i = 0; i < data.length; i++) {
      const v = data[i]!;
      if (Number.isNaN(v)) continue;
      const c = i % columns;
      const e = Math.log1p(Math.abs(v));
      data[i] = Math.min(m2[c]! + 4 * s2[c]! + e, Math.max(m2[c]! - 4 * s2[c]! - e, v));
    }
  };
  clip(a);
  clip(b);
  const out = new Float32Array((rows + qrows) * columns);
  out.set(a);
  out.set(b, rows * columns);
  return out;
}

/** Moyenne et écart-type de chaque colonne, cases vides ignorées. `ddof` : 0 (population) ou 1 (échantillon). */
function stats(data: Float32Array, columns: number, ddof: 0 | 1): { mean: Float64Array; sd: Float64Array } {
  const rows = data.length / columns;
  const mean = new Float64Array(columns);
  const count = new Float64Array(columns);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const v = data[r * columns + c]!;
      if (!Number.isNaN(v)) {
        mean[c]! += v;
        count[c]!++;
      }
    }
  for (let c = 0; c < columns; c++) mean[c] = count[c] ? mean[c]! / count[c]! : 0;
  const sd = new Float64Array(columns);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const v = data[r * columns + c]!;
      if (!Number.isNaN(v)) sd[c]! += (v - mean[c]!) ** 2;
    }
  for (let c = 0; c < columns; c++) {
    const n = count[c]! - ddof;
    const s = n > 0 ? Math.sqrt(sd[c]! / n) : NaN;
    // Colonne constante ou vide : écart-type remplacé (1 pour la mise à l'échelle, 1e-6 pour l'écrêtage, comme NVIDIA).
    sd[c] = s >= 1e-6 ? s : ddof === 0 ? 1 : 1e-6;
  }
  return { mean, sd };
}

/** Moyenne de chaque colonne sur les lignes de contexte (0 si la colonne est vide) : cases à compléter. */
export function contextMeans(table: Float32Array, contextRows: number, columns: number): Float32Array {
  const out = new Float32Array(columns);
  const n = new Float32Array(columns);
  for (let r = 0; r < contextRows; r++)
    for (let c = 0; c < columns; c++) {
      const v = table[r * columns + c]!;
      if (!Number.isNaN(v)) {
        out[c]! += v;
        n[c]!++;
      }
    }
  for (let c = 0; c < columns; c++) out[c] = n[c] ? out[c]! / n[c]! : 0;
  return out;
}
