// True 3D WebGPU Renderer for Elsword (DirectX 9 Left-Handed Coordinate System)
// - Static .Y/.X World & SkyDome Renderer (UV scrolling, alpha-cutout, alpha-blend, additive glow, distance fog)
// - GPU 4-Bone Skinned Anime Cel-Shader + Inverted-Hull Cartoon Outline Pass (authentic KOG X2.fx look)
// - Dynamic 3D VFX Batcher (3D weapon slash ribbons, Flame Geyser pillars, shockwave rings, ground shadows, sparks)

import { Gpu, makeDepthTexture } from "./gpu/device.ts";
import { AssetManager, GpuTexEntry } from "./assets.ts";
import { MeshSubset, ParsedMeshPart } from "../formats/xfile.ts";
import { Mat4, Vec3, add3, cross3, norm3, scale3, sub3 } from "../core/math.ts";

export interface GpuStaticPart {
  vbuf: GPUBuffer;
  ibuf: GPUBuffer;
  subsets: { subset: MeshSubset; tex: GpuTexEntry }[];
}

export interface GpuSkinnedPart {
  part: ParsedMeshPart;
  vbuf: GPUBuffer;
  ibuf: GPUBuffer;
  subsets: { subset: MeshSubset; tex: GpuTexEntry }[];
}

export interface StaticDrawCmd {
  gpuPart: GpuStaticPart;
  model: Mat4;
  tint: [number, number, number, number];
  uvScroll: [number, number];
  isSky: boolean;
  additive: boolean;
  alphaBlend: boolean;
  unlit: boolean;
}

export interface SkinnedDrawCmd {
  gpuPart: GpuSkinnedPart;
  model: Mat4;
  bonePalette: Float32Array; // up to 80 * 16 floats
  rimColor: [number, number, number, number]; // rgb = rim/flash color, w = hit-flash intensity
  outlineWidth: number;
  brightness: number;
}

// VFX modes in shader:
// 0 = soft slash ribbon, 1 = radial glow/orb, 2 = ground shadow blob, 3 = shockwave ring, 4 = volcanic flame pillar
const VFX_FLOATS_PER_VERT = 10; // px,py,pz, u,v, r,g,b,a, mode

