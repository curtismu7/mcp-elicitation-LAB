import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checkPin } from './story-checkPin.mjs';

const root = path.resolve(import.meta.dirname, '..');
const KIT_COMMIT = 'uncommitted AI-DEMO-Standalone fix/console-diagram-readability candidate; last merged base bea8d4ddef28e8b6fe2df3403a3c0418b5073023';
const CANONICAL_PINS = {
  'agent-run': 'bc769863afd8d69d980466eba1f052f12ffc630fc624c3d937f29fbd37445d8c',
  evidence: '6083dda84cf99a55e92e980d57e5d1585471ee32301458a6c06a8e712bb72070',
  'top-menu': 'a7206a2ff3538b4ee8b373d6a15abafaf06f5cc6829eb09a4649fb52ae403c40',
  'diagram-kit': '13b5db74a608ee5d2fc1df4af5cf929b5d6608a408dd416948d4bf6d86a3ff4b',
  story: '9f4215ddec5b3d261c6a03fb6dfb74ace53d3bf7335f07f38b9c5254bc91604b',
  'story-checker': '63bd3eec5f78866c9f1d13f63b28e3d68e8c81b2f24d57e9a1ce9ec72073c179',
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
    assert.equal(read('web/public/branding/ping-identity.svg').equals(read('web/src/top-menu/ping-identity.svg')), true, 'Console public Ping Identity logo matches its canonical SVG');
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
  // Unpinned canonical companions are consumed by the vendored tests and UI;
  // a pin-only copy that silently drops them is not a working standalone kit.
  for (const [dir, files] of Object.entries({
    'agent-run': ['README.md', 'ConsoleViews.jsx'],
    evidence: ['README.md'],
    'top-menu': ['README.md', 'page-scroll-cursor.svg', 'pageScroll.test.jsx'],
    'diagram-kit': ['README.md', 'animation/README.md', 'controls/README.md'],
    'hop-detail': ['README.md', 'hopDetail.mjs', 'hop-catalog.json', 'hopDetail.test.mjs'],
  })) {
    for (const file of files) assert.ok(fs.statSync(path.join(root, `web/src/${dir}/${file}`)).isFile(), `${dir}/${file} canonical companion`);
  }
  assert.deepEqual(checkPin(root), [], `complete Story copy matches its pin from canonical ${KIT_COMMIT}`);
  assert.equal(digest('scripts/story-checkPin.mjs'), CANONICAL_PINS['story-checker'], `Story checker matches canonical ${KIT_COMMIT}`);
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
  assert.match(source, /import ConsoleViews(?:, \{[^}]+\})? from/);
  assert.equal(source.includes('classic='), false, 'this lab had no Classic view; none may be introduced');
});
