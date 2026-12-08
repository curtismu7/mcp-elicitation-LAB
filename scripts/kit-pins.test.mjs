import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const KIT_COMMIT = '7fe957cb1799d3d7820b40aebede2123ba62fba9';
const CANONICAL_PINS = {
  'agent-run': '6bb18512cbbbd7d20b16a486ed4d261cfef03351c238993f0c9504335ae810ab',
  evidence: 'e9b1a01106158e2cf4df2cda53b6b9a1dd3a3f95c75eb5a8a772fc36b775585c',
  'top-menu': 'b8b3d0172617bcac4a8b60f705cb5b00f7119bfe4258365ead9e29b297ffb19d',
  'diagram-kit': '67112e0bdaebad2af30e99644338d66df250d48c24d3275c267c760d4dbd2057',
};
const read = (p) => fs.readFileSync(path.join(root, p));
const digest = (p) => createHash('sha256').update(read(p)).digest('hex');

const CONSUMER_ONLY = new Set(['ConsumerStarter.jsx', 'ConsumerViews.jsx', 'SiteHome.jsx', 'ViewSwitch.jsx', 'consumer.css', 'consumer.test.jsx', 'consumerStory.test.jsx', 'useStartView.js']);

test('every retained agent-run and evidence file, including the public logo, matches its canonical pinned byte', () => {
  for (const dir of ['agent-run', 'evidence']) {
    const pin = `web/src/${dir}/${dir}.sha256`;
    const entries = read(pin).toString().split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.trim().split(/\s+/).reverse());
    let retained = 0;
    for (const [file, expected] of entries) {
      if (dir === 'agent-run' && CONSUMER_ONLY.has(file)) {
        assert.equal(fs.existsSync(path.join(root, 'web/src', dir, file)), false, file);
        continue;
      }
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

test('the retained kits match their canonical pins; Consumer-only files and test aliases are absent', () => {
  const source = read('web/src/AgentRunTab.jsx').toString();
  assert.ok(!source.includes('Object.assign(ACTORS'));
  assert.ok(!fs.existsSync(path.join(root, 'web/src/story')));
  assert.ok(!fs.existsSync(path.join(root, 'web/src/recordings')));
  for (const file of ['ConsumerStarter.jsx', 'ConsumerViews.jsx', 'SiteHome.jsx', 'ViewSwitch.jsx', 'consumer.css', 'consumer.test.jsx', 'consumerStory.test.jsx', 'useStartView.js']) {
    assert.equal(fs.existsSync(path.join(root, 'web/src/agent-run', file)), false, `${file} is Consumer-only`);
  }
  assert.equal(fs.existsSync(path.join(root, 'web/src/test/noAutoStory.js')), false);
  for (const [dir, shared] of [['agent-run', 'agent-run'], ['evidence', 'evidence'], ['top-menu', 'top-menu'], ['diagram-kit', 'diagram-kit']]) {
    assert.equal(digest(`web/src/${dir}/${dir}.sha256`), CANONICAL_PINS[dir], `${dir} pin matches canonical ${KIT_COMMIT} (${shared})`);
  }
});
