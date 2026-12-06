# 05 — 資產：KOM 封裝、XORCRC、LuaJIT、Config、General.ess、item.kim

> 對象：`kaze170/Els_HK_2014-03-13` 的 `data/`（HK 客戶端 2014-03-13）＋發行版 `data/x2.exe`。
> 權威順序：**x2.exe 編譯後的程式碼 > 原始碼 > 其他**（見 08）。本文件每一條都標出驗證來源：
> 「exe」= 在 `x2.exe.c` 找到對應程式；「src」= 原始碼；「資產」= 用真實檔案逐 byte 驗證。

## 0. 摘要（給 TS 重寫）

| 主題 | 結論 | 驗證 |
|---|---|---|
| 容器 | 173 個 `*.kom`（`datai001–023` + `data001–150`），97,893 個成員，解壓後 4,707 MB／儲存 2,170 MB；**成員名稱不分大小寫全域唯一**（重複 = 0） | exe＋資產 |
| KOM 格式 | 72 byte 標頭 + cp950 XML 目錄 + 依序排列的成員資料；全部成員都是 zlib | src＋資產（重建 byte-identical） |
| 加密 | `Algorithm="2"` = zlib 之後再做 XORCRC（金鑰 = 小寫成員名 + 壓縮後大小）；4498 lua + 40 txt + 1 kim | exe＋資產 |
| Lua | KOG 版 LuaJIT 2.0.2 bytecode，標頭 `1B 4B 4C 81`；**client 已移除 parser，只吃 bytecode** | exe＋資產 |
| 設定 | exe 寫死讀 `Config_HK_SERVICE.lua`（在 `datai015.kom`），裡面是 channel IP `202.80.109.178:9400` | exe＋資產 |
| 改 IP | 反編譯 → 改字串 → 用官方 LuaJIT 2.0.2 `-b -s` 編譯 → 改標頭 → `kom_pack.py replace`；已實測 round-trip | 資產 |
| 完整性檢查 | 發行版 exe **沒有** CheckKom（HTTP + SHA1）程式；重新封裝的 KOM 可以直接用 | exe |
| 字串表 | `General.ess`：UTF-16LE，每個 code unit XOR 0x10，30,584 筆 | exe＋資產 |

---

## 1. `data/` 目錄內容（HK 資產 repo）

| 類別 | 檔案 | 說明 |
|---|---|---|
| 執行檔 | `x2.exe`（+ `x2.exe.c`、`x2.exe.h` 只用於分析） | 2026-11 重編版本（08 §1） |
| KOM | `datai001.kom`–`datai023.kom`、`data001.kom`–`data150.kom` | 173 個，全部都要存在（§4.3） |
| DLL | `bdcap32 bdvid32 bugtrap bugtrapu d3dcompiler_43 d3dcsx_43 d3dx9_43 dbghelp findh fmodex knccrashrpt kncfirewall mailmime mailsmtp mfc100u msvcp100 msvcr100 usp10 xactengine3_7 xapofx1_5 xaudio2_7` | ⚠️ `bdcap32.dll` **不在白名單**，啟動時會被刪掉（§4.2） |
| 字型 | `2002lkog.ttf dft_p7.ttc dft_p7u.ttf h2hdrm.ttf msjh.ttf msjhbd.ttf` | `Config_HK_SERVICE.lua` 用 `InstallFont` 安裝 `DFT_P7.TTC`／`msjh.ttf`／`msjhbd.ttf` |
| 字串表 | `general.ess`（1,655,540 B） | §8 |
| 著色器 | `x2.fx` | 鬆檔（另有 4 個 `.fx` 在 KOM 內） |
| 鬆散圖片 | `dlg_first_loading{0,1}[_hk/_tw][_event/_spare_*].tga`、`dlg_first_loading{0,1}_hk.tet`、`dlg_new_unit_background0{1,2}[_hk/_tw].tga`、`dlg_sever_select_background0{1,2,3}.tga`、`dlg_ui_ad[_hk/_tw][_event].tga` | 開機畫面 / 選伺服器背景 |
| 其他 | `TutorSystem.lua`（3 bytes，只有 UTF-8 BOM）、`movie/`、`music/`、`ui/` | `TutorSystem.lua` 是空檔（parser 已移除，文字 Lua 本來就無法執行，§6.2） |

---

## 2. KOM v0.3 檔案格式（src: `X2Patcher/kom.cpp Komfile::Save/Open`、`KTDXLIB/KGCMassFileManager.cpp LoadMassFile`；資產驗證）

### 2.1 位元組配置（little-endian）

| 偏移 | 大小 | 欄位 | 值 / 規則 |
|---|---|---|---|
| 0 | 52 | magic | `"KOG GC TEAM MASSFILE V.0.3."` + NUL 補滿 52 bytes（原版 writer 的 `char magicword[52]`；loader 的 `MASSFILE_HEADER.strVersionInfo` 是 `char[50]`，版本號由 `[23]`、`[25]` 字元取出 → 0,3） |
| 52 | 4 | count | 成員數 |
| 56 | 4 | compressed | 永遠 `1`（writer 寫 `unsigned int compress = 1`；loader 依此決定是否 `uncompress`） |
| 60 | 4 | filetime | **所有成員 `FileTime` 值相加（mod 2³²）**（`Komfile::GetFileTime`） |
| 64 | 4 | adler32 | **XML 目錄**本身的 Adler-32 |
| 68 | 4 | xmlLen | XML byte 數 |
| 72 | xmlLen | XML | cp950 文字，見 §2.2 |
| 72+xmlLen | Σ CompressedSize | 成員資料 | 依 XML 順序首尾相接，無對齊、無間隙 |

### 2.2 XML 目錄（writer 的固定格式，逐字元）

```
<?xml version="1.0"?><Files><File Name="AttractionRandomItemData.lua" Size="812" CompressedSize="281" Checksum="8bdc8f08" FileTime="8bdc8f08" Algorithm="2" /><File .../></Files>
```

