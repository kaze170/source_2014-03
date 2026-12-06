# 12 · Client 資產格式（mesh／動畫／貼圖表／線地圖／特效腳本／shader）（B1）

依 B1 的決定（「client/server 都要仔細完整重寫」），本文件整理 HK client 讀取的**所有非 Lua 遊戲資產**，細到欄位與載入語意。每一節都有對應的 Python 參考實作（`_rewrite/tools/`），並且已經對 HK 全部資產（`/tmp/assets/data` 178 個 KOM）跑過，**錯誤數 0**。

結論先講：**server 完全不讀 mesh、動畫、特效與 shader**。線地圖只用到 `AddStartPos`（§7.6）。因此本文件主要是新 client（TS + WebGPU）的規格；server 只需要 §7.6。

來源（行號都是 iconv 轉成 UTF-8 後的版本）：
* Mesh：`KTDXLIB/KTDXDeviceXMesh.cpp`（`KMEHeader` L17、分派 L133、`LoadKMEMesh` L974–1359、`LoadXET` L1382）、`KTDXDeviceXSkinMesh.cpp`（KSM 結構 L25–80、分派 L256、`LoadKSkinnedMesh` L975–1228、`Load_LuaData` L1365、`ReadKSM` L1524、`SetupDrawFrameList` L538、`ComputeCollisionData`／`AddCollisionData` L568–860、`ConvertToSkinnedMesh` L2176）、`KTDXAnimationController.cpp`（`_UnpackKeys` L98、`_ReadFromMemoryDeserializer` L1549）、`KFileSerializer.cpp` L590–700。
* 貼圖表：`KTDXDeviceXET.h`、`KTDXDeviceXET_Preprocessing.{h,cpp}`、`KTDXDeviceTET_Preprocessing.{h,cpp}`、`KTDGXRenderer.cpp` `_SetNowTexture` L1050。
* 執行期：`KTDGXSkinAnim.{h,cpp}`（`OnFrameMove` L758、`ChangeAnim` L1116–1288、`UpdateAnimationFrame*` h L381–520）、`KTDXCollision.h`、`KTDXApp.cpp`（固定步長 L800–880）。
* 線地圖：`KTDXLIB/KTDGLineMap.{h,cpp}`（下文簡稱 lm.h／lm.cpp）、`KTDXApp.cpp` L1688–1720（Lua 綁定）、server `Common/X2Data/XSLBattleField.cpp` L40–70、L440–493。
* 特效：`KTDGParticleSystem.{h,cpp}`（ps）、`KTDGXMeshPlayer.{h,cpp}`（mp）、`X2Lib/X2StateStartUp.cpp` L115–160、`X2Game.cpp` L1579–1630、`X2Data.cpp` L1991–2080。
* Shader：`data041.kom` 的 `XRenderer.fx`／`RenderState.fx`／`XPostEffect.fx`／`GCSkin.fx`；`KTDGXRenderer.cpp`（technique 名稱表 L16、參數表 L61、`_CommitChanges` L178、`BeginRender` L276–560、卡通貼圖 L1226–1266）。
* HK 編譯定義：`_rewrite/data/client_defines_hk.h`。

---

## 0. 摘要（給 TS 重寫）

| 副檔名（KOM 內） | 實際格式（依 magic 判斷） | HK 數量（不重複） | 參考工具 | 節 |
|---|---|---|---|---|
| `.x` | `KSM ` 二進位蒙皮 mesh 1,033／DirectX `.X` `bzip` 12,203／`txt` 67／`bin` 4 | 13,307 | `kogmesh.py`、`xfile.py` | §2 §4 §5 |
| `.y` | `KME ` 二進位靜態 mesh 109／`.X` `bzip` 13,001／`txt` 38 | 13,148 | 同上 | §2 §3 |
| `.xet` | `XET ` 二進位（貼圖替換＋貼圖動畫＋多重貼圖） | 4,552 | `kogmesh.py` | §6.1 |
| `.tet` | `TET ` 二進位（UI 貼圖 UV 表） | 1,247 | `kogmesh.py` | §6.2 |
| `*LineMap*.lua` | Lua（呼叫 `g_pLineMap:` 方法） | 523 | `linemap.py` | §7 |
| `*Particle*.txt`、`*XMeshPlayer*.txt` | KOG 文字腳本（粒子 30 檔／XMeshPlayer 7 檔） | 37 | `effectscript.py` | §8 §9 |
| `.fx` | D3DX9 effect（明文 HLSL，執行期編譯） | 4 | `fxinfo.py` | §10 |

1. **一律依 magic 判斷格式，不看副檔名**：`.x`／`.y` 開頭 4 bytes 是 `KSM `／`KME ` 就走 KOG 二進位格式，否則交給 D3DX 的 `.X` 解析器（§1）。
2. `.X` 的 `bzip` 是 MSZIP 區塊壓縮，而且有一個 D3DX 特有的 stored block 怪癖：**Python／一般 zlib 解不開**，要用 `mszip_inflate.py` 的寫法（§2.2）。
3. KOG 二進位格式的共同規則：全部 little-endian、`#pragma pack(1)`、**位移都是從檔案開頭算起的絕對位移**，位移 0 代表 NULL。字串有兩種：KSM／KME／KAC 用「u32 byte 長度＋bytes」（cp949/ASCII）；XET／TET 用「u16 字元數＋UTF-16LE＋NUL」。
4. 碰撞體不是另外的檔案，而是 **KSM／.X 骨架中名稱以 `COLLISION`／`ATTACK` 開頭的 frame**，這些 frame 不會被畫出來（§4.4）。
5. 特效腳本的語法與每個關鍵字都已完整列出（`effectscript.py` 的表格就是規格）。執行期是**固定 85 Hz 步長，但特效只在一輪追趕迴圈的最後一步才更新，並把累積的 dt 一次用掉**（§9.1）。
6. HK client 已移除 Lua parser（`X2OPTIMIZE_REMOVE_LUA_INTERPRETER_MODULE`），連帶移除了「文字 Lua 版 XET/TET」的後備路徑：**XET/TET 只接受二進位格式**（§6.3）。

---

## 1. 載入分派與隱含的附屬檔

| 裝置 | 入口 | 分派 | 之後的動作 |
|---|---|---|---|
| `CKTDXDeviceXMesh`（靜態，通常 `.y`） | `_Load` | `size ≥ 4 && *(u32*)data == 'KME '` → `LoadKMEMesh`；否則 `LoadD3DXMesh`（D3DX `.X`） | `LoadTextures()`；`LoadXET()`：**把裝置 ID 最後一個 `.` 之後換成 `.XET`**（沒有 `.` 就直接接 `XET`）再 `OpenXET`，找不到不算錯 |
| `CKTDXDeviceXSkinMesh`（蒙皮，通常 `.x`） | `_Load` | `'KSM '` → `LoadKSkinnedMesh`；否則 `LoadD3DXSkinnedMesh` | `LoadTextures()`；`Load_LuaData()`：**裝置 ID 後面直接接 `ET`**（`Foo.X` → `Foo.XET`）再 `OpenXET` |

* 檔名查找規則（KOM 優先、大小寫不分）見 05 §4.5。
* `OpenXSkinMesh` 的 `moveBoneName` 預設 `L"Bip01"`：該 frame 的平移 X/Z 會被當成「動作位移」抽出（§9.4）。
* 兩條 D3DX 路徑（`LoadD3DX*`）最後得到的資料結構和 KOG 路徑相同（frame 樹、mesh container、動畫控制器）。新 client 只需要把 `.X` 解析成和 §3–§5 一樣的中間格式。

---

## 2. DirectX `.X` 檔（`xfile.py`）

### 2.1 檔頭與壓縮容器

```
offset 0  "xof "            magic
       4  "0303"            版本 3.3
       8  "bin "|"txt "|"bzip"|"tzip"   格式
      12  "0032"|"0064"     float 大小（HK 全部是 0032）
bzip/tzip:
      16  u32  解壓後總大小（包含前 16 bytes 檔頭）
      20  區塊 { u16 rawSize; u16 compSize（含 'CK' 2 bytes）; 'C''K'; raw DEFLATE[compSize-2] } …
```

