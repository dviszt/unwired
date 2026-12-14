import { useEffect, useRef } from 'react';

export interface Hist { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array; }

export function Histogram({ data, label }: { data: Hist | null; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const W = 112, H = 52;
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    let peak = 1;
    for (const ch of [data.r, data.g, data.b]) for (let i = 2; i < 254; i++) peak = Math.max(peak, ch[i]);
    ctx.globalCompositeOperation = 'lighter';
    const draw = (ch: Uint32Array, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * W, H - Math.min(1, ch[i] / peak) * (H - 2));
      ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
    };
    draw(data.r, 'rgba(255,90,60,.65)'); draw(data.g, 'rgba(120,220,90,.6)'); draw(data.b, 'rgba(107,77,255,.75)');
  }, [data]);
  return <canvas ref={ref} role="img" aria-label={label} style={{ width: 112, height: 52, borderRadius: 'var(--radius-md)', background: 'rgba(16,17,20,.82)', display: 'block' }} />;
}
