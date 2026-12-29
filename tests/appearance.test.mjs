import test from 'node:test';
import assert from 'node:assert/strict';
import {
  themePresets, dashboardStyles, densityOptions, brandModes, normalizeAppearance,
  saveAppearance, loadAppearance, accentForeground
} from '../src/services/themeService.js';

// These three preferences share a storage key distinct from the per-user appearance.
const preferences = [];
for (const region of ['India','Middle East','East Asia','Europe','Africa'])
  for (const notificationDensity of ['Priority','All operational events','Critical only'])
    for (const aiStyle of ['Executive','Operational','Detailed audit'])
      preferences.push(JSON.stringify({ region, notificationDensity, aiStyle }));

test('appearance combinations survive storage without altering workspace preferences', () => {
  const storage = new Map();
  const prior = globalThis.window;
  globalThis.window = { localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  }};
  try {
    let count = 0;
    for (const {id:themeId,tokens} of themePresets)
      for (const dashboardStyle of dashboardStyles)
        for (const density of densityOptions)
          for (const brandMode of brandModes)
            for (const outlineMode of ['Automatic','Accent','Custom'])
              for (const outlineWidth of [1,2,3]) {
                const appearance = {themeId, dashboardStyle, density, brandMode, outlineMode, outlineWidth,
                  displayName: 'Velora Motors', logoUrl: '/app-icon.svg',
                  accentColor: '#74d5bd', outlineColor: tokens.bg};
                for (const prefs of preferences) {
                  storage.set('velora-user-preferences', prefs);
                  saveAppearance('test', appearance);
                  assert.deepEqual(loadAppearance('test'), appearance);
                  assert.equal(storage.get('velora-user-preferences'), prefs);
                  count++;
                }
              }
    assert.equal(count, 194400);
    assert.equal(normalizeAppearance({accentColor:'invalid'}).accentColor, themePresets[0].tokens.accent);
  } finally {
    if (prior === undefined) delete globalThis.window;
    else globalThis.window = prior;
  }
});

function light(hex) {
  return hex.slice(1).match(/../g).map(s => parseInt(s,16)/255)
    .map(c => c <= .04045 ? c / 12.92 : ((c+.055)/1.055)**2.4)
    .reduce((sum,c,i) => sum+c*[.2126,.7152,.0722][i],0);
}

test('accent foreground contrasts with every base, inset, card and raised surface', () => {
  for (const {tokens} of themePresets) {
    const surfaces = [tokens.bg, tokens.bgSoft, tokens.panelSolid, tokens.panelElevated];
    const colors = new Set([...surfaces, tokens.accent, tokens.ink, '#74d5bd']);
    for (let i=0;i<=255;i++) colors.add('#'+i.toString(16).padStart(2,'0').repeat(3));
    for (const r of '0369cf') for (const g of '0369cf') for (const b of '0369cf') colors.add('#'+r+r+g+g+b+b);
    for (const color of colors) {
      const fg = light(accentForeground(color, tokens));
      for (const surface of surfaces) {
        const bg = light(surface);
        assert.ok((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05) >= 4.5, color+' against '+surface);
      }
    }
  }
});

test('every theme supplies solid navigation, card and elevated surfaces', () => {
  for (const {id,tokens} of themePresets) {
    for (const name of ['bg','panel','panelSolid','panelElevated','nav']) {
      assert.match(tokens[name], /^#[0-9a-f]{6}$/i, id+' '+name);
    }
    assert.equal(tokens.panel, tokens.panelSolid, id);
  }
});
