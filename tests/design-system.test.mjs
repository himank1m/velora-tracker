import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const src = new URL('../src/', import.meta.url);
const files = readdirSync(src, { recursive: true }).filter(file => file.endsWith('.css'));
const read = file => readFileSync(new URL(join(...file.split('\\')).replaceAll('\\', '/'), src), 'utf8');

test('module styles stay below shared controls and use type and radius tokens', () => {
  for (const file of files.filter(path => path !== 'system.css')) {
    const css = read(file);
    assert.match(css, /^@layer layout\s*\{/, file);
    for (const [, prop, value] of css.matchAll(/(?:^|[;{])\s*(font-size|font-weight|font-family|font|letter-spacing|line-height|border-radius)\s*:\s*([^;}]+)/gm)) {
      assert.ok(value.includes('var(') || /^(?:0|1|50%|inherit)$/.test(value.trim()), file + ' ' + prop + ' ' + value);
    }
  }
});

test('every design scale reference resolves to a declared token', () => {
  const css = files.map(read).join('\n');
  const definitions = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]));
  for (const [, key] of css.matchAll(/var\((--(?:type|space|radius|leading|weight|layer|tracking|control)-[\w-]+)/g)) {
    assert.ok(definitions.has(key), key);
  }
});

test('content surfaces avoid background blur even when styles are loaded lazily', () => {
  for (const file of files) {
    assert.doesNotMatch(read(file), /backdrop-filter\s*:\s*[^;}]*blur\(/i, file);
  }
});
