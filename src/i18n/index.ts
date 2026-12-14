import { create } from 'zustand';
import en from './en.json';
import hu from './hu.json';
import { formatMessage, type Vars } from './format';

export type Lang = 'hu' | 'en';
export type MessageKey = keyof typeof en;
const catalogs: Record<Lang, Record<string, string>> = { en, hu };
const LANG_KEY = 'unwired.lang';

function detect(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'hu' || saved === 'en') return saved;
  } catch { /* storage may be unavailable */ }
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'en';
  return nav.toLowerCase().startsWith('hu') ? 'hu' : 'en';
}

interface LangState { lang: Lang; setLang: (l: Lang) => void; }
export const useLang = create<LangState>((set) => ({
  lang: detect(),
  setLang: (lang) => {
    try { localStorage.setItem(LANG_KEY, lang); } catch { /* ignore */ }
    document.documentElement.lang = lang;
    set({ lang });
  }
}));

export function translate(lang: Lang, key: MessageKey, vars: Vars = {}): string {
  const msg = catalogs[lang][key] ?? catalogs.en[key] ?? key;
  return formatMessage(msg, vars, lang);
}

/** React hook: returns t() bound to the current language; components re-render on language change. */
export function useT() {
  const lang = useLang((s) => s.lang);
  return Object.assign((key: MessageKey, vars?: Vars) => translate(lang, key, vars), { lang });
}

export function formatBytes(lang: Lang, bytes: number): string {
  const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  if (bytes >= 1024 ** 3) return translate(lang, 'unit.gb', { value: nf.format(bytes / 1024 ** 3) });
  return translate(lang, 'unit.mb', { value: nf.format(bytes / 1024 ** 2) });
}

export function formatDate(lang: Lang, ms: number): string {
  return new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);
}

/** Signed slider value with the locale's decimal separator, e.g. +0,35 / −12. */
export function formatSigned(lang: Lang, v: number, digits = 0): string {
  const nf = new Intl.NumberFormat(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (Math.abs(v) < 0.5 * 10 ** -digits) return nf.format(0);
  return (v > 0 ? '+' : '−') + nf.format(Math.abs(v));
}
