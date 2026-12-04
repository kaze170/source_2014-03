// WebGPU device + canvas bootstrap. Central object passed around the engine.

export interface Gpu {
  adapter: GPUAdapter;
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  dpr: number;
}

export async function initWebGPU(canvas: HTMLCanvasElement): Promise<Gpu> {
  if (!("gpu" in navigator)) {
    throw new Error("此瀏覽器不支援 WebGPU。請使用 Chrome / Edge 113+ 或開啟 WebGPU 的瀏覽器。");
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("找不到可用的 GPU 轉接器 (adapter)。");
  const device = await adapter.requestDevice();
  const context = canvas.getContext("webgpu");
  if (!context) throw new Error("無法取得 webgpu canvas context。");
  const format = navigator.gpu.getPreferredCanvasFormat();

  const gpu: Gpu = { adapter, device, context, format, canvas, width: 0, height: 0, dpr: 1 };
  resizeToDisplay(gpu);
  context.configure({ device, format, alphaMode: "opaque" });

  device.lost.then((info) => {
    console.error("WebGPU device lost:", info.message);
  });

  return gpu;
}

export function resizeToDisplay(gpu: Gpu): boolean {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.floor(gpu.canvas.clientWidth * dpr));
  const h = Math.max(1, Math.floor(gpu.canvas.clientHeight * dpr));
  if (gpu.width === w && gpu.height === h && gpu.dpr === dpr) return false;
  gpu.width = w;
  gpu.height = h;
  gpu.dpr = dpr;
  gpu.canvas.width = w;
  gpu.canvas.height = h;
  return true;
}

export function makeDepthTexture(gpu: Gpu): GPUTexture {
  return gpu.device.createTexture({
    size: [gpu.width, gpu.height],
    format: "depth24plus",
    usage: GPUTextureUsage.RENDER_ATTACHMENT,
  });
}
