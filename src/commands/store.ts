import { create } from 'zustand';
import { History } from './history';
import { BASIC_DEFAULTS, newPhotoProject, uid, type Asset, type BasicParams, type Project, type EffectData } from '../doc/model';
import { isRawFile, rawInfo, extOf } from '../io/raw';
import * as storage from '../io/storage';
import { logError } from '../util/log';

export type Screen = 'library' | 'develop' | 'settings' | 'paint' | 'motion' | 'video';
export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

interface AppState {
  screen: Screen;
  project: Project | null;
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  save: SaveState;
  toast: string | null;
  go: (s: Screen) => void;
  showToast: (msg: string) => void;
  open: (id: string) => Promise<void>;
  importPhoto: (file: File) => Promise<string>;
  close: () => Promise<void>;
  setBasic: (key: keyof BasicParams, value: number, gestureKey?: string) => void;
  resetBasic: (keys?: (keyof BasicParams)[]) => void;
  setBasicAll: (p: Partial<BasicParams>, label: string) => void;
  setLook: (p: Partial<BasicParams>, data: Partial<EffectData>, label: string, gestureKey?: string) => void;
  addAsset: (asset: Asset, blob: Blob) => Promise<void>;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;
  flush: () => Promise<void>;
}

let history: History<Project> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let firstPending = 0;
const SAVE_DEBOUNCE = 800;
const SAVE_MAX_DELAY = 5000; // doc section 17: at most 5 s of work can be lost

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/heic', 'image/heif'];

export const useApp = create<AppState>((set, get) => {
  const commit = (next: Project, label: string, key?: string) => {
    if (!history || get().readOnly) return;
    next = { ...next, modified: Date.now() };
    history.push(next, label, key);
    set({ project: next, canUndo: history.canUndo, canRedo: history.canRedo });
    scheduleSave();
  };

  const scheduleSave = () => {
    set({ save: 'pending' });
    const now = Date.now();
    if (!firstPending) firstPending = now;
    clearTimeout(saveTimer);
    const wait = Math.max(0, Math.min(SAVE_DEBOUNCE, firstPending + SAVE_MAX_DELAY - now));
    saveTimer = setTimeout(() => { void get().flush(); }, wait);
  };

  const updateBasic = (p: Project, fn: (b: Record<string, number | unknown>) => void, dataPatch?: Partial<EffectData>): Project => {
    const comp = p.compositions[0];
    const layer = comp.layers.find((l) => l.type === 'image') ?? comp.layers[0];
    const effects = layer.effects.map((e) => {
      if (e.type !== 'basic') return e;
      const params = { ...e.params } as Record<string, any>;
      fn(params);
      const data = dataPatch ? { ...(e.data ?? {}), ...dataPatch } : e.data;
      if (data) for (const k of Object.keys(data) as (keyof EffectData)[]) if (data[k] === undefined) delete data[k];
      return { ...e, params, data };
    });
    const layers = comp.layers.map((l) => (l === layer ? { ...l, effects } : l));
    return { ...p, compositions: [{ ...comp, layers }, ...p.compositions.slice(1)] };
  };

  return {
    screen: 'library',
    project: null,
    readOnly: false,
    canUndo: false,
    canRedo: false,
    save: 'idle',
    toast: null,
    go: (screen) => set({ screen }),
    showToast: (toast) => { set({ toast }); setTimeout(() => { if (get().toast === toast) set({ toast: null }); }, 3200); },

    open: async (id) => {
      await get().flush();
      const res = await storage.openProject(id);
      history = new History(res.project);
      set({ project: res.project, readOnly: res.readOnly, canUndo: false, canRedo: false, save: 'saved', screen: res.project.workspace === 'compose' ? 'paint' : res.project.workspace === 'animate' ? 'motion' : res.project.workspace === 'edit' ? 'video' : 'develop' });
    },

    importPhoto: async (file) => {
      const raw = isRawFile(file);
      let width: number, height: number, wb: Asset['wb'];
      if (raw) {
        const info = await rawInfo(file);
        width = info.width; height = info.height; wb = info.daylight;
      } else {
        const bmp = await createImageBitmap(file);
        width = bmp.width; height = bmp.height;
        bmp.close();
      }
      const ext = extOf(file.name).replace(/[^a-z0-9]/g, '') || 'jpg';
      const asset: Asset = { id: uid('a'), kind: raw ? 'raw' : 'photo', path: '', name: file.name, mime: file.type || (raw ? 'image/x-raw' : 'image/jpeg'), hash: await storage.sha256(file), size: file.size, width, height, ...(wb ? { wb } : {}) };
      asset.path = `assets/${asset.id}.${ext}`;
      const name = file.name.replace(/\.[^.]+$/, '') || 'Photo';
      const project = newPhotoProject(name, asset);
      await storage.writeAsset(project.id, asset.path, file);
      await storage.saveProject(project);
      return project.id;
    },

    close: async () => {
      await get().flush();
      history = null;
      set({ project: null, screen: 'library', canUndo: false, canRedo: false, save: 'idle' });
    },

    setBasic: (key, value, gestureKey) => {
      const p = get().project; if (!p) return;
      commit(updateBasic(p, (b) => { b[key] = value; }), `basic.${key}`, gestureKey ?? `basic.${key}`);
    },
    resetBasic: (keys) => {
      const p = get().project; if (!p) return;
      const ks = keys ?? (Object.keys(BASIC_DEFAULTS) as (keyof BasicParams)[]);
      commit(updateBasic(p, (b) => { for (const k of ks) b[k] = BASIC_DEFAULTS[k]; }), 'basic.reset');
      history?.seal();
    },
    setBasicAll: (vals, label) => {
      const p = get().project; if (!p) return;
      commit(updateBasic(p, (b) => { Object.assign(b, vals); }), label);
      history?.seal();
    },
    setLook: (vals, data, label, gestureKey) => {
      const p = get().project; if (!p) return;
      commit(updateBasic(p, (b) => { Object.assign(b, vals); }, data), label, gestureKey);
      if (!gestureKey) history?.seal();
    },
    addAsset: async (asset, blob) => {
      const p = get().project; if (!p) return;
      await storage.writeAsset(p.id, asset.path, blob);
      commit({ ...p, assets: [...p.assets, asset] }, 'asset.add');
      history?.seal();
    },
    endGesture: () => history?.seal(),

    undo: () => { if (history?.undo()) { set({ project: history.present, canUndo: history.canUndo, canRedo: history.canRedo }); scheduleSave(); } },
    redo: () => { if (history?.redo()) { set({ project: history.present, canUndo: history.canUndo, canRedo: history.canRedo }); scheduleSave(); } },

    flush: async () => {
      clearTimeout(saveTimer);
      const p = get().project;
      if (!p || get().readOnly || get().save !== 'pending') { firstPending = 0; return; }
      firstPending = 0;
      set({ save: 'saving' });
      try {
        await storage.saveProject(p);
        set({ save: get().save === 'saving' ? 'saved' : get().save });
      } catch (err) {
        logError('save', err);
        set({ save: 'error' });
      }
    }
  };
});

// Save immediately when the app goes to the background (doc section 17).
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void useApp.getState().flush(); });
  window.addEventListener('pagehide', () => { void useApp.getState().flush(); });
}
