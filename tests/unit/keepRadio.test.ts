import { describe, expect, it } from 'vitest';
import { keepRadio } from '../../src/ui/choices';
import type { ChoiceRecord } from '../../src/engine';

const rec = (extra: Partial<ChoiceRecord> = {}): ChoiceRecord =>
  ({ key: 'a|1', packKey: 'p', choice: 'garder', features: {}, baseScore: 0.5, at: 1, ...extra }) as ChoiceRecord;

describe('choix refait : l’empreinte C-RADIO n’est pas perdue (point 84)', () => {
  it('reprise de l’ancien choix si la photo n’a pas la sienne, jamais écrasée sinon', () => {
    expect(keepRadio(rec(), rec({ rclip: 'ANCIEN' })).rclip).toBe('ANCIEN');
    expect(keepRadio(rec({ rclip: 'NEUF' }), rec({ rclip: 'ANCIEN' })).rclip).toBe('NEUF');
    expect(keepRadio(rec(), undefined).rclip).toBeUndefined();
  });
});