* 每個區塊解出 `rawSize` bytes（最後一塊可以比較小），**字典 = 上一塊的輸出**（MSZIP 規則，跨區塊參照）。
* 解壓後接在 16 bytes 檔頭之後，依原本的格式（`bzip` → `bin`、`tzip` → `txt`）解析。
* HK 實際只出現 `bzip`、`txt `、`bin `。另外有少數 `.x` 是在 bzip 裡面包文字格式，`xfile.py` 會自動辨識。

### 2.2 D3DX MSZIP 的 stored block 怪癖

DEFLATE 的 stored block（BTYPE=00）照 RFC 1951 應該是「對齊 byte → `LEN` u16 → `NLEN` u16 → 資料」。**D3DX 寫出的檔案只有 `LEN`，沒有 `NLEN`**。標準 zlib 會把資料的前 2 bytes 當成 NLEN 而報錯。`_rewrite/tools/mszip_inflate.py` 是一個最小的 inflate 實作（支援 preset dictionary），stored block 讀完 `LEN` 就直接複製資料。新 client（TS）必須自己寫 inflate 或修改現成函式庫的 stored block 處理；fflate／pako 都不能直接用。

### 2.3 二進位 token 串流（`bin`）

每個 token 是 `u16 type` 加上內容：

| type | 名稱 | 內容 |
|---|---|---|
| 1 | NAME | u32 len＋bytes |
| 2 | STRING | u32 len＋bytes＋u16 結束 token（`;` 或 `,`） |
| 3 | INTEGER | u32 |
| 5 | GUID | 16 bytes |
| 6 | INTEGER_LIST | u32 n＋u32[n] |
| 7 | FLOAT_LIST | u32 n＋float[n]（float 大小依檔頭，HK 為 4） |
| 10–20 | `{ } ( ) [ ] < > . , ;` | 無 |
| 31 | `template` | 無 |
| 40–51 | WORD DWORD FLOAT DOUBLE CHAR UCHAR SWORD SDWORD VOID STRING UNICODE CSTRING | 無（template 定義中的型別） |
| 52 | `array` | 無 |

* 物件語法：`TemplateName [objName] { [GUID] 資料… 子物件… }`；`{ name }` 是參照。
* HK 二進位檔在 `{` 之後常會有一個裸的 GUID token，`xfile.py` 會略過。
* 資料成員依 template 定義的順序，從 INTEGER_LIST／FLOAT_LIST 的值依序取用（一個 list 可以跨多個成員）。

### 2.4 HK 用到的 template（全部是 D3DX 標準 template）

統計來自 `xfile.py stats`（以 KOM 成員計數，含重複；錯誤 0）：

| template | `.x` | `.y` | 用途 |
|---|---|---|---|
| Frame／FrameTransformMatrix | 593,001 | 1,389,070 | 骨架／場景階層，矩陣是 row-major 4×4（D3D 慣例，平移在 `_41.._43`） |
| Mesh／MeshNormals／MeshMaterialList | 36,423 | 70,760 | 頂點、面（`MeshFace` 可為多邊形，需三角化成 fan）、法線（可另有索引）、材質索引 |
| MeshTextureCoords | 36,391 | 70,729 | UV（每頂點一組） |
| MeshVertexColors | – | 1 | |
| Material／TextureFilename | 39,359／33,954 | 134,423／133,273 | `faceColor`、`power`、`specularColor`、`emissiveColor`，子物件 `TextureFilename` |
| VertexDuplicationIndices | 34,030 | 61,321 | 可忽略 |
| XSkinMeshHeader／SkinWeights | 8,305／78,556 | 7／83 | 蒙皮：`transformNodeName`（frame 名）、頂點索引、權重、offset matrix |
| FVFData | 72 | – | 額外頂點資料（可忽略） |
| AnimTicksPerSecond | 878（全部 4800） | 12（4800） | 沒有這個物件時 D3DX 預設 4800 |
| AnimationSet／Animation／AnimationKey | 6,819／108,405／258,047 | 37／539／925 | `keyType` 0=旋轉（四元數 **w,x,y,z**）、1=縮放、2=平移、4=矩陣（16 floats） |

D3DX 載入 `.X` 後，靜態 mesh 與蒙皮 mesh 的後處理和 KME／KSM 路徑相同（§3.2、§4.3）；碰撞 frame 的半徑則改用 `D3DXFrameCalculateBoundingSphere` 計算（§4.4）。

---

## 3. KME — KOG 靜態 mesh（`kogmesh.py`）

### 3.1 位元組配置

```
KMEHeader (60 bytes)
 0  u32 magic        'KME ' (0x20454D4B)
 4  u32 version      0x0200
 8  u32 FVF          HK 全部 0x152 = XYZ|NORMAL|DIFFUSE|TEX1（32 bytes/頂點）
12  u32 options      bit0 = D3DXMESH_32BIT（索引 u32，否則 u16）
16  u32 numMaterials
20  u32 offMaterials → KMEMaterial[numMaterials]
24  u32 numVertices
28  u32 offVertices  → 頂點[numVertices]（FVF 大小）
32  u32 numFaces
36  u32 offIndices   → 索引[numFaces*3]
40  u32 offAttributes→ u32 attributeId[numFaces]（= 材質索引）
44  f32 center[3]
56  f32 radius
KMEMaterial (72 bytes) = D3DMATERIAL9 {Diffuse RGBA, Ambient RGBA, Specular RGBA, Emissive RGBA, f32 Power} + u32 offTextureFilename
字串 = u32 長度 + bytes（無 NUL）；位移 0 = 沒有貼圖
```

頂點（FVF 0x152）：`float3 pos, float3 normal, D3DCOLOR diffuse (BGRA u32), float2 uv`。

### 3.2 載入後處理（`LoadKMEMesh`）

* 建立 D3DX mesh（FVF 固定 0x152），把 `Ambient := Diffuse`，然後 Weld／OptimizeInplace（只影響效能，不影響外觀）。
* 子集合（attribute group）= 依 attributeId 分組，每組用 `materials[id]` 的貼圖畫一次。
* 貼圖檔名照 05 §4.5 規則從 KOM 找；`.XET` 的替換規則見 §6.4。

---

## 4. KSM — KOG 蒙皮 mesh（`kogmesh.py`）

### 4.1 位元組配置

```
KSMHeader (32 bytes)
 0 'KSM '  4 u32 version 0x0200  8 u32 offAnimController（→ 內嵌 KAC，§5；0 = 沒有動畫）
12 f32 center[3]  24 f32 maxBoundingRadius  28 u32 numFrames（≤ 255 = MAX_FRAME_NUM，否則失敗）
KSMFrame[numFrames] (84 bytes each) 從 offset 32 開始
 0 u32 offName  4 f32 matrix[16]（FrameTransformMatrix）  68 f32 boundingRadius
72 u32 offMeshContainer（0 = 無）  76 i32 sibling  80 i32 firstChild（-1 = 無）
KSMMeshContainer (56 bytes = 14 × u32)
 offName, FVF, options, numMaterials, offMaterials, numVertices, offVertices, numFaces,
 offIndices, offAttributes, numBones, offBones, numPaletteEntries, offNext（未使用）
KSMBone (76 bytes) = f32 offsetMatrix[16], i32 frameIndex, u32 numInfluences, u32 offInfluences
 offInfluences → u32 vertex[numInfluences] 後接 f32 weight[numInfluences]
材質 = KMEMaterial（72 bytes），字串格式同 KME
```

**驗證規則**（照 `LoadKSkinnedMesh`）：frame 0 不能被參照；其餘每個 frame 必須剛好被一個 sibling/firstChild 參照一次；索引超出範圍就失敗。mesh container 的材質、頂點、索引、attribute 都是必要的。

HK 統計：KSM 1,033 個；container FVF `XYZ|NORMAL|TEX1` 8,899、`XYZ|NORMAL` 54；有骨頭的 container 2,572、沒有骨頭的 6,381；1,029 個有內嵌 KAC。