const WGSL_SHADERS = /* wgsl */ `
struct SceneUni {
  viewProj : mat4x4<f32>,
  camPos   : vec4<f32>,
  lightDir : vec4<f32>,
  fogColor : vec4<f32>, // xyz = color, w = densityToggle
  fogRange : vec4<f32>, // x = near, y = far, z = time, w = pad
};

@group(0) @binding(0) var<uniform> scene : SceneUni;

// -------- Static World Pipeline --------

struct StaticUni {
  model  : mat4x4<f32>,
  tint   : vec4<f32>,
  params : vec4<f32>, // x=uvScrollX, y=uvScrollY, z=unlitFactor, w=alphaCutoff
};

@group(1) @binding(0) var<uniform> obj : StaticUni;
@group(2) @binding(0) var texSampler : sampler;
@group(2) @binding(1) var baseTex : texture_2d<f32>;

struct WorldVsIn {
  @location(0) pos    : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) uv     : vec2<f32>,
  @location(3) color  : vec4<f32>,
};

struct WorldVsOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) normal   : vec3<f32>,
  @location(2) uv       : vec2<f32>,
  @location(3) color    : vec4<f32>,
};

@vertex
fn vs_world(in : WorldVsIn) -> WorldVsOut {
  var out : WorldVsOut;
  let wp = obj.model * vec4<f32>(in.pos, 1.0);
  out.clipPos = scene.viewProj * wp;
  out.worldPos = wp.xyz;
  let wn = (obj.model * vec4<f32>(in.normal, 0.0)).xyz;
  let nl = max(length(wn), 0.0001);
  out.normal = wn / nl;
  out.uv = in.uv + obj.params.xy * scene.fogRange.z;
  out.color = in.color * obj.tint;
  return out;
}

@fragment
fn fs_world(in : WorldVsOut) -> @location(0) vec4<f32> {
  let texel = textureSample(baseTex, texSampler, in.uv);
  let alpha = texel.a * in.color.a;
  if (alpha < obj.params.w) {
    discard;
  }
  let n = normalize(in.normal);
  let ndl = dot(n, scene.lightDir.xyz) * 0.5 + 0.5;
  // Bright sunlit storybook palette matching Elsword Ruben
  let hemi = mix(vec3<f32>(0.76, 0.80, 0.90), vec3<f32>(1.12, 1.09, 1.02), smoothstep(0.2, 0.85, ndl));
  let litFactor = mix(hemi, vec3<f32>(1.0, 1.0, 1.0), obj.params.z);
  var rgb = texel.rgb * in.color.rgb * litFactor;

  if (scene.fogColor.w > 0.5) {
    let dist = distance(in.worldPos, scene.camPos.xyz);
    let fogT = clamp((dist - scene.fogRange.x) / max(1.0, scene.fogRange.y - scene.fogRange.x), 0.0, 0.82);
    rgb = mix(rgb, scene.fogColor.rgb, fogT * (1.0 - obj.params.z * 0.85));
  }
  return vec4<f32>(rgb, alpha);
}

// -------- Skinned Anime Cel-Shader & Inverted-Hull Outline --------

struct SkinUni {
  model    : mat4x4<f32>,
  rimColor : vec4<f32>, // rgb = rim/flash color, w = flashBlend
  params   : vec4<f32>, // x = outlineWidth, y = brightness, z = alphaCutoff, w = pad
  bones    : array<mat4x4<f32>, 80>,
};

@group(1) @binding(0) var<uniform> skin : SkinUni;

struct SkinVsIn {
  @location(0) pos     : vec3<f32>,
  @location(1) normal  : vec3<f32>,
  @location(2) uv      : vec2<f32>,
  @location(3) joints  : vec4<u32>,
  @location(4) weights : vec4<f32>,
};

struct SkinVsOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) normal   : vec3<f32>,
  @location(2) uv       : vec2<f32>,
};

fn skinPointAndNormal(in : SkinVsIn) -> mat2x3<f32> {
  let p = vec4<f32>(in.pos, 1.0);
  let n = vec4<f32>(in.normal, 0.0);
  let b0 = skin.bones[min(in.joints.x, 79u)];
  let b1 = skin.bones[min(in.joints.y, 79u)];
  let b2 = skin.bones[min(in.joints.z, 79u)];
  let b3 = skin.bones[min(in.joints.w, 79u)];

  let sp = (b0 * p) * in.weights.x + (b1 * p) * in.weights.y + (b2 * p) * in.weights.z + (b3 * p) * in.weights.w;
  let sn = (b0 * n) * in.weights.x + (b1 * n) * in.weights.y + (b2 * n) * in.weights.z + (b3 * n) * in.weights.w;
  return mat2x3<f32>(sp.xyz, sn.xyz);
}

@vertex
fn vs_skin_cel(in : SkinVsIn) -> SkinVsOut {
  var out : SkinVsOut;
  let sn = skinPointAndNormal(in);
  let wp = skin.model * vec4<f32>(sn[0], 1.0);
  let wn = (skin.model * vec4<f32>(sn[1], 0.0)).xyz;
  out.clipPos = scene.viewProj * wp;
  out.worldPos = wp.xyz;
  out.normal = wn / max(length(wn), 0.0001);
  out.uv = in.uv;
  return out;
}

@fragment
fn fs_skin_cel(in : SkinVsOut) -> @location(0) vec4<f32> {
  let texel = textureSample(baseTex, texSampler, in.uv);
  if (texel.a < skin.params.z) {
    discard;
  }
  let n = normalize(in.normal);
  let v = normalize(scene.camPos.xyz - in.worldPos);
  let ndl = dot(n, scene.lightDir.xyz);

  // Authentic Elsword X2.fx 2-band sharp anime cel ramp!
  let toonStep = smoothstep(-0.10, 0.05, ndl);
  let shadowTone = vec3<f32>(0.72, 0.73, 0.84);
  let lightTone  = vec3<f32>(1.10, 1.08, 1.04);
  let celShade = mix(shadowTone, lightTone, toonStep) * skin.params.y;

  // Anime Fresnel rim light
  let fresnel = pow(1.0 - clamp( abs(dot(n, v)), 0.0, 1.0 ), 3.0);
  var rgb = texel.rgb * celShade + skin.rimColor.rgb * (fresnel * 0.55);
  // Damage / Super-Armor flash blend
  rgb = mix(rgb, skin.rimColor.rgb, skin.rimColor.w);
  return vec4<f32>(rgb, texel.a);
}

@vertex
fn vs_skin_outline(in : SkinVsIn) -> SkinVsOut {
  var out : SkinVsOut;
  let sn = skinPointAndNormal(in);
  let nrm = sn[1] / max(length(sn[1]), 0.0001);
  let extruded = sn[0] + nrm * skin.params.x;
  let wp = skin.model * vec4<f32>(extruded, 1.0);
  out.clipPos = scene.viewProj * wp;
  out.worldPos = wp.xyz;
  out.normal = nrm;
  out.uv = in.uv;
  return out;
}

@fragment
fn fs_skin_outline(in : SkinVsOut) -> @location(0) vec4<f32> {
  let texel = textureSample(baseTex, texSampler, in.uv);
  if (texel.a < 0.45) {
    discard;
  }
  return vec4<f32>(0.07, 0.06, 0.11, 1.0);
}

// -------- Dynamic 3D VFX Pipeline (Ribbons, Geysers, Rings, Shadows, Sparks) --------

struct VfxVsIn {
  @location(0) pos   : vec3<f32>,
  @location(1) uv    : vec2<f32>,
  @location(2) color : vec4<f32>,
  @location(3) mode  : f32,
};

struct VfxVsOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) uv    : vec2<f32>,
  @location(1) color : vec4<f32>,
  @location(2) mode  : f32,
};

@vertex
fn vs_vfx(in : VfxVsIn) -> VfxVsOut {
  var out : VfxVsOut;
  out.clipPos = scene.viewProj * vec4<f32>(in.pos, 1.0);
  out.uv = in.uv;
  out.color = in.color;
  out.mode = in.mode;
  return out;
}

@fragment
fn fs_vfx(in : VfxVsOut) -> @location(0) vec4<f32> {
  let m = i32(round(in.mode));
  let centered = in.uv * 2.0 - vec2<f32>(1.0, 1.0);
  let r = length(centered);

  if (m == 0) {
    // Sword slash arc ribbon: glowing razor edge at v->1, soft inner fade at v->0
    let edge = pow(clamp(in.uv.y, 0.0, 1.0), 1.6);
    let core = smoothstep(0.72, 0.98, in.uv.y);
    let tipFade = sin(clamp(in.uv.x, 0.0, 1.0) * 3.14159265);
    let a = in.color.a * edge * (0.35 + 0.65 * tipFade);
    let col = mix(in.color.rgb, vec3<f32>(1.0, 0.98, 0.92), core * 0.75);
    return vec4<f32>(col * a, a);
  } else if (m == 1) {
    // Soft radial energy orb / spark
    if (r > 1.0) { discard; }
    let glow = pow(1.0 - r, 2.0);
    let hot = smoothstep(0.55, 0.0, r);
    let col = mix(in.color.rgb, vec3<f32>(1.0, 1.0, 1.0), hot * 0.65);
    let a = in.color.a * glow;
    return vec4<f32>(col * a, a);
  } else if (m == 2) {
    // Ground contact shadow blob (alpha blended)
    if (r > 1.0) { discard; }
    let soft = smoothstep(1.0, 0.15, r);
    return vec4<f32>(in.color.rgb, in.color.a * soft);
  } else if (m == 3) {
    // Expanding shockwave ring
    if (r > 1.0) { discard; }
    let ring = exp(-pow((r - 0.78) * 7.5, 2.0));
    let a = in.color.a * ring;
    let col = mix(in.color.rgb, vec3<f32>(1.0, 0.97, 0.88), ring * 0.5);
    return vec4<f32>(col * a, a);
  } else {
    // Volcanic Flame Geyser / Energy Pillar (turbulent vertical column!)
    let horiz = 1.0 - abs(centered.x);
    if (horiz <= 0.0) { discard; }
    let t = scene.fogRange.z * 14.0;
    let wave = sin(in.uv.y * 18.0 - t) * 0.12 + cos(in.uv.y * 31.0 - t * 1.7 + centered.x * 4.0) * 0.08;
    let body = pow(clamp(horiz + wave, 0.0, 1.0), 1.5) * smoothstep(0.0, 0.15, in.uv.y) * smoothstep(1.0, 0.2, in.uv.y);
    let core = smoothstep(0.45, 0.95, horiz) * smoothstep(0.9, 0.1, in.uv.y);
    let col = mix(in.color.rgb, vec3<f32>(1.0, 0.96, 0.78), core * 0.8);
    let a = clamp(in.color.a * body * 1.35, 0.0, 1.0);
    return vec4<f32>(col * a, a);
  }
}
`;

