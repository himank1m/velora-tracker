// Exhaustive 24-bit check, separate from the fast unit suite.
import { readableTextOn } from '../src/services/themeService.js';

const linear = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
});
let minimum = Infinity;
for (let rgb = 0; rgb < 0x1000000; rgb++) {
  const hex = '#' + rgb.toString(16).padStart(6, '0');
  const light = .2126 * linear[rgb >> 16] + .7152 * linear[(rgb >> 8) & 255] + .0722 * linear[rgb & 255];
  const foreground = readableTextOn(hex);
  const ratio = foreground === '#000000' ? (light + .05) / .05 : foreground === '#ffffff' ? 1.05 / (light + .05) : 0;
  if (ratio < 4.5) throw Error(hex + ' failed with ' + foreground);
  minimum = Math.min(minimum, ratio);
}
console.log('16,777,216 RGB fills checked. Minimum text contrast', minimum);