### 4.2 frame 樹

* 每個 frame：`combined = local × parentCombined`（D3D row-vector 慣例，`D3DXMatrixMultiply(&combine, &Transformation, pmxBase)`）。
* 根的 `pmxBase` 是物件的世界矩陣（依 billboard 類型產生，§9.4）。

### 4.3 蒙皮（`ConvertToSkinnedMesh`）

* 有骨頭：`ID3DXSkinInfo::ConvertToIndexedBlendedMesh(paletteSize = numPaletteEntries)` → 每個 attribute group 有自己的 bone combination（最多 `numPaletteEntries` 個骨頭）。`maxSkinningVertices`（每頂點影響數）大於 4 時截成 4。
* 輸出 FVF 固定 `XYZB4|LASTBETA_UBYTE4|NORMAL|TEX1`（0x111C）：`float3 pos, float3 weights（第 4 個 = 1-Σ）, u8×4 boneIndices, float3 normal, float2 uv`。
* 沒有骨頭（剛體）：同樣轉成 0x111C，權重 `(1,0,0)`，索引全 0 → 用 palette[0] = 該 frame 的 combined matrix。
* Shader 的 palette 大小 `MATRIX_PALETTE_SIZE_DEFAULT = 20`（XRenderer.fx），每個 palette 項 = `boneOffset × frameCombined`。
* 新 client 可以直接做 GPU 蒙皮：每頂點最多 4 個影響，依 D3DX 的切分方式或自行重新切分都可以（外觀相同）。

### 4.4 碰撞／攻擊 frame（`ComputeCollisionData`；`kogmesh.py` 輸出 `collision`／`attack`）

**繪圖清單**（`SetupDrawFrameList`）：frame 名稱以 `COLLISION`、`ATTACK`、`Bip01_Footsteps` 開頭的 **不畫，而且它的子樹也不走**。

**碰撞資料**：依 frame 索引順序檢查名稱前綴：

| 前綴（長度） | 類型 | 加到 | 數字解析起點 | 線段終點 frame |
|---|---|---|---|---|
| `COLLISION_LINE_START`（20） | CT_LINE | collision 尾端 | 20 | `COLLISION_LINE_END%d` |
| `COLLISION_SPHERE`（16） | CT_SPHERE | collision 尾端 | 16 | – |
| `COLLISION_GUARD`（15） | CT_GUARD | **collision 最前面** | **16**（原版少讀一個字元，照做） | – |
| `ATTACK_LINE_START`（17） | CT_LINE | attack 尾端 | 17 | `ATTACK_LINE_END%d` |
| `ATTACK_SPHERE`（13） | CT_SPHERE | attack 尾端 | 13 | – |

* 從解析起點讀到第一個 `_` 為止 → `_wtoi` 得到編號；`_` 之後是名稱（例如 `COLLISION_SPHERE2_Upbody` → #2 `Upbody`）。
* 半徑：**KSM 路徑直接用檔案裡的 frame `boundingRadius`，0 就丟掉**（不檢查 END frame 是否存在）；GUARD 為 0 時改用 bounding sphere 計算。`.X` 路徑一律用 `D3DXFrameCalculateBoundingSphere`（該 frame 的 mesh＋子孫），LINE 還要求 END frame 存在。
* 執行期：`CollisionData{type, name, frameName, frameNameLineEnd, radius, radiusScale=1, offset}`；球心／線段端點 = frame combined matrix 的平移＋offset；半徑 = `radius × radiusScale × scale.x`（`X2OPTIMIZE_DAMAGEEFFECT_COLLISION` ON：scale 取自矩陣 XY 分解）。判定函式：SphereToSphere、LineToSphere、LineToLine（`KTDXCollision.h` L1469–1800）。
* 這些判定**只在 client 進行**；原版 server 不做打擊判定，所以新 server 也不需要。

---

## 5. KAC — 動畫控制器（內嵌在 KSM）

```
KAC header: 'KAC ', u32 version (≤ 0x100), u32 numSets (>0), u32 offSet[numSets]（相對 KAC 開頭）
AnimSet:   u32 offName, u32 type (0=keyframed, 1=compressed), f64 ticksPerSecond, u32 playback (0 LOOP / 1 ONCE / 2 PINGPONG)
type 0:    u32 numAnimations, u32 size[numAnimations], 然後依序每個 animation：
             i32 frameIndex, u32 numKeys, KACKey[numKeys]{f32 time; u8 type}（5 bytes, packed）, f32 資料流
type 1:    u32 bufferSize + D3DXCreateCompressedAnimationSet 的不透明 buffer（HK 沒有出現）
```

`KACKey.type` 位元：1/2/4 = 縮放 x/y/z，8/16/32 = 平移 x/y/z，64 = 旋轉（接著 4 floats，D3DXQUATERNION **x,y,z,w**），128 = NOKEY。

解碼（`_UnpackKeys`）：S/T/R 各自有一個「目前值」（初值 S=(1,1,1)、T=0、R=(0,0,0,1)）。依序讀每個 key，有哪些位元就從資料流取哪些 float 更新目前值。若 NOKEY 位元**沒**設，三個通道都輸出一個 key；若有設 NOKEY，只輸出這個 key 有更新的通道。最後資料流必須剛好用完。

HK 統計：16,438 個動畫集全部是 keyframed；時間單位是 tick，`ticksPerSecond` 實際都是 4800。

**插值**（D3DX keyframed set）：平移／縮放線性、旋轉 slerp；時間落在兩個 key 之間時取前後 key；LOOP 時 `t mod period`。動畫集名稱（`GetName`，cp949 → `MultiByteToWideChar(CP_ACP)`）就是遊戲端 `ChangeAnim(L"名稱")` 使用的名字（大小寫敏感，D3DX `GetAnimationSetByName`）。

---

## 6. XET／TET 與貼圖選擇

### 6.1 XET（`KTDXDeviceXET_Preprocessing.h`）

```
header (36 bytes): 'XET ', u32 version 0x100, u32 numChange, u32 numAni, u32 numEvent,
                   u32 offStage1Blend, u32 stage1ColorOp, u32 offStage2Blend, u32 stage2ColorOp
ChangeTexture[numChange]  (8):  u32 offOrgName, u32 offChangeName
AniData[numAni]           (16): u32 offName, f32 transitionTime, f32 aniMaxTime, u16 numEvents, u16 firstEvent
Event[numEvent]           (16): u32 offOrgName, u32 offChangeName, f32 start, f32 end
字串 = u16 字元數 + UTF-16LE + NUL
```

* **ChangeTexture**：貼圖名稱 `org` 一律換成 `change`（`_wcsicmp`）。
* **AniData**：以動畫名稱（`_wcsicmp`）找到一組事件；在動畫時間 `start ≤ t < end` 時，把貼圖 `org` 換成 `change`。`transitionTime` 用在 §9.4 的動畫切換；`aniMaxTime` 用在 XMeshPlayer 靜態 mesh 的播放長度（§9.3）。
* **MultiTex**：stage 1／2 的混合貼圖與 `D3DTEXTUREOP`（預設 MODULATE）。
* HK 統計：4,552 個；有 change 4,282、有 ani 248、有 multi 44。

### 6.2 TET（UI 貼圖 UV 表）

```
'TET ', u32 version 0x100, u32 n, u32 offKey[n], 然後 UV[n]（每個 40 bytes）:
  f32 leftTop[2], rightBottom[2], leftBottom[2], rightTop[2], rectSize[2]
```
鍵是大寫字串；查詢用 `lower_bound`（已排序）。HK 1,247 個。

### 6.3 文字 Lua 版已被移除

原本 XET/TET 也可以是 Lua 腳本（`g_pXET:SetTexChangeEvent_LUA(…)`、`m_pTEX:…`）。HK 定義了 `X2OPTIMIZE_REMOVE_LUA_INTERPRETER_MODULE`，這條路徑被 `#ifndef` 掉（`KTDXDeviceXET_Preprocessing.cpp` L182–194、`KTDXDeviceTET_Preprocessing.cpp` L47–62），所以**只有二進位 XET/TET 能載入**。新 client 不需要支援文字版。