- 屬性順序固定：`Name Size CompressedSize Checksum FileTime Algorithm`；`Checksum`／`FileTime` 為 `%08x` 小寫。
- **`Checksum` = `FileTime` = 儲存 bytes（壓縮後、若 alg 2 則加密後）的 Adler-32**（資產：`datai015`、`data002`、`data036` 共 1,359 個成員逐一重算成立；loader 不檢查它，§2.3）。
- 成員順序 = `std::map<std::string>` 順序 = **名稱的 byte 字典序**（大小寫敏感，`'C' < 'a'`）。
- 檔名編碼 cp950（HK/TW 繁中）；實際上全部成員名都是 ASCII。

### 2.3 Loader 實際讀取的東西（exe `KGCMassFileManager::AddMassFile` L299222；src `LoadMassFile` L1696-1960）

- 只讀 XML 的 `Name`、`Size`、`CompressedSize`；**不讀 `Algorithm`、`Checksum`、`FileTime`**，也不驗 Adler-32。資料偏移由 `72 + xmlLen` 開始累加 `CompressedSize`。
- 名稱轉大寫後放進 `std::unordered_map<std::wstring, SMassFileIndex>`（FNV-1a 32 位元 hash，對 UTF-16 bytes 計算，seed `0x811C9DC5`、prime `16777619`）。
- 讀成員：`header.compressed != 0` → 一律 `uncompress()`。有 130 個成員剛好 `Size == CompressedSize`，**仍然是 zlib**（資產：`data002.kom` 抽查），不能當成未壓縮。
- 加密與否**不看 XML**，由呼叫端決定（`LoadAndDoMemory(..., bEncryption)` 等，§3.3）。所以替換成員時，**必須保持原本的 Algorithm**。

### 2.4 重建驗證

`_rewrite/tools/kom_pack.py selftest` 用原始儲存 bytes 重新產生整個 KOM：`datai015.kom`（21 成員）、`data002.kom`（1,171 成員）、`data036.kom`（167 成員，含 `item.kim`）全部 **byte-identical**。所以 §2.1–2.2 的規則是完整的。

---

## 3. 成員編碼

### 3.1 演算法

| Algorithm | 儲存內容 | 成員 |
|---|---|---|
| `0` | `zlib(plain)` | 其他 93,354 個（dds/tga/x/y/ogg/xet/tet/wav/…） |
| `2` | `XORCRC(zlib(plain), name)`（**先壓縮再加密**，`X2OPTIMIZE_ENCRYPT_AFTER_COMPRESS`） | 4498 `.lua`、40 `.txt`（粒子／XMeshPlayer 定義）、1 `item.kim` |

zlib：觀察到的是 level 6（`789c`）。用其他實作重壓不一定 byte 相同（例：`DamageEffect_INT.lua`），但 client 只呼叫 `uncompress`，**任何合法 zlib stream 都可以**。

### 3.2 XORCRC（src `KTDXLIB/KTDXCommonFunc.h` `XORCRCDecrypt`；exe `s_aiXorKeys` L37018）

```
K   = [0xCC3D4FFB, 0x593CDEAF, 0xCF4235DE, 0xDE34BD78, 0x52B34A75]   // XOR_KEY30,42,14,22,40（exe 以 int 顯示：-868397061, 1497161391, …）
KEY1 = LE32(K[i] ^ 0x38D2DFA4) for i in 0..4                        // XOR_KEY49；共 20 bytes
T    = 標準 CRC-32 表（reflected, poly 0xEDB88320）

prefix = []
for ch in lower(name):                 // std::tolower(wchar, locale)；ASCII 即 a-z
    prefix += [ch & 0xFF];  if (ch >> 8) prefix += [ch >> 8]     // 高位元組非 0 才放
n = len(encryptedBuffer)               // = CompressedSize（MFI_COMPRESSEDDATA 時）
for i in 0..3: if n == 0 break; prefix += [n & 0xFF]; n >>= 8     // 只放到最高的非 0 byte
crc = 0xFFFFFFFF
for i, b in prefix: crc = (crc >> 8) ^ T[(crc & 0xFF) ^ b ^ KEY1[i % 20]]
r   = len(prefix) % 20;  key = KEY1[r:] + KEY1[:r]

// 解密（CRC.CalculateAndDecrypt）
for i, c in buf:
    comp   = (crc & 0xFF) ^ key[i % 20]
    stored = c ^ 0xFF ^ comp
    e      = T[stored]
    out[i] = (e & 0xFF) ^ comp
    crc    = (crc >> 8) ^ ((e & 0xFFFFFF00) | stored)
```

- **加密**是反運算：CRC 表的低位元組是 0–255 的排列，`stored = invLow[p ^ comp]`、`c = stored ^ 0xFF ^ comp`，CRC 更新相同（`kom_pack.py xorcrc_encrypt`，round-trip 驗證）。
- 用哪個名稱：`LoadAndDoMemory_ErrorCode` 在 `MASSFILE_MAPPING_FUNCTION` 下，`.lua` 用 `Info->strFileName`（**KOM 內的實際成員名**，經 MassFileMapping 後是對應到的那個檔名），其他用呼叫時傳入的檔名。因為會轉小寫，大小寫不影響。

### 3.3 由呼叫端決定是否解密

`CKTDXApp::LoadAndDoMemory_ErrorCode(pLuaManager, pFileName, bEncryption)`（src `KTDXApp.h` L530-640）：
`LoadDataFile(name, true, bKeepCompressedData = bEncryption)` → 若 `bEncryption`：對壓縮資料 `XORCRCDecrypt(size = compressedSize)` → `uncompress` → `DoMemoryNotEncrypt`。
`item.kim` 由 `CX2ItemManager` 用同一套流程載入（XORCRC 後 `DoMemoryNotEncrypt`）。

---

## 4. Client 啟動時的資產處理（exe `CX2Main` 初始化，`x2.exe.c` L528014–528620；src `X2Lib/X2Main.cpp`）

### 4.1 刪除指定鬆檔（exe L528370-528390）

