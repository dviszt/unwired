// Project storage on the Origin Private File System, with an in-memory fallback when OPFS is unavailable
// (non-secure origins, sandboxed frames). Layout per project:  projects/<id>.unwired/{project.json, assets/, cache/}
import { loadProject, type LoadResult } from '../doc/migrate';
import type { Project } from '../doc/model';

export interface ProjectSummary { id: string; name: string; modified: number; workspace: string; }

interface Backend {
  read(path: string): Promise<Blob | null>;
  write(path: string, data: Blob | string): Promise<void>;
  remove(path: string, recursive?: boolean): Promise<void>;
  list(dir: string): Promise<string[]>;
}

class OpfsBackend implements Backend {
  constructor(private root: FileSystemDirectoryHandle) {}
  private async dir(parts: string[], create: boolean): Promise<FileSystemDirectoryHandle | null> {
    let d = this.root;
    for (const p of parts) {
      try { d = await d.getDirectoryHandle(p, { create }); } catch { return null; }
    }
    return d;
  }
  private split(path: string) { const parts = path.split('/').filter(Boolean); return { dirs: parts.slice(0, -1), name: parts[parts.length - 1] }; }
  async read(path: string) {
    const { dirs, name } = this.split(path);
    const d = await this.dir(dirs, false);
    if (!d) return null;
    try { return await (await d.getFileHandle(name)).getFile(); } catch { return null; }
  }
  async write(path: string, data: Blob | string) {
    const { dirs, name } = this.split(path);
    const d = await this.dir(dirs, true);
    if (!d) throw new Error('cannot create ' + dirs.join('/'));
    const fh = await d.getFileHandle(name, { create: true });
    // createWritable writes to a swap file and replaces the target only on close(), so an interrupted write
    // never corrupts the existing file.
    const w = await (fh as any).createWritable();
    await w.write(data);
    await w.close();
  }
  async remove(path: string, recursive = false) {
    const { dirs, name } = this.split(path);
    const d = await this.dir(dirs, false);
    if (!d) return;
    try { await d.removeEntry(name, { recursive }); } catch { /* already gone */ }
  }
  async list(dir: string) {
    const d = await this.dir(dir.split('/').filter(Boolean), false);
    if (!d) return [];
    const out: string[] = [];
    for await (const [name] of (d as any).entries()) out.push(name);
    return out;
  }
}

class MemoryBackend implements Backend {
  private files = new Map<string, Blob>();
  async read(path: string) { return this.files.get(path) ?? null; }
  async write(path: string, data: Blob | string) { this.files.set(path, typeof data === 'string' ? new Blob([data]) : data); }
  async remove(path: string) { for (const k of [...this.files.keys()]) if (k === path || k.startsWith(path + '/')) this.files.delete(k); }
  async list(dir: string) {
    const prefix = dir.replace(/\/?$/, '/');
    const names = new Set<string>();
    for (const k of this.files.keys()) if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split('/')[0]);
    return [...names];
  }
}

let backend: Backend | null = null;
export let persistent = false;
export let usingMemory = false;

export async function initStorage(): Promise<void> {
  if (backend) return;
  try {
    const root = await navigator.storage.getDirectory();
    backend = new OpfsBackend(root);
    try { persistent = (await navigator.storage.persisted()) || (await navigator.storage.persist()); } catch { persistent = false; }
  } catch {
    backend = new MemoryBackend();
    usingMemory = true;
  }
}

function be(): Backend { if (!backend) throw new Error('storage not initialised'); return backend; }
const folder = (id: string) => `projects/${id}.unwired`;
const lastBackup = new Map<string, number>();

export async function listProjects(): Promise<ProjectSummary[]> {
  const names = (await be().list('projects')).filter((n) => n.endsWith('.unwired'));
  const out: ProjectSummary[] = [];
  for (const n of names) {
    const blob = await be().read(`projects/${n}/project.json`);
    if (!blob) continue;
    try {
      const p = JSON.parse(await blob.text());
      out.push({ id: p.id, name: p.name, modified: p.modified, workspace: p.workspace ?? 'develop' });
    } catch { /* a broken project still shows up via its backups on open */ }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

export async function saveProject(p: Project): Promise<void> {
  const base = folder(p.id);
  const now = Date.now();
  // Rotate up to three backups, at most once a minute, so a bad save can always be rolled back.
  if (now - (lastBackup.get(p.id) ?? 0) > 60_000) {
    const cur = await be().read(`${base}/project.json`);
    if (cur) {
      for (let i = 2; i >= 1; i--) {
        const older = await be().read(`${base}/project.json.${i}`);
        if (older) await be().write(`${base}/project.json.${i + 1}`, older);
      }
      await be().write(`${base}/project.json.1`, cur);
    }
    lastBackup.set(p.id, now);
  }
  await be().write(`${base}/project.json`, JSON.stringify(p));
}

/** Opens a project; when project.json is unreadable, falls back to the newest readable backup. */
export async function openProject(id: string): Promise<LoadResult & { recoveredFrom?: string }> {
  const base = folder(id);
  for (const name of ['project.json', 'project.json.1', 'project.json.2', 'project.json.3']) {
    const blob = await be().read(`${base}/${name}`);
    if (!blob) continue;
    try {
      const res = loadProject(JSON.parse(await blob.text()));
      return name === 'project.json' ? res : { ...res, recoveredFrom: name };
    } catch { /* try the next backup */ }
  }
  throw new Error('project unreadable: ' + id);
}

export async function writeAsset(projectId: string, path: string, data: Blob) { await be().write(`${folder(projectId)}/${path}`, data); }
export async function readAsset(projectId: string, path: string) { return be().read(`${folder(projectId)}/${path}`); }
export async function removeAsset(projectId: string, path: string) { if (!path.includes('..')) await be().remove(`${folder(projectId)}/${path}`); }
export async function listAssets(projectId: string, dir: string) { return be().list(`${folder(projectId)}/${dir}`); }
export async function writeThumb(projectId: string, data: Blob) { await be().write(`${folder(projectId)}/cache/thumb.jpg`, data); }
export async function readThumb(projectId: string) { return be().read(`${folder(projectId)}/cache/thumb.jpg`); }
export async function deleteProject(id: string) { await be().remove(folder(id), true); }

export async function clearCaches(): Promise<void> {
  for (const n of await be().list('projects')) await be().remove(`projects/${n}/cache`, true);
}

export async function storageEstimate(): Promise<{ usage: number; quota: number }> {
  try { const e = await navigator.storage.estimate(); return { usage: e.usage ?? 0, quota: e.quota ?? 0 }; }
  catch { return { usage: 0, quota: 0 }; }
}

export async function sha256(blob: Blob): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

// User presets live in one JSON file outside the projects.
export async function readUserPresets<T>(): Promise<T[]> {
  const b = await be().read('presets/user.json');
  if (!b) return [];
  try { const v = JSON.parse(await b.text()); return Array.isArray(v) ? v : []; } catch { return []; }
}
export async function saveUserPresets<T>(list: T[]): Promise<void> { await be().write('presets/user.json', JSON.stringify(list)); }
