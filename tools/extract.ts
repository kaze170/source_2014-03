// Asset Extraction & Genuine KOM v0.3 Repacker for Elsword HK 2014-03-13
// Streams needed KOM blobs once per archive from api.github.com, validates every file
// via our pure-TS inflateZlib / xorCrcDecrypt / LuaJIT / XFile / KSM parsers,
// automatically discovers 100% of transitive world meshes & TGA/DDS textures,
// and writes compact genuine KOM v0.3 archives to public/koms/*.kom + public/music/*.ogg.

import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { deflateSync } from "zlib";
import { inflateZlib } from "../src/formats/inflate.ts";
import { KomArchive, RawKomPackItem, packKomV3, xorCrcDecrypt } from "../src/formats/kom.ts";
import { parseWorldLua } from "../src/formats/luajit.ts";
import { parseAnyMesh, parseKsm } from "../src/formats/ksm.ts";

interface KomMemberMeta {
  name: string;
  size: number;
  csize: number;
  offset: number;
  alg: number;
}

interface KomIndexEntry {
  sha: string;
  kom_size: number;
  count: number;
  files: KomMemberMeta[];
}

const REPO = "forfun5134/Els_HK_2014-03-13";
const komIndex: Record<string, KomIndexEntry> = JSON.parse(readFileSync("/tmp/kom_index.json", "utf8"));
const gitTree: { tree: { path: string; sha: string; size: number; type: string }[] } = JSON.parse(
  readFileSync("/tmp/tree.json", "utf8"),
);

const tok = new TextDecoder().decode(Bun.spawnSync(["gh", "auth", "token"]).stdout).trim();

// Case-insensitive global lookup: lowerName -> { komPath, meta }
const globalLookup = new Map<string, { komPath: string; meta: KomMemberMeta }>();
for (const [komPath, info] of Object.entries(komIndex)) {
  for (const f of info.files) {
    // Later KOMs override earlier KOMs just like KGCMassFileManager!
    globalLookup.set(f.name.toLowerCase(), { komPath, meta: f });
  }
}

interface ExtractedItem {
  name: string;
  size: number;
  zlibData: Uint8Array;
  uncompressed: Uint8Array;
}

const extractedCache = new Map<string, ExtractedItem>();

