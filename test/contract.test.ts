import { describe, expect, it } from 'vitest';
import { bodyOf } from './contract.ts';

// The stand-in for Unidy's API refuses what core refuses, so a client that sends another shape
// fails here and not at the person's.
const BODIES: Record<string, unknown>[] = [
  { action: 'share', document_id: 'd1', recipient: 'joseph@example.com' },
  { action: 'copy', document_id: 'd1' },
  { action: 'share.end', share_id: 's1' },
  { action: 'contact.add', first_name: 'Eva' },
  { action: 'contact.update', contact_id: 'c1', phones: [{ value: '+34 633 333 333', label: 'work' }] },
  { action: 'document.add', file_name: 'a.pdf', name: 'A', mime_type: 'application/pdf', sha256: 'a'.repeat(64), size: 1 },
  { action: 'details.update', add: { addresses: [{ lines: ['Calle Sol 3'], city: 'Madrid', country: 'ES' }] }, remove: {} },
];

describe('the stand-in takes a change only as the contract writes it', () => {
  it.each(BODIES)('$action', (body) => {
    expect(() => bodyOf(body)).not.toThrow();
    expect(() => bodyOf({ ...body, surprise: 'x' })).toThrow('surprise');
    for (const field of Object.keys(body)) {
      const { [field]: _, ...missing } = body;
      expect(() => bodyOf(missing), `without ${field}`).toThrow();
      expect(() => bodyOf({ ...body, [field]: 7.5 }), `${field} of another type`).toThrow();
    }
  });

  it('refuses a full name, plain phones, an unknown label and as_written', () => {
    for (const [given, field] of [
      [{ name: 'Eva Mas' }, 'name'],
      [{ phones: ['+34 633 333 333'] }, 'phones'],
      [{ phones: [{ value: '+34 633 333 333', label: 'boat' }] }, 'phones.label'],
      [{ phones: [{ value: '*123#', as_written: true }] }, 'phones.as_written'],
    ] as const) {
      expect(() => bodyOf({ action: 'contact.add', first_name: 'Eva', ...given })).toThrow(field);
    }
  });
});
