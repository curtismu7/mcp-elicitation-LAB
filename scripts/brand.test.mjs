import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { AIRLINE, findRetiredNames } from '../server/src/brand/airlineBrand.js';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url));
const sha = (text) => createHash('sha256').update(text).digest('hex');

test('both brand copies and their pins match the canonical shared bytes', async () => {
  const pins = Object.fromEntries(read('server/src/brand/brand.sha256').toString().trim().split('\n').filter((line) => !line.startsWith('#')).map((line) => line.trim().split(/\s+/).reverse()));
  for (const dir of ['server/src/brand', 'web/src/brand']) {
    assert.equal(read(`${dir}/brand.sha256`).toString(), read('server/src/brand/brand.sha256').toString());
    for (const file of ['airlineBrand.js', 'airlineBrand.test.mjs']) assert.equal(await sha(read(`${dir}/${file}`)), pins[file], `${dir}/${file}`);
  }
});

test('the visible Agent chat cast follows AIRLINE; protocol payload text stays independent', () => {
  const source = read('web/src/AgentRunTab.jsx').toString();
  assert.deepEqual(findRetiredNames(source), []);
  assert.equal(source.includes('brand: AIRLINE.name'), true);
  assert.equal(AIRLINE.name, 'PingAir Airlines');
  for (const file of ['server/src/real/realRun.js', 'server/src/real/realServer.js', 'server/src/scenarios.js']) assert.deepEqual(findRetiredNames(read(file).toString()), [], file);
});
