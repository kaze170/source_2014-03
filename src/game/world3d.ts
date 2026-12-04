// 3D Stage Loader & Renderer driven by genuine Elsword *_Stage*.lua + *_LineMap.lua scripts!

import { AssetManager } from "../engine/assets.ts";
import { GpuStaticPart, Renderer3D } from "../engine/renderer3d.ts";
import { ParsedWorldData, StageMeshObject } from "../formats/luajit.ts";
import { Mat4, deg2rad, identity, mat4, rotateX, rotateY, rotateZ, scale, translate } from "../core/math.ts";
import { LineMapRuntime } from "./linemap.ts";

interface BuiltStageObject {
  def: StageMeshObject;
  parts: GpuStaticPart[];
  model: Mat4;
  isSky: boolean;
  alphaBlend: boolean;
  additive: boolean;
  unlit: boolean;
}

export function buildKtdgMatrix(
  pos: { x: number; y: number; z: number },
  rotDeg: { x: number; y: number; z: number },
  scl: { x: number; y: number; z: number },
): Mat4 {
  const m = mat4();
  identity(m);
  translate(m, pos.x, pos.y, pos.z);
  rotateY(m, deg2rad(rotDeg.y));
  rotateX(m, deg2rad(rotDeg.x));
  rotateZ(m, deg2rad(rotDeg.z));
  scale(m, scl.x, scl.y, scl.z);
  return m;
}

export class StageWorld3D {
  readonly worldData: ParsedWorldData;
  readonly lineMap: LineMapRuntime;
  readonly objects: BuiltStageObject[] = [];
  readonly bgm: string;

  constructor(
    assets: AssetManager,
    renderer: Renderer3D,
    worldLuaName: string,
    lineMapLuaName: string,
  ) {
    const w = assets.getWorldLua(worldLuaName);
    if (!w) throw new Error(`Stage Lua not found: ${worldLuaName}`);
    const lm = assets.getLineMapLua(lineMapLuaName);
    if (!lm) throw new Error(`LineMap Lua not found: ${lineMapLuaName}`);

    this.worldData = w;
    this.lineMap = new LineMapRuntime(lm);
    this.bgm = w.bgm || "music034_stage.ogg";

    for (const obj of w.objects) {
      if (!obj.meshName) continue;
      const xm = assets.getMesh(obj.meshName);
      if (!xm || xm.parts.length === 0) continue;

      const gpuParts = xm.parts.map((p) => renderer.getStaticGpuPart(p));
      const upper = obj.meshName.toUpperCase();
      const isSky =
        obj.isSkyDome ||
        obj.viewTrace ||
        upper.includes("_SKY") ||
        upper.includes("SKYDOME");
      const isWaterOrBeam =
        upper.includes("LIGHT") ||
        upper.includes("GLOW") ||
        upper.includes("RAY") ||
        upper.includes("SUN") ||
        upper.includes("WATERFALL") ||
        upper.includes("CLOUD");
      const additive = obj.additive || upper.includes("LIGHT") || upper.includes("RAY") || upper.includes("SHINE");
      const alphaBlend =
        !isSky &&
        !additive &&
        (obj.alphaObject ||
          obj.color[3] < 0.98 ||
          Math.abs(obj.uvSpeed[0]) > 0.001 ||
          Math.abs(obj.uvSpeed[1]) > 0.001 ||
          isWaterOrBeam);

      this.objects.push({
        def: obj,
        parts: gpuParts,
        model: buildKtdgMatrix(obj.pos, obj.rotDeg, obj.scale),
        isSky,
        alphaBlend,
        additive,
        unlit: isSky || additive,
      });
    }
  }

  submitToRenderer(renderer: Renderer3D, camPos: { x: number; y: number; z: number }) {
    for (const o of this.objects) {
      let model = o.model;
      if (o.isSky) {
        // Keep SkyDome / viewTrace clouds centered around camera just like Elsword's CKTDGSkyDome!
        model = buildKtdgMatrix(
          { x: camPos.x * 0.85 + o.def.pos.x, y: o.def.pos.y, z: camPos.z * 0.85 + o.def.pos.z },
          o.def.rotDeg,
          o.def.scale,
        );
      }
      for (const gp of o.parts) {
        renderer.submitStatic({
          gpuPart: gp,
          model,
          tint: o.def.color,
          uvScroll: o.def.uvSpeed,
          isSky: o.isSky,
          additive: o.additive,
          alphaBlend: o.alphaBlend,
          unlit: o.unlit,
        });
      }
    }
  }
}