### 6.4 每個子集合用哪張貼圖（`_SetNowTexture`）

stage 0（原貼圖 `org`）：
1. 有 `aniData`（物件指定的動畫 XET，以目前動畫名稱查到）→ `aniData.GetAniTexture(aniTime, org)`，查不到就用 org。
2. 再套用 `texChangeXET`：以第 1 步的結果（沒有就是 org）的名稱查 ChangeTexture，有就換。
3. 兩者都沒有時，改用 mesh 本身的 XET（§1 的隱含 XET，`pAnimAniExt`）以目前動畫名稱查 aniData。

stage 1／2：只在有 `multiTexXET` 時，用 `GetMultiTex(stage)` 的貼圖，並把該 stage 的 ColorOp 設成 XET 裡的值。`abInUseTex[3]` 可以個別關掉 stage。

---

## 7. 線地圖（`linemap.py`）

### 7.1 檔案形式

`*LineMap*.lua`（HK 523 個，CRLF）只是一連串的平面呼叫：

```lua
g_pLineMap:SetLandHeight( -50 )
g_pLineMap:SetTeamStartPos( TRUE, D3DXVECTOR3(…), FALSE, 3 )
g_pLineMap:AddStartPos( 1, D3DXVECTOR3(…), TRUE, 0 )
g_pLineMap:AddLine_LUA { LINE_TYPE = LINE_TYPE["LT_NORMAL"], START_POS = D3DXVECTOR3(…), END_POS = …, … }
g_pLineMap:AddCameraData_LUA { … }
g_pLineMap:AddTrigger_LUA { TRIGGER_ID = 0, TRIGGER_DATA0 = { … } }
```

* 全域 `TRUE=1`、`FALSE=0` 來自 `Enum.lua`。
* **表格裡的布林鍵只吃數字**：`KLuaManager::GetValue(bool)` 只接受 number，非 0 為真。
* **方法參數**經 lua_tinker：`read<bool>` 接受 boolean 或 number；`read<int>` = `(int)lua_tonumber`。
* 未定義的全域變數是 nil。HK 有 4 處 `True`／`False` 大小寫拼錯，都是 camera 的 `FOCUS_UNIT`（`Velder_Market_Stage2_1_Linemap.lua` L177、`Velder_Market_Stage2_LineMap.lua` L459／464／469）。結果是 nil → 該欄位用預設值。`linemap.py` 會把它們計成 `undefinedGlobal(...)`。
* `linemap.py` 內建一個只支援這些語法的迷你 Lua 求值器；新 client 也可以直接用 wasmoon 執行（06）。

### 7.2 方法語意（client，`KTDXApp.cpp` L1688–1720、lm.h inline）

| 方法 | 參數 | client 行為 |
|---|---|---|
| `SetLandHeight(f)` | float | 地面高度（掉落判定用） |
| `SetTeamStartPos(bRed, vec3, bRight, lineIdx)` | | push 到紅隊或藍隊清單。HK 有一處只給 3 個參數（`Besma_Village_Linemap.lua` L2），缺的 lineIdx 讀成 0 |
| `AddStartPos(key, vec3, bRight, lineIdx)` | | `map[key] = …`，**同 key 後者覆蓋前者**（HK 1 處重複；另有 1 處 lineIdx 超出線數，client 不檢查） |
| `AddLine_LUA{…}` | 表格 | §7.3 |
| `AddCameraData_LUA{…}` | 表格 | §7.4 |
| `AddTrigger_LUA{…}` | 表格 | §7.5 |

### 7.3 `AddLine_LUA`（lm.cpp L203–468）

列舉值：

* `LINE_TYPE`：-1 INVALID、0 NORMAL、1 WALL、2 POTAL、3 HOLE、4 JUMP_UP_REL、5 JUMP_UP_ABS、6 BUNGEE、7 MONSTER_ROAD、8 UNIT_ROAD、9 OTHER_ROAD、10 CLIFF。
* `DUST_TYPE`：0 預設、1 WATER_SPLASH。
* `LINE_CAMERA_TYPE`：1 ABS、2 REL。
* `LINE_DIRECTION_OPTION`：0、1 LEFT、2 RIGHT。

欄位與預設值（完整清單見 `linemap.py make_line`）：

| 欄位 | 預設 | 欄位 | 預設 |
|---|---|---|---|
| LINE_TYPE | NORMAL | ENABLE | true |
| POTAL_GROUP | -1 | STOP_FACTOR | 1 |
| DUST_TYPE | 0 | BEFORE_LINE／NEXT_LINE | -1／-1 |
| CAN_DOWN | true | LINE_SET | -1 |
| SPEED、JUMP_SPEED_X/Y | 0 | TELEPORT_LINE | -1 |
| ENABLE_WALL_JUMP | false | MONSTER_ALLOWED、CAN_PASS | true |
| CLIFF_HEIGHT | 0 | CAMERA_INDEX | -1 |
| OTHER_ROAD_UP | false | TRIGGER_ID／TRIGGER_ON_LINE | -1／true |
| IS_UNDERWATER | false（true 會強制 DUST=WATER_SPLASH） | UNDERWATER_HEIGHT | 0 |
| UNDERWATER_BUOYANCY／RESISTANCE／ANIMSPEED | 0.6／0.8／0.9 | UNDERWATER_VARIANCEOXYEN | -1 |
| UNIT_COLOR_R/G/B | 0 | FORCE_CHANGE_COLOR | false |
| CHANGE_*_AFTER_CLEAR_* | -1 | JUMP_UP 方向（`ADD_LINEMAP_JUMPUP_DIRECTION`） | 0 |
| START_POS／END_POS | D3DXVECTOR3 | LINE_DEPTH | 0 |

行為：
* `LINE_DEPTH ≠ 0` → **整條線丟掉**（`LINKED_LINEMAP_JUMP_MONSTER_TEST` OFF；HK 6 條）。
* 線的索引 = 實際 push 的順序。`LINE_NUM` 欄位**不讀**（HK 18,093 處，比實際的線還多，因為被丟掉的線也有寫），所以不能拿來當索引。
* `FOOT_DUST_NAME`（9,266 處）、`LINKED_LINE`（27 處）也不讀：前者 lm.cpp 裡完全沒有；後者只在 OFF 的 `LINKED_LINEMAP_JUMP_MONSTER_TEST` 內。
* `START_POS == END_POS`：client 只有 ASSERT（release 版照樣加入，長度 0）。HK 有 2 條：`Elder_Secret_Boss_Linemap.lua` 的第 1、5 條。
* `MakeLine`：計算 min/max、方向向量、radian、長度。WALL 另外加進 `m_WallList`。
* 停用的線（ENABLE=false）HK 11 條。

**線群組**（`ReBuildLineGroup`，`X2OPTIMIZE_LINEMAP_LINEGROUP` ON 版本，lm.cpp L1735）：
1. 對每條「啟用且尚未分組」的線 i 開一個群組 `(start=i, end=i)`。
2. 往後走：只要 `next = cur.nextLine` 在範圍內、未分組、啟用，而且 `lines[next].beforeLine == cur`，就加入並更新 end。
3. 往前走：條件對稱（`lines[bf].nextLine == cur`），更新 start。
4. 每個成員的 `m_lineGroupID = (start, end)`；停用的線是 `(-1, -1)`。
5. 原版**不會**把起點 i 標成已分組（只標走到的線）。`linemap.py rebuild_line_groups` 照這個行為實作。

HK 統計：18,087 條線、7,210 個群組。類型分布：NORMAL 17,528、MONSTER_ROAD 221、POTAL 118、BUNGEE 86、JUMP_UP_REL 58、WALL 36、UNIT_ROAD 27、OTHER_ROAD 11、CLIFF 1、JUMP_UP_ABS 1。

### 7.4 `AddCameraData_LUA`（lm.cpp L154）