const STATIC_SLOT_BYTES = 256;
const MAX_STATIC_DRAWS = 512;

const SKIN_STRUCT_BYTES = 5216;
const SKIN_SLOT_BYTES = 5376; // 21 * 256
const MAX_SKIN_DRAWS = 160;

const MAX_VFX_VERTS = 18000;

export class Renderer3D {
  readonly gpu: Gpu;
  readonly assets: AssetManager;
  private depthTex: GPUTexture;
  private depthView: GPUTextureView;
  private depthW = 0;
  private depthH = 0;

  private sceneBuf: GPUBuffer;
  private sceneBG: GPUBindGroup;

  private staticUniBuf: GPUBuffer;
  private staticUniBGL: GPUBindGroupLayout;
  private staticUniBG: GPUBindGroup;

  private skinUniBuf: GPUBuffer;
  private skinUniBGL: GPUBindGroupLayout;
  private skinUniBG: GPUBindGroup;

  private texBGL: GPUBindGroupLayout;
  private texBGCache = new Map<GPUTextureView, GPUBindGroup>();

  private pipeSky: GPURenderPipeline;
  private pipeWorldOpaque: GPURenderPipeline;
  private pipeWorldAlpha: GPURenderPipeline;
  private pipeWorldAdd: GPURenderPipeline;
  private pipeSkinOutline: GPURenderPipeline;
  private pipeSkinCel: GPURenderPipeline;
  private pipeVfxAlpha: GPURenderPipeline;
  private pipeVfxAdd: GPURenderPipeline;

  private vfxAlphaData = new Float32Array(MAX_VFX_VERTS * VFX_FLOATS_PER_VERT);
  private vfxAlphaCount = 0;
  private vfxAddData = new Float32Array(MAX_VFX_VERTS * VFX_FLOATS_PER_VERT);
  private vfxAddCount = 0;
  private vfxAlphaBuf: GPUBuffer;
  private vfxAddBuf: GPUBuffer;

  private staticPartCache = new WeakMap<ParsedMeshPart, GpuStaticPart>();
  private skinnedPartCache = new WeakMap<ParsedMeshPart, GpuSkinnedPart>();

  private staticDraws: StaticDrawCmd[] = [];
  private skinnedDraws: SkinnedDrawCmd[] = [];

  private tmpSceneData = new Float32Array(32);
  private tmpStaticBlock = new Uint8Array(MAX_STATIC_DRAWS * STATIC_SLOT_BYTES);
  private tmpSkinBlock = new Uint8Array(MAX_SKIN_DRAWS * SKIN_SLOT_BYTES);

