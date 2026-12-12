import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Pilot Release Notes (What’s New)', () => {
  it('loads valid release notes JSON with version, title, and items', () => {
    const raw = readFileSync(resolve(process.cwd(), '../../docs/release-notes.json'), 'utf-8');
    const parsed = JSON.parse(raw) as {
      version: string;
      date: string;
      title: string;
      items: string[];
    };
    expect(parsed.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(parsed.title.length).toBeGreaterThan(3);
    expect(Array.isArray(parsed.items)).toBe(true);
    expect(parsed.items.length).toBeGreaterThan(0);
  });
});
