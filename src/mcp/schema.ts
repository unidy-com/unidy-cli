// The JSON Schema subset the tools use, and its check: an argument the schema does not name, a
// wrong type or a missing field is refused before a tool runs.
export type Schema =
  | { type: 'string'; description: string; maxLength: number; minLength?: number; enum?: readonly string[] }
  | { type: 'array'; description: string; items: Schema; maxItems: number }
  | { type: 'object'; properties: Readonly<Record<string, Schema>>; required: readonly string[]; additionalProperties: false };

export function check(schema: Schema, value: unknown, path = 'arguments'): string | undefined {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      if (value.length > schema.maxLength) return `${path} is longer than ${schema.maxLength}`;
      if (value.length < (schema.minLength ?? 0)) return `${path} is shorter than ${schema.minLength}`;
      if (schema.enum?.includes(value) === false) return `${path} must be one of ${schema.enum.join(', ')}`;
      return undefined;
    case 'array':
      if (!Array.isArray(value)) return `${path} must be an array`;
      if (value.length > schema.maxItems) return `${path} has more than ${schema.maxItems} items`;
      for (const [i, item] of value.entries()) {
        const problem = check(schema.items, item, `${path}[${i}]`);
        if (problem !== undefined) return problem;
      }
      return undefined;
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path} must be an object`;
      const fields = value as Record<string, unknown>;
      for (const key of Object.keys(fields)) if (schema.properties[key] === undefined) return `${path}.${key} is not accepted`;
      for (const key of schema.required) if (fields[key] === undefined) return `${path}.${key} is required`;
      for (const [key, sub] of Object.entries(schema.properties)) {
        if (fields[key] === undefined) continue;
        const problem = check(sub, fields[key], `${path}.${key}`);
        if (problem !== undefined) return problem;
      }
      return undefined;
    }
  }
}
