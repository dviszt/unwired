// 24 px grid, 2 px stroke, no fill (brand manual › Ikonok).
import type { SVGProps } from 'react';
const base = (p: SVGProps<SVGSVGElement>) => ({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, ...p });
export const IconBack = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="m15 5-7 7 7 7" /></svg>;
export const IconUndo = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M8 5 4 9l4 4" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>;
export const IconRedo = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="m16 5 4 4-4 4" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>;
export const IconSettings = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" /><circle cx="9" cy="7" r="2" fill="var(--surface-1)" /><circle cx="15" cy="12" r="2" fill="var(--surface-1)" /><circle cx="8" cy="17" r="2" fill="var(--surface-1)" /></svg>;
export const IconSun = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>;
export const IconLayers = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 3 3 8l9 5 9-5-9-5z" /><path d="m3 13 9 5 9-5" /></svg>;
export const IconPlay = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M7 4v16l13-8L7 4z" /></svg>;
export const IconPlus = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>;
export const IconMore = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>;
export const IconCompare = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></svg>;
export const IconClip = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M3 20 20 3" /><rect x="3" y="3" width="18" height="18" rx="2" /></svg>;
export const IconAuto = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="m12 3 1.8 4.7L18 9l-4.2 1.3L12 15l-1.8-4.7L6 9l4.2-1.3z" /><path d="M19 15v4M17 17h4" /></svg>;
export const IconTrash = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
export const IconShare = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" /></svg>;
