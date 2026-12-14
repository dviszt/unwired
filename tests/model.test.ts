import { describe, it, expect } from 'vitest';
import { evalParam, newPhotoProject, basicParamsOf, BASIC_DEFAULTS, type Asset, type Keyframe } from '../src/doc/model';
import { loadProject, SchemaError } from '../src/doc/migrate';
import { History } from '../src/commands/history';
import { formatMessage } from '../src/i18n/format';
import { autoFromPixels } from '../src/engine/auto';

const asset: Asset = { id: 'a1', kind: 'photo', path: 'assets/a1.jpg', name: 'x.jpg', mime: 'image/jpeg', hash: 'h', size: 1, width: 6000, height: 4000 };

describe('model', () => {
  it('creates a single-frame photo project with default basic params', () => {
    const p = newPhotoProject('Trip', asset, 0);
    expect(p.compositions[0].duration).toBe(1);
    expect(p.compositions[0].width).toBe(6000);
    expect(basicParamsOf(p.compositions[0].layers[0])).toEqual(BASIC_DEFAULTS);
  });
  it('interpolates keyframes and clamps outside the range', () => {
    const k: Keyframe[] = [{ t: 0, value: 0, easing: 'linear' }, { t: 10, value: 100, easing: 'linear' }];
    expect(evalParam(k, -5)).toBe(0);
    expect(evalParam(k, 5)).toBe(50);
    expect(evalParam(k, 20)).toBe(100);
    expect(evalParam(7)).toBe(7);
  });
  it('ease-out moves faster at the start than linear', () => {
    const k: Keyframe[] = [{ t: 0, value: 0, easing: 'easeOut' }, { t: 10, value: 100, easing: 'linear' }];
    expect(evalParam(k, 2)).toBeGreaterThan(20);
  });
});

describe('schema', () => {
  it('round-trips a saved project', () => {
    const p = newPhotoProject('Trip', asset, 0);
    const res = loadProject(JSON.parse(JSON.stringify(p)));
    expect(res.readOnly).toBe(false);
    expect(res.project.name).toBe('Trip');
  });
  it('opens a newer schema read-only', () => {
    const p = { ...newPhotoProject('Trip', asset, 0), schemaVersion: 99 };
    expect(loadProject(p).readOnly).toBe(true);
  });
  it('rejects asset paths that escape the project folder', () => {
    const p = newPhotoProject('Trip', { ...asset, path: '../evil' }, 0);
    expect(() => loadProject(p)).toThrow(SchemaError);
  });
});

describe('history', () => {
  it('coalesces a slider drag into one undo step', () => {
    const h = new History(0);
    h.push(1, 'exp', 'basic.exposure', 1000);
    h.push(2, 'exp', 'basic.exposure', 1100);
    h.push(3, 'exp', 'basic.exposure', 1200);
    expect(h.labels.length).toBe(1);
    h.undo();
    expect(h.present).toBe(0);
    h.redo();
    expect(h.present).toBe(3);
  });
  it('starts a new step after seal()', () => {
    const h = new History(0);
    h.push(1, 'exp', 'k', 1000); h.seal(); h.push(2, 'exp', 'k', 1100);
    expect(h.labels.length).toBe(2);
  });
  it('drops the oldest steps beyond the limit', () => {
    const h = new History(0, 3);
    for (let i = 1; i <= 5; i++) h.push(i, 's', undefined, i);
    expect(h.labels.length).toBe(3);
  });
});

describe('i18n', () => {
  it('formats plurals and numbers per locale', () => {
    expect(formatMessage('{n, plural, one {# photo} other {# photos}}', { n: 1 }, 'en')).toBe('1 photo');
    expect(formatMessage('{n, plural, one {# photo} other {# photos}}', { n: 3 }, 'en')).toBe('3 photos');
    expect(formatMessage('{v, number} MB', { v: 12.5 }, 'hu')).toBe('12,5 MB');
    expect(formatMessage('Hi {name}', { name: 'Ann' }, 'en')).toBe('Hi Ann');
  });
});

describe('auto', () => {
  it('brightens a dark image and darkens a bright one', () => {
    const dark = new Uint8Array(400).fill(30); for (let i = 3; i < 400; i += 4) dark[i] = 255;
    const bright = new Uint8Array(400).fill(235); for (let i = 3; i < 400; i += 4) bright[i] = 255;
    expect(autoFromPixels(dark).exposure!).toBeGreaterThan(1);
    expect(autoFromPixels(bright).exposure!).toBeLessThan(0);
  });
});
