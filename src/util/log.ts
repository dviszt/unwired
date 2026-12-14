// Local-only ring-buffer error log. Nothing is ever sent off the device.
const KEY = 'unwired.log';
const MAX = 1024 * 1024;

export function logError(where: string, err: unknown): void {
  const line = `${new Date().toISOString()} ${where}: ${err instanceof Error ? err.stack || err.message : String(err)}\n`;
  console.error(line);
  try {
    let cur = localStorage.getItem(KEY) ?? '';
    cur += line;
    if (cur.length > MAX) cur = cur.slice(cur.length - MAX);
    localStorage.setItem(KEY, cur);
  } catch { /* storage unavailable */ }
}
export function readLog(): string { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } }
