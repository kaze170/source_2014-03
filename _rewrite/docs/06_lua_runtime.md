# 06 — Lua 執行環境：原版 client／server 的 Lua、KOG 修改、內嵌 VM（wasmoon-lua5.1）

> 權威順序：**x2.exe 編譯後程式碼 > 原始碼（含預編譯 .lib 反組譯）> 其他**（見 08）。
> 驗證標記：「exe」= `x2.exe.c`；「src」= 原始碼；「lib」= 反組譯 `KNCSDK/lib_2010/KncLua71*.lib`；「實測」= 在本沙箱用 Bun 1.4.5 + wasmoon-lua5.1 1.18.13 跑過。
> 相關：05（KOM／LuaJIT bytecode／反編譯）、`ref_lua_api.md`（綁定 API 全表）、`data/lua_bindings.json`。

## 0. 摘要（給 TS 重寫）

| 主題 | 結論 | 驗證 |
|---|---|---|
| 選定 VM | **`wasmoon-lua5.1@1.18.13`**（PUC Lua 5.1 編成 WebAssembly；Bun 與瀏覽器共用同一份） | 使用者決定 |
| 相容性實測 | **4498/4498** 份反編譯 client Lua 在 wasmoon 內執行 0 失敗（頂層 684,509 次綁定呼叫、1.25 億字元） | 實測 |
| 原版 client | KOG 版 LuaJIT 2.0.2，**移除 parser，只吃 bytecode**；binder 編碼 = `LUA_ENCODING_UTF8` | exe＋src |
| 原版 server | PUC Lua **5.1.4**（KOG 修改版，`KncLua71MD.lib`），`luaL_dofile` 讀**文字**腳本；**不呼叫** `lua_setencoding` → 編碼 = UNKNOWN | src＋lib |
| 布林值 | `KLuaManager::GetValue(bool&)`（client 與 server 相同）**只接受數字**：`(int)n != 0`；腳本用 `True=1`/`False=0`（Enum.lua）。真正的 Lua `true` 會讀取失敗 → 用預設值 | src |
| 字串 | 腳本字串一律 UTF-8 → `MultiByteToWideChar(CP_UTF8)`；wasmoon 直接收 JS 字串 | src＋實測 |
| 數字 | double；整數轉換 = **截斷** `(int)d`（KOG 修改 luaconf；wasm 版也是截斷 → 一致） | src＋實測 |
| BOM | 伺服器腳本 99%（74/75、76/77）有 UTF-8 BOM；**wasmoon 遇到 BOM 會語法錯誤 → 載入器必須去掉開頭 BOM** | 實測 |
| Server 腳本 | 5 種伺服器共載入 HK 腳本 **5／39／76／11／9** 份（Ch／Cn／GS／Gb／Lg）；**37 份來自 client KOM**，其餘在 `ServerResource`；**`Item.lua`、`SetItem.lua` 兩份不存在**（只能從 `item.kim` 重建） | src＋資產 |
| ServerResource 版本 | repo **沒有 HK 資料夾**；HK 設定檔放在 `config/TW/`，且 GS 需要的 `EventData.lua` 只存在於 `ServerResource/TW/` → **HK 使用 `ServerResource/TW`**（與根目錄有 20 份不同） | src |

---

## 1. 原版兩套 Lua

### 1.1 Client（x2.exe）

| 項目 | 內容 | 來源 |
|---|---|---|
| 引擎 | KOG 版 LuaJIT 2.0.2（標頭 `1B 4B 4C 81`）；`X2OPTIMIZE_REMOVE_LUA_INTERPRETER_MODULE` → parser 被移除，`lj_bcread` 只吃 bytecode | KTDX.h L392-400；exe `lj_bcread` L2510035（05 §5） |
| 連結 | `KTDXApp.cpp` L28-41：`luajitLib_NoInterpreter.lib`（發行版）／`luajitLib.lib`／`luaLib.lib` | src |
| 主 binder | `CKTDXApp` 的 `KLuabinder`；建構時 `lua_setencoding(L, LUA_ENCODING_UTF8)`（`LuaCommon/KLuabinder.cpp` L28） | src |
| 全域預載（binder） | `CX2Main::LoadLuaEnum()`（X2Main.cpp ~L11100）依序：`Enum.lua` → `DungeonEnum.lua` → `lua_tinker::decl("KGCMassFileManager", …)` + `MassFileMappingList_HK.lua`（HK）→ `StringID_def.lua` | src |
| 記憶體載入 | `KLuaManager::DoMemory`（`LuaCommon/KLuaManager.h` L550-）：編碼 ≠ LEGACY 時，第 1 byte = `\033` → `lua_tinker::dobuffer`（bytecode）；否則**必須**以 `EF BB BF` 開頭，否則回傳 false | src |
| `IncludeLua(name)` | `IncludeLua_`（KTDXApp.cpp L121）：UTF-8 → wchar → `g_pKTDXApp->LoadLuaTinker(name)`（從 KOM 讀，見 05 §4） | src |
| 其他全域函式 | `GetDistance_LUA`、`RandomFloat_LUA`、`RandomInt_LUA`、`GetDirVecToDegree`（`SEASON3_MONSTER_2010_12`） | src（KTDXApp.cpp L1737-） |