* `RELATIVE_EYE_POS_X/Y/Z` 三個都有 → REL：相對位置＋`CAMERA_REPOSITION_SPEED`（預設 100）。
* 否則 → ABS：`FOCUS_UNIT`、`EYE_POS`、`LOOKAT_POS`。
* 索引 = push 順序，由線的 `CAMERA_INDEX` 參照。HK 共 477 個：ABS 412、REL 65。

### 7.5 `AddTrigger_LUA`（lm.cpp L2600–2760，`WORLD_TRIGGER` ON）

* `TRIGGER_ID`（預設 -1；< 0 → 拒絕整個 trigger）、`TRIGGER_LOOP`（false）。
* 子表名稱 = 名稱＋流水號（`KLuaManager::BeginTable(name, i)` = `"%s%d"`），**都從 0 開始，遇到第一個不存在的就停**：
  `TRIGGER_DATA0`、`TRIGGER_DATA1`… 內再各自有 `TRIGGER_DATA_MESH0..`、`TRIGGER_DATA_LINE0..`、`TRIGGER_DATA_ETC0..`。
* 每個項目都有 `TRIGGER_ACTION`（列舉名稱字串，經 `LUA_GET_VALUE_ENUM`）與 `DELAY_TIME`（0）。

| 子表 | 共同欄位 | `TRIGGER_ACTION` → 讀取的欄位（預設） |
|---|---|---|
| MESH | `MESH_NAME`、`PLAY_TYPE`(1)、`ANIM_NAME`、`ANIM_SPEED`(1) | TAT_MESH_CHANGE_ANIM 1、TAT_MESH_CHANGE_SPEED 2 |
| LINE | `LINE_ID`(-1) | CHANGE_ENABLE 1 → `LINE_ENABLE`(true)；CHANGE_SPEED 2 → `LINE_SPEED`(0)；CHANGE_JUMPSPEED 3 → `LINE_JUMPSPEED_X/Y`(0)；CHANGE_CAMERA 4 → `LINE_CAMERA`(-1)；CHANGE_CANPASS 5 → `LINE_CANPASS`(true，存進 `m_bEnable` 欄位)；CHANGE_TELEPORT 6 → `LINE_TELEPORT`(-1，存進 `m_iCamera` 欄位) |
| ETC | – | PLAY_SOUND 1 → `LINE_SOUND`；DURATION_TIME 2（不讀額外欄位，只用 `DELAY_TIME`）；CAMERA 3 → `CAMERA_INDEX`(-1)／`CAMERA_DURATION`(0)；CAMERA_SHAKE 4 → `CAMERA_SHAKE_GAP`(0)／`CAMERA_SHAKE_DURATION`(0)；ACTIVE_LAYER 5 → `ACTIVE_LAYER_ID`(-1)／`FADE_TIME`(0) |

* 各列舉的 0 都是 `TAT_*_NONE`。
* HK 共 15 個 trigger。

### 7.6 Server 端（重寫 server 需要的全部）

原版 server 的線地圖讀取在 `XSLBattleField.cpp`（只用在戰場）：
* 先載入 `DungeonEnum.lua`、`DLG_Map_Enum.lua`，`g_pLineMap` 與 `g_pBattleFieldManager` 都綁成同一個 `CXSLBattleField`。
* `SetLandHeight`、`SetTeamStartPos`、`AddLine_LUA`、`AddCameraData_LUA` **全部是空函式**（註解「더미」= dummy）。
* 只有 `AddStartPos(key, vec, bRight, lineIdx)` 有作用（`LoadLineMapData_LUA` L450）：`m_mapMonsterStartPos[key] = {pos, bRight}`，**key 重複時記 log 並拒絕（先登錄者勝出，與 client 相反）**；另外 `m_mapLineIndexRandomStartPos[lineIdx].push(key)`。
* `Common/LineMap/XSLLineMap.cpp` 只被 CenterServer 專案引用，`LoadLineMap` 不會讀 Lua，實際上沒有用到。

依 U8，第一版不實作戰場封包，所以 server **目前不需要讀任何線地圖**。日後實作戰場時，只需要上面的 `AddStartPos` 語意；建議與 client 一致改成「後者覆蓋」並記 log（HK 只有 1 處重複）。

---

## 8. 特效腳本（`effectscript.py`）

下文簡稱：ps.h／ps.cpp = `KTDXLIB/KTDGParticleSystem.{h,cpp}`，mp.h／mp.cpp = `KTDXLIB/KTDGXMeshPlayer.{h,cpp}`（行號都是原始檔的行號）。

### 8.1 共用 tokenizer（ps.cpp `Tokenize` L5704／mp.cpp L3978，邏輯相同）

* 註解：`//` 與 `--` 到行尾。
* 分隔字元：空白、`( ) , { } "`；`=` 也是單獨的 token。
* 雙引號字串保留引號。若字串直接接在文字後面（`text"q"`），會黏成一個 token `textq"`（原版行為，`effectscript.py` 照做）。
* 第一個字元是數字或 `-` → REAL（`atof`）；其餘依關鍵字表分類（`DetermineTokenType`，比對前先轉大寫）。
* 任何錯誤都是 `throw`，**整個檔案中止**（已經建立的區塊會留下）。
* 最後一個 `}` 之後的 token 被忽略；HK 32 個檔案的結尾多了一個 `}`，所以這條規則一定要照做。

### 8.2 粒子系統文法（`CKTDGParticleSystem::Compile` L425）

```
ParticleSystem "名稱" 版本 {
  EventSequence "序列名" {
    屬性 = 值 ...        # 必須全部寫在事件之前，否則丟錯
    [Fade so] 時間 事件 = 值 ...
  } ...
}
```

* **值**：number 或 `Random(a, b)`；`XYZ(n,n,n)`、`XY(n,n)`、`RGBA(n,n,n,n)`（每個分量也可以是 Random）；`"字串"`；列舉名稱；`TRUE`／`FALSE`。
* **時間**：`Initial`（[0,0]，不可 fade）、`Final`（[0, Lifetime.max]）、`At t`（t 可為 Random → [a,b]）、`From a To b`（[a.min, b.max]）。
* **序列屬性**（完整型別表見 `P_KW`）：
  * 列舉：`SourceBlendMode`／`DestBlendMode`（D3DBLEND_*）、`CullMode`（D3DCULL_*）、`ParticleType`（PT_3D_PLANE 0、PT_2D_PLANE 1、PT_MESH 2、PT_SKINMESH 3）、`MeshRenderType`（RT_REAL_COLOR／CARTOON／CARTOON_BLACK_EDGE／CARTOON_COLOR_EDGE）、`BillboardType`（BT_ALL／NONE／X／Y／Z）。
  * 布林：UseLand、Trace、ZWriteEnable、ZEnable、ResolutionConvert、ApplyUnitScale、AlphaTest、ForceLayer。
  * 字串：Mesh、SkinMesh、ChangeTexXET、MultiTexXET、AniXET、TraceParticleList（可多個）、FinalParticleList（可多個）、AniName。
  * 數值：Lifetime、EmitRate、Spherical_EmitRadius/Azimuth/Polar、NumParticles、TriggerCount、TriggerTime、DrawCount、LandPos、Layer、ScrewValue、ScrewRotateSpeed。
  * 向量：Gravity、EmitRadius、EmitRadiusMin、Spherical_EmitRotation、BlackHolePos、LightPos、AddRotateRel。
* **事件**（16 種）：Size、Scale、EventTimer、Color、Velocity、Position、Rotate、DirSpeed、BlackHoleTime、ResetCrash、Crash、Texture、Tex0UV、Tex1UV、Tex2UV、Stretch。
  * 可以 fade 的：SIZE SCALE COLOR VELOCITY POSITION ROTATE DIRSPEED TEX0–2UV STRETCH CRASH RESETCRASH。
  * 其餘（BLACKHOLETIME、TEXTURE、EVENTTIMER）寫 `fade so` 會丟錯。
* **同名序列**：`m_TempletSequences[name] = seq`，**後者覆蓋前者**（ps.cpp L1316）。名稱比對大小寫敏感。

### 8.3 XMeshPlayer 文法（mp.cpp `Compile` L101）

