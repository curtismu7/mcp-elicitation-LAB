import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const KIT_COMMIT = '9185a3135dfdb377d889dfed9cecb57831e2dbf7';
const CANONICAL_PINS = {
  'agent-run': 'fcd1a8d901278acd440d7ae954860edcb9d66eff1510d7ecefe4370e436e9bd5',
  evidence: 'e9b1a01106158e2cf4df2cda53b6b9a1dd3a3f95c75eb5a8a772fc36b775585c',
  'top-menu': '1cb1b377c9451aef9e61c9337fef8ef7bad591dc06cb702a42366ebf391f6c70',
  'diagram-kit': '67112e0bdaebad2af30e99644338d66df250d48c24d3275c267c760d4dbd2057',
  story: '8ba94a9cc1d1e19937c27bbaa36b5a0a0fc84e7b8d147b3a032f56d159ee6d3a',
  'hop-detail': 'd0c97b557da6ff10903e31c9bf32f5eff8fc8d41729372c11c18edbd46e28415',
};
const read = (p) => fs.readFileSync(path.join(root, p));
const digest = (p) => createHash('sha256').update(read(p)).digest('hex');

test('every retained agent-run and evidence file, including the public logo, matches its canonical pinned byte', () => {
  for (const dir of ['agent-run', 'evidence']) {
    const pin = `web/src/${dir}/${dir}.sha256`;
    const entries = read(pin).toString().split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.trim().split(/\s+/).reverse());
    let retained = 0;
    for (const [file, expected] of entries) {
      assert.equal(digest(`web/src/${dir}/${file}`), expected, `${dir}/${file}`);
      retained += 1;
    }
    assert.ok(retained > 0);
    assert.equal(read('web/public/branding/ping-logo.png').equals(read('web/src/agent-run/branding/ping-logo.png')), true);
  }
});

test('the complete diagram-kit matches its three canonical pin files', () => {
  for (const prefix of ['', '/animation', '/controls']) {
    for (const line of read(`web/src/diagram-kit${prefix}/${prefix.slice(1) || 'diagram-kit'}.sha256`).toString().split('\n')) {
      if (!line || line.startsWith('#')) continue;
      const [expected, file] = line.trim().split(/\s+/);
      assert.equal(digest(`web/src/diagram-kit${prefix}/${file}`), expected, file);
    }
  }
});

test('the complete TopMenu copy and its full canonical pin match', () => {
  for (const line of read('web/src/top-menu/top-menu.sha256').toString().trim().split('\n')) {
    const [expected, file] = line.split(/\s+/);
    assert.equal(digest(`web/src/top-menu/${file}`), expected, file);
  }
  assert.equal(digest('web/src/styles/standalone-ui.css'), 'c2196b2eb50f5482b2b469b4cd3943756e71ecd2b89762d71508665a16e21979');
});

test('hop-detail carries the current redaction implementation and its tested pin', () => {
  assert.equal(digest('server/src/vendor/hopDetail.mjs'), read('server/src/vendor/hop-detail.sha256').toString().trim().split(/\s+/)[0]);
  assert.match(read('server/src/vendor/hopDetail.mjs').toString(), /linear|JWT/i);
  assert.equal(read('server/test/hop-detail/hopDetail.mjs').equals(read('server/src/vendor/hopDetail.mjs')), true);
  // The canonical hop-detail tests below read this exact copy directly; unlike
  // web imports, node:test needs a bundler-free .js path. Pin it to the same bytes.
  assert.equal(read('server/test/evidence/lanes.js').equals(read('web/src/evidence/lanes.js')), true);
});

test('the complete agent-run and its required story kit match their canonical pins', () => {
  assert.ok(!fs.existsSync(path.join(root, 'web/src/recordings')));
  assert.equal(fs.existsSync(path.join(root, 'web/src/test/noAutoStory.js')), false);
  for (const [dir, shared] of [['agent-run', 'agent-run'], ['evidence', 'evidence'], ['top-menu', 'top-menu'], ['diagram-kit', 'diagram-kit'], ['story', 'story'], ['hop-detail', 'hop-detail']]) {
    assert.equal(digest(`web/src/${dir}/${dir}.sha256`), CANONICAL_PINS[dir], `${dir} pin matches canonical ${KIT_COMMIT} (${shared})`);
  }
  for (const line of read('web/src/story/story.sha256').toString().split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [expected, file] = line.trim().split(/\s+/);
    if (file.startsWith('web/src/story/') || file.startsWith('server/src/story/')) assert.equal(digest(file), expected, file);
  }
  for (const file of ['hopDetail.mjs', 'hop-catalog.json', 'README.md', 'hopDetail.test.mjs']) {
    assert.equal(read(`web/src/hop-detail/${file}`).equals(read(`web/src/${file}`)), true, `hop-detail/${file} matches the canonical companion copy`);
  }
  const source = read('web/src/AgentRunTab.jsx').toString();
  assert.ok(!source.includes('Object.assign(ACTORS'));
  assert.match(source, /import ConsoleViews from/);
  assert.equal(source.includes('classic='), false, 'this lab had no Classic view; none may be introduced');
});
