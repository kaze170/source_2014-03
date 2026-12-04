// Central KOM Virtual File System + Decoded Mesh / KSM / GPU Texture Cache

import { Gpu } from "./gpu/device.ts";
import { VirtualFileSystem } from "../formats/kom.ts";
import { DecodedImage, decodeTextureByName } from "../formats/dds.ts";
import { ParsedXModel, parseXAnimationData, parseXFile } from "../formats/xfile.ts";
import { ParsedKsmFile, buildKsmFromXModel, parseAnyMesh, parseKsm } from "../formats/ksm.ts";
import { ParsedLineMap, ParsedWorldData, parseLineMapLua, parseWorldLua } from "../formats/luajit.ts";

export interface GpuTexEntry {
  texture: GPUTexture;
  view: GPUTextureView;
  width: number;
  height: number;
  hasAlpha: boolean;
}

export class AssetManager {
  readonly gpu: Gpu;
  readonly vfs = new VirtualFileSystem();
  readonly samplerRepeat: GPUSampler;
  readonly samplerClamp: GPUSampler;
  readonly whiteTex: GpuTexEntry;

  private texCache = new Map<string, GpuTexEntry>();
  private dataUrlCache = new Map<string, string>();
  private meshCache = new Map<string, ParsedXModel>();
  private ksmCache = new Map<string, ParsedKsmFile>();

  constructor(gpu: Gpu) {
    this.gpu = gpu;
    this.samplerRepeat = gpu.device.createSampler({
      addressModeU: "repeat",
      addressModeV: "repeat",
      magFilter: "linear",
      minFilter: "linear",
    });
    this.samplerClamp = gpu.device.createSampler({
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      magFilter: "linear",
      minFilter: "linear",
    });
    this.whiteTex = this.uploadRgba({
      width: 4,
      height: 4,
      data: new Uint8Array(4 * 4 * 4).fill(255),
      hasAlpha: false,
    });
  }