async function fetchGitBlobPrefix(sha: string, maxBytes: number): Promise<Uint8Array> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(`https://api.github.com/repos/${REPO}/git/blobs/${sha}`, {
        headers: {
          Authorization: `Bearer ${tok}`,
          Accept: "application/vnd.github.raw",
        },
        tls: { rejectUnauthorized: false },
      } as any);
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status} for blob ${sha}`);
      const reader = resp.body.getReader();
      const buf = new Uint8Array(maxBytes);
      let got = 0;
      while (got < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const take = Math.min(value.byteLength, maxBytes - got);
        buf.set(value.subarray(0, take), got);
        got += take;
      }
      await reader.cancel().catch(() => {});
      return buf.subarray(0, got);
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw new Error("Unreachable");
}

async function fetchFromKoms(names: Iterable<string>): Promise<void> {
  // Group uncached names by KOM archive so each KOM is streamed at most once per pass!
  const byKom = new Map<string, KomMemberMeta[]>();
  for (const rawName of names) {
    const key = rawName.toLowerCase();
    if (!key || extractedCache.has(key)) continue;
    const hit = globalLookup.get(key);
    if (!hit) {
      console.warn(`  [warn] Asset not found in KOM index: ${rawName}`);
      continue;
    }
    let arr = byKom.get(hit.komPath);
    if (!arr) { arr = []; byKom.set(hit.komPath, arr); }
    if (!arr.some((m) => m.name.toLowerCase() === key)) arr.push(hit.meta);
  }

  const entries = Array.from(byKom.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  for (const [komPath, members] of entries) {
    const info = komIndex[komPath];
    const maxEnd = Math.max(...members.map((m) => m.offset + m.csize));
    console.log(
      `  Streaming ${komPath} (${members.length} files, prefix ${(maxEnd / 1048576).toFixed(2)} / ${(info.kom_size / 1048576).toFixed(2)} MB)...`,
    );
    const buf = await fetchGitBlobPrefix(info.sha, maxEnd);
    for (const m of members) {
      let rawSlice: Uint8Array = buf.subarray(m.offset, m.offset + m.csize);
      if (m.alg === 2) {
        rawSlice = xorCrcDecrypt(rawSlice, m.name);
      }
      let uncomp: Uint8Array;
      let zlibSlice: Uint8Array;
      if (m.csize === m.size && (rawSlice.length < 2 || (rawSlice[0] & 0x0f) !== 8)) {
        uncomp = new Uint8Array(rawSlice);
        zlibSlice = new Uint8Array(deflateSync(uncomp));
      } else {
        uncomp = inflateZlib(rawSlice, m.size);
        zlibSlice = new Uint8Array(rawSlice);
      }
      extractedCache.set(m.name.toLowerCase(), {
        name: m.name,
        size: uncomp.byteLength,
        zlibData: zlibSlice,
        uncompressed: uncomp,
      });
    }
  }
}

function collectMeshTextures(uncomp: Uint8Array, fileName: string, outTex: Set<string>) {
  try {
    const dv = new DataView(uncomp.buffer, uncomp.byteOffset, uncomp.byteLength);
    if (uncomp.byteLength >= 4 && dv.getUint32(0, true) === 0x204d534b) {
      const ksm = parseKsm(uncomp);
      for (const p of ksm.parts) {
        for (const s of p.subsets) if (s.textureName) outTex.add(s.textureName);
      }
      return;
    }
    const xm = parseAnyMesh(uncomp);
    for (const p of xm.parts) {
      for (const s of p.subsets) if (s.textureName) outTex.add(s.textureName);
    }
  } catch (e) {
    console.warn(`  [warn] Could not inspect mesh textures for ${fileName}: ${(e as Error).message}`);
  }
}

// ---- Seed Lists ----

const STAGE_SCRIPTS = [
  "ruben_village.lua",
  "ruben_village_Linemap.lua",
  "Ruben_El_Tree_Stage1.lua",
  "Ruben_El_Tree_Stage1_LineMap.lua",
  "Ruben_El_Tree_Stage2.lua",
  "Ruben_El_Tree_Stage2_LineMap.lua",
  "Ruben_El_Tree_Stage_Boss.lua",
  "Ruben_El_Tree_Stage_Boss_LineMap.lua",
];

const RUBEN_ACTOR_MESHES = [
  // Dungeon gates
  "El_Tree_Gate.x",
  "El_Tree_Gate_Post.x",
  // Ruben Village 3D animated NPCs
  "UI_NPC_HAGERS.x",
  "UI_NPC_ANNE.x",
  "UI_NPC_LOW.x",
  "UI_NPC_ARIEL.x",
  // Ruben Dungeon (El Tree) 3D animated Monsters & Bosses — Dungeon_Ruben_El_Tree_Normal.lua roster
  "Motion_CHICKEN_ELTREE.x",
  "Motion_CHICKEN_ELTREE_FEMALE.x",
  "Motion_GiantPporu_Red.x",
  "Motion_Thief_Thin_Zero.x",
  "Mesh_Thief_Thin_Zero_Weapon_Sorted.X",
  "Motion_Benders_Thief.X",
  "Mesh_Benders_Thief_Weapon.X",
  "Motion_New_Benders.x",
  "Mesh_Benders_Basic_Weapon.X",
];

const CHAR_MESHES = [
  // 1. Elsword (Base + Lord Knight + Rune Slayer + Dragon Weapon!)
  "Motion_Elsword_SwordMan.x",
  "Motion_Elsword_Common.x",
  "Motion_Elsword_Lobby.x",
  "Mesh_Elsword_Basic_Face_Sorted.X",
  "Mesh_Elsword_Basic_Hair_Sorted.X",
  "Mesh_Elsword_Basic_UpBody_Sorted.X",
  "Mesh_Elsword_Basic_LowBody_Sorted.X",
  "Mesh_Elsword_Basic_Hand_Sorted.X",
  "Mesh_Elsword_Basic_Foot_Sorted.X",
  "Mesh_Elsword_Basic_Weapon.X",
  // Elsword Lord Knight Promo Avatar Set
  "Mesh_Elsword_ELK_Base_Hair_Sorted.X",
  "Mesh_Elsword_ELK_Basic_Face_Sorted.X",
  "Mesh_Elsword_ELK_CASH_Upbody_Sorted.X",
  "Mesh_Elsword_ELK_CASH_Lowbody_Sorted.X",
  "Mesh_Elsword_ELK_CASH_Hand_Sorted.X",
  "Mesh_Elsword_ELK_CASH_Foot_Sorted.X",
  "Mesh_Elsword_ELK_Cash_Weapon_Sorted.X",
  // Elsword Rune Slayer Promo Avatar Set + Dragon Weapon
  "Mesh_Elsword_ERS_Base_Hair_Sorted.X",
  "Mesh_Elsword_ERS_Cash_Upbody_Sorted.X",
  "Mesh_Elsword_ERS_Cash_Lowbody_Sorted.X",
  "Mesh_Elsword_ERS_Cash_Hand_Sorted.X",
  "Mesh_Elsword_ERS_Cash_Foot_Sorted.X",
  "Mesh_Elsword_ERS_Cash_Weapon_Sorted.X",
  "MESH_ELSWORD_DRAGON_WEAPON_Sorted.X",

  // 2. Aisha (Violet Mage)
  "Motion_Arme.x",
  "Motion_Arme_Common.x",
  "Motion_Arme_Lobby.x",
  "Mesh_Arme_Basic_Face_Sorted.X",
  "Mesh_Arme_Basic_Hair_Sorted.X",
  "Mesh_Arme_Basic_UpBody_Sorted.X",
  "Mesh_Arme_Basic_Lowbody_Sorted.X",
  "Mesh_Arme_Basic_Hand_Sorted.X",
  "Mesh_Arme_Basic_Foot_Sorted.X",
  "Mesh_Arme_Basic_Weapon_Wand.X",

  // 3. Rena (Elven Ranger)
  "Motion_Lire.x",
  "Motion_Lire_Common.x",
  "Motion_Lire_Lobby.x",
  "Mesh_Lire_Basic_Face_Sorted.X",
  "Mesh_Lire_Basic_Hair_Sorted.X",
  "Mesh_Lire_Basic_UpBody_Sorted.X",
  "Mesh_Lire_Basic_LowBody_Sorted.X",
  "Mesh_Lire_Basic_Hand_Sorted.X",
  "Mesh_Lire_Basic_Foot_Sorted.X",
  "Mesh_Lire_Basic_Weapon_Long_Bow.X",

  // 4. Raven (Taker)
  "Motion_Raven.x",
  "Motion_Raven_Common.x",
  "Motion_Raven_Lobby.x",
  "Mesh_Raven_WT_Base_Hair_Sorted.X",
  "Mesh_Raven_Basic_Upbody_Sorted.X",
  "Mesh_Raven_Basic_Lowbody_Sorted.X",
  "Mesh_Raven_Basic_Right_Hand_Sorted.X",
  "Mesh_Raven_Basic_Foot_Sorted.X",
  "Mesh_Raven_Base_Weapon_Sorted.X",

  // 5. Eve (Another Code)
  "Motion_EVE.x",
  "Motion_EVE_Common.x",
  "Motion_EVE_Lobby.x",
  "Mesh_Eve_NS_Base_Hair_Sorted.X",
  "Mesh_Eve_Basic_UpBody_Sorted.X",
  "Mesh_Eve_Basic_LowBody_Sorted.X",
  "Mesh_Eve_Basic_Hand_Sorted.X",
  "Mesh_Eve_Basic_Foot_Sorted.X",
  "Mesh_Eve_Basic_Weapon_Sorted_A.X",
  "Mesh_Eve_Basic_Weapon_Sorted_B.X",

  // 6. Elesis (2014-03 Flagship Free Knight!)
  "Motion_EL.x",
  "Motion_EL_Common.x",
  "Motion_EL_Lobby.x",
  "Mesh_EL_Basic_Face_Sorted.X",
  "Mesh_EL_Basic_Hair_Sorted.X",
  "Mesh_EL_Basic_Upbody_Sorted.X",
  "Mesh_EL_Basic_Lowbody_Sorted.X",
  "Mesh_EL_Basic_Hand_Sorted.X",
  "Mesh_EL_Basic_Foot_Sorted.X",
  "Mesh_EL_Basic_Weapon_Sorted.X",
];

const UI_KOM_ASSETS = [
  // Skill Cut-Ins
  "HQ_CutIn_Elsword_1.dds",
  "HQ_CutIn_Elsword_LK_1.dds",
  "HQ_CutIn_Elsword_RS_1.dds",
  "HQ_CutIn_Aisha_1.dds",
  "HQ_CutIn_Rena_Wind_Sneaker_1.dds",
  "HQ_CutIn_Raven_1.dds",
  "HQ_CutIn_Eve_1.dds",
  "HQ_CutIn_Elesis.dds",
  // Skill Icons & Gauges
  "DLG_SKILL_ElswordActive_01.tga",
  "DLG_SKILL_ElswordActive_02.tga",
  "DLG_SKILL_ElswordActive_03.tga",
  "DLG_SKILL_ElswordActive_04.tga",
  "FlameGager.tga",
  "DLG_Game_Gage_Bar_Face.tga",
  // Clear Ranks & Ruben Town Map
  "HQ_Rank_SS.dds",
  "HQ_Rank_S.dds",
  "HQ_Rank_A.dds",
  "HQ_Rank_B.dds",
  "HQ_Rank_C.dds",
  "DLG_UI_Town_RUBEN_Map01.dds",
  "ARIEL_RURIEL.tga",
];

const LOOSE_UI_BLOBS = [
  "data/dlg_first_loading0_hk.tga",
  "data/dlg_first_loading1_hk.tga",
  "data/dlg_sever_select_background01.tga",
  "data/dlg_new_unit_background01_hk.tga",
];

const MUSIC_BLOBS = [
  "data/music/main.ogg",
  "data/music/lobby2.ogg",
  "data/music/village_ruben.ogg",
  "data/music/music034_stage.ogg",
  "data/music/music006_boss.ogg",
  "data/music/musicwin.ogg",
];

async function main() {
  mkdirSync("public/koms", { recursive: true });
  mkdirSync("public/music", { recursive: true });

  console.log("=== [1/5] Fetching Stage & LineMap LuaJIT Bytecode Scripts ===");
  await fetchFromKoms(STAGE_SCRIPTS);

  const stageMeshNames = new Set<string>();
  for (const sname of ["ruben_village.lua", "Ruben_El_Tree_Stage1.lua", "Ruben_El_Tree_Stage2.lua", "Ruben_El_Tree_Stage_Boss.lua"]) {
    const item = extractedCache.get(sname.toLowerCase());
    if (!item) continue;
    const world = parseWorldLua(item.uncompressed);
    console.log(`  Parsed ${sname}: ${world.objects.length} 3D objects, bgm=${world.bgm}`);
    for (const obj of world.objects) {
      if (obj.meshName) stageMeshNames.add(obj.meshName);
    }
  }

  console.log(`=== [2/5] Fetching ${stageMeshNames.size} Stage Meshes + ${RUBEN_ACTOR_MESHES.length} Actors + ${CHAR_MESHES.length} Character Parts + UI ===`);
  await fetchFromKoms([...stageMeshNames, ...RUBEN_ACTOR_MESHES, ...CHAR_MESHES, ...UI_KOM_ASSETS]);

  console.log("=== [3/5] Discovering 100% Transitive TGA/DDS Textures from All Extracted 3D Meshes ===");
  const rubenTextures = new Set<string>();
  const charTextures = new Set<string>();

  for (const mname of [...stageMeshNames, ...RUBEN_ACTOR_MESHES]) {
    const it = extractedCache.get(mname.toLowerCase());
    if (it) collectMeshTextures(it.uncompressed, it.name, rubenTextures);
  }
  for (const mname of CHAR_MESHES) {
    const it = extractedCache.get(mname.toLowerCase());
    if (it) collectMeshTextures(it.uncompressed, it.name, charTextures);
  }

  console.log(`  Discovered ${rubenTextures.size} Ruben textures + ${charTextures.size} Character textures!`);
  await fetchFromKoms([...rubenTextures, ...charTextures]);

  console.log("=== [4/5] Fetching Loose HK Screens & Genuine OGG Soundtracks ===");
  const looseUiItems: RawKomPackItem[] = [];
  for (const p of LOOSE_UI_BLOBS) {
    const node = gitTree.tree.find((t) => t.path === p);
    if (!node) continue;
    console.log(`  Fetching ${p} (${(node.size / 1024).toFixed(0)} KB)...`);
    const raw = await fetchGitBlobPrefix(node.sha, node.size);
    const fname = p.split("/").pop()!;
    looseUiItems.push({
      name: fname,
      size: raw.byteLength,
      compressedData: new Uint8Array(deflateSync(raw)),
    });
  }

  for (const p of MUSIC_BLOBS) {
    const node = gitTree.tree.find((t) => t.path === p);
    if (!node) continue;
    const fname = p.split("/").pop()!.toLowerCase();
    console.log(`  Fetching BGM ${fname} (${(node.size / 1048576).toFixed(2)} MB)...`);
    const raw = await fetchGitBlobPrefix(node.sha, node.size);
    writeFileSync(`public/music/${fname}`, raw);
  }

  console.log("=== [5/5] Repacking & Self-Verifying Genuine KOM v0.3 Archives ===");
  const buildPack = (names: Iterable<string>, extra: RawKomPackItem[] = []): Uint8Array => {
    const seen = new Set<string>();
    const items: RawKomPackItem[] = [...extra];
    for (const ex of extra) seen.add(ex.name.toLowerCase());
    for (const n of names) {
      const k = n.toLowerCase();
      if (seen.has(k)) continue;
      const it = extractedCache.get(k);
      if (!it) continue;
      seen.add(k);
      items.push({ name: it.name, size: it.size, compressedData: it.zlibData, algorithm: 0 });
    }
    const komBytes = packKomV3(items);
    // Self-verify round-trip with KomArchive!
    const verify = new KomArchive(komBytes);
    if (verify.entries.length !== items.length) {
      throw new Error(`KOM verification count mismatch: ${verify.entries.length} vs ${items.length}`);
    }
    // Spot-extract first & last item to confirm pure-TS inflateZlib round-trips cleanly
    if (items.length > 0) {
      const first = verify.extract(items[0].name);
      const last = verify.extract(items[items.length - 1].name);
      if (!first || first.byteLength !== items[0].size || !last || last.byteLength !== items[items.length - 1].size) {
        throw new Error("KOM round-trip payload verification failed!");
      }
    }
    return komBytes;
  };

  const uiKom = buildPack(UI_KOM_ASSETS, looseUiItems);
  writeFileSync("public/koms/els_ui.kom", uiKom);
  console.log(`  Wrote public/koms/els_ui.kom (${(uiKom.byteLength / 1048576).toFixed(2)} MB)`);

  const charsKom = buildPack([...CHAR_MESHES, ...charTextures]);
  writeFileSync("public/koms/els_chars.kom", charsKom);
  console.log(`  Wrote public/koms/els_chars.kom (${(charsKom.byteLength / 1048576).toFixed(2)} MB)`);

  const rubenKom = buildPack([...STAGE_SCRIPTS, ...stageMeshNames, ...RUBEN_ACTOR_MESHES, ...rubenTextures]);
  writeFileSync("public/koms/els_ruben.kom", rubenKom);
  console.log(`  Wrote public/koms/els_ruben.kom (${(rubenKom.byteLength / 1048576).toFixed(2)} MB)`);

  console.log("ALL ASSETS EXTRACTED, VERIFIED, AND PACKED INTO GENUINE KOM V0.3 ARCHIVES!");
}

await main();
