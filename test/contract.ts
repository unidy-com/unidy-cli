import type { Change } from '../src/core/core.ts';

// The body of each change as Unidy's contract writes it, checked as core checks it: an unknown, a
// missing or a mistyped field is refused and named. Written from the contract, never from what the
// client sends.

export class Invalid extends Error {
  constructor(readonly field: string) {
    super(field);
  }
}

type Check = (value: unknown, field: string) => void;

const text = (max: number, pattern = /./): Check => (value, field) => {
  if (typeof value !== 'string' || value.length > max || !pattern.test(value)) throw new Invalid(field);
};
const whole: Check = (value, field) => {
  if (!Number.isInteger(value) || (value as number) < 1) throw new Invalid(field);
};
const list = (max: number, item: Check, min = 0): Check => (value, field) => {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Invalid(field);
  value.forEach((v) => item(v, field));
};
const object = (required: Record<string, Check>, optional: Record<string, Check> = {}): Check => (value, field) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Invalid(field);
  const at = (key: string) => (field === '' ? key : `${field}.${key}`);
  const given = value as Record<string, unknown>;
  for (const key of Object.keys(required)) if (given[key] === undefined) throw new Invalid(at(key));
  for (const [key, v] of Object.entries(given)) {
    const check = { ...required, ...optional }[key];
    if (check === undefined) throw new Invalid(at(key));
    check(v, at(key));
  }
};

const action = text(20);
const labelled = (labels: RegExp) => list(10, object({ value: text(254) }, { label: text(10, labels) }));
const phones = labelled(/^(mobile|home|work|other)$/);
const person = { first_name: text(80), last_name: text(80), company: text(120), phones, emails: phones };
const address = object({ lines: list(3, text(200), 1), city: text(200), country: text(2, /^[A-Z]{2}$/) }, { label: text(20), region: text(200), postal_code: text(20) });
const removed = list(50, text(254));

const BODIES: Record<Change['action'], Check> = {
  share: object({ action, document_id: text(64), recipient: text(254, /^\S+@\S+$/) }, { minutes: whole, files: list(100, object({ id: text(64) }, { pages: text(200) })), message: text(120) }),
  copy: object({ action, document_id: text(64) }),
  'share.end': object({ action, share_id: text(64) }),
  'contact.add': object({ action }, person),
  'contact.update': object({ action, contact_id: text(64) }, person),
  'document.add': object({ action, file_name: text(255), name: text(120), mime_type: text(100), sha256: text(64, /^[0-9a-f]{64}$/), size: whole }, { kind: text(64) }),
  'details.update': object(
    {
      action,
      add: object({}, { phones, emails: labelled(/^(personal|work|other)$/), addresses: list(10, address) }),
      remove: object({}, { phones: removed, emails: removed, addresses: removed }),
    },
    { name: object({}, { first: text(80), middle: text(80), last: text(80) }), birth_date: text(10, /^\d{4}-\d{2}-\d{2}$/) },
  ),
};

export function bodyOf(json: Record<string, unknown>): Change {
  const check = BODIES[json.action as Change['action']];
  if (check === undefined) throw new Invalid('action');
  check(json, '');
  const named = json.first_name ?? json.last_name ?? json.company;
  if (json.action === 'contact.add' && named === undefined) throw new Invalid('name');
  if (json.action === 'contact.update' && (named ?? json.phones ?? json.emails) === undefined) throw new Invalid('name');
  return camel(json) as Change;
}

// The contract's field names as the code writes them: document_id, documentId.
function camel(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camel);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), camel(v)]));
}
