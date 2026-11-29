import { describe, expect, it } from 'vitest';
import { decodeBackup, encodeBackup, eyeVector, FEATURE_NAMES, type ChoiceRecord } from '../../src/engine';
import { encodeEmbedding } from '../../src/engine/learning/embeddingCodec';

const rec = (extra: Partial<ChoiceRecord> = {}): ChoiceRecord => ({
  key: 'IMG_1.jpeg|1700000000000',
  packKey: '1',
  choice: 'garder',
  features: Object.fromEntries(FEATURE_NAMES.map((n) => [n, 0.5])) as ChoiceRecord['features'],
  baseScore: 0.7,
  at: 1,
  ...extra,
});

describe('C-RADIO (étape 3, point 81)', () => {
  const rclip = encodeEmbedding(Array.from({ length: 1152 }, (_, i) => Math.sin(i)))!;

  it('l’empreinte C-RADIO traverse la sauvegarde ; les anciennes sauvegardes restent lisibles', () => {
    const back = decodeBackup(JSON.parse(JSON.stringify(encodeBackup([rec({ rclip })], 1)))).records;
    expect(back[0]!.rclip).toBe(rclip);
    const old = decodeBackup(JSON.parse(JSON.stringify(encodeBackup([rec()], 1)))).records;
    expect(old[0]!.rclip).toBeUndefined();
  });

  it('même façon d’apprendre que l’œil actuel, sur 1152 valeurs ; une taille fausse est refusée', () => {
    expect(eyeVector(rec({ rclip }), 'rclip')).toHaveLength(FEATURE_NAMES.length + 7 + 1152);
    expect(eyeVector(rec({ rclip: encodeEmbedding([1, 2, 3])! }), 'rclip')).toBeNull();
    expect(eyeVector(rec({ rclip }))).toBeNull();
  });
});