  constructor(gpu: Gpu, assets: AssetManager) {
    this.gpu = gpu;
    this.assets = assets;
    this.depthTex = makeDepthTexture(gpu);
    this.depthView = this.depthTex.createView();
    this.depthW = gpu.width;
    this.depthH = gpu.height;

    const dev = gpu.device;
    const mod = dev.createShaderModule({ label: "elsword-3d-wgsl", code: WGSL_SHADERS });

    const sceneBGL = dev.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } }],
    });
    this.sceneBuf = dev.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sceneBG = dev.createBindGroup({ layout: sceneBGL, entries: [{ binding: 0, resource: { buffer: this.sceneBuf } }] });

    this.staticUniBGL = dev.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 96 },
      }],
    });
    this.staticUniBuf = dev.createBuffer({
      size: MAX_STATIC_DRAWS * STATIC_SLOT_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.staticUniBG = dev.createBindGroup({
      layout: this.staticUniBGL,
      entries: [{ binding: 0, resource: { buffer: this.staticUniBuf, size: 96 } }],
    });

    this.skinUniBGL = dev.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: SKIN_STRUCT_BYTES },
      }],
    });
    this.skinUniBuf = dev.createBuffer({
      size: MAX_SKIN_DRAWS * SKIN_SLOT_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.skinUniBG = dev.createBindGroup({
      layout: this.skinUniBGL,
      entries: [{ binding: 0, resource: { buffer: this.skinUniBuf, size: SKIN_STRUCT_BYTES } }],
    });

    this.texBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      ],
    });

    const worldLayout = dev.createPipelineLayout({ bindGroupLayouts: [sceneBGL, this.staticUniBGL, this.texBGL] });
    const skinLayout = dev.createPipelineLayout({ bindGroupLayouts: [sceneBGL, this.skinUniBGL, this.texBGL] });
    const vfxLayout = dev.createPipelineLayout({ bindGroupLayouts: [sceneBGL] });

    const worldVertexBuffers: GPUVertexBufferLayout[] = [{
      arrayStride: 48,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x2" },
        { shaderLocation: 3, offset: 32, format: "float32x4" },
      ],
    }];

    const alphaBlend: GPUBlendState = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };
    const additiveBlend: GPUBlendState = {
      color: { srcFactor: "one", dstFactor: "one", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
    };

    this.pipeSky = dev.createRenderPipeline({
      layout: worldLayout,
      vertex: { module: mod, entryPoint: "vs_world", buffers: worldVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_world", targets: [{ format: gpu.format, blend: alphaBlend }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less-equal" },
    });

    this.pipeWorldOpaque = dev.createRenderPipeline({
      layout: worldLayout,
      vertex: { module: mod, entryPoint: "vs_world", buffers: worldVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_world", targets: [{ format: gpu.format }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less-equal" },
    });

    this.pipeWorldAlpha = dev.createRenderPipeline({
      layout: worldLayout,
      vertex: { module: mod, entryPoint: "vs_world", buffers: worldVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_world", targets: [{ format: gpu.format, blend: alphaBlend }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less-equal" },
    });

    this.pipeWorldAdd = dev.createRenderPipeline({
      layout: worldLayout,
      vertex: { module: mod, entryPoint: "vs_world", buffers: worldVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_world", targets: [{ format: gpu.format, blend: additiveBlend }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less-equal" },
    });

    const skinVertexBuffers: GPUVertexBufferLayout[] = [{
      arrayStride: 56,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x2" },
        { shaderLocation: 3, offset: 32, format: "uint16x4" },
        { shaderLocation: 4, offset: 40, format: "float32x4" },
      ],
    }];

    this.pipeSkinOutline = dev.createRenderPipeline({
      layout: skinLayout,
      vertex: { module: mod, entryPoint: "vs_skin_outline", buffers: skinVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_skin_outline", targets: [{ format: gpu.format }] },
      // DirectX 9 clockwise front-faces: culling front faces leaves extruded backfaces as clean cartoon outlines!
      primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "front" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less-equal" },
    });

    this.pipeSkinCel = dev.createRenderPipeline({
      layout: skinLayout,
      vertex: { module: mod, entryPoint: "vs_skin_cel", buffers: skinVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_skin_cel", targets: [{ format: gpu.format }] },
      primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less-equal" },
    });

    const vfxVertexBuffers: GPUVertexBufferLayout[] = [{
      arrayStride: 40,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x2" },
        { shaderLocation: 2, offset: 20, format: "float32x4" },
        { shaderLocation: 3, offset: 36, format: "float32" },
      ],
    }];

    this.pipeVfxAlpha = dev.createRenderPipeline({
      layout: vfxLayout,
      vertex: { module: mod, entryPoint: "vs_vfx", buffers: vfxVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_vfx", targets: [{ format: gpu.format, blend: alphaBlend }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less-equal" },
    });

    this.pipeVfxAdd = dev.createRenderPipeline({
      layout: vfxLayout,
      vertex: { module: mod, entryPoint: "vs_vfx", buffers: vfxVertexBuffers },
      fragment: { module: mod, entryPoint: "fs_vfx", targets: [{ format: gpu.format, blend: additiveBlend }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less-equal" },
    });

    this.vfxAlphaBuf = dev.createBuffer({
      size: this.vfxAlphaData.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.vfxAddBuf = dev.createBuffer({
      size: this.vfxAddData.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
  }

  private getTexBG(tex: GpuTexEntry): GPUBindGroup {
    let bg = this.texBGCache.get(tex.view);
    if (!bg) {
      bg = this.gpu.device.createBindGroup({
        layout: this.texBGL,
        entries: [
          { binding: 0, resource: this.assets.samplerRepeat },
          { binding: 1, resource: tex.view },
        ],
      });
      this.texBGCache.set(tex.view, bg);
    }
    return bg;
  }

  getStaticGpuPart(part: ParsedMeshPart): GpuStaticPart {
    const cached = this.staticPartCache.get(part);
    if (cached) return cached;

    const n = part.numVertices;
    const vdata = new Float32Array(n * 12);
    for (let i = 0; i < n; i++) {
      const b = i * 12;
      vdata[b + 0] = part.positions[i * 3 + 0];
      vdata[b + 1] = part.positions[i * 3 + 1];
      vdata[b + 2] = part.positions[i * 3 + 2];
      vdata[b + 3] = part.normals[i * 3 + 0];
      vdata[b + 4] = part.normals[i * 3 + 1];
      vdata[b + 5] = part.normals[i * 3 + 2];
      vdata[b + 6] = part.uvs[i * 2 + 0];
      vdata[b + 7] = part.uvs[i * 2 + 1];
      vdata[b + 8] = part.colors[i * 4 + 0];
      vdata[b + 9] = part.colors[i * 4 + 1];
      vdata[b + 10] = part.colors[i * 4 + 2];
      vdata[b + 11] = part.colors[i * 4 + 3];
    }
    const vbuf = this.gpu.device.createBuffer({
      size: Math.max(48, vdata.byteLength),
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.gpu.device.queue.writeBuffer(vbuf, 0, vdata as Float32Array<ArrayBuffer>);

    const ibuf = this.gpu.device.createBuffer({
      size: Math.max(16, part.indices.byteLength),
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    this.gpu.device.queue.writeBuffer(ibuf, 0, part.indices as Uint32Array<ArrayBuffer>);

    const gpuPart: GpuStaticPart = {
      vbuf,
      ibuf,
      subsets: part.subsets.map((s) => ({ subset: s, tex: this.assets.getTexture(s.textureName) })),
    };
    this.staticPartCache.set(part, gpuPart);
    return gpuPart;
  }

  getSkinnedGpuPart(part: ParsedMeshPart): GpuSkinnedPart {
    const cached = this.skinnedPartCache.get(part);
    if (cached) return cached;

    const n = part.numVertices;
    const raw = new ArrayBuffer(n * 56);
    const dv = new DataView(raw);
    for (let i = 0; i < n; i++) {
      const base = i * 56;
      dv.setFloat32(base + 0, part.positions[i * 3 + 0], true);
      dv.setFloat32(base + 4, part.positions[i * 3 + 1], true);
      dv.setFloat32(base + 8, part.positions[i * 3 + 2], true);
      dv.setFloat32(base + 12, part.normals[i * 3 + 0], true);
      dv.setFloat32(base + 16, part.normals[i * 3 + 1], true);
      dv.setFloat32(base + 20, part.normals[i * 3 + 2], true);
      dv.setFloat32(base + 24, part.uvs[i * 2 + 0], true);
      dv.setFloat32(base + 28, part.uvs[i * 2 + 1], true);
      dv.setUint16(base + 32, part.joints ? part.joints[i * 4 + 0] : 0, true);
      dv.setUint16(base + 34, part.joints ? part.joints[i * 4 + 1] : 0, true);
      dv.setUint16(base + 36, part.joints ? part.joints[i * 4 + 2] : 0, true);
      dv.setUint16(base + 38, part.joints ? part.joints[i * 4 + 3] : 0, true);
      dv.setFloat32(base + 40, part.weights ? part.weights[i * 4 + 0] : 1, true);
      dv.setFloat32(base + 44, part.weights ? part.weights[i * 4 + 1] : 0, true);
      dv.setFloat32(base + 48, part.weights ? part.weights[i * 4 + 2] : 0, true);
      dv.setFloat32(base + 52, part.weights ? part.weights[i * 4 + 3] : 0, true);
    }

    const vbuf = this.gpu.device.createBuffer({
      size: Math.max(56, raw.byteLength),
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.gpu.device.queue.writeBuffer(vbuf, 0, raw);

    const ibuf = this.gpu.device.createBuffer({
      size: Math.max(16, part.indices.byteLength),
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    this.gpu.device.queue.writeBuffer(ibuf, 0, part.indices as Uint32Array<ArrayBuffer>);

    const gpuPart: GpuSkinnedPart = {
      part,
      vbuf,
      ibuf,
      subsets: part.subsets.map((s) => ({ subset: s, tex: this.assets.getTexture(s.textureName) })),
    };
    this.skinnedPartCache.set(part, gpuPart);
    return gpuPart;
  }

  beginFrame() {
    this.staticDraws.length = 0;
    this.skinnedDraws.length = 0;
    this.vfxAlphaCount = 0;
    this.vfxAddCount = 0;
    if (this.depthW !== this.gpu.width || this.depthH !== this.gpu.height) {
      this.depthTex.destroy();
      this.depthTex = makeDepthTexture(this.gpu);
      this.depthView = this.depthTex.createView();
      this.depthW = this.gpu.width;
      this.depthH = this.gpu.height;
    }
  }

  submitStatic(cmd: StaticDrawCmd) {
    if (this.staticDraws.length < MAX_STATIC_DRAWS) {
      this.staticDraws.push(cmd);
    }
  }

  submitSkinned(cmd: SkinnedDrawCmd) {
    if (this.skinnedDraws.length < MAX_SKIN_DRAWS) {
      this.skinnedDraws.push(cmd);
    }
  }

  // ---- Dynamic 3D VFX Helpers ----

  private pushVfxTri(
    additive: boolean,
    p0: Vec3, uv0: [number, number],
    p1: Vec3, uv1: [number, number],
    p2: Vec3, uv2: [number, number],
    col: [number, number, number, number],
    mode: number,
  ) {
    const arr = additive ? this.vfxAddData : this.vfxAlphaData;
    let c = additive ? this.vfxAddCount : this.vfxAlphaCount;
    if (c + 3 > MAX_VFX_VERTS) return;
    const writeV = (p: Vec3, uv: [number, number]) => {
      const o = c * VFX_FLOATS_PER_VERT;
      arr[o + 0] = p.x; arr[o + 1] = p.y; arr[o + 2] = p.z;
      arr[o + 3] = uv[0]; arr[o + 4] = uv[1];
      arr[o + 5] = col[0]; arr[o + 6] = col[1]; arr[o + 7] = col[2]; arr[o + 8] = col[3];
      arr[o + 9] = mode;
      c++;
    };
    writeV(p0, uv0);
    writeV(p1, uv1);
    writeV(p2, uv2);
    if (additive) this.vfxAddCount = c;
    else this.vfxAlphaCount = c;
  }

  pushVfxQuad(
    additive: boolean,
    p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3,
    col: [number, number, number, number],
    mode: number,
  ) {
    this.pushVfxTri(additive, p0, [0, 0], p1, [1, 0], p2, [1, 1], col, mode);
    this.pushVfxTri(additive, p0, [0, 0], p2, [1, 1], p3, [0, 1], col, mode);
  }

  addGroundShadow(center: Vec3, radius: number, alpha = 0.42) {
    const y = center.y + 1.5;
    const r = radius;
    this.pushVfxQuad(
      false,
      { x: center.x - r, y, z: center.z - r },
      { x: center.x + r, y, z: center.z - r },
      { x: center.x + r, y, z: center.z + r },
      { x: center.x - r, y, z: center.z + r },
      [0.02, 0.03, 0.07, alpha],
      2,
    );
  }

  addGroundRing(center: Vec3, radius: number, col: [number, number, number, number]) {
    const y = center.y + 3.0;
    const r = radius;
    this.pushVfxQuad(
      true,
      { x: center.x - r, y, z: center.z - r },
      { x: center.x + r, y, z: center.z - r },
      { x: center.x + r, y, z: center.z + r },
      { x: center.x - r, y, z: center.z + r },
      col,
      3,
    );
  }

  addBillboard(center: Vec3, camPos: Vec3, width: number, height: number, col: [number, number, number, number], mode = 1) {
    const toCam = norm3(sub3(camPos, center));
    const right = scale3(norm3(cross3({ x: 0, y: 1, z: 0 }, toCam)), width * 0.5);
    const up = { x: 0, y: height * 0.5, z: 0 };
    const p0 = add3(sub3(center, right), scale3(up, -1));
    const p1 = add3(add3(center, right), scale3(up, -1));
    const p2 = add3(add3(center, right), up);
    const p3 = add3(sub3(center, right), up);
    this.pushVfxQuad(true, p0, p1, p2, p3, col, mode);
  }

  // 3D Volumetric Flame Geyser / Energy Pillar (crossed quads so visible from all camera angles!)
  addPillar(baseCenter: Vec3, radius: number, height: number, col: [number, number, number, number]) {
    const b = baseCenter;
    const r = radius;
    const h = height;
    // Quad 1 along X
    this.pushVfxQuad(
      true,
      { x: b.x - r, y: b.y, z: b.z },
      { x: b.x + r, y: b.y, z: b.z },
      { x: b.x + r * 0.85, y: b.y + h, z: b.z },
      { x: b.x - r * 0.85, y: b.y + h, z: b.z },
      col,
      4,
    );
    // Quad 2 along Z
    this.pushVfxQuad(
      true,
      { x: b.x, y: b.y, z: b.z - r },
      { x: b.x, y: b.y, z: b.z + r },
      { x: b.x, y: b.y + h, z: b.z + r * 0.85 },
      { x: b.x, y: b.y + h, z: b.z - r * 0.85 },
      col,
      4,
    );
  }

  // 3D Curved Weapon Slash Ribbon from sampled blade base & tip samples!
  addSlashRibbon(
    samples: { base: Vec3; tip: Vec3; age: number; maxAge: number }[],
    col: [number, number, number, number],
  ) {
    if (samples.length < 2) return;
    for (let i = 0; i + 1 < samples.length; i++) {
      const s0 = samples[i];
      const s1 = samples[i + 1];
      const u0 = i / (samples.length - 1);
      const u1 = (i + 1) / (samples.length - 1);
      const fade = Math.max(0, 1 - s0.age / s0.maxAge);
      const c: [number, number, number, number] = [col[0], col[1], col[2], col[3] * fade];
      this.pushVfxTri(true, s0.base, [u0, 0], s1.base, [u1, 0], s1.tip, [u1, 1], c, 0);
      this.pushVfxTri(true, s0.base, [u0, 0], s1.tip, [u1, 1], s0.tip, [u0, 1], c, 0);
    }
  }

  // ---- Main Render Pass Execution ----

  render(params: {
    viewProj: Mat4;
    camPos: Vec3;
    clearColor: [number, number, number, number];
    fogColor: [number, number, number];
    fogEnabled: boolean;
    fogNear: number;
    fogFar: number;
    timeSec: number;
  }) {
    const dev = this.gpu.device;

    // 1. Upload Scene Uniforms
    const sd = this.tmpSceneData;
    sd.set(params.viewProj, 0);
    sd[16] = params.camPos.x; sd[17] = params.camPos.y; sd[18] = params.camPos.z; sd[19] = 1;
    const ld = norm3({ x: -0.35, y: 0.82, z: -0.45 });
    sd[20] = ld.x; sd[21] = ld.y; sd[22] = ld.z; sd[23] = 0;
    sd[24] = params.fogColor[0]; sd[25] = params.fogColor[1]; sd[26] = params.fogColor[2];
    sd[27] = params.fogEnabled ? 1 : 0;
    sd[28] = params.fogNear; sd[29] = params.fogFar; sd[30] = params.timeSec; sd[31] = 0;
    dev.queue.writeBuffer(this.sceneBuf, 0, sd as Float32Array<ArrayBuffer>);

    // 2. Upload Static World Uniform Ring Block
    const numStatic = this.staticDraws.length;
    if (numStatic > 0) {
      for (let i = 0; i < numStatic; i++) {
        const d = this.staticDraws[i];
        const fview = new Float32Array(this.tmpStaticBlock.buffer, i * STATIC_SLOT_BYTES, 24);
        fview.set(d.model, 0);
        fview[16] = d.tint[0]; fview[17] = d.tint[1]; fview[18] = d.tint[2]; fview[19] = d.tint[3];
        fview[20] = d.uvScroll[0];
        fview[21] = d.uvScroll[1];
        fview[22] = d.unlit || d.isSky || d.additive ? 1.0 : 0.0;
        fview[23] = d.alphaBlend || d.additive ? 0.01 : 0.35;
      }
      dev.queue.writeBuffer(this.staticUniBuf, 0, this.tmpStaticBlock, 0, numStatic * STATIC_SLOT_BYTES);
    }

    // 3. Upload Skinned Character/Monster Uniform Ring Block
    const numSkin = this.skinnedDraws.length;
    if (numSkin > 0) {
      for (let i = 0; i < numSkin; i++) {
        const d = this.skinnedDraws[i];
        const fview = new Float32Array(this.tmpSkinBlock.buffer, i * SKIN_SLOT_BYTES, SKIN_STRUCT_BYTES / 4);
        fview.set(d.model, 0);
        fview[16] = d.rimColor[0]; fview[17] = d.rimColor[1]; fview[18] = d.rimColor[2]; fview[19] = d.rimColor[3];
        fview[20] = d.outlineWidth;
        fview[21] = d.brightness;
        fview[22] = 0.35;
        fview[23] = 0;
        const maxFloats = Math.min(80 * 16, d.bonePalette.length);
        fview.set(d.bonePalette.subarray(0, maxFloats), 24);
      }
      dev.queue.writeBuffer(this.skinUniBuf, 0, this.tmpSkinBlock, 0, numSkin * SKIN_SLOT_BYTES);
    }

    // 4. Upload Dynamic 3D VFX Buffers
    if (this.vfxAlphaCount > 0) {
      dev.queue.writeBuffer(
        this.vfxAlphaBuf,
        0,
        this.vfxAlphaData as Float32Array<ArrayBuffer>,
        0,
        this.vfxAlphaCount * VFX_FLOATS_PER_VERT,
      );
    }
    if (this.vfxAddCount > 0) {
      dev.queue.writeBuffer(
        this.vfxAddBuf,
        0,
        this.vfxAddData as Float32Array<ArrayBuffer>,
        0,
        this.vfxAddCount * VFX_FLOATS_PER_VERT,
      );
    }

    // 5. Record Render Pass!
    const enc = dev.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{
        view: this.gpu.context.getCurrentTexture().createView(),
        clearValue: {
          r: params.clearColor[0],
          g: params.clearColor[1],
          b: params.clearColor[2],
          a: params.clearColor[3],
        },
        loadOp: "clear",
        storeOp: "store",
      }],
      depthStencilAttachment: {
        view: this.depthView,
        depthClearValue: 1.0,
        depthLoadOp: "clear",
        depthStoreOp: "store",
      },
    });

    pass.setBindGroup(0, this.sceneBG);

    // 5a. SkyDomes first (no depth write)
    pass.setPipeline(this.pipeSky);
    for (let i = 0; i < numStatic; i++) {
      const d = this.staticDraws[i];
      if (!d.isSky) continue;
      pass.setBindGroup(1, this.staticUniBG, [i * STATIC_SLOT_BYTES]);
      pass.setVertexBuffer(0, d.gpuPart.vbuf);
      pass.setIndexBuffer(d.gpuPart.ibuf, "uint32");
      for (const s of d.gpuPart.subsets) {
        pass.setBindGroup(2, this.getTexBG(s.tex));
        pass.drawIndexed(s.subset.indexCount, 1, s.subset.indexStart, 0, 0);
      }
    }

    // 5b. Opaque & Alpha-Cutout Static World Meshes
    pass.setPipeline(this.pipeWorldOpaque);
    for (let i = 0; i < numStatic; i++) {
      const d = this.staticDraws[i];
      if (d.isSky || d.alphaBlend || d.additive) continue;
      pass.setBindGroup(1, this.staticUniBG, [i * STATIC_SLOT_BYTES]);
      pass.setVertexBuffer(0, d.gpuPart.vbuf);
      pass.setIndexBuffer(d.gpuPart.ibuf, "uint32");
      for (const s of d.gpuPart.subsets) {
        pass.setBindGroup(2, this.getTexBG(s.tex));
        pass.drawIndexed(s.subset.indexCount, 1, s.subset.indexStart, 0, 0);
      }
    }

    // 5c. Ground Shadows & Alpha-Blended VFX
    if (this.vfxAlphaCount > 0) {
      pass.setPipeline(this.pipeVfxAlpha);
      pass.setVertexBuffer(0, this.vfxAlphaBuf);
      pass.draw(this.vfxAlphaCount, 1, 0, 0);
    }

    // 5d. Skinned Characters, NPCs & Monsters: Inverted-Hull Outline + Anime Cel-Shader!
    if (numSkin > 0) {
      pass.setPipeline(this.pipeSkinOutline);
      for (let i = 0; i < numSkin; i++) {
        const d = this.skinnedDraws[i];
        if (d.outlineWidth <= 0) continue;
        pass.setBindGroup(1, this.skinUniBG, [i * SKIN_SLOT_BYTES]);
        pass.setVertexBuffer(0, d.gpuPart.vbuf);
        pass.setIndexBuffer(d.gpuPart.ibuf, "uint32");
        for (const s of d.gpuPart.subsets) {
          pass.setBindGroup(2, this.getTexBG(s.tex));
          pass.drawIndexed(s.subset.indexCount, 1, s.subset.indexStart, 0, 0);
        }
      }

      pass.setPipeline(this.pipeSkinCel);
      for (let i = 0; i < numSkin; i++) {
        const d = this.skinnedDraws[i];
        pass.setBindGroup(1, this.skinUniBG, [i * SKIN_SLOT_BYTES]);
        pass.setVertexBuffer(0, d.gpuPart.vbuf);
        pass.setIndexBuffer(d.gpuPart.ibuf, "uint32");
        for (const s of d.gpuPart.subsets) {
          pass.setBindGroup(2, this.getTexBG(s.tex));
          pass.drawIndexed(s.subset.indexCount, 1, s.subset.indexStart, 0, 0);
        }
      }
    }

    // 5e. Alpha-Blended & Additive World Props (Waterfalls, Sunbeams, Clouds, Magic Glows)
    pass.setPipeline(this.pipeWorldAlpha);
    for (let i = 0; i < numStatic; i++) {
      const d = this.staticDraws[i];
      if (d.isSky || !d.alphaBlend || d.additive) continue;
      pass.setBindGroup(1, this.staticUniBG, [i * STATIC_SLOT_BYTES]);
      pass.setVertexBuffer(0, d.gpuPart.vbuf);
      pass.setIndexBuffer(d.gpuPart.ibuf, "uint32");
      for (const s of d.gpuPart.subsets) {
        pass.setBindGroup(2, this.getTexBG(s.tex));
        pass.drawIndexed(s.subset.indexCount, 1, s.subset.indexStart, 0, 0);
      }
    }

    pass.setPipeline(this.pipeWorldAdd);
    for (let i = 0; i < numStatic; i++) {
      const d = this.staticDraws[i];
      if (d.isSky || !d.additive) continue;
      pass.setBindGroup(1, this.staticUniBG, [i * STATIC_SLOT_BYTES]);
      pass.setVertexBuffer(0, d.gpuPart.vbuf);
      pass.setIndexBuffer(d.gpuPart.ibuf, "uint32");
      for (const s of d.gpuPart.subsets) {
        pass.setBindGroup(2, this.getTexBG(s.tex));
        pass.drawIndexed(s.subset.indexCount, 1, s.subset.indexStart, 0, 0);
      }
    }

    // 5f. Additive 3D Combat VFX (Slash Ribbons, Flame Geysers, Shockwave Rings, Hit Sparks)
    if (this.vfxAddCount > 0) {
      pass.setPipeline(this.pipeVfxAdd);
      pass.setVertexBuffer(0, this.vfxAddBuf);
      pass.draw(this.vfxAddCount, 1, 0, 0);
    }

    pass.end();
    dev.queue.submit([enc.finish()]);
  }
}
