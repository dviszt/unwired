// Scores presets against simple scene statistics of the unedited photo and returns the best few, from different groups.
import type { ImageStats } from '../engine/protocol';
import type { Preset, Tag } from './builtin';

export function sceneTags(s: ImageStats): Partial<Record<Tag, number>> {
  const t: Partial<Record<Tag, number>> = { any: 0.2 };
  if (s.warmth > 0.07) { t.warm = 1; if (s.meanL < 0.55) t.sunset = 1.2; }
  if (s.warmth < -0.02) t.cool = 1;
  if (s.sky > 0.1) { t.sky = 1.2; t.landscape = 1; }
  if (s.green > 0.18) { t.nature = 1.3; t.landscape = (t.landscape ?? 0) + 0.6; }
  if (s.skin > 0.05) t.portrait = 1.5 + s.skin * 4;
  if (s.meanL < 0.28 || s.lowKey > 0.4) { t.night = 1.2; t.dark = 1; }
  if (s.highKey > 0.25 || s.meanL > 0.62) t.bright = 1;
  if (s.contrast < 0.16) t.flat = 1.1;
  if (s.sat < 0.16) t.muted = 0.8; else if (s.sat > 0.35) t.colorful = 1;
  if (s.sky < 0.05 && s.green < 0.08 && s.skin < 0.03) t.city = 0.8;
  return t;
}

export function recommend(presets: Preset[], s: ImageStats, count = 5, maxPerGroup = 2): Preset[] {
  const tags = sceneTags(s);
  const scored = presets.map((p) => ({ p, score: p.tags.reduce((a, tg) => a + (tags[tg] ?? 0), 0) / Math.sqrt(p.tags.length) }));
  scored.sort((a, b) => b.score - a.score);
  const out: Preset[] = [];
  const perGroup = new Map<string, number>();
  for (const { p } of scored) {
    const n = perGroup.get(p.group) ?? 0;
    if (n >= maxPerGroup) continue;
    out.push(p); perGroup.set(p.group, n + 1);
    if (out.length === count) break;
  }
  return out;
}