`1.docx`、`unomap01.tga`–`unomap03.tga`、`nui_kenage_hair.tga`、`nui_kenage_cloth.tga`、`nui_kenage_body.tga`、`motion_unohound.x`、`motion_elemental_kenaz.x`、`bdcap64.dll`、**`item.kim`**（防止用鬆檔蓋過 KOM 內的 item.kim）。

### 4.2 `DeleteOtherFile`：刪除不在清單內的 KOM / DLL（exe L528391-528401、函式 L553454）

- 從目前工作目錄 **遞迴** 掃描（`FindFirstFileW("\\*.*")`，遇到目錄就遞迴，略過 `.`／`..`）。
- 副檔名（轉大寫）為 `KOM`、`KOM_`、`DLL` 時，檔名轉大寫後若不在 `m_KOMList`／`m_DLLList` 內就刪除。
- **DLL 白名單（47 個，exe 為準）**：`d3d9 d3dx9_43 d3dcsx_43 D3DCompiler_43 xactengine3_7 XAPOFX1_5 XAudio2_7 dbghelp FindH KncCrashRpt KncFirewall MailMIME MailSMTP msvcp100 msvcr100 usp10 bdcore32 vcomp90 BugTrapU BugTrap fmodex asc_com asc_dh asc_fse asc_intg asc_mmgr asc_unp fse_base fse_fact fse_pe gfs_base gfs_fact gfs_file gfs_mem gfs_os gfs_proc gfs_util ehsvc psapi v3pro32s AhnUpCtl AhnUpGS HSInst V3Hunt V3InetGS bdvid32 mfc100u`（皆 `.dll`）。
- 影響：
  - 資產 repo 的 `bdcap32.dll` 不在白名單 → 第一次啟動就被刪（無害）。
  - 在 Wine / DXVK 下執行原版 client 時，除 `d3d9.dll` 外的 wrapper DLL（例如 `dxgi.dll`、`d3d11.dll`）放在遊戲目錄（含子目錄）會被刪掉；要放在 Wine prefix 的 system32 或用 DLL override。
  - 自製 KOM 必須用清單內的檔名（不能新增 `data151.kom`）。

### 4.3 KOM 載入清單與順序（exe L528014 建清單、L528582 迴圈）

```
datai001.kom … datai023.kom   （23 個）
data001.kom  … data150.kom    （150 個）
```

> 原始碼 `X2Main.cpp` L775-800 是 `ONLY_INT_KOM "dataINT.kom"` + `data001–150`；**發行版 exe 不同，以 exe 為準**。

`AddMassFile(path)` 開檔或 XML 解析失敗、**或任何成員名（大寫後）與已載入成員重複**（log `"(X) is duplicated"`）時回傳 NULL；呼叫端遇到 NULL 會執行 `MEMORY[0] = 1` 刻意當機。所以：

1. 清單中 173 個 KOM **每一個都必須存在**且可解析（空的 KOM：count 0、XML `<?xml version="1.0"?><Files></Files>` 即可）。
2. 成員名稱必須 **全域唯一**（不分大小寫）。要覆蓋某個成員只能 **在原 KOM 內替換**，不能放到另一個 KOM。

### 4.4 之後的初始化順序（exe）

`LockMassFileMap` → `DLLManager::Init` → `RegisterLuabind` → `LoadLuaEnum`（`Enum.lua`、`DungeonEnum.lua`、`MassFileMappingList_HK.lua`、`StringID_def.lua`）→ `MassFileMapping()`（此時還沒有伺服器時間，不會套用任何對應，§4.6）→ 讀 `Config_HK_SERVICE.lua`（§7）。

### 4.5 檔案查找規則（exe `KGCMassFileManager::LoadDataFile` L300437；src `MASS_FILE_FIRST`＋`_SERVICE_`）

- 一般資源查找（`LoadDataFile(wstring)`）：名稱轉大寫 → FNV-1a 查 `m_mapMassFile` → 找到就 `GetMemberFile`，找不到記 error log（`.TET` 例外不記）。**服務版沒有鬆檔 fallback**，遊戲目錄放同名檔案不會覆蓋 KOM。
- `LoadDataFile_LocalFile` 只讀磁碟鬆檔，exe 內只有 3 個呼叫者：`CX2InstanceData::OpenScriptServerGroupFile`（記住的伺服器群組）、`CX2GameOption::OpenScriptFile`、`CX2TutorSystem::OpenScriptFile`。這些檔案**不經過 LuaJIT**（B4 更正）：HK 定義了 `X2OPTIMIZE_AVOID_LUA_RUNTIME_INTERPRETING`，三個呼叫者都用 `KLuaManagerProxy`，經由 `CKTDXApp::LoadAndDoMemory_LocalFile`（`KTDXApp.h` L704）→ `KLuaManagerProxy::DoMemoryNotEncrypt`（`KTDXLIB/KLuaManagerProxy.cpp` L532）。這是 KOG 自己寫的**文字解析器**（先去掉 UTF-8 BOM，用 boost tokenizer 以 `=,{}[]` 與空白切詞），只支援 `名稱 = 值`、巢狀 `{ }` 表格、`X["KEY"]` 形式的列舉參照與註解，不執行任何 Lua 程式碼。所以這三個檔案**本來就是文字檔**（例：`CX2GameOption` 存檔時用 `fwprintf` 寫出 `GAME_OPTION_CURRENT = { … }`，L1125 起）。
  失敗時的處理（都只影響 client 本機設定，與 server 無關）：
  * `GameOptions.lua`（`X2GameOption.cpp` L775）：讀不到或解析失敗 → 改讀 KOM 內的預設選項檔；預設檔也失敗才回傳 false。
  * 記住的伺服器群組（`X2InstanceData.cpp` L1065）：失敗 → `SERVER_GROUP = SGI_INVALID` → 走預設的群組選擇。
  * `CX2TutorSystem::OpenScriptFile`（`X2TutorSystem.cpp` L643）：失敗 → 回傳 false，師徒清單為空。

### 4.6 MassFileMapping（日期限定的檔名替換）

