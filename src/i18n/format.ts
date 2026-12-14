// Minimal ICU MessageFormat subset: {name}, {n, number}, {n, plural, one {...} other {...}} with # inside plural branches.
export type Vars = Record<string, string | number>;

export function formatMessage(msg: string, vars: Vars, locale: string): string {
  let out = '';
  let i = 0;
  while (i < msg.length) {
    const ch = msg[i];
    if (ch !== '{') { out += ch; i++; continue; }
    const end = matchBrace(msg, i);
    if (end < 0) { out += msg.slice(i); break; }
    out += renderArg(msg.slice(i + 1, end), vars, locale);
    i = end + 1;
  }
  return out;
}

function matchBrace(s: string, start: number): number {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function renderArg(body: string, vars: Vars, locale: string): string {
  const parts = splitTop(body);
  const name = parts[0].trim();
  const value = vars[name];
  if (parts.length === 1) return value === undefined ? `{${name}}` : formatValue(value, locale);
  const type = parts[1].trim();
  if (type === 'number') return typeof value === 'number' ? new Intl.NumberFormat(locale).format(value) : String(value ?? '');
  if (type === 'plural') {
    const n = Number(value ?? 0);
    const branches = parseBranches(parts.slice(2).join(','));
    const exact = branches['=' + n];
    const cat = new Intl.PluralRules(locale).select(n);
    const branch = exact ?? branches[cat] ?? branches.other ?? '';
    const replaced = branch.replace(/#/g, new Intl.NumberFormat(locale).format(n));
    return formatMessage(replaced, vars, locale);
  }
  return formatValue(value ?? '', locale);
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '', count = 0;
  for (const ch of s) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (ch === ',' && depth === 0 && count < 2) { out.push(cur); cur = ''; count++; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseBranches(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    let key = '';
    while (i < s.length && s[i] !== '{' && !/\s/.test(s[i])) key += s[i++];
    while (i < s.length && /\s/.test(s[i])) i++;
    if (s[i] !== '{') break;
    const end = matchBrace(s, i);
    if (end < 0) break;
    out[key] = s.slice(i + 1, end);
    i = end + 1;
  }
  return out;
}

function formatValue(v: string | number, locale: string): string {
  return typeof v === 'number' ? new Intl.NumberFormat(locale).format(v) : v;
}
