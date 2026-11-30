import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { CONFIG } from './config.mjs';
import { generate } from './generate.mjs';

const sample = new URL('../../fixtures/sample/', import.meta.url);
const truthFile = new URL('../../fixtures/ground-truth.json', import.meta.url);
const { bankCsvFiles, eraFiles, chargesCsv, groundTruth } = generate(CONFIG);

await mkdir(sample, { recursive: true });
for (const entry of await readdir(sample, { withFileTypes: true })) {
  if (entry.isFile() && ['.csv', '.835'].includes(extname(entry.name).toLowerCase())) {
    await rm(new URL(encodeURIComponent(entry.name), sample));
  }
}
for (const { name, content } of [chargesCsv, ...bankCsvFiles, ...eraFiles]) {
  await writeFile(new URL(name, sample), content, 'utf8');
}
await writeFile(truthFile, `${JSON.stringify(groundTruth, null, 2)}\n`, 'utf8');

console.log('Synthetic seed counts', groundTruth.counts);
console.log(`Open claims: ${groundTruth.openClaims}`);
const errorCounts = new Map();
for (const { type } of groundTruth.errors) errorCounts.set(type, (errorCounts.get(type) ?? 0) + 1);
for (const [type, count] of [...errorCounts].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`  ${type}: ${count}`);
}