### 1.2 Server（5 種伺服器）

| 項目 | 內容 | 來源 |
|---|---|---|
| 引擎 | PUC Lua 5.1.4 KOG 修改版。`KNCSDK/Include_2010/ImportKncLua.h` → `ImportKncSDK.h`：`#pragma comment(lib, "KncLua" "71" CRTTYPE)`；伺服器 Release = `/MD` → **`KNCSDK/lib_2010/KncLua71MD.lib`**（內含字串 `Lua 5.1.4  Copyright (C) 1994-2008`、`lua_setencoding`、`lua_getcuvalue`） | src＋lib |
| 狀態 | 全域 `g_pLua = lua_open()`（= `luaL_newstate()`）+ `luaL_openlibs` + `lua_settop(0)` + 各層 `RegToLua()`（`BaseServer.cpp` L297-370） | src |
| 重新載入 | `*ScriptRefreshManager` 另開 `m_pRefreshLuaState = lua_open()`（GS L751、Cn L33、Ch L55、Gb L30），在新 state 上重建單例後替換 | src |
| 編碼 | 全部伺服器原始碼**沒有任何** `lua_setencoding`／`setlocale`／`locale::global` → `G(L)->encoding = LUA_ENCODING_UNKNOWN`（`lstate.c` L156） | src |
| 讀檔 | `LUA_DOFILE` = `luaL_dofile`（`KncLua.h` L12）→ 文字腳本 | src |
| `IncludeLua(name)` | server 版 `IncludeLua_`（`XSLStat.h` L50）= `LUA_DOFILE(g_pLua, name)`，**不走 KAutoPath**（相對於工作目錄） | src |

### 1.3 KOG 對 Lua 5.1.4 的修改（全部列出）

兩份原始碼：`KNCSDK/Src/lua5.1.4/`（= server 用的 lib）與 `luaLib/`（較新的 2009-07 版，client 舊路徑用）。兩者標記 `robobeg 2008-06…2009-07`。

| 修改 | 檔案 | 內容 | 對 TS 的影響 |
|---|---|---|---|
| 編碼 API | `lua.h` L52-54/127-128，`lstate.c` L222-242，`lstate.h` L95 | `LUA_ENCODING_UNKNOWN=0 / UTF8=1 / LEGACY=2`；`lua_setencoding`／`lua_getencoding`（存於 `global_State.encoding`） | 無（TS 端自行處理 BOM） |
| `luaL_loadfile` BOM | `lauxlib.c` L583-595（KNCSDK）／L576-620（luaLib） | **KNCSDK 版（server lib）**：只有 `encoding == UTF8` 才吃掉 BOM（沒有 BOM → `"non-utf8 encoding"` 錯誤）；否則 `ungetc`，BOM 交給 lexer。**luaLib 版**：非 bytecode 且 ≠ LEGACY 時，有 BOM 就吃掉；UNKNOWN 時沒有 BOM 也可以 | 反組譯 `KncLua71MD/MT/MDd.lib`（lib 與 lib_2010 共 6 個）的 `luaL_loadfile`：全部是 `cmp eax,0x1` → **KNCSDK 版** |
| `print` | `lbaselib.c` L45-82 | UTF8 模式：UTF-8 → `CP_ACP` 後輸出 | 無 |
| `lua_getcuvalue` | `lapi.c` L502-529，`lua.h` L207 | 取 C closure 的第 n 個 upvalue（lua_tinker 用） | 無 |
| `LUA_INTEGER` | `luaconf.h` L143 | `typedef int`（32 位元） | wasm32 也是 32 位元 → 一致 |
| `LUA_COMPAT_GETN` | `luaconf.h` L325 | 開啟（`table.setn` 可用） | wasmoon 的 `table.setn` 會丟 `'setn' is obsolete`；**全部腳本 0 次使用 getn/setn** → 無影響 |
| `lua_number2int` | `luaconf.h` L562-596 | 取消 x86 FPU 四捨五入技巧，改為 `((i)=(int)(d))` **截斷** | wasm 版 luaconf 也是 `(int)d` → 實測 `string.rep("a",2.9)="aa"`、`string.sub("abcdef",2.7,4.2)="bcd"` 一致 |

