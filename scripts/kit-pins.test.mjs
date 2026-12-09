import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checkPin } from './story-checkPin.mjs';

const root = path.resolve(import.meta.dirname, '..');
const KIT_COMMIT = 'ae6cd2e77b0a3d2387af316bfaa48faf46d0c8b8';
const CANONICAL_PINS = {
  'agent-run': 'f3d403c4984cfaa076ef7a03d2ac479be53c286ff6ddd1e3053df63c700727f0',
  evidence: 'bea7ce09d057b8b19e8e7e1912fa5cf467d1cc775c0b917a9d14f4e2817fc589',
  'top-menu': '800515dc9914a6aeae588ffacab51e79f29f23121e68a41ed4c6d4994b09ab86',
  'diagram-kit': '67112e0bdaebad2af30e99644338d66df250d48c24d3275c267c760d4dbd2057',
  story: '9b76ebee8399a5f44e92fc5441bd57e862108cad4fa740a50f9ace83887f0dd1',
  'story-checker': '63bd3eec5f78866c9f1d13f63b28e3d68e8c81b2f24d57e9a1ce9ec72073c179',
};
const read = (p) => fs.readFileSync(path.join(root, p));
const digest = (p) => createHash('sha256').update(read(p)).digest('hex');

test('agent-run and evidence copies, including the public logo, match every pinned byte', () => {
  for (const dir of ['agent-run', 'evidence']) {
    const pin = `web/src/${dir}/${dir}.sha256`;
    const entries = read(pin).toString().split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.trim().split(/\s+/).reverse());
    for (const [file, expected] of entries) assert.equal(digest(`web/src/${dir}/${file}`), expected, `${dir}/${file}`);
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

test('Agent + Evidence pins match the canonical commit, every Story byte is pinned, and no lab ACTORS mutation exists', () => {
  const source = read('web/src/AgentRunTab.jsx').toString();
  assert.ok(!source.includes('Object.assign(ACTORS'));
  assert.deepEqual(checkPin(root), [], `complete Story copy matches its pin from canonical ${KIT_COMMIT}`);
  assert.equal(digest('web/src/story/story.sha256'), CANONICAL_PINS.story, `Story pin matches canonical ${KIT_COMMIT}`);
  assert.equal(digest('scripts/story-checkPin.mjs'), CANONICAL_PINS['story-checker'], `Story checker matches canonical ${KIT_COMMIT}`);
  for (const [dir, shared] of [['agent-run', 'agent-run'], ['evidence', 'evidence'], ['top-menu', 'top-menu'], ['diagram-kit', 'diagram-kit']]) {
    assert.equal(digest(`web/src/${dir}/${dir}.sha256`), CANONICAL_PINS[dir], `${dir} pin matches canonical ${KIT_COMMIT} (${shared})`);
  }
});
