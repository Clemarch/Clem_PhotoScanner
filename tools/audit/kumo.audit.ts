// Audit de Kumo sur une sauvegarde (point 87) : même calcul que le Labo (chaque séance jugée avec ce que Kumo a appris
// sur les autres), avec les vrais fichiers ONNX, et des variantes où certaines colonnes sont vidées.
// PT_BACKUP=… PT_VARIANTS=actuel,sans-verdict npx vitest run --config tools/audit/vitest.config.ts kumo
import { appendFileSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import {
  config,
  decodeBackup,
  DEFECT_COUNT,
  DEFECT_NAMES,
  KUMO_COLUMNS,
  KUMO_COLUMNS_V1,
  kumoBasis,
  kumoContextTable,
  kumoGuard,
  kumoLabJobs,
  kumoPoseRows,
  setRadioVocab,
  strictPairs,
  FEATURE_NAMES,
} from '../../src/engine';
import { VOCAB_RADIO } from '../../src/engine/learning/vocabRadio.generated';
import { loadKumo } from '../../src/platform/vision/kumoModel';

const A = 1 + FEATURE_NAMES.length + 6 + 21 + 16 + 16;
const REL = DEFECT_NAMES.flatMap((n, i) => (/^(ratee|veto|app-|yeux-|regard-|parle-|sourire-|expression-|visages-vus|masquage|devant|lumiere|peau|bords|bouge|technique|note|geste|main)/.test(n) ? [i] : []));
const defectCols = (re: RegExp) =>
  DEFECT_NAMES.flatMap((n, i) => (re.test(n) ? [KUMO_COLUMNS_V1 + i, ...(REL.includes(i) ? [KUMO_COLUMNS_V1 + DEFECT_COUNT + REL.indexOf(i)] : [])] : []));
const VERDICT = [0, A, 2 * A, 2 * A + 1, ...defectCols(/^app-/)];
const VARIANTS: Record<string, number[]> = {
  actuel: [],
  'sans-verdict': VERDICT,
  'sans-verdict-ni-ratee': [...VERDICT, ...defectCols(/^(ratee|veto|erreur)$/)],
};

const log = (line: string) => (process.env.PT_LOG ? appendFileSync(process.env.PT_LOG, line + '\n') : console.log(line));

test('kumo', async () => {
  setRadioVocab(VOCAB_RADIO);
  const raw = readFileSync(process.env.PT_BACKUP!);
  const data = JSON.parse((raw[0] === 0x1f ? gunzipSync(raw) : raw).toString('utf8'));
  const { records, validations } = decodeBackup(data);
  const byKey = new Map(records.map((r) => [r.key, r]));
  const excluded = new Set((process.env.PT_EXCLUDED ?? '').split(',').filter(Boolean));
  const only = (process.env.PT_SESSIONS ?? '').split(',').filter(Boolean);
  const jobs = kumoLabJobs(validations, byKey, excluded).filter((j) => j.mode === 'honest' && (!only.length || only.includes(j.sessionId)));
  const basis = kumoBasis(records);
  const ort = await import('onnxruntime-web/wasm');
  const req = createRequire(import.meta.url);
  ort.env.wasm.wasmPaths = join(dirname(req.resolve('onnxruntime-web/wasm')), '/');
  ort.env.wasm.numThreads = Number(process.env.PT_THREADS ?? 4);
  const dir = join(process.cwd(), 'public/models/onnx');
  const model = await loadKumo(ort as never, async (s) => new Uint8Array(readFileSync(join(dir, s === 'head' ? 'kumo/kumo_head.onnx' : `kumo2/kumo2_${s}.onnx`))), undefined, KUMO_COLUMNS);
  const formula = new Map(records.map((r) => [r.key, r.baseScore]));
  const names = (process.env.PT_VARIANTS ?? 'actuel,sans-verdict').split(',');
  const tot: Record<string, { right: number; total: number; same: number; poses: number }> = {};
  for (const n of ['formule', ...names]) tot[n] = { right: 0, total: 0, same: 0, poses: 0 };
  const top = (keys: string[], s: ReadonlyMap<string, number>) => keys.reduce((a, b) => (s.get(b)! > s.get(a)! ? b : a));
  for (const job of jobs) {
    const ctx = kumoContextTable(job.context, byKey, basis);
    if (ctx.labels.length < config.kumo.minContextRows) continue;
    const rows = job.test.map((p) => kumoPoseRows(p.keys.map((k) => byKey.get(k)!), basis));
    const query = new Float32Array(rows.reduce((n, r) => n + r.length, 0));
    rows.reduce((o, r) => (query.set(r, o), o + r.length), 0);
    const f = strictPairs(job.test, formula);
    tot.formule!.right += f.right;
    tot.formule!.total += f.total;
    const line = [`${job.sessionId} ctx ${ctx.labels.length} formule ${f.right}/${f.total}`];
    for (const name of names) {
      const mask = VARIANTS[name]!;
      const c = ctx.rows.slice();
      const q = query.slice();
      for (const arr of [c, q]) for (let i = 0; i < arr.length; i += KUMO_COLUMNS) for (const j of mask) arr[i + j] = NaN;
      const prob = await model.predict(c, ctx.labels, q);
      if (process.env.PT_DUMP) log(`probas ${name}: ${Array.from(prob.slice(0, 8), (x) => x.toFixed(6)).join(' ')}`);
      const keys = job.test.flatMap((p) => p.keys);
      const score = kumoGuard(job.test.map((p) => p.keys.map((k) => byKey.get(k)!)), new Map(keys.map((k, i) => [k, prob[i]!])));
      const s = strictPairs(job.test, score);
      const t = tot[name]!;
      t.right += s.right;
      t.total += s.total;
      for (const p of job.test) {
        t.poses++;
        if (top(p.keys, score) === top(p.keys, formula)) t.same++;
      }
      line.push(`${name} ${s.right}/${s.total}`);
    }
    log(line.join(' · '));
  }
  for (const [n, t] of Object.entries(tot))
    log(`${n}: ${((100 * t.right) / Math.max(1, t.total)).toFixed(1)} % (${t.right}/${t.total})${t.poses ? ` · même meilleure photo que la formule : ${((100 * t.same) / t.poses).toFixed(0)} % des poses` : ''}`);
  await model.release();
});