> ✅ **BOM 的處理方式（C1 已解）**：server 連結的 `KNCSDK/lib/KncLua71MT.lib` 是 Lua 5.1（含 `lua_setencoding` 與 `"non-utf8 encoding"` 字串；`KncLua71.vcproj` 仍指向 `Src/lua5.0.2` 是過時的專案檔），原始碼在 `KNCSDK/Src/lua5.1.4`。關鍵在 `lstate.c` L157：`lua_newstate` **預設就把 `g->encoding` 設成 `LUA_ENCODING_UTF8`**（robobeg 2008-06-16 的修改），而 server 從不呼叫 `lua_setencoding`。所以 server 的 `luaL_dofile` 一律走 `lauxlib.c` L586–590 的 UTF8 分支：**檔案必須以 BOM 開頭，BOM 會被吃掉；沒有 BOM 則回 `non-utf8 encoding` 錯誤**。這解釋了為什麼 ServerResource（74/75、76/77）與所有 config 都有 BOM——config 第 1 行的原文是 `-- lua header. UTF-8 인코딩 인식을 위해 이 줄은 지우지 마세요.`（「為了讓 UTF-8 編碼被辨識，請勿刪除這一行」）。唯一沒有 BOM 的 `KFLOAT_FUNC.lua` 只在 `SERV_CLIENT_SCRIPT` 下由 `LoadClientScript` 讀取，HK 沒有定義這個巨集，所以從不載入。TS 實作：先去掉開頭 BOM 再載入（沒有 BOM 的檔案也照常載入，比原版寬鬆，不影響現有資料）。

---

## 2. Server 腳本載入

### 2.1 啟動參數與設定檔

- `argv[1]` = 版本標籤、`argv[2]` = ServerGroupID；參數少於 3 個 → 失敗。
- 設定檔名 = `g_szConfigFile + "_" + argv[1] + ".lua"`；`g_szConfigFile` = `config_lg`／`config_ch`／`config_cn`／`config_gs`／`config_gb`（LoginServer.cpp L210、ChannelServer.cpp L138、CnServer.cpp L140、GameServer.cpp L433、GlobalServer.cpp L179）。
- 檔名含 `INTERNAL` 時加上資料夾前綴 `g_szConfigForderName`（`SERV_CHANGE_SERVER_CONFIG_FORDER`）。
- **HK 正式機設定檔**：`KncWX2Server/<Server>/config/TW/config_{lg,ch,cn,gs,gb}_HK_SERVICE.lua`（5 份，都放在 `TW/` 底下）。
- 設定檔本身就是 Lua，透過綁定物件設定伺服器。HK 5 份設定檔用到的方法（共 39 個；以 `:` 呼叫，已排除 `--[[ ]]` 註解）：

| 物件 | 方法 |
|---|---|
| `Server` | `SetUseVersion` `SetMailingList` `SetShutDownWait` `SetHackShieldHSBFilePath` |
| `NetLayer` | `SetCheckSequenceNum(true)` `SetPacketAuthFailLimit(100)` |
| `SimLayer` | `AddPath` `SetUseKogOTP` `SetPublisherBillingConnectType(PBCT_DB)` `SetCheckCouponByPublisher` `SetVersionFlag(VF_SERVICE)` `SetNationFlag(NF_HK)` `AddCommonFlag(CF_HSHIELD)` `SetAuthFlag(AF_GLOBAL_SERVICE)` `SetBillingFlag(BF_GLOBAL_SERVICE)` `SetServerGroupNum(1)` `AddIP` `SetCheckIPType` `SetPublisherCheckGameServerLogin` |
| `DBLayer` | `AddDB(DC_*, 'x.dsn', threads, bConnStr)`（GS：ACCOUNT 10、PUBLISHER_BILLING 5、KOG_BILLING 5、GAME 15、LOG 10） |
| `GASHAuthManager`（Lg／Ch） | `InitGASHAuthAddress` `InitGASHAuthValue` `SetNumThread` |
| `RoomManager`（Cn） | `SetNumBattleField` `SetNumDungeonRoom` `SetNumPersonalShop` `SetNumPvPRoom` `SetNumSquare` `SetNumTrade` `SetNumTrainingCenterRoom` `SetNumWeddingHall` `SetZUTickTime` `SetBattleFieldZUTickTime` |
| `StatisticsManager` | `AddStatistics` `SendToFTPStatistics` `SetUserLog` `SetBillingPacketLog` `SetStatisticsFlushTime` |
| `TRServer`（GS） | `TRWorkerThreadCount(6)` |

> TS 建議：**保留 Lua 設定檔格式**，以 wasmoon 執行並綁定上述物件（同時沿用 `ref_lua_api.md` 的常數 `AF_*`、`DC_*`、`NF_*`…）；DSN 改成 SQLite 路徑（07）。

### 2.2 `SimLayer:AddPath` 與 `KAutoPath`（`KncWX2Server/Common/KAutoPath.cpp`）

設定檔：
```lua
SimLayer:AddPath( "C:\\ELS_Server\\ServerResource" ) -- server script
SimLayer:AddPath( "C:\\ELS_Server\\ClientScript" )   -- client script
```