```
XMESHPLAYER "名稱" 版本 {
  TEMPLET "樣板名" {
    屬性 = 值 ...
    Global|Die|Anim [Fade so] 時間 事件 = 值 ...
  } ...
}
```

* **區域**：`Global`（以物件存活時間計）、`Anim`（以動畫時間計）、`Die`（見 §9.3：HK 實際上不會執行）。
* **時間**：同粒子，但 `Final` 是一個旗標，執行時才換成實際的最終時間。
* **屬性**：
  * 列舉：LifeType（LT_PLAY_COUNT 0、LT_TIME 1、LT_MANUAL 2）、DieType、MeshType（X_MESH 0、X_SKIN_MESH 1）、RenderType（16 種 RT_*，§10.2）、CartoonTexType（CTT_NORMAL、CTT_RED）、CullMode（只認 CCW／CW／NONE 字串）、BillboardType。
  * 布林：UseDieEvent、ZEnable、ZWriteEnable、UseLand、Set_Land_Height_On_Start、CrashLand、UseSlashTrace、ForceLayer、ApplyUnitScale、AlphaTest。
  * 數值：PlayCount、LifeTime、DiePlayCount、DieLifeTime、OutLineWide、LightFlowWide、DrawCount、LandPos、Layer、ElasticCoeff、ElasticCoeff_X、Slash_Trace_Type、Slash_Trace_Curve_Type、Not_Check_Land_Time。
  * 字串：MeshName、ChangeTexXET、MultiTexXET、AniPackage、Slash_Trace_Texture。
  * 向量：LightPos、Gravity、BlackHolePos。
* **事件**（20 種）：AniName、AniSpeed、SlashTrace、Color、OutlineColor、Size、Position、Velocity、Tex0–2UV、Rotate、DirSpeed、BlackHoleTime、Crash、ResetCrash、LightFlowImpact、LightFlowPoint、Sound、Render_Type。
  * `TEXTURECHANGE` 是關鍵字但沒有對應事件，寫了會丟錯。
  * `AniName = "名稱", XAP_LOOP|XAP_ONE|XAP_ONE_WAIT`。
  * 可以 fade 的：CRASH COLOR OUTLINECOLOR SIZE POSITION VELOCITY TEX0–2UV ROTATE DIRSPEED LIGHTFLOWIMPACT LIGHTFLOWPOINT（已與 ps.h／mp.h 的 `FadeAllowed` 核對）。
* **同名樣板**：後者覆蓋（mp.cpp L769–778）。

### 8.4 載入清單（HK）

`CX2StateStartUp::LoadData`（X2StateStartUp.cpp L120–150；`INT_RESOURCE_DEVIDE` ON）：

| 系統 | 檔案（依序） |
|---|---|
| UI 粒子 Major／Minor | `UIMajorParticle.txt`（＋`UIMajorParticle_INT.txt`）／`UIMinorParticle.txt` |
| Game 粒子 Major | `GameMajorParticle.txt`、`GameMajorParticle2.txt` … `GameMajorParticle23.txt`、`GameMajorParticle_INT.txt` |
| Game 粒子 Minor | `GameMinorParticle.txt`、`GameMinorParticle_INT.txt` |
| UI XMeshPlayer Major／Minor | `UIMajorXMeshPlayer.txt`（＋`_INT`）／`UIMinorXMeshPlayer.txt` |
| Game XMeshPlayer Major／Minor | `GameMajorXMeshPlayer.txt`（＋`_INT`）／`GameMinorXMeshPlayer.txt` |

* **同名規則：後載入的覆蓋先載入的**（`CKTDGParticleSystem` L1232／L1319、`CKTDGXMeshPlayer::ProcessTempletBlock` L768–778：找到同名就 `SAFE_DELETE` 舊的再 `m_TempletMap[name] = new`），所以上表的載入順序有意義。
  * HK 粒子：同一系統內沒有重複（GameMajor 24 檔、GameMinor 2、UIMajor 2、UIMinor 1）。統計到的 245 個重複名稱都是跨系統的（不同 map），互不影響。
  * HK XMeshPlayer：14 個重複中有 **2 個在同一系統內**：`PET_SNOWBUMP_Attack_C_M01`、`Pengzzang_Attack_C_Explosion` 同時出現在 `GameMajorXMeshPlayer.txt` 與 `GameMajorXMeshPlayer_INT.txt` → **以 `_INT` 的版本為準**。其餘 12 個跨系統。（E3 更正：舊版寫「同一系統內沒有重複」。）
  * `Rena_A_TrapingArrow_Particle.txt`／`Rena_A_TrapingArrow_XMesh.txt` 不在任何載入清單中（client 原始碼與 4498 個 Lua 都沒有引用），是沒用到的資產；下面的統計有算進去。
* `X2Game.cpp` L1594 的 `REALTIME_SCRIPT_PATCH` 重新載入在 HK 是 OFF。

HK 統計：粒子 30 檔 10,399 個序列，XMeshPlayer 7 檔 3,483 個樣板，錯誤 0。另外 3 個 `.txt`（`GameOption*.txt`、`bossraid_dummy.txt`）不是特效腳本。

---

## 9. 執行期語意

### 9.1 固定步長與特效的累積更新

* `CKTDXApp` 固定步長 `m_fConstElapsedTime = 1/85 s`（`DOWN_FRAME_TEST` OFF）。實際經過時間不足 1/85 就 Sleep 後跑一步；超過就迴圈追趕（`X2OPTIMIZE_SIMULATION_LAG_LIMIT`：落後超過 1 秒就放棄追趕）。
* `X2OPTIMIZE_NPC_ADAPTIVE_FRAME_MOVE` ON：只有追趕迴圈的**最後一步** `m_bFinalFrame = true`。
* 粒子序列與 XMeshPlayer 實例（`X2OPTIMIZE_PARTICLE_AND_ETC_SIMULATION` ON）：每一步都把 dt 加進 `m_fAccumElapsedTime`；不是最後一步（且沒有設 `m_bPerFrameSimulation`）就直接 return；最後一步才用累積的 dt 更新一次。新 client 可以照做（每個 render frame 更新一次特效，dt = 累積值）。

### 9.2 粒子

序列預設值（建構子 ps.cpp L2682）：
* ParticleType PT_3D_PLANE、Billboard BT_ALL、ZEnable／ZWrite true。
* SrcBlend SRCALPHA、DestBlend **DESTALPHA**（HK 每個序列都有寫 DestBlendMode，所以實際不會用到這個預設）、Cull NONE。
* MeshRenderType RT_REAL_COLOR；Lifetime／EmitRate／EmitRadius／Gravity 皆 0；NumParticles 0。
* TriggerTime -1、TriggerCount -1、DrawCount 1、ScrewValue -1、ScrewRotateSpeed 10、ScaleFactor (1,1,1)、ApplyUnitScale true、UseLand false、LandPos 0。

**序列每次更新**（`CParticleEventSequence::OnFrameMove` L2941）：
1. `LatencyTime > 0` → 扣掉 dt 就 return。
2. Trace：`gap = pos - oldPos`。
3. 序列速度 `m_vVelocity ≠ 0` → 依 AxisAngle（yaw=y, pitch=x, roll=z，度）旋轉後移動序列位置。
4. TriggerTime ≠ -1 且 `time ≥ TriggerTime` → EmitRate 歸零；不是 TriggerWait 且沒有粒子 → 刪除。TriggerCount 同理（以已發射數 `m_Count` 比較）。
5. `time += dt`；更新每顆粒子：
   * `CParticle::OnFrameMove`：`age += dt`；`eventTimerOld = eventTimer; eventTimer += dt`。`age ≥ lifetime` → 死亡，並在死亡位置建立 FinalParticleList 的每個序列。
   * 位置：`pos += accumPos`（依 AxisRotate 旋轉）`+ positionGap`；DirSpeed ≠ 0 時沿 `(1,0,0)` 經 `rotate+rotateLocal` 旋轉後的方向前進；再加 BlackHole 速度 × dt。
   * 活著的粒子：Trace 時 `pos += gap`；重力 `v += g·dt`、`accum += ½·g·dt²`（g 每次取 Random）；BlackHoleTime > 0 時 `blackHoleSpeed = (blackHolePos - pos) / blackHoleTime`；LookPoint 朝向。
   * 接著 `RunEvent`（§9.2.1）。
   * UseLand：`y < landPos` → `y = landPos`；若 `vy < 0`，`|vy| ≤ 50` 時歸零，否則 `vy *= -0.5`。
