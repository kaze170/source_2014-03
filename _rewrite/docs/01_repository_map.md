# 01 · Repo 結構與建置設定

## 1. 概況

* 1.9 GB，14,602 個檔案，git 只有一個 commit（`first commit`）。內含 687 個 `.svn` 目錄，SVN 來源是 `https://svn.kog.co.kr/eskr/source/JP_TW_EU_CN_US/Trunk`（海外版 trunk）。
* 檔案類型：3279 `.h`、2040 `.cpp`、1476 `.sql`、719 `.lua`、466 `.dll`、127 `.exe`。
* **編碼混用**：ascii 2908、**cp949** 2333、utf-8 BOM 2201、utf-16le 11、utf-8 12、其他 49。讀檔時請用 `_rewrite/tools/cat.py` 依序嘗試解碼。韓文註解大多是 cp949。
* 方案檔：`X2Project_2003.sln`（VS2003：伺服器）、`X2Project_2010.sln`（VS2010：客戶端）。

## 2. 主要元件

| 路徑 | 角色 | 檔案數 (`.h`+`.cpp`，`git ls-files`；E1 重新計數) |
|---|---|---|
| `X2/` | 客戶端 exe 入口（`X2.cpp`、資源、manifest） | 7 |
| `X2Lib/` | **客戶端遊戲邏輯**（`CX2*`：狀態機、UI、角色、技能、地城、封包處理 `Handler_*`） | 604 |
| `KTDXLIB/` | **引擎**（`CKTD*`）：`KTDX*` App/裝置、`KTDG*` 圖形（XSkinMesh、粒子、UI）、`KTDN*` 網路（UDP/P2P）、`KGCMassFile*`（KOM）、`KFileVerifier`、`CRC_32`、`Always.h`（客戶端功能巨集） | 333 |
| `X2ServerProtocol/` | 客戶端用的 TCP 協定層（`Socket/`、`Event.*`、`UserProxy`、`TRUser` = TCP relay） | 38 |
| `KNCSDK/` | KOG 共用 SDK：`Include/`、`Include_2010/`（**2010 建置用這個**）：Serializer、KncSecurity、lua 5.1、luabind、lua_tinker、cryptopp、zlib 1.2.3、boost | 702 |
| `luaLib/`, `LuaCommon/` | Lua 包裝（`KLuaManager`、`DoMemory`） | |
| `luajitLib/LuaJIT-2.0.2/` | **修改版 LuaJIT 2.0.2**（只改 bytecode header 與移除 parser，見 05） | |
| `KncWX2Server/Common/` | **伺服器 + 客戶端共用**：`Event.*`、`EventID_*.h`、`ClientPacket/CommonPacket/ServerPacket/SystemPacket.*`、`ServerDefine.h`、`Neterror/NetError_def_*.h`（HK／TW 用 `_TW`；根目錄的 `NetError_def.h` 是舊版）、`Socket/`、`ODBC/`、`OnlyGlobal/`（海外：認證/計費、國家定義、全球封包） | 703 |
| `KncWX2Server/LoginServer/` | 登入/帳號、跨伺服器（公會、好友、排行…） | 87 |
| `KncWX2Server/ChannelServer/` | 頻道（伺服器清單、帳號驗證 `ECH_*`） | 45 |
| `KncWX2Server/GameServer/` | **遊戲伺服器**（`KGSUser` FSM、DB thread、腳本管理） | 316 |
| `KncWX2Server/CenterServer/` | 房間（地城/PvP/廣場/戰場 room） | 128 |
| `KncWX2Server/GlobalServer/` | 全域服務（世界任務、戰場 boss…） | 79 |
| `KncWX2Server/GameClient/` | 測試用機器人客戶端（`KncRobot`，可參考登入流程） | 38 |
| `KncWX2Server/ServerResource/` | 伺服器 Lua 設定/資料表（75 個共用 + CN/EU/JP/TW/US 子目錄） | 465 .lua |
| `KncWX2Server/*/config/<國家>/` | 各伺服器設定 Lua（TW 有，HK 沿用 TW） | |
| `DataBase/` | VS DB 專案（Database1：220 表 / 395 SP；Database2：71 表 / 132 SP）+ `SQL_Project`（4 個 SP） | 見 07 |
| `DB_Backup/DB_080326`, `DB_080424` | 2008 年 MS SQL 備份（Account、Game01、SMS、Nexon、Statistics） | 二進位 |
| `ScriptData/` | 企劃 Excel/Access 原始表（xls/xlsm/mdb/accdb） | |
| 工具 | `X2KomFileViewer`、`X2MassFileTool`、`X2Patcher`（含 `kom.cpp` = KOM v0.3 寫入器）、`LuaCompileTool`、`X2ScriptPreprocessingTool`（產生 Item.kim）、`X2TETXETPreprocessingTool`、`KOGSkinMesh`、`XFileExp`、`X2DungeonTool`、`X2WorldTool`… | |
| 第三方 | `NexonModule`、`HShield`、`XTRAP`（反外掛）、`Steamworks`、`cximage`、`libxml` | 重寫時不需要 |

## 3. 國家/建置巨集（權威：HK，附 TW）

### 3.1 伺服器（VS2003 `*_2003.vcproj`）

