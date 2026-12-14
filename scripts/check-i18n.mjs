// Fails the build when a translation key is missing from any language, or a placeholder differs between languages.
import { readFileSync } from 'node:fs';
const langs = ['en', 'hu'];
const cats = Object.fromEntries(langs.map((l) => [l, JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url)))]));
const all = new Set(langs.flatMap((l) => Object.keys(cats[l])));
const placeholders = (s) => [...s.matchAll(/\{\s*([a-zA-Z0-9_]+)/g)].map((m) => m[1]).filter((n) => !['one', 'other', 'few', 'many', 'zero', 'two'].includes(n)).sort().join(',');
let errors = 0;
for (const key of all) {
  for (const l of langs) {
    if (!(key in cats[l])) { console.error(`missing ${l}: ${key}`); errors++; }
  }
  if (langs.every((l) => key in cats[l])) {
    const ref = placeholders(cats.en[key]);
    for (const l of langs) if (placeholders(cats[l][key]) !== ref) { console.error(`placeholder mismatch ${l}: ${key}`); errors++; }
  }
}
if (errors) { console.error(`${errors} i18n problem(s)`); process.exit(1); }
console.log(`i18n ok: ${all.size} keys × ${langs.length} languages`);