- 定義檔：`MassFileMappingList_HK.lua`（`data036.kom`），內容（反編譯）：
  - `AddMappingList(1, "VILLAGE_ADBOARD_A01.DDS", "VILLAGE_ADBOARD_A01_HK.DDS")` … 共 9 條（看板、`REST_ADBOARD`、`HQ_LOADINGOUTLINE`、`HQ_LoadingBasic_111`）。
  - `AddMappingList(2, "VILLAGE_ADBOARD_A01.dds", "VILLAGE_ADBOARD_A01_HK_1.dds")` … 共 6 條。
  - `AddMappingTime(1, "2013-07-20 00:00:00", "2049-12-31 23:59:00")`；`AddMappingTime(2, "2014-03-12 00:00:00", "2014-03-20 09:59:00")`。
- `MassFileMapping()`：先還原上一次的對應，再對 `start <= now <= end` 的每個 index，把 `m_mapMassFile[虛擬名]` 指向 `m_mapMassFile[實際名]`（兩者都要存在）。之後讀虛擬名會得到實際檔案；`.lua` 的 XORCRC 名稱也跟著變成實際檔名（§3.2）。
- **`now` 來自伺服器**：HK 沒有 `SERV_SERVER_TIME_GET`（只有 TH 有），而是在 `ECH_VERIFY_ACCOUNT_ACK` 成功時用 `m_wstrCurrentTime`（格式 `"%Y-%m-%d %H:%M:%S"`，server `ChannelUser.cpp` L588/700）呼叫 `SetServerCurrentTime` + `MassFileMapping`（src `X2StateLogin.cpp` L1163、`X2StateServerSelect.cpp` L9193、`X2StateLoading.cpp` L1599；exe 3 處呼叫 L1299844/1546472/1550794）。之後的時間 = 該字串 + `GetTickCount` 差。
- TS server 實作：照常送目前時間即可（index 1 生效）；想重現 2014-03-13 當週的活動看板，可送 `2014-03-12`～`2014-03-20` 之間的時間。

---

## 5. KOM 完整性檢查（CheckKom）

| 項目 | 原始碼（HK 巨集） | 發行版 exe |
|---|---|---|
| 巨集 | `CHECK_KOM_FILE_ON_LOAD`、`SERV_KOM_FILE_CHECK_ADVANCED`、`ENCYPTE_CHECK_KOM_SHA1`、`SERV_VALIDITY_CHECK_CEHCKKOM_SCRIPT` 都有定義 | — |
| 流程 | `ProcessSession`：HTTP 取 `PATCH_ORG_SRC + "PatchPath.dat"` → 取 `<…>` 內 URL + `checkkom.xml`（`<Files><File Name= Sha=/>`）→ 背景執行緒逐一 SHA-1 比對 KOM；`data036`/`data037` 先比；不符 → `EGS_KOM_FILE_CHECK_LOG_REQ`（1147）→ server 回 `EGS_KOM_FILE_CHECK_LOG_ACK`（1148）→ 顯示 `STR_ID_28981`「偵測到@1檔案已變更並關閉」並結束 | **完全沒有**：沒有 `PatchPath`／`checkkom.xml` 字串、沒有 `ProcessSession`／`CompareCheckKom`／`KHttpSession`；只剩 `m_bIsValideCheckKomScript = 1` 初始化（L527940）與選角時的檢查（L1290721，值永遠為 1）及兩個封包的序列化函式 |
| 比對失敗 | 即使有這段程式，`CompareCheckKom` 在非 `_IN_HOUSE_` 版本遇到 SHA 不符也是 `return true` | — |

**結論：修改後的 KOM 可以直接給發行版 exe 使用。** 發行版 exe 不會送 1147。原版 server（`GSUserGameCommon.cpp` L10230，狀態限 `S_FIELD_MAP`/`S_ROOM`）的行為是：寫 `ELOG_KOM_FILE_CHECK_LOG_NOT` 到 log DB，回 `EGS_KOM_FILE_CHECK_LOG_ACK{m_iOK = NET_OK, m_wstrInvalidKomName}`，原版 client 收到 `NET_OK` 就顯示訊息並結束。TS server 為了相容可照做，或只記 log 不回覆。

### 5.1 2014 原版 client（有 CheckKom 程式碼）的完整行為（A7）

相容目標是 2014 原版 client（00 的決策），它**有**這段程式。逐行讀過 HK 樹 `X2Lib/X2Main.cpp`：

1. **啟動時**（hksrc `X2Main.cpp` L851，KOM 載入、`LockMassFileMap()` 之後，同步執行）`ProcessSession()`：
   * URL：`BUILD_BY_HUDSON` 時是 `PATCH_PATH`——**repo 裡沒有定義，是 Hudson 建置時用 `/D` 傳入的，值未知**；非 Hudson 建置是 `PATCH_ORG_SRC + "PatchPath.dat"` = `http://patch.elsword.com.tw/PatchPath.dat`（`define.h`，TWHK 共用；`_OPEN_TEST_` 是 `http://210.208.90.241/Patch/`）。
   * `PatchPath.dat` 的內容：取第一個 `<` 與最後一個 `>` 之間的字串當目錄 URL，補 `/` 後接 `checkkom.xml` 再 GET。
   * `checkkom.xml`：`<Files><File Name="…" Sha="…"/>…</Files>`；**必須同時有 `Name="data037.kom"` 與 `Name="data036.kom"`**（完全相同的字串），否則視為無效。`Sha` 在 service build 中不影響結果（見下）。
   * 任何一步失敗（連線失敗、HTTP 失敗、`<…>` 找不到、缺 036／037）→ `SetIsValideCheckKomScript(false)`。
   * ⚠ `GetCheckInfoAndDisconnect` 沒有檢查 `xmlReadMemory` 的結果：`checkkom.xml` 的回應**不是 XML 時 client 會 NULL 解參考當掉**。