`KAutoPath()` 建構時的搜尋清單（`m_vecDirectory`）：
1. 目前工作目錄 `cwd\`；
2. `InitDirectory(cwd)`：用 `FindFirstFileA("*.*")` **遞迴**加入 cwd 底下所有子目錄（前序走訪，順序 = NTFS 名稱排序）；
3. 依 `AddPath` 的呼叫順序：加入該目錄本身 + 遞迴子目錄。

`GetPullPath(name)`：依序 `fopen(dir + name, "rb")`，**第一個找到的勝出**（NTFS 不分大小寫）。wstring 版本會先 `WideCharToMultiByte(CP_ACP)`。

> 推論：若照 repo 的樣子部署整個 `ServerResource`（根目錄 + `TW/`…），**根目錄的檔案會蓋過 `TW/`**；所以正式機一定是只放某一國的檔案（→ §2.4）。TS 實作：明確設定搜尋順序 `[serverResourceDir, clientScriptDir]`，**不做遞迴**，大小寫不敏感比對。

### 2.3 單例的腳本註冊與讀取

- `RefreshSingleton.h` L110-150：`ImplementLuaScriptParser` 產生 `OpenScriptFile(lua_State*)` → 對 `ms_vecScriptName` 中每個檔名：`KAutoPath::GetPullPath` → `LUA_DOFILE(GetLuaState(), path)` → 失敗就記錄 `lua_tostring(-1)` 錯誤，並 `AddFailScriptFileName`。
- 各伺服器的 `*SimLayer.cpp` 用 `X::RegScriptName("a.lua")` 註冊，或直接 `SiX()->OpenScriptFile("a.lua")`。
- 間接載入：`CXSLDungeonManager::OpenScriptFile_AllDungeonScriptLoad` 讀 `DungeonData.lua` 的 `dataFileName`（229 筆，**214 個不同檔案，全部都在 KOM 中**），每個都用 `KLuaManager::DoFile` 讀取；`OpenScriptFile_AllBattleFieldScriptLoad` 同理（`BattleFieldData.lua`）；`CXSLCharacterStatTable` 依序讀 `Enum.lua`、`DungeonEnum.lua`、`DLG_Map_Enum.lua`、`CharacterStatTable.lua`。

### 2.4 HK 伺服器腳本清單（unifdef HK 後的 `*SimLayer.cpp`，排除註解）

| 伺服器 | 腳本數 | 來自 client KOM | 來自 ServerResource | 缺少 |
|---|---|---|---|---|
| ChannelServer | 4 | 2 | 2 | — |
| CenterServer | 39 | 10 | 28 | `Item.lua` |
| GameServer | 76 | 35 | 39 | `Item.lua`、`SetItem.lua` |
| GlobalServer | 11 | 5 | 6 | — |
| LoginServer | 9 | 7 | 2 | — |

5 種伺服器共用的 **37 份 client 腳本**：`AccountQuest AccountQuestDate AttribEnchantRequire BattleFieldData BuffTemplet CoolTimeGroupItem DLG_Map_Enum DungeonData DungeonEnum Enum ExpTable FieldQuest FieldSubQuest GuildData ItemConvertTable ItemExchangeTable ItemRandomSocket ManufactureItem NPCStat NPCTemplet NewSkillTempletVer2 OptionItemData PackageItemData PetTemplet RewardTable RidingPetTemplet ShopItem SkillData SocketGroupDataForCashAvatar SpiritTable StringFilter SubTitleMission TitleMission TitleTable TrainingCenterTemplet UnitTemplet WeddingItemData`（皆 `.lua`）。這 37 份都**沒有**呼叫 `IncludeLua`。

**載入順序（B8 已查）**：5 種伺服器的 `*SimLayer::Init` 都先在共用的全域 state（Cn 用 `L`，其他用 `g_pLua`）`LUA_DOFILE("Enum.lua")`，接著 `DungeonEnum.lua`（repo 原檔：GS `GSSimLayer.cpp` L406/L428、Login L352/L375、Channel L220/L238、Center L170/L191、Global L175/L198；hksrc 依序為 L270/L290、L231/L252、L115/L133、L144/L163、L138/L159），之後才是 ServerResource 腳本。所以 `True`/`False`/`TRUE`/`FALSE` 與各種列舉在 ServerResource 腳本執行前就已是全域變數（`TW/` 有 11 個檔案、1,894 行用到 `True`）。TS：每個 server 先執行 `Enum.lua`、`DungeonEnum.lua`，再依各 SimLayer 的清單順序載入；`Enum.lua` 載入失敗只記錄 `AddFailScriptFileName`、不中止，TS 版應改成直接中止啟動。

**缺少的 `Item.lua`／`SetItem.lua`**：客戶端出貨時已預處理成 `item.kim`（05 §9），原始 Lua 不在 KOM 中。
- `CXSLItemManager::AddItemTemplet_LUA`（XSLItemManager.cpp L134）在 HK 讀 **63 個鍵**，其中 62 個也被產生 `item.kim` 的 client 預處理器（`X2ItemManager_Preprocessing.cpp`）讀取 → 理論上可以從 `item.kim`（57,106 筆）還原。
- 唯一只有 server 讀的鍵：`m_bInventoryOnly`（`SERV_RESTRICTED_TO_MOVE_TO_BANK`，**HK/TW 都有定義**；用於 `GSUserInventory.cpp` L793 禁止移入銀行）→ **item.kim 沒有這個資料**，預設 `false`。（B3 已查）整個 repo 與 HK 資產都找不到任何設定 `m_bInventoryOnly` 的資料（只有 C++ 讀取端），client 也沒有對應欄位，所以原始值只存在於正式機的 `Item.lua`，無法還原。被擋下時 server 只回一個空的 `EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK{m_vecInventorySlotInfo = []}`（這個 ACK 沒有 iOK），client 端物品留在原位。TS：預設全部 `false`（都能放進銀行／寵物／共用銀行），另外提供可選的覆寫表 `inventoryOnly: number[]`（ItemID 清單，預設空）。
- `CXSLSocketItem::AddSetItemData_LUA`（XSLSocketItem.cpp L1789）讀 `m_SetID`、`m_SetName`、`m_NeedPartsNum`、`m_Option<i>`；`item.kim` 的 SetItem 記錄（`SetID, MaxLevel, o_SetName, o_ItemIDs, o_NeedPartsNumNOptions`，3,811 組）涵蓋全部欄位。
- TS 方案：**直接由 `kim.py` 的解析結果產生 server 用的物品表**（不經過 Lua），`m_bInventoryOnly` 另外用覆寫表處理。

**ServerResource 版本**：`ServerResource/` 根目錄 75 份、`TW/` 77 份；共同 75 份中 55 份完全相同、**20 份不同**：
`BattleFieldServerData CashItemPrice DefenceDungeonData DropTable EnchantTable FieldBonusDrop GameSysValTable KeepItem ManufactureResultTable PaymentItemTable PetData PvpMatchData PvpNpcData RandomItemData RandomItemMapping RandomItemTable RidingPetData SocketItemTable StaticDropTable WorldMissionConfig`；`TW/` 另有 `EventData.lua`、`EventMonsterData.lua`（GS 用 `KGameEventScriptManager::RegScriptName("EventData.lua")`，Cn 用 `EventMonsterData.lua`；根目錄沒有這兩份）。
→ **決定：HK = `ServerResource/TW/`**（依據：HK 設定檔放在 `config/TW/`、TWHK 共用、只有 TW 有完整檔案集）。
→ **已用 HK client 資料驗證（C2）**：把兩份腳本中的 6 位數字（去掉註解）對照 HK `item.kim` 的 57,106 個 ItemID：

| 檔案 | 根目錄：數字 / 不在 kim | `TW/`：數字 / 不在 kim |
|---|---|---|
| `CashItemPrice.lua` | 7,422 / **2,709** | 4,400 / **0**（6,813 筆 `AddCashItemPrice` 的 ItemID 全部存在） |
| `DropTable.lua` | 571 / 192 | 492 / 1 |
| `RandomItemData.lua` | 636 / 101 | 586 / 53 |
| `StaticDropTable.lua` | 21 / 0 | 20 / 0 |

`TW/` 與 HK client 的物品表幾乎完全吻合，根目錄（韓國版）則有大量 HK 沒有的物品，支持 HK = `TW/`。剩下的少數不吻合多半是機率或其他非物品 ID 的數字（兩版相同）。**價格本身無法從 client 驗證**：`item.kim` 中現金道具的 `Price` 都是 0（client 從伺服器取得價格）。

### 2.5 TS server 的資料表（milestone 1b：`tools/extract_gamedata.ts` → `data/gamedata/`）

TS server **執行時不跑 Lua**。登入→進村莊需要的 12 份腳本先離線執行一次（regen_all.sh 第 7 步，需要 `$LUAVM`），把 C++ 單例被呼叫的方法與參數記錄成 JSON；server（`server/src/data/gamedata.ts`）載入 JSON 時再套用 §3 的 KLuaManager／lua_tinker 讀值規則。

* 執行方式：每份腳本一個新的 wasmoon-lua5.1 VM，先 `Enum.lua` + `DungeonEnum.lua`（與 `*SimLayer::Init` 相同順序），單例（`g_pkExpTable`、`StatTable`、…）換成記錄器物件；只保留 server 讀的鍵（`KEEP`），JSON 在 Lua 端序列化，所以 Lua 的 boolean／number／string 型別原樣保留。
* 腳本：client `UnitTemplet`、`ExpTable`、`SpiritTable`、`SkillData`（`AddDefaultSkill_LUA`）、`NewSkillTempletVer2`、`StringFilter`、`BattleFieldData`；`ServerResource/TW` 的 `StatTable`、`MapData`、`FieldData`、`PvpNpcData`、`GameSysValTable`。`index.json` 記錄每份的來源、呼叫數與 sha256。
* 驗證：重跑 extractor 的輸出與 repo 中的 `data/gamedata/` 逐 byte 相同；`server/test/modules.test.ts` 檢查表大小（exp 80、stat 52、templet 55、skill 544、field 21、battle field 27）與抽樣值（`CheckLevelUp(1, 600) = 2`、`GetUnitStat(1, 1).hp = 11250`、`GetInitSkillPoint(10) = 37`、`MAX_SPIRIT 4800`、`GameSysVal` 的新角色交易封鎖 5 天）。
* 只記錄而不保留的方法（例如 `MapData:AddLocalMapInfo`、`GameSysValTable` 的駭客偵測設定）在 extractor 的輸出中列出，之後的功能需要時再加進 `KEEP`。
* **U8 地城資料**（11 §1、§7）：client `DungeonData.lua`（`g_pDungeonManager:AddDungeonData`，229 筆）→ `DungeonData.json`；每個不同的 `dataFileName` 在新 VM 中依 `Enum.lua` → `DungeonEnum.lua` → `DLG_Map_Enum.lua` 的順序執行，只讀全域 `STAGE_LIST`（只保留 C++ 載入器讀的鍵）→ `DungeonScripts.json`（214 份腳本，`{ files: { 檔名: { sha256, STAGE_LIST | null, error? } } }`）。server 端由 `server/src/data/dungeon.ts` 的 `DungeonManager` 套用 `CXSLDungeon`／`CXSLDungeonStage`／`CXSLDungeonSubStage` 的讀值規則（`STAGE{n}` → `SUB_STAGE{n}`、`NPC_GROUP`／`NPC_GROUP_RATE`／`SUB_NPC`、`CLEAR_COND{i}` 只看 `NEXT_STAGE{j}`）。`test/room.test.ts` 抽樣檢查 39600 stage 0（固定亂數 → NPC 5078／5079、START_POS 4／7）。

---

## 3. C++ 從 Lua 讀值的規則（TS 綁定必須重現）

### 3.1 `KLuaManager`（client `LuaCommon/` 與 server `Common/Lua/` 規則相同）

| 型別 | 規則 | 來源 |
|---|---|---|
| `bool` | **只接受 `lua_isnumber`**（數字，或可轉成數字的字串，例如 `"1"`）→ `static_cast<int>(lua_tonumber) != 0`；`true`／`false`／nil → 回傳 false（`LUA_GET_VALUE` 改用預設值）。注意 `0.5` → `(int)0` → **false** | client `LuaCommon/KLuaManager.cpp` L667/L696；server `KncWX2Server/Common/Lua/KLuaManager.cpp` L200/L224（規則相同） |
| 整數／enum | `(T)lua_tonumber` 截斷 | src |
| `float`／`double` | `lua_tonumber` | src |
| `std::wstring` | `lua_tostring` → `MultiByteToWideChar(CP_UTF8)`。client：`LuaCommon/KLuaManager.cpp` L988（長度不限）；server：`Common/Lua/KLuaManager.h` L309/L327 的 inline 版本，**轉換緩衝區只有 511 個 `WCHAR`**（超過 510 字元會轉換失敗；HK ServerResource 中沒有超過 300 bytes 的字串常值，不受影響）。server 只有以 `const WCHAR*` 為鍵名的 wstring 版本 | src |
| 巨集 | `LUA_GET_VALUE(mgr, name, out, default)`、`_RETURN(…, onFail)`、`_ENUM`、`_RETURN_ENUM`：server `Common/Lua/KLuaManager.h` L30–100；client `LuaCommon/KLuaManager.h` L118 起（多一個 `LUA_GET_VALUE_UTF8`） | src |

腳本端的布林寫法：`Enum.lua` 定義 `TRUE = 1`、`FALSE = 0`、`True = 1`、`False = 0`；`m_b*` 指定在反編譯腳本中 `False` 出現 14,388 次、`True` 8,386 次。
> TS 綁定的 `getBool(tbl, key, def)`：`typeof v === 'number' ? Math.trunc(v) !== 0 : (typeof v === 'string' && isNumericLua(v)) ? Math.trunc(Number(v)) !== 0 : def`。**不要**把 Lua boolean 當成 true/false（原版會落回預設值）。

### 3.2 `lua_tinker::read<T>`（`LuaCommon/lua_tinker.cpp` L320-460；用於 `class_def` 綁定的方法參數）

| T | 規則 |
|---|---|
| `bool` | boolean → `lua_toboolean`；number → `!= 0` |
| `char/short/int/long/unsigned…/float/double` | `(T)lua_tonumber` |
| `__int64` | number → `(__int64)lua_tonumber`；userdata → `*(__int64*)` |
| `const char*`／`char*` | `lua_tostring` |
| 類別指標 | userdata → 物件指標（`user` 包裝） |

> 參數型別完整清單在 `data/lua_bindings.json`（265 classes、2,265 methods、232 globals、10 free functions、1,031 種腳本呼叫樣式）與 `ref_lua_api.md`。

---

## 4. 內嵌 VM：wasmoon-lua5.1

### 4.1 套件與 API（`wasmoon-lua5.1@1.18.13`，含 `dist/liblua5.1.wasm`）

```ts
import { Lua } from 'wasmoon-lua5.1';
const lua = await Lua.create({ /* customWasmUri, environmentVariables, openStandardLibs, traceAllocations */ });
lua.global.set('g_pItemManager', bindingObject);         // JS 物件/函式 → Lua
lua.global.get('Enum');                                   // Lua 值 → JS
lua.doStringSync(stripBom(src));                          // 也有 doString / doFile / doFileSync / mountFile
lua.global.setMemoryMax(256 * 1024 * 1024);               // 記憶體上限
// LuaThread.setTimeout(ms) + LuaTimeoutError：限制 AI/事件腳本執行時間
lua.global.close();
```
匯出：`Lua, LuaApi, LuaGlobal, LuaMultiReturn, LuaThread, LuaTable, JsType, DictType`。

### 4.2 實測結果（Bun 1.4.5，本沙箱）

| 測試 | 結果 |
|---|---|
| `Lua.create()` | 17.5 ms |
| JS ↔ Lua | `global.set('jsAdd', fn)`；`return jsAdd(2,40)` → `42` |
| 版本／5.1 特性 | `_VERSION = "Lua 5.1"`；`setfenv`、`getfenv`、`unpack`、`module`、`require`、`loadstring` 皆存在；`7/2 = 3.5`；`2^53+1` → `9007199254740992`（double） |
| **全語料**（`tools/lua_vm_fulltest.ts`） | **4498 檔／4498 成功／0 失敗**；頂層綁定呼叫 684,509 次；124,993,253 字元；每檔都開新 VM 並預載 6 份 enum 檔，總計 425 s。結果：`data/lua_vm_fulltest_hk.json` |
| 載入期間呼叫的標準函式庫 | 只有 `string.format`（382 次）。函式本體內（靜態 grep，client）：`IncludeLua` 134、`string.format` 66、`math.random` 63、`math.floor` 19、`os.time` 9、`math.min` 9、`math.randomseed` 8、`table.sort` 7、`string.upper` 6、`math.sqrt` 5、`math.abs` 5、`ipairs` 16、`print` 8。Server（ServerResource）：`math.pow` 9、`math.min` 7、`math.max` 5、`math.abs` 3、`math.floor` 2、`math.random` 1（`PvPDropTable.lua` L21） |
| 最常見的未定義根名稱（= C++ 綁定） | `D3DXVECTOR3` 99,050、`g_pLineMap` 58,659、`D3DXCOLOR` 52,297、`g_pUIDialog` 34,992、`D3DXVECTOR2` 32,985、`g_pManufactureItemManager` 26,342、`g_pWorld` 25,858、`g_pCX2SetItemManager` 9,980、`g_pCX2SocketItem` 9,647、`g_pQuestManager` 8,028 …（共 154 個；完整表在 json） |

測試方法：每個檔案用新的 VM → 執行 prelude（未定義的全域 → 可呼叫、可索引、可做算術的記錄用 proxy）→ 依 `CX2Main::LoadLuaEnum` 的順序預載 `Enum.lua`、`DungeonEnum.lua`、`MassFileMappingList_HK.lua`、`StringID_def.lua`，再加上 `DLG_Map_Enum.lua`、`EnumString.lua` → 執行腳本。C++ 的數值 getter 用 `NUMERIC` 表模擬（目前只有 `GetDummyValue = 4`，`DLG_UI_Pet_Inventory*x4.lua` 會拿它做算術）。

### 4.3 wasmoon 與原版的語意差異（已實測）

| 差異 | 原版 | wasmoon | 處理 |
|---|---|---|---|
| UTF-8 BOM | client 與 server 都是 UTF8 模式：要求並吃掉 BOM（§1.3） | `unexpected symbol near 'ï'` | 載入器：`src.charCodeAt(0) === 0xFEFF ? src.slice(1) : src` |
| `table.setn` | 可用（`LUA_COMPAT_GETN`） | `'setn' is obsolete` | 無腳本使用 → 不處理 |
| `string.format("%d", 2^31)` | MSVC x86：double→long 溢位得 `0x80000000`（-2147483648） | `2147483647`（飽和） | 只影響超出範圍的值。**已掃描（C4）**：ServerResource 0 個 `format(` 呼叫；client 解編後語料只有 18 個檔案用到 `string.format`，全部是 UI 對話框（`DLG_*`）、`GameEditCommandList.lua` 與 `Defence_Darkness_Boss*.lua` 函式內部的元件名稱（`%d`/`%i` 的參數是小整數），server 不會執行。**不需要相容處理** |
| `math.random`／`randomseed` | MSVC `rand()`：LCG `x = x*214013 + 2531011`，回傳 `(x>>16) & 0x7FFF`，`RAND_MAX = 32767` | emscripten/musl `rand()` | **使用者決定不做逐值相容（99 C3）**：使用 VM 內建 PRNG。若日後需要，可用 JS 覆寫 `math.random`/`math.randomseed` 為 MSVC LCG；Lua 5.1 `math.random(m,n)` = `floor(r*(n-m+1))+m`，`r = (rand()%RAND_MAX)/RAND_MAX` |
| 數字 → 字串 | `%.14g` | `%.14g` | 一致（`0.1`、`1e+15`、`-0` 實測） |
| 整數轉換 | `(int)d` 截斷 | `(int)d` 截斷 | 一致 |
| `os.time` | MSVC `time()`：client（VS2010）定義 `_USE_32BIT_TIME_T`；HK server 用 VS2003（VC7.1，`*_2003.vcproj` `Release_HK`），其 `time_t` 原生就是 32 位元 | 64 位元 | 2038 年前一致 |
| `print` | UTF8 模式 → CP_ACP 輸出 | stdout | 改導向 logger |

### 4.4 TS 執行環境設計

1. **Client（瀏覽器／Bun）**：一個主 VM（= `KLuabinder`）。啟動時依 §1.1 的順序預載 → 註冊綁定（`ref_lua_api.md`）→ 依需要以 `IncludeLua`／`OpenScriptFile` 從 KOM 解出的**反編譯原始碼**載入。UI 對話框腳本（`new CKTDGUIDialog(state, "DLG_*.lua")`）在同一個 VM 內執行。
2. **Server（Bun）**：每個伺服器程序一個 `g_pLua`；設定檔 → `SimLayer:AddPath` → 各單例 `OpenScriptFile`。重新載入（`*ScriptRefreshManager`）= 開新 VM，重建單例後原子替換。
3. **綁定模式**：腳本大多是 `g_pX:AddY_LUA({ ... })` 或 `g_pX:AddY_LUA()` 搭配 `TableBind` 讀取目前的表；TS 端用 `LuaTable` 讀值，並套用 §3 的轉換規則。值型別（`D3DXVECTOR2/3`、`D3DXCOLOR`）用 Lua 端的小型 constructor 回傳 table（`{x,y,z}`／`{r,g,b,a}`），避免每次都跨 JS 邊界。
4. **沙箱**：`setMemoryMax`；AI／事件回呼用 `LuaThread` + `setTimeout`；server 移除 `io`／`os.execute`／`loadlib`。
5. **預編譯快取（選用）**：wasmoon 可以 `string.dump` 產生 PUC 5.1 bytecode，加快啟動（與原版 LuaJIT bytecode 無關）。

---

## 5. 工具

| 檔案 | 用途 |
|---|---|
| `tools/extract_kom.py` + `tools/ljdec/` | 從 173 個 KOM 解出 4498 份 LuaJIT bytecode → 反編譯（26 s，0 失敗；05 §5） |
| `tools/lua_vm_fulltest.ts` | `bun lua_vm_fulltest.ts <反編譯目錄> [out.json]`：全語料在 wasmoon 內執行 + 標準函式庫使用統計 + 未定義全域統計 |
| `tools/lua_bindings.py` → `data/lua_bindings.json` | C++ `lua_tinker::class_def/def/decl` 綁定全表 |
| `tools/lua_syntax_check.py` | 語法檢查（0 錯誤） |

環境：`npm i wasmoon-lua5.1@1.18.13 bun` → `./node_modules/.bin/bun`（Bun 1.4.5 可以直接從 npm 安裝）。

## 6. 待辦（→ 99）

- ~~正式機 server 怎麼處理 BOM~~ → 已解：Lua state 預設 UTF8 模式（§1.3、99 C1）。
- 以 `item.kim` 重建 `Item.lua`／`SetItem.lua` 時的逐欄位對照；`m_bInventoryOnly` 覆寫表的資料來源。
- ~~`ServerResource/TW` = HK 的推論~~ → 已用 `item.kim` 驗證（§2.4、99 C2）；價格數值本身無法驗證。
- ~~`math.random` 是否需要逐值相容~~ → 使用者決定：不需要（99 C3）。
