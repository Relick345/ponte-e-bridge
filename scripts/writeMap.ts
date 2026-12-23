import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { mapFiles } from '../src/utils/ebridgeMap.ts';

const files = mapFiles();
mkdirSync('mappa', { recursive: true });
for (const old of readdirSync('mappa')) if (old.endsWith('.md') && !files[old]) rmSync(`mappa/${old}`);
for (const [name, text] of Object.entries(files)) writeFileSync(`mappa/${name}`, text);
console.log(`Mappa: ${Object.keys(files).length} note in /mappa`);