2. **選角時**（`Handler_EGS_SELECT_UNIT_REQ`，09 §7.1）：`IsValideCheckKomScript == false` → 送 `EGS_CLIENT_QUIT_REQ{ int m_iReason = ERR_CLIENT_QUIT_03 (1323) }`，**然後照常送 `EGS_SELECT_UNIT_REQ`**（沒有 return，也沒有 `AddServerPacket(EGS_CLIENT_QUIT_ACK)`，所以 client 收到 ACK 也不會結束）。
   原版 GS（`GSUserSession.cpp` L3593；hksrc L2302）：任何 `EGS_CLIENT_QUIT_REQ` 都回 `EGS_CLIENT_QUIT_ACK`（無 payload）、記錄斷線原因（03 → `eSIColDR_InvlideCheckKomScript`）並 **`ReserveDestroy()` 斷線**。
   → **原版 client 連不到 patch HTTP 伺服器時，在原版 server 上永遠無法選角。**
3. **背景執行緒**（hksrc `X2Main.h` L780，每 5～6 s）：只有在 1. 成功時才有檔案清單。先比 036／037，之後每輪比一個。`CompareCheckKom`：
   * SHA-1 不符 → 非 `_IN_HOUSE_` 版本 **`return true`**（視為正常）。
   * **只有檔案打不開**（`CSHA1::HashFile` 失敗，例如 `Name` 指向不存在的檔案）才回 false → 在 `XS_SERVER_SELECT` 之後、而且商城沒開時送 `EGS_KOM_FILE_CHECK_LOG_REQ{ wstring m_wstrInvalidKomName }`（`AddServerPacket` 等 5 s）。
   * server 回 `NET_OK` → client 顯示 `STR_ID_28981` 並送 `EGS_CLIENT_QUIT_REQ(ERR_CLIENT_QUIT_04)`；回其他值 → 錯誤訊息框；**不回** → 5 s 後 `XGM_SERVER_PACKET_TIMEOUT`，`UIServerTimeOutProc` 只組字串、不顯示也不結束（沒有影響）。

**TS server 的建議做法（不需要 HTTP 伺服器）**：`EGS_CLIENT_QUIT_REQ` 的 `m_iReason == ERR_CLIENT_QUIT_03` 時只記 log，**不回 ACK、不斷線**；`EGS_KOM_FILE_CHECK_LOG_REQ` 只記 log、不回 ACK。其他 reason 照原版（ACK + 斷線）。另一種做法是架 HTTP 伺服器回 `PatchPath.dat`（`<http://host/>`）與列出 036／037 的 `checkkom.xml`，但 Hudson 的 `PATCH_PATH` 未知，需要改 hosts／DNS，而且回應錯誤會讓 client 當掉。
**已決定（99 U4）：兩者都做**——預設採用上面的忽略方式；HTTP 伺服器做成可選功能（`checkkom.http.enabled`，預設關閉），回應固定為合法的 `PatchPath.dat`／`checkkom.xml`（`Name` 必須指向 client 目錄中存在的檔案，否則會觸發 1147）。

---

## 6. LuaJIT

### 6.1 版本與標頭（src `luajitLib/LuaJIT-2.0.2/src/lj_bcdump.h` L32-55；exe `lj_bcread` L2510035）

| | 官方 2.0.2 | KOG（`LUAJIT_MODIFIED_BYTECODE_HEADER`） |
|---|---|---|
| HEAD | `1B 4C 4A` (`\eLJ`) | `1B 4B 4C` (`\eKL`) |
| VERSION | `01` | `81` |
| flags（第 5 byte） | — | 全部 4498 個檔案都是 `02` = `BCDUMP_F_STRIP`（無 debug info），little-endian、非 FFI |

exe 的 `lj_bcread` 檢查 `== 75 ('K')`、`== 76 ('L')`、`== -127 (0x81)`。opcode 與 dump 格式其餘部分 **未修改**：把標頭改回 `1B 4C 4A 01` 後，官方工具與 `luajit-decompiler-v2` 都能處理（4498/4498 反編譯成功）。

### 6.2 Parser 已移除（`X2OPTIMIZE_REMOVE_LUA_INTERPRETER_MODULE`）

`KTDX.h` L392-400：`_SERVICE_` 版本定義此巨集 → `lj_load.c` 只呼叫 `lj_bcread`。exe 的 `cpparser`（L2489420）：`lj_lex_setup` 回 0（第一個 byte 不是 ESC）就丟 `LJ_ERR_BCBAD`。
**任何給原版 client 的 Lua 都必須是 KOG 標頭的 LuaJIT 2.0.2 bytecode**，文字 Lua（包括遊戲目錄的鬆檔）一律失敗。

### 6.3 反編譯 / 重新編譯流程

```
# 反編譯（regen_all.sh 第 7 步會批次做）
python3 _rewrite/tools/extract_kom.py OUT data/*.kom --ext .lua --std-luajit   # 解密+解壓+標頭改成 1B 4C 4A 01
_rewrite/tools/ljdec/ljdec in.luac out.lua                                      # 或 ljdec -l list.txt

# 重新編譯（官方 LuaJIT 2.0.2 = git 21af151，github.com/LuaJIT/LuaJIT 分支 v2.0）
git clone --branch v2.0 --single-branch https://github.com/LuaJIT/LuaJIT.git lj && (cd lj && git checkout 21af151 && make)
LUA_PATH="lj/src/?.lua;;" lj/src/luajit -b -s in.lua out_std.luac              # -s = strip，與原檔相同
python3 -c "import sys;d=open(sys.argv[1],'rb').read();assert d[:4]==b'\x1bLJ\x01';open(sys.argv[2],'wb').write(b'\x1bKL\x81'+d[4:])" out_std.luac out.luac
```

> repo 內的 `luajitLib/LuaJIT-2.0.2` 是 Windows 版修改（`#include <windows.h>`），Linux 上無法直接 make，請用上游 21af151。

**Round-trip 驗證**（`datai015.kom` + `data036.kom` 的 148 個 Lua：解密 → 反編譯 → 重新編譯）：

| 結果 | 檔案數 |
|---|---|
| 編譯成功 | 148 / 148 |
| 與原 bytecode **byte-identical**（含 `Config_HK_SERVICE.lua`） | 68 |
| 長度相同、opcode 序列相同、字串常數集合相同，只差常數槽順序（`TDUP`/`KSTR` 的索引互換） | 79 |
| 只差暫存器分配（`SocketOptionForm.lua`：`DIVVV 3 0 2` vs `DIVVV 2 0 2`） | 1 |

