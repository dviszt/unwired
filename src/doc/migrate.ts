import { SCHEMA_VERSION, type Project } from './model';

export class SchemaError extends Error {}
export interface LoadResult { project: Project; readOnly: boolean; migratedFrom?: number; }

type Migration = (p: any) => any;
/** migrations[n] upgrades a project from schema n to n+1. Add one for every schema change. */
const migrations: Record<number, Migration> = {};

export function loadProject(raw: unknown): LoadResult {
  if (!raw || typeof raw !== 'object') throw new SchemaError('not an object');
  const p = raw as any;
  const v = Number(p.schemaVersion);
  if (!Number.isInteger(v) || v < 1) throw new SchemaError('missing schemaVersion');
  if (v > SCHEMA_VERSION) {
    validate(p);
    return { project: p as Project, readOnly: true };
  }
  let cur = p;
  for (let n = v; n < SCHEMA_VERSION; n++) {
    const m = migrations[n];
    if (!m) throw new SchemaError(`no migration from ${n}`);
    cur = m(cur);
    cur.schemaVersion = n + 1;
  }
  validate(cur);
  return { project: cur as Project, readOnly: false, migratedFrom: v === SCHEMA_VERSION ? undefined : v };
}

function validate(p: any): void {
  const need = (cond: boolean, what: string) => { if (!cond) throw new SchemaError(what); };
  need(typeof p.id === 'string', 'id');
  need(typeof p.name === 'string', 'name');
  need(Array.isArray(p.compositions) && p.compositions.length > 0, 'compositions');
  need(Array.isArray(p.assets), 'assets');
  for (const c of p.compositions) {
    need(Number.isFinite(c.width) && Number.isFinite(c.height), 'composition size');
    need(Array.isArray(c.layers), 'layers');
    for (const l of c.layers) {
      need(typeof l.id === 'string' && typeof l.type === 'string', 'layer');
      need(Array.isArray(l.effects), 'effects');
    }
  }
  for (const a of p.assets) {
    need(typeof a.path === 'string' && !a.path.includes('..') && !a.path.startsWith('/'), 'asset path');
  }
}
