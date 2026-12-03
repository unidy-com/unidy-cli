import type { Input } from './types.ts';

// An option's value, when it was given.
export function one(input: Input, name: string): string | undefined {
  const value = input.values[name];
  return typeof value === 'string' ? value : undefined;
}

// Every value of an option that may be given several times.
export function many(input: Input, name: string): string[] {
  const value = input.values[name];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}