* 每個伺服器專案（Login/Channel/Game/Center）有 24 個設定（GlobalServer 19、GameClient 17；E1 更正，舊版寫 39）。`Release_HK` = `WIN32;NDEBUG;_WINDOWS;SERV_COUNTRY_HK;`，`Release_TW` = `...;SERV_COUNTRY_TW;`。
* `Common/ServerDefine.h`（4645 行）：
  * 前段是韓國本地功能開關（`SERV_GLOBAL_COMMON` 之前有 537 個未註解的 `#define SERV_*`，另有 124 個被註解掉）。
  * `#ifdef SERV_INT_INTERNAL` 區塊會強制 `SERV_COUNTRY_JP`，**HK/TW 建置不會進入這個區塊**。
  * `SERV_COUNTRY_TW` 或 `SERV_COUNTRY_HK` → 定義 `SERV_COUNTRY_TWHK`。
  * 一律定義 `SERV_GLOBAL_COMMON` → `SERV_GLOBAL_AUTH`、`SERV_GLOBAL_BILLING`、`SERV_GLOBAL_FRIEND`、`SERV_KOG_OTP_VERIFY`、`SERV_PURCHASE_TOKEN`、`SERV_GLOBAL_CASH_PACKAGE`，並 include `OnlyGlobal/ServerDefine/ServerDefine_Global.h`（163 個未註解的 define + 21 個被註解掉）。
  * 接著 include `ServerDefine_TWHK.h`（49 個未註解的 define + 25 個被註解掉；內部再用 `SERV_COUNTRY_TW` / `SERV_COUNTRY_HK` 區分）。
* 展開後實際生效的巨集：HK 741、TW 743 個（`data/server_defines_{hk,tw}.h`，見 03 §5）。要自己產生請用：`gcc -E -dM -x c -DSERV_COUNTRY_HK -I<mirror>/kncwx2server/common serverdefine.h`（`tools/mirror.py` 先建立小寫路徑鏡像）。

### 3.2 客戶端（VS2010 `X2/X2_2010.vcxproj`、`X2Lib/X2Lib_2010.vcxproj`）

* 設定：`HK_SERVICE`、`TW_SERVICE/TEST/INTERNAL`、`JP_*`、`EU_*`…（共 28 個）。
* `HK_SERVICE` = `WIN32;NDEBUG;_WINDOWS;SERV_COUNTRY_HK;CLIENT_COUNTRY_HK;_SERVICE_;_USE_32BIT_TIME_T;BUILD_BY_HUDSON`。
* 客戶端功能巨集：`KTDXLIB/Always.h` → `OnlyGlobal/Always_Global.h` + `Always_TWHK.h`；`KTDX.h`：
  * `_ENCRIPT_SCRIPT_`；`_SERVICE_` → `MASS_FILE_FIRST`（只從 KOM 讀檔）。
  * `X2OPTIMIZE_APPLY_UNPACK_HACK_PREVENTION` → `_USE_LUAJIT_`、`X2OPTIMIZE_REMOVE_LUA_INTERPRETER_MODULE`（service 版移除 Lua parser，只能載入 bytecode）、`ENFORCE_IMPORTANT_DATA_ENCRYPTION`、`ENCRYPT_AFTER_COMPRESS`。
* **重要**：客戶端也 include `KncWX2Server/Common/CommonPacket.h` → `ServerDefine.h`（include path 含 `../KncWX2Server/Common/`），所以 **封包結構在 client 與 server 使用同一套 `SERV_*` 巨集**，只要兩邊都定義 `SERV_COUNTRY_HK` 就會一致。
* 客戶端封包序列化程式碼：`X2Lib/X2ServerPacket.cpp` 直接 `#include` `CommonPacket.cpp`、`SystemPacket.cpp`、`ClientPacket.cpp`，以及（`SERV_GLOBAL_COMMON` 時）三個 `OnlyGlobal/Packet/*_Global.cpp`；**不含 ServerPacket**。

### 3.3 HK 與 TW 的實際差異（封包層，gcc -E 比對結果）

* Event ID：**完全相同**（3386 個，`EventID_*` 內沒有任何作用中的 `#ifdef`）。
* 結構：TW 多 7 個（`KEGS_CHARGE_POINT_NOT`、`KEGASH_GET_GASHPOINT_REQ`、`KEGASH_DECREASE_GASHPOINT_REQ`、`KEGASH_USE_GASH_LOG_NOT`、`KEPUBLISHER_CHARGE_POINT_REQ/ACK`、`KELOG_CHARGE_POINT_NOT`：Gash 計費）。
* 欄位差異（**影響 wire**）：
  * `KItemInfo`：TW 多一個 `m_iGoldTicketKeyUID`（UidType）。`KItemInfo` 幾乎出現在所有物品相關封包中，因此 **HK 與 TW 的 client 不能互通**。
  * `KDBE_USE_ITEM_IN_INVENTORY_REQ/ACK`：TW 多 `m_iItemUID`（只在伺服器內部）。
* 程式碼中直接引用 `SERV_COUNTRY_HK` 的地方只有 6 處；HK 專屬行為主要透過 `ServerDefine_TWHK.h` 的開關。

## 4. 平台假設（重寫時要模擬）

* 原版為 **Win32 / MSVC**：`long` = 4 bytes、`wchar_t` = 2 bytes（UTF-16LE）、`#pragma pack(push,1)` 用於封包結構（但封包是逐欄序列化，不是 memcpy，所以 padding 不影響 wire）。
* 客戶端 `_USE_32BIT_TIME_T`（`time_t` 4 bytes），封包中的時間欄位多為 `__time64_t`（8 bytes）或 `std::wstring` 日期字串。
