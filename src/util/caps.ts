// Start-up capability check (doc section 3). The result sets memory budgets and is shown in Settings › Device.
export interface DeviceCaps {
  webgpu: boolean;
  webgpuAdapter?: string;
  webgl2: boolean;
  maxTexture: number;
  gpu: string;
  memoryGB: number | null;
  cores: number;
  encoders: { codec: string; ok: boolean }[];
  tier: 'low' | 'mid' | 'high';
  secure: boolean;
}

export interface Budget { previewSide: number; maxExportMP: number; gpuCacheMB: number; }

export async function detectCaps(): Promise<DeviceCaps> {
  let webgpu = false, webgpuAdapter: string | undefined;
  try {
    const gpu = (navigator as any).gpu;
    if (gpu) {
      const ad = await gpu.requestAdapter();
      if (ad) { webgpu = true; webgpuAdapter = ad.info?.description || ad.info?.vendor || 'WebGPU'; }
    }
  } catch { /* not available */ }
  let webgl2 = false, maxTexture = 0, gpu = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (gl) {
      webgl2 = true;
      maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* not available */ }
  const memoryGB = (navigator as any).deviceMemory ?? null;
  const cores = navigator.hardwareConcurrency || 1;
  const encoders: { codec: string; ok: boolean }[] = [];
  const VE = (self as any).VideoEncoder;
  for (const [name, codec] of [['H.264', 'avc1.640034'], ['H.265', 'hvc1.1.6.L153.B0'], ['VP9', 'vp09.00.51.08'], ['AV1', 'av01.0.12M.08']] as const) {
    let ok = false;
    try { if (VE) ok = !!(await VE.isConfigSupported({ codec, width: 3840, height: 2160, framerate: 60, bitrate: 40e6, hardwareAcceleration: 'prefer-hardware' })).supported; } catch { ok = false; }
    encoders.push({ codec: name, ok });
  }
  const tier: DeviceCaps['tier'] = memoryGB === null ? 'mid' : memoryGB >= 8 ? 'high' : memoryGB >= 6 ? 'mid' : 'low';
  return { webgpu, webgpuAdapter, webgl2, maxTexture, gpu, memoryGB, cores, encoders, tier, secure: self.isSecureContext };
}

/** Memory budget per tier, from doc section 16. */
export function budgetFor(tier: DeviceCaps['tier']): Budget {
  switch (tier) {
    case 'high': return { previewSide: 2560, maxExportMP: 100, gpuCacheMB: 1024 };
    case 'mid': return { previewSide: 2048, maxExportMP: 50, gpuCacheMB: 512 };
    case 'low': return { previewSide: 1600, maxExportMP: 24, gpuCacheMB: 256 };
  }
}
