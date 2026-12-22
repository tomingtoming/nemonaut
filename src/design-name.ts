// The name a design is saved under. A sample that was changed and saved kept the sample's name, so the
// list showed two different craft called "Pioneer / 01"; a changed sample now gets "… Mk2".
import {examples} from './examples.js';
import {exampleId} from './metrics.js';
import {BEGINNER_NAME, isStarterCraft} from './beginner-craft.js';
import type {Part} from './catalog.js';
const table: Record<string, readonly string[]> = examples;
export function ownDesignName(name: string, parts: readonly Part[], environment: string): string {
  const typed = name.trim(),
    sample = Object.keys(table).find(id => table[id][0] === typed);
  if (!sample && typed !== BEGINNER_NAME) return name;
  // The sample itself, unchanged, keeps its name.
  if (sample && table[exampleId(parts, environment)]?.[0] === typed) return name;
  if (isStarterCraft(parts)) return name;
  return typed + ' Mk2';
}