結論：反編譯結果在語意上等價，可以作為 TS 內嵌 VM 的輸入（06），也可以重新編譯給原版 client。

---

## 7. `Config_HK_SERVICE.lua` 與修改伺服器 IP

### 7.1 exe 讀哪個設定檔

`CX2Main::GetWstrBasicConfigFile`（exe L555590）先建 `L"Config_INTERNAL.lua"` 再立刻改成 `L"Config_HK_SERVICE.lua"` → **永遠是 `Config_HK_SERVICE.lua`**。`datai015.kom` 內另有 `Config_INTERNAL / _JP_* / _TW_*` 等 9 個設定檔，發行版不會讀取。

### 7.2 內容（反編譯，`datai015.kom`，Size 1502 / Compressed 653 / Checksum `e5193b91`）

```lua
g_pMain:SetClientVersion_LUA("V4.0313.7")
g_pMain:SetSubClientVersion_LUA("3")
g_pMain:SetNationFlag(NF_HK)
g_pMain:AddChannelServerIP_LUA("202.80.109.178", 9400)
g_pMain:SetDefaultChannelServerIPIndex(0)
g_pMain:SetChannelServerPort(9400)
g_pMain:SetServerTimeOut(20)
g_pMain:SetAutoLoginUnitIndex(0)
g_pMain:SetSafetyKey("")
g_pMain:SetSquareMaxUserNum(100)
g_pMain:DeleteFile("ErrorLog.txt")
g_pMain:DeleteFile("DialogLog.txt")
g_pMain:DeleteFile("P2PLog.txt")
g_pMain:DeleteFile("State.log")
g_pMain:InstallFont("DFPPOP1W7U-B5", "DFT_P7.TTC")
g_pMain:InstallFont("JhengHei", "msjh.ttf")
g_pMain:InstallFont("JhengHeiBold", "msjhbd.ttf")
g_pFontManager:CreateNewUIFont(XF_DODUM_11_NORMAL, "DFPPOP1W7U-B5", 13, FONT_WEIGHT.FW_SEMIBOLD)
-- … 共 12 行字型設定（CreateNewUIFont×2、CreateNewUIUKFont×7、MapUIFontToUKFont×2）
```

### 7.3 修改 channel server IP（已實測）

```
cd _rewrite/tools
python3 kom_pack.py unpack datai015.kom /tmp/d15                       # 解出 21 個成員（已解密解壓）
python3 -c "d=open('/tmp/d15/Config_HK_SERVICE.lua','rb').read();open('/tmp/c.luac','wb').write(b'\x1bLJ\x01'+d[4:])"
ljdec/ljdec /tmp/c.luac /tmp/c.lua
sed -i 's/202\.80\.109\.178/127.0.0.1/' /tmp/c.lua                     # 也可改 port（兩處 9400）
LUA_PATH="lj/src/?.lua;;" lj/src/luajit -b -s /tmp/c.lua /tmp/c_std.luac
python3 -c "d=open('/tmp/c_std.luac','rb').read();open('/tmp/Config_HK_SERVICE.lua','wb').write(b'\x1bKL\x81'+d[4:])"
python3 kom_pack.py replace datai015.kom datai015_new.kom Config_HK_SERVICE.lua /tmp/Config_HK_SERVICE.lua   # 自動沿用 Algorithm 2
```

驗證：`datai015_new.kom` 再解出 → 反編譯 → 得到 `AddChannelServerIP_LUA("127.0.0.1", 9400)`。替換後把檔案改名回 `datai015.kom`（§4.2：檔名必須在清單內）。

**不改 KOM 的替代方案**：IP 是字面值（沒有 DNS），只能在網路層把 `202.80.109.178:9400` 轉到自己的 server（Windows `netsh interface portproxy` 不支援改目的 IP；可用 loopback 別名 + NAT／WinDivert／防火牆 DNAT）。重新封裝比較單純。

> Game server 的 IP/port 不在 client 設定裡，而是由 channel server 在 `ECH_GET_SERVERGROUP_LIST`／`ECH_GET_CHANNEL_LIST` 的回應中下發（04 §7）。

---

## 8. `General.ess` 字串表（src `KTDXLIB/KTDXStringTable.cpp LoadStringTable`；exe L267182）

- 由 `CKTDXApp` 建構時讀取 `General.ess`（鬆檔，不在 KOM）；`Script.ess` 雖有參數但不讀取。
- 格式：UTF-16LE + BOM（`fseek(fp, 2)` 跳過）；以 `fgetws`（緩衝 2048 wchar）逐行讀；行尾 `\r\n` **不加密**。
- 每行去掉 `\r\n` 後，每個 code unit **XOR 0x0010**（exe：`^ 0x10`），得 `"<index>\t<content>"`。
- `index` 必須等於行號（0 起算），否則該筆內容為空字串（仍會佔位）。內容中的 2 字元 `\n` 換成 `\r\n`。
- HK：30,584 筆，index 全部連續；例：`0` = 艾爾之光、`28981` = 偵測到@1檔案已變更並關閉。
- `GetReplacedString(id, "ilL…", …)` 以 `@1`、`@2`… 依型別代碼替換：`h`（帶正負號整數）、`i`、`e`（帶號 `%.2f`）、`f`、`I`（另一個字串 ID）、`s`（char*）、`S`（wchar_t*）、`l`（std::string）、`L`（std::wstring）；`M m o O n N` 無作用。
- 工具：`ess.py dump|build|check`（check：decode → encode **byte-identical**）。

---

## 9. `item.kim`（摘要；完整格式見 `_rewrite/tools/kim.py`（docstring 與結構定義））