6. 發射：`n = EmitRate.random × dt`，小數部分累積到 `m_fNumNewPartsExcess`，超過 1 時補發；受 NumParticles 上限與 TriggerCount 限制。

**新粒子**（`CreateNewParticle` L4995）：
* 壽命 = `Lifetime.random`。
* 位置：
  * `Spherical_EmitRadius.max ≠ 0` → 球座標 `(r·cosA·cosP, r·sinP, r·sinA·cosP)`，再經 SphericalEmitRotation（弧度）與 AxisAngle（度）旋轉。
  * 否則若 EmitRadiusMin ≠ 0 → `PARTICLE_EMIT_REGION_TEST` ON：每軸 50% 機率在 `[EmitRadius.min, EmitRadiusMin.min]`、50% 在 `[EmitRadiusMin.max, EmitRadius.max]`。
  * 否則 = `EmitRadius.random`，經 AxisAngle 旋轉。
* 執行樣板中 `ActualTime.min == 0` 的所有事件一次（dt=0）。
* `rotate += AddRotate + AddRotateRel`；建立 TraceParticleList 序列並跟隨；PT_SKINMESH 建立 SkinAnim 播第 0 個動畫（LOOP）。

#### 9.2.1 事件觸發與 fade（`RunEvent` L5402）

先跑樣板序列的事件，再跑實例自己的事件。`old`／`new` = 粒子的 eventTimerOld／eventTimer。

* **非 fade**：`old < min ≤ new`，或 `min == 0 && old == 0` 時觸發一次。
* **fade**：`new ≥ min && old < max` 時每次都執行：
  * 第一次（`old ≤ min`）先抽一個最終值 `final = value.random`。
  * `new ≥ max` → 直接設成 final。
  * 否則 `ratio = (new − max(old,min)) / (max − max(old,min))`，夾在 [0,1]，`cur += (final − cur) × ratio`。這等於「從進入區間時的值線性插值到 final」。
* Velocity 另外用 `X2OPTIMIZE_PARTICLE_AND_ETC_SIMULATION_VELOCITY_ACCUM_BUG_FIX`（ON）精確積分位移：每次速度改變前，先用舊速度把位移累積到該時間點（`UpdateVelocityAccumPosAndEventTimer`）；fade 時以兩個半步更新速度；`RunEvent` 結束時再累積到 `eventTimer`。下一次 `CParticle::OnFrameMove` 才把累積位移加到位置上。

### 9.3 XMeshPlayer 實例（mp.cpp L1580–2560）

* 狀態 IS_PLAY → IS_DIE。`PlayEnd()` 直接設 IS_DIE（`UseDieEvent` 功能已在原始碼註解掉）。因為 `VELOCITY_ACCUM_BUG_FIX` ON，IS_DYING 的處理被 `#ifndef` 掉，**`Die` 區域的事件在 HK 永遠不會執行**。
* `PlayProcess`：
  * `globalTime += dt`。
  * LT_PLAY_COUNT：
    * 靜態 mesh：`aniTime += dt × aniSpeed`，超過 XET aniData 的 `aniMaxTime` 時 playCount+1 並歸零，達到上限就結束。
    * 蒙皮：`aniTime` = SkinAnim 目前時間，動畫結束時 +1。
  * LT_TIME：`nowLifeTime ≥ maxLifeTime` 就結束。
  * LT_MANUAL：不會自己結束（finalTime = 999999）。
  * CrashLand：在 `NotCheckLandTime` 之後碰到地面 → 結束（`RAVEN_WEAPON_TAKER` ON：改成 IS_DYING_BY_CRASH）。
* `RunEvent`：只在 IS_PLAY 時執行。Anim 事件用 `aniTime`／`aniTimeBefore`，Global 事件用 `globalTime`／`globalTimeBefore`。觸發條件同 §9.2.1，但 Global 非 fade 的「起點」條件是 `min == 0 && globalTime == 0`。`Final` 事件的時間 = 動畫長度（Anim）或 finalTime（Global）。
* 移動：
  * 重力（`FIX_XMESH_PLAYER_GRAVITY_ERROR_TEST` ON）：有 MoveAxisAngle 時，重力先轉到物件的局部座標再加。
  * `pos += accum`（依 MoveAxisAngle 旋轉；ParabolicCurve 時 rotate 跟著移動方向）。
  * UseLand：落地反彈 `vy *= -ElasticCoeff.random`（`|vy| ≤ 50` 時歸零）；CrashLand 時不反彈。

### 9.4 SkinAnim（`KTDGXSkinAnim`）

* 播放類型：XAP_LOOP 0、XAP_ONE 1、XAP_ONE_WAIT 2；狀態：STOP、PLAYING、WAIT。
* `OnFrameMove`（PLAYING）：`AdvanceTime(dt)` 後讀 track 位置作為 `curTime`（夾在 [0, max]）。當 `curTime > maxTime − transitionTime` 時：
  * LOOP：`ChangeAnim(同一個)`，計數 +1。
  * ONE：變成 STOP（不畫）。
  * ONE_WAIT：變成 WAIT（停在最後的姿勢，之後 dt=0）。
* `ChangeAnim(pAS, transition, startTime)`：
  * 雙 track 交叉淡化，長度 `transitionTime / playSpeed`；沒有 transition 時 1e-5 秒。`ANIMATIONCONTROLLER_FIX` ON：兩個 track 的事件都清掉，新 track 從 speed=0、weight=0 開始。
  * `maxTime = period`。
  * transitionTime 規則：有物件的動畫 XET aniData 時，`transitionTime = max(aniData.transitionTime, maxTime/20)`。原始碼先寫「0 → max/10」，但下一行立刻被覆蓋，所以 **0 的結果是 max/20**。沒有 aniData 時 `maxTime/10`。最後 `FIX_SKIN_ANIM_ONE_WAIT_BUG` ON：至少 0.03 秒。
* 動作位移：名稱等於 moveBone（預設 `Bip01`）的 frame，每次更新取其 local 矩陣的 `_41/_43` 差值作為 `motionOffset`；`applyMotionOffset` 時把 X/Z 歸零（位移交給遊戲邏輯）。`MOVE_BONE` ON：clone frame 可以額外加 Y。
* 特定骨頭縮放：clone frame `m_bScale` 時，在 combined 左乘 `scale(m_vScaleRel)`；`m_bApplyChild` 時子骨頭也套用。`JIGGLEBONE_TEST` ON：有晃動骨頭時走另一個彈簧版本（h L515 之後）。
* 畫：每個 model mesh 的每個 draw frame（§4.4），alpha 物件延後畫。

---

## 10. Shader（`.fx`）與 renderer → WGSL（`fxinfo.py`）

### 10.1 檔案

| 檔案 | 使用者 | 內容 |
|---|---|---|
| `XRenderer.fx` | `CKTDGXRenderer`（全部 3D mesh） | 19 個 technique（以名稱表 L16 對應 `RENDER_TYPE`；檔案內的排列順序不同，不影響），12 張 VS 表 |
| `RenderState.fx` | `CKTDGGrayScale`（`DeviceShader`） | `RenderState` technique 14 個 pass（灰階 PS_BW／PS_INVERSE_BW 等）、舊版卡通 VS |
| `XPostEffect.fx` | `CKTDGPostEffect` | PostEffectTest／Depth／Filter（水平＋垂直高斯 2 pass）／DOF／Filter01，vs/ps_2_0 |
| `GCSkin.fx` | （KTDXLIB 未引用） | GC_SKIN_TECH／GC_OUTLINE_TECH，可以不移植 |

全部是 cp949 註解的明文 HLSL。`fxinfo.py md <file>` 可以產生 technique → pass → 狀態的完整表格，作為移植的檢查清單。