  async loadKomArchives(
    urls: string[],
    onProgress?: (loaded: number, total: number, currentName: string) => void,
  ): Promise<void> {
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      const label = url.split("/").pop() ?? url;
      onProgress?.(i, urls.length, label);
      await this.vfs.mountUrl(url, (got, tot) => {
        const frac = tot > 0 ? got / tot : 0;
        onProgress?.(i + frac, urls.length, label);
      });
    }
    onProgress?.(urls.length, urls.length, "Ready");
  }

  private uploadRgba(img: DecodedImage, label = "tex"): GpuTexEntry {
    const tex = this.gpu.device.createTexture({
      label,
      size: [img.width, img.height, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.gpu.device.queue.writeTexture(
      { texture: tex },
      img.data as Uint8Array<ArrayBuffer>,
      { bytesPerRow: img.width * 4, rowsPerImage: img.height },
      { width: img.width, height: img.height, depthOrArrayLayers: 1 },
    );
    return {
      texture: tex,
      view: tex.createView(),
      width: img.width,
      height: img.height,
      hasAlpha: img.hasAlpha,
    };
  }

  getTexture(name: string): GpuTexEntry {
    if (!name) return this.whiteTex;
    const key = name.split(/[\\/]/).pop()!.toLowerCase();
    const cached = this.texCache.get(key);
    if (cached) return cached;

    let raw = this.vfs.read(key);
    let actualName = key;
    if (!raw) {
      // Fallback between .dds and .tga if artist exported alternate extension
      const alt = key.endsWith(".tga")
        ? key.slice(0, -4) + ".dds"
        : key.endsWith(".dds")
          ? key.slice(0, -4) + ".tga"
          : "";
      if (alt) {
        raw = this.vfs.read(alt);
        if (raw) actualName = alt;
      }
    }
    if (!raw) {
      this.texCache.set(key, this.whiteTex);
      return this.whiteTex;
    }

    try {
      const decoded = decodeTextureByName(actualName, raw);
      const entry = this.uploadRgba(decoded, actualName);
      this.texCache.set(key, entry);
      return entry;
    } catch (e) {
      console.warn(`Texture decode failed for ${actualName}:`, e);
      this.texCache.set(key, this.whiteTex);
      return this.whiteTex;
    }
  }

  // Decode any TGA/DDS from KOM VFS into a browser DataURL for crisp UI / Cut-In / Portrait / Rank display
  getTextureDataUrl(name: string): string | null {
    const key = name.split(/[\\/]/).pop()!.toLowerCase();
    const cached = this.dataUrlCache.get(key);
    if (cached) return cached;
    const raw = this.vfs.read(key);
    if (!raw) return null;
    try {
      const img = decodeTextureByName(key, raw);
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      const id = ctx.createImageData(img.width, img.height);
      id.data.set(img.data);
      ctx.putImageData(id, 0, 0);
      const url = c.toDataURL("image/png");
      this.dataUrlCache.set(key, url);
      return url;
    } catch {
      return null;
    }
  }

  getMesh(name: string): ParsedXModel | null {
    const key = name.split(/[\\/]/).pop()!.toLowerCase();
    const cached = this.meshCache.get(key);
    if (cached) return cached;
    const raw = this.vfs.read(key);
    if (!raw) return null;
    try {
      const parsed = parseAnyMesh(raw);
      this.meshCache.set(key, parsed);
      return parsed;
    } catch (e) {
      console.warn(`Mesh parse failed for ${name}:`, e);
      return null;
    }
  }

  // Clone mesh parts when binding onto distinct skeletons so bone indices remain independent
  cloneMeshForRig(name: string): ParsedXModel | null {
    const base = this.getMesh(name);
    if (!base) return null;
    return {
      frames: base.frames,
      weaponTrace: base.weaponTrace,
      parts: base.parts.map((p) => ({
        ...p,
        positions: new Float32Array(p.positions),
        normals: new Float32Array(p.normals),
        joints: p.joints ? new Uint16Array(p.joints) : null,
        weights: p.weights ? new Float32Array(p.weights) : null,
        bones: p.bones.map((b) => ({
          boneName: b.boneName,
          boneFrameIndex: b.boneFrameIndex,
          offsetMatrix: new Float32Array(b.offsetMatrix),
        })),
      })),
    };
  }

  getKsm(name: string): ParsedKsmFile | null {
    const key = name.split(/[\\/]/).pop()!.toLowerCase();
    const cached = this.ksmCache.get(key);
    if (cached) return cached;
    const raw = this.vfs.read(key);
    if (!raw) return null;
    try {
      const parsed = parseKsm(raw);
      this.ksmCache.set(key, parsed);
      return parsed;
    } catch (e) {
      // Binary .X motion (e.g. Motion_CHICKEN_ELTREE_FEMALE.x): mesh + animation in one file.
      try {
        const xmodel = parseXFile(raw);
        const anim = parseXAnimationData(raw);
        const parsed = buildKsmFromXModel(xmodel, anim);
        this.ksmCache.set(key, parsed);
        return parsed;
      } catch {
        console.warn(`KSM parse failed for ${name}:`, e);
        return null;
      }
    }
  }

  // Fresh KSM copy for SkeletonPose when merging additional clips
  cloneKsm(name: string): ParsedKsmFile | null {
    const base = this.getKsm(name);
    if (!base) return null;
    return {
      ...base,
      clips: new Map(base.clips),
      clipList: [...base.clipList],
      parts: base.parts.map((p) => ({
        ...p,
        positions: new Float32Array(p.positions),
        normals: new Float32Array(p.normals),
        joints: p.joints ? new Uint16Array(p.joints) : null,
        weights: p.weights ? new Float32Array(p.weights) : null,
        bones: p.bones.map((b) => ({ ...b, offsetMatrix: new Float32Array(b.offsetMatrix) })),
      })),
    };
  }

  getWorldLua(name: string): ParsedWorldData | null {
    const raw = this.vfs.read(name);
    if (!raw) return null;
    return parseWorldLua(raw);
  }

  getLineMapLua(name: string): ParsedLineMap | null {
    const raw = this.vfs.read(name);
    if (!raw) return null;
    return parseLineMapLua(raw);
  }
}