- 位置：`data036.kom`，Size 18,704,284 / Compressed 2,199,776，Algorithm 2。啟動時磁碟上的 `item.kim` 鬆檔會被刪掉（§4.1）。
- 格式：`'KIM '` 版本 `0x1201`，little-endian，`#pragma pack(1)`；188-byte 樣板；HK 57,106 個道具、3,811 個套裝，字串池起點 11,055,832。
- **5 個沒有被引用的字串**（@18380734 `共存節服裝套裝`、@18384260 `凶暴劍鬥士姿勢`、@18385866 `強化的班德民兵隊套裝`、@18386650 `死靈術師翅膀(紫紅色)`、@18391970 `흑룡의 힘`）：KOG 前處理工具（`CX2ItemManager::KProxy2`，`X2ItemManager_Preprocessing.cpp`）在同一個 SetID／ItemID 被重複登錄時，每次都 `AppendWideString` 新字串並覆寫 offset（last-write-wins），舊字串留在池中。例：現存套裝名是 `凶暴劍鬥士的姿勢`（SetID 1840–1843），舊名 `凶暴劍鬥士姿勢` 成為孤兒。**無害**；TS 重新產生 KIM 時不需要重現（除非要 byte-identical）。

### 9.1 用 `item.kim` 重建 server 的物品表（B2、B5）

HK 資產中沒有 `Item.lua`／`SetItem.lua`，server 需要的物品資料改由 `item.kim` 產生。對照 server `CXSLItemManager::AddItemTemplet_LUA`（hksrc `XSLItemManager.cpp` L94–340）與 client 前處理器 `CX2ItemManager::KProxy2`（`X2ItemManager_Preprocessing.cpp`）逐鍵比較的結果：

| server 讀的鍵 | `kim.py` 欄位 | 備註 |
|---|---|---|
| `m_ItemID`、`m_Name`、`m_Description`、`m_DescriptionInShop` | `ItemID`、`Name`、`Description`、`DescriptionInShop` | 名稱已是 HK 翻譯（client `SERV_ITEM_LUA_TRANS_DEVIDE`）；server 的名稱只用於記錄 |
| `m_ModelName`/`m_ModelName1`、`m_AttachFrameName`/`m_AttachFrameName1` | `ModelName[0..1]`、`AttachFrameName[0..1]` | kim 有 6 格，server 只用前 2 格 |
| `m_TextureChangeXETName`、`m_AniXETName`、`m_AniName`、`m_ShopImage`、`m_DropViewer` | 同名 | 字串 |
| `m_ItemType`、`m_ItemGrade`、`m_UseType`、`m_PeriodType`、`m_PriceType`、`m_UseCondition`、`m_UnitType`、`m_UnitClass`、`m_BuyPvpRankCondition`、`m_EqipPosition` | `ItemType`、`ItemGrade`、`UseType`、`PeriodType`、`ShopPriceType`、`UseCondition`、`UnitType`、`UnitClass`、`BuyPvpRankCondition`、`EqipPosition` | 列舉，數值相同；`UC_NONE` 的道具兩邊都**不載入**（server 與前處理器都 `return false`），所以 kim 裡不會出現 |
| `m_bFashion`、`m_bVested`、`m_bCanEnchant`、`m_bCanUseInventory`、`m_bNoEquip`、`m_bPcBang`、`m_bCanHyperMode` | `Fashion`、`Vested`、`CanEnchant`、`CanUseInventory`、`NoEquip`、`IsPcBang`、`CanHyperMode` | 布林 |
| `m_ItemLevel`、`m_ucMaxSealCount`、`m_iMaxAttribEnchantCount`、`m_iAttributeLevel`、`m_UseLevel`、`m_CoolTime`、`m_SetID` | 同名（去掉前綴） | server 把 `m_ucMaxSealCount` 轉成 BYTE |
| `m_Endurance`（預設 -1）、`m_EnduranceDamageMin/Max`、`m_RepairED`（float）、`m_RepairVP`、`m_Quantity`、`m_Price`、`m_PricePvPPoint` | 同名 | 前處理器原樣複製。現金道具的 `Price` 在 kim 是 0，代表 `Item.lua` 原本就是 0（現金價格另由 `CashItemPrice.lua` 提供，06 §2.4） |
| `m_Stat{m_fBaseHP, m_fAtkPhysic, m_fAtkMagic, m_fDefPhysic, m_fDefMagic}` | `Stat{BaseHP…DefMagic}`（44,745 筆有值） | float |
| `m_SpecialAbilityList[i]{TYPE, COOL_TIME, VALUE1..3}` | `SpecialAbility[i]{Type, CoolTime, Value1..3}` | kim 多一個 `StringValue1`（server 不讀） |
| `SOCKET_OPTION[]`、`RANDOM_SOCKET_GROUP_ID[]` | `SocketOptions`、`RandomSocketOptions` | int 陣列 |
| `m_Stat_Relation_Level{…}` | `StatRelLV[5]`（BaseHP, AtkPhysic, AtkMagic, DefPhysic, DefMagic；1,516 筆） | 任一值 ≠ 0 → `m_bIsCommonItem = true`。**見下方原版 bug** |
| `BUFF_FACTOR[1]` | `BuffFactorIndices[0]` | server 只讀第 1 個；前處理器略過 0、收集全部。HK kim 中沒有任何道具超過 1 個，所以結果相同 |
| `m_bInventoryOnly` | — | kim 沒有，預設 false（B3、06 §2.4） |

**原版 server bug：`m_byDefMagicRelLV`**。server 讀取時鍵名多了一個空白（`"m_byDefMagicRelLV "`），永遠讀不到 → server 端所有道具的魔防關聯等級都是 0；client 讀的是正確的鍵。影響 `CXSLCharacterStatTable::CalcCommonItemStat`（`KInventory::GetEquippedStat` 與 `CXSLItemManager::GetItemLevel` 用來算裝備能力值與道具等級）。HK kim 中有 **399 個道具**的這個值不是 0（沒有任何道具「只有」這一項非 0，所以 `m_bIsCommonItem` 判定不受影響）。依 U1（修正所有原版 server bug），TS 直接使用 kim 的值，與 client 一致。