### 10.2 XRenderer 的參數與 VS 選擇

* 參數：`g_amWorldPalette[20]`、`g_iShaderIndex`、`g_mViewProj`、`g_mWorldViewProj`、`g_Color`、`g_LightPos`、`g_OutLineColor`、`g_fOutLineWide`、`g_fLightFlowImpact`、`g_LightFlowPoint`、`g_fLightFlowWide`、`g_TexOffSet01`（stage0 xy、stage1 zw）、`g_fTexOffSet2X/Y`、霧：`g_fFog`、`g_fEye`、`g_fColor`、`g_fDensity`、`g_bFog`。
* VS 表索引 `g_iShaderIndex`（`_CommitChanges`）：
  * `bones = min(maxSkinningVertices, 4)`；0 = 非蒙皮（用 `g_mWorldViewProj`），1–4 = 每頂點影響數。
  * 有霧時 +5（10 項的表：0–4 無霧、5–9 有霧）。
  * LIGHT_FLOW 類只有 5 項（沒有霧）。
* 蒙皮 VS（`VS_Skin`）：索引用 `D3DCOLORtoUBYTE4`；1 骨頭 = 單一矩陣；2–3 = 依權重加總；4 = 前 3 個權重加上 `1 − Σ` 給第 4 個。
* 霧：`max(fog.x + |wPos − eye|·fog.y, fog.z + wPos.y·fog.w) − density`；`fog = (far/(far−near), −1/(far−near), …)`（`BeginRender` L330 起，X／Y 兩組 near/far）。

### 10.3 Technique 重點

| technique（RT_） | pass | VS | 固定管線狀態摘要 |
|---|---|---|---|
| REAL_COLOR (0) | 1 | RealColor：`diffuse = g_Color`，UV0/1/2 = uv + 各自的 offset | stage0 = tex × diffuse（color 與 alpha）；stage1/2 SelectArg1(Current) |
| CARTOON_BLACK_EDGE (1) | 2 | p0 Cartoon：`Tex1 = dot(N, normalize(lightPos))`（兩個分量相同）→ 取樣 1D 卡通漸層貼圖 | p0：stage0 tex × diffuse；stage1 = Current × 卡通貼圖（AddressU Clamp）。p1 外框：頂點沿法線外推 `g_fOutLineWide`、TFACTOR 黑色 0xff000000、**CullMode CW**（只畫背面） |
| CARTOON_COLOR_EDGE (2) | 2 | 同上；外框顏色 = `g_OutLineColor` | |
| CARTOON (3) | 1 | Cartoon | 同 1 的 p0 |
| ADD_CARTOON_BLACK_EDGE／ADD_CARTOON_COLOR_EDGE／ADD_CARTOON (4–6) | | | stage1 ColorOp = **Add**（其餘同 1–3） |
| BLACK_EDGE／COLOR_EDGE (7–8) | 1 | 只有外框 | |
| LIGHT_FLOW_WORLD_X/Y/Z/POINT、LOCAL_X/Y/Z/POINT (9–16) | 1 | `alpha = g_Color.a / (1e-5 + |座標 − impact| / wide)`（POINT 用距離），WORLD 用世界座標、LOCAL 用模型座標 | AlphaBlend SrcAlpha/DestAlpha，alpha = Current + Diffuse |
| CARTOON_FADE (17) | 1 | RealColor | stage0 BLENDDIFFUSEALPHA(tex, diffuse)，alpha disable |
| CARTOON_FADE_NONTEX (18) | 1 | RealColor | 只用 diffuse |

* 卡通漸層貼圖（`CARTOONTEXTYPE` → stage 1）：
  * CTT_NORMAL `CartoonNormal.bmp`、CTT_RED `CartoonFire.BMP`、GREEN `CartoonGreen.bmp`、VIOLET `CartoonViolet.bmp`。
  * NORMAL_COUNTER `CartoonCounterLight.bmp`、DAMAGE `CartoonDamage.bmp`、INVINCIBLE `CartoonInvincible.bmp`、PETRIFIED `CartoonPetrified.bmp`、SKYBLUE `CartoonSkyBlue.bmp`、SCARLET `CartoonScarlet.bmp`。
* Effect 用 `D3DXFX_DONOTSAVESTATE`：pass 沒有設定的狀態沿用目前的裝置狀態（alpha blend、Z、cull 由物件的 RenderParam 透過 `CKTDGStateManager` 設定）。WGSL 移植時要把這些狀態做成 pipeline key。
* 移植方式：
  * 固定管線的 texture stage（ColorOp／AlphaOp）全部改寫成 fragment shader 的運算。
  * 外框 pass = 同一個 mesh 用 front-face culling 再畫一次。
  * D3D 的 row-vector `mul(v, M)` 在 WGSL 要轉置或改成 `M * v`。

---

## 11. 工具與重現

| 指令 | 說明 |
|---|---|
| `python3 xfile.py tree｜templates｜json <file>`、`stats <dir|kom…>` | `.X`（bin/txt/bzip）解析；`stats` 遇到 KSM/KME 會計數後跳過 |
| `python3 mszip_inflate.py` | 給 `xfile.py` 用的 inflate（D3DX stored block 怪癖） |
| `python3 kogmesh.py info｜json [--full] <file>`、`stats <kom…>`、`selftest` | KME／KSM（含 `collision`／`attack`）／KAC／XET／TET |
| `python3 effectscript.py json｜check <file…>`、`stats <kom…>`、`selftest` | 粒子／XMeshPlayer 腳本；錯誤訊息與 client 相同並附行號 |
| `python3 linemap.py json <file>`、`stats <files/dirs>`、`selftest` | 線地圖（client 語意、預設值、線群組） |
| `python3 fxinfo.py json｜md <file.fx>`、`selftest` | `.fx` 的參數、VS 表、technique／pass／狀態 |

全資產驗證（2026-12，/tmp/assets/data 178 KOM）：

| 工具 | 範圍 | 結果 |
|---|---|---|
| `xfile.py stats` | `.x` 13,307 個成員、`.y` 13,148 個成員 | errors 0 |
| `kogmesh.py stats` | KSM 1,033、KME 109、XET 4,552、TET 1,247 | errors 0 |
| `effectscript.py stats` | 粒子 30 檔／10,399 序列；XMeshPlayer 7 檔／3,483 樣板 | errors 0（另 3 個非特效 `.txt` 正確判定為 not_effect） |
| `linemap.py stats /tmp/hk/lua` | 523 檔、18,087 線、7,210 群組、37,182 startPos、2,368 teamStart、477 camera、15 trigger | errors 0 |

---

## 12. TS／WebGPU 實作要點

1. **資產層**：`readAsset(name)` → 依 magic 分派：`KSM `／`KME `／`KAC `／`XET `／`TET `／`xof `。輸出統一的 `Skeleton{frames[]}`、`MeshPart{vertices, indices, material, bones?}`、`AnimSet{name, tps, playback, channels[]}`。
2. **inflate**：自己寫（約 200 行），stored block 只讀 LEN（§2.2）。
3. **骨架／動畫**：CPU 端算 frame combined（row-vector 慣例），GPU 端做 4 影響蒙皮。palette 不必受限於 20（WebGPU 用 storage buffer）。
4. **碰撞**：照 §4.4 的前綴與排序規則建立 collision／attack 清單，並保留 GUARD 插在最前面的順序（判定時先檢查 GUARD）。
5. **貼圖**：TextureFilename 照 05 §4.5 查 KOM（.dds/.tga/.bmp），依 §6.4 套用 XET。
6. **特效**：腳本解析直接移植 `effectscript.py`（表格驅動）。更新依 §9.1 每個 render frame 一次，fade 用 §9.2.1 的公式。
7. **線地圖**：移植 `linemap.py`（或用 wasmoon 執行並綁定同名方法），預設值見 §7.3。**server 目前不需要**（§7.6）。
8. **Shader**：19 個 technique 改寫成 WGSL（一個 uber-shader 加上 render type 與蒙皮數的 override constants 即可），外框 = 第二個 pipeline（front-face cull）。
