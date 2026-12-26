#!/usr/bin/env tsx
/** Writes the forecasting models' JSON Schemas from their Zod shapes (contracts.ts). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { CONTRACT_FILES, contractFile } from './contracts.js';

const folder = new URL('../../../../models/contracts/', import.meta.url);
mkdirSync(folder, { recursive: true });
for (const name of Object.keys(CONTRACT_FILES) as Array<keyof typeof CONTRACT_FILES>) {
  writeFileSync(new URL(name, folder), contractFile(name));
  console.log(`Wrote models/contracts/${name}`);
}