**套裝（`SetItem.lua` → `CXSLSocketItem::AddSetItemData_LUA`，hksrc `XSLSocketItem.cpp` L1680–1740）**：
- `SetItem.lua` 每筆記錄 = 一個 `(SetID, NeedPartsNum, m_Option1..15)` 段數；server 用 `std::map::insert` 合併，同一 SetID 的名稱與同一段數的選項都是**先登錄者勝出**。前處理器也用 `map::insert`，規則相同；kim 的 `NeedPartsNumNOptions` 是攤平的 `(段數, 選項)` 清單（例：SetID 170 = `[[2,4880],[4,4880],[4,2602]]` → `{2:[4880], 4:[4880,2602]}`），依段數分組即可還原 server 的 map（3,682 組有同一段數多個選項）。
- 唯一差異：前處理器略過 `NeedPartsNum = 0` 的記錄，server 不會略過。無法從 kim 得知是否有這種記錄；TS 不建立段數 0。
- `MaxLevel`：server 由道具的 `UseLevel` 計算（`UpdateSetIDAndMaxLevelMap`，取 SetID > 0 且 UseLevel > 0 的最大值）；kim 的 `MaxLevel` 與用 kim 道具重算的結果 3,811 / 3,811 相同。
- **孤立的 SetID（B5）**：162 個道具的 SetID（18 個：2112、2113、2246–2251、2591、3017、3035、15000610–15000615、30000150）在套裝表裡不存在。server 在 `KInventory::GetEquippedStat`（`Inventory.cpp` L2456；hksrc L2046）遇到時只記錄錯誤 `존재하지 않는 SetID…` 然後略過，不會中斷。TS：同樣略過，降為 debug 記錄（啟動時列出一次）。另有 844 個套裝沒有任何道具引用（已刪除的道具），無影響。

**`SocketOptionForm.lua` 的暫存器差異（B5）**：反編譯後重新編譯時只差一個 `DIVVV` 的目的暫存器（§6），語意相同。而且這個檔案只有 client 使用（`X2StateStartUp.cpp` L190 `ResetSocketItem`），server 沒有對應的公式也不讀這個檔案 → 不影響 server 判定。若需要重新封裝給 client，直接沿用原始 bytecode 即可。

TS 產生方式：`kim.py dump` → 轉成 server 物品表（JSON 或 SQLite），在啟動時載入，不經過 Lua。

---

## 10. 資產統計（`kom_index_hk.tsv`）

| 副檔名 | 數量 | 解壓後 MB | Algorithm | 用途（詳細格式見 12） |
|---|---|---|---|---|
| dds | 31,593 | 442.8 | 0 | 貼圖 |
| tga | 23,784 | 2,432.6 | 0 | UI／貼圖 |
| x | 13,307 | 1,202.0 | 0 | 蒙皮網格＋動畫：DirectX `.X` bzip 或 KOG `KSM `（12 §2、§4） |
| y | 13,148 | 159.5 | 0 | 靜態網格（地形、物件）：DirectX `.X` bzip 或 KOG `KME `（12 §2、§3） |
| ogg | 5,625 | 301.4 | 0 | 音效／音樂 |
| xet | 4,552 | 1.6 | 0 | 網格貼圖替換／動畫表（12 §6.1） |
| lua | 4,498 | 76.7 | **2** | 腳本（KOG LuaJIT bytecode） |
| tet | 1,247 | 1.0 | 0 | UI 貼圖切割表（12 §6.2） |
| wav | 67 | 5.2 | 0 | 音效 |
| txt | 40 | 9.9 | **2** | 粒子／XMeshPlayer 定義（12 §8） |
| bmp 10、max 5、fx 4、ttf 3、ttc 2、xml/ini/kim/db/psd 各 1、無副檔名 1、`.r47751`/`.r51486` 各 1 | | | kim = 2，其餘 0 | |

`datai*.kom` 有 10,026 個成員（dds 4147、tga 3149、x 1538、xet 631、lua 196、tet 177、y 125、ogg 48…）。

---

## 11. 工具與重現

| 指令 | 說明 |
|---|---|
| `python3 kom.py <x.kom>` | 列出成員、驗證解壓大小 |
| `python3 kom_pack.py selftest <x.kom>` | 重建 KOM，必須 byte-identical |
| `python3 kom_pack.py unpack <x.kom> <dir>` | 解出全部成員（已解密、解壓） |
| `python3 kom_pack.py replace <in.kom> <out.kom> <member> <file> [--alg N]` | 替換 / 新增成員（預設沿用原 Algorithm；新成員 `.lua/.txt/.kim` 用 2） |
| `python3 kom_pack.py pack <dir> <out.kom> [--enc .lua,.txt,.kim]` | 整個目錄封裝 |
| `python3 extract_kom.py <out> <kom…> --ext .lua --std-luajit` | 批次抽出 Lua bytecode（標頭改成官方） |
| `ljdec/build.sh`、`ljdec/ljdec` | 反編譯器（luajit-decompiler-v2 @6a8a0ce 的 Linux 移植，MIT） |
| `python3 ess.py dump|build|check` | General.ess |
| `python3 kim.py dump|check` | item.kim |

### 11.1 TS 實作要點（asset loader）

1. KOM reader：讀 72-byte 標頭 → 以 cp950 解 XML（正規式即可，屬性格式固定）→ 累加偏移 → `Bun.inflateSync`／`zlib.inflateSync`（zlib header 格式，不是 raw deflate）。
2. 名稱索引：大寫後放 `Map<string, {kom, offset, csize, size, alg}>`；載入時遇到重複名稱應視為錯誤（與原版一致）。
3. Algorithm 2：先 XORCRC（名稱 = 成員名、大小 = CompressedSize）再 inflate。XORCRC 是逐 byte 的串流運算，實作成 `Uint8Array` 迴圈，表格預先算好（`item.kim` 的加密資料是 2.2 MB）。
4. MassFileMapping：用伺服器時間（TS server 自己決定）套用 `MassFileMappingList_HK.lua` 的對應。
5. 新 client 不必沿用 KOM：可在建置階段把 KOM 轉成自有格式（例如解開後重新打包成適合 HTTP range／WebGPU 上傳的格式），但 **給原版 x2.exe 的資產必須照 §2–§4 的規則**。
