# Elsword 2014-03 原始碼逆向文件 — 總索引

> 目的：完整理解 `kaze170/source_2014-03`（KOG Elsword，SVN `eskr/source/JP_TW_EU_CN_US/Trunk`，2014-03 快照），
> 並以 **TypeScript 7.1 + Bun 1.4.5 + WebGPU** 重寫 Client / Server。
> 資產：`kaze170/Els_HK_2014-03-13`（HK 客戶端 2014-03-13）。

## 已確認的決策（使用者選擇）

| 項目 | 決定 |
|---|---|
| 權威目標版本 | **HK**（`SERV_COUNTRY_HK` / `CLIENT_COUNTRY_HK`），並記錄 **TW** 差異（兩者共用 `SERV_COUNTRY_TWHK`） |
| 相容性 | **完全 wire-compatible**：新 Server 必須能接原版 HK `x2.exe`，新 Client 必須能接原版 Server；文件需精確到 byte |
| 資料庫 | **SQLite（`bun:sqlite`）**；原版是 MS SQL Server + ODBC + stored procedures，需翻譯 |
| Lua 腳本 | **在 TS 內嵌 Lua VM**，直接執行反編譯後的 Lua 原始碼（見 06）；VM = **`wasmoon-lua5.1` 1.18.13**（PUC Lua 5.1 → WebAssembly，Bun 與瀏覽器共用） |
| 原版缺陷／安全／配置（第 3 批） | 原版伺服器缺陷全部修正；TR／UDP relay 安全修正全部採用；第一版單一程序一個頻道；CheckKom 回報預設忽略並另提供可選 HTTP；密碼錯誤回 `ERR_GASH_03`；其餘細節照預設 → [99 U1–U6](99_open_items.md) |
| 相容的原版 client | **2014 原版 HK client（SPI 0 金鑰 = cp949 那組）**；發行版 x2.exe（UTF-8 重編）只差 SPI 0 金鑰，保留非預設設定 `spi0Key: 'utf8'` 供實機測試（02 §2、08 §2.1） |

## 原始碼行號的基準（E3）

* 文件中的 `檔名 Lnnn` 有兩種基準：**repo 原檔**，或 **hksrc**（`tools/mk_country_tree.py <repo> /tmp/hksrc hk` 產生的 HK 展開樹，不成立的 `#if` 分支整段刪掉，所以行號比原檔小）。
* 每份文件開頭會寫明基準：07（混用，個別註明）、09、11 是 hksrc；12、13 以及沒有寫明的文件（01–06、08、10、99）都是 repo 原檔。單一引用若跟文件基準不同，會在檔名前標「hksrc」或「repo」。
* `tools/doccheck.py` 會依這個規則檢查所有引用（檔案存在、行號不超過檔尾、`--ctx` 時再比對引用行附近有沒有同一句提到的識別字）；`regen_all.sh` 最後一步會執行它。

## 文件地圖

| 檔案 | 內容 | 狀態 |
|---|---|---|
| [01_repository_map.md](01_repository_map.md) | Repo 結構、元件、建置設定、國家巨集 | ✅ 已驗證 |
| [02_network_tcp_security.md](02_network_tcp_security.md) | TCP framing、KSecureBuffer（DES-CBC + HMAC-MD5）、SA 交握、心跳 | ✅ 已驗證（原始碼 + x2.exe；**SPI 0 金鑰以 exe 為準**） |
| [03_serialization_kevent.md](03_serialization_kevent.md) | KSerializer 位元組規則、KSerBuffer 壓縮、KEvent、UidType | ✅ 已驗證（原始碼 + x2.exe） |
| [04_events_packets.md](04_events_packets.md) | Event ID 編號法、payload 對應、HK/TW 差異、待人工確認清單 | ✅ 自動抽取 + 抽樣驗證 |
| [05_assets_kom_lua.md](05_assets_kom_lua.md) | KOM v0.3 格式與 client 載入規則、XORCRC、KOG LuaJIT、Config／改 IP 流程、General.ess、item.kim、CheckKom | ✅ 已驗證（exe + 資產；KOM 重建 byte-identical） |
| [06_lua_runtime.md](06_lua_runtime.md) | 原版 client/server Lua（KOG 修改 5.1.4／LuaJIT）、server 腳本載入（KAutoPath、HK 腳本清單、ServerResource/TW）、C++ 讀值規則、wasmoon 內嵌 VM 與語意差異 | ✅ 4498/4498 在 wasmoon 執行成功 |
| [07_database.md](07_database.md) | KODBC 語意（boost::wformat 實測、NULL／型別規則）、HK DSN ↔ DB thread 對應與死碼、475 個 live SP 的統計、repo SQL 快照相容性、SQLite 方針（領域 schema／Log 分流／本地計費）、禁字過濾、原始 bug | ✅ 契約已抽取（語意留待實作） |
| [08_exe_verification.md](08_exe_verification.md) | **以發行版 x2.exe 逐 byte 驗證**：953/953 個 S→C、64/64 個 C→S 結構 wire 相同；SPI 0 金鑰差異（UTF-8 重編） | ✅ 已驗證（exe） |
| [09_login_flow.md](09_login_flow.md) | **HK 逐封包登入流程**：argv → Channel 三次驗證（GASH→OTP 輪替）→ GS 連線／Login 驗證 → UDP port check → 伺服器選擇 → 角色清單 → 選角 → 背包 → 進入村莊；每一步的欄位值、FSM 轉移、SP、client 時限；§11 重複登入／MachineID／回到伺服器選擇／換頻道；§12 建角／暱稱／刪角／改名／二次密碼；§13 選角封包組成／伺服器端重算／進入村莊／field sector／TCP relay | ✅ 主線 + A1-b、A1-c、A1-d 完成（battle field／教學房在 99 A13） |
| [10_udp.md](10_udp.md) | **UDP**：datagram 格式（無加密、LE raw struct）、系統封包／XPT ID 表、GS port check、P2P 連線測試、CenterServer relay 協定與安全問題、防拔線監控、TS 實作要點 | ✅ 已驗證（client + server 原始碼；§2.3 同步封包格式 A3-b 完成） |
| [11_dungeon_flow.md](11_dungeon_flow.md) | **1 人地城流程（教學）**：教學地城資料、房間／slot 狀態機數值、開房 → GAME_START → 載入進度 → PLAY_START → STAGE／SUB_STAGE → NPC 生成／死亡 → LEAVE_ROOM 回村莊的逐封包欄位與錯誤碼、`GetNPCData` 與 Lua 欄位預設值、1 人房的 UDP 最小需求、計時器、TS 實作要點 | ✅ 原始碼研究完成（未實機驗證；END_GAME／EXP／掉落留到一般地城） |
| [12_client_assets.md](12_client_assets.md) | **Client 資產格式（B1）**：載入分派與隱含 XET、DirectX `.X`（bin/txt/bzip、D3DX MSZIP 怪癖）、KME／KSM／KAC 位元組配置、蒙皮、碰撞／攻擊 frame、XET／TET 與貼圖選擇、線地圖（Lua 方法語意、欄位預設值、線群組、trigger、server 端只用 AddStartPos）、粒子／XMeshPlayer 腳本文法與執行期（固定步長、fade 公式、SkinAnim）、`.fx` → WGSL | ✅ 原始碼研究 + 全 HK 資產解析 errors 0 |
| [13_sp_semantics_login.md](13_sp_semantics_login.md) | **登入→進村莊的 SP 語意（D4 第 1 批，117 個 SP）**：`sp_flow.py` 在原檔上重新走訪（多找到 18 個）、必要資料列總表、空列預設值、每個 SP 的 iOK→NetError、`Query_SelectUnit` 39 步、Channel／Login／GS AccountDB／LogDB、`Query_SelectUnit` 回傳值被忽略的後果、SQLite schema（account.db／game.db）、建角交易、原版缺陷與 TS 決策 | ✅ 原始碼研究（SP 內部邏輯為推測，已標註） |
| [14_dungeon_solo.md](14_dungeon_solo.md) | **一般地城單人遊玩與結算（milestone 2，U12）**：快速開始與倒數、NPC 死亡的 EXP／ED／道具掉落公式（KLottery、掉落表、固定／活動掉落）、精力、耐久度、拾取與背包放入（PrepareInsert、暫存背包）、玩家死亡、END_GAME → 結算 rank（ResultData_new.lua）→ UPDATE_DUNGEON_UNIT_INFO → 回村、中途離開懲罰、決策 M2-1–M2-8 | ✅ 原始碼研究完成（hksrc 行號；未實機驗證） |
| [15_quest_skill.md](15_quest_skill.md) | **任務與技能（milestone 3，U15–U17）**：任務樣板、接受／放棄／進度（對話、狩獵、收集、地城通關、造訪、技能）、EPIC 自動接受、完成與獎勵、轉職、任務道具掉落；技能學習、技能欄、重設、技能頁；決策 M3-1–M3-11 | ✅ 已實作（hksrc 行號；未實機驗證） |
| [16_party.md](16_party.md) | **隊伍與多人地城（milestone 4，U18）**：Center 隊伍 FSM 與計時器、邀請／回覆／離開／關閉／踢人、隊長設定、準備、開始地城（檢查 → 同意 → 開房倒數）、field 的 SetParty、EXP／ED 隊伍加成、MVP、多人結算；決策 M4-1–M4-13 | ✅ 已實作（hksrc 行號；未實機驗證） |
| [17_item_shop.md](17_item_shop.md) | **道具與商店（milestone 5，U19）**：item templet 新欄位、換裝（MoveItem、IsSuitableSlot、IsAbleToEquip）與 field／room 的換裝 NOT、NPC 商店買賣、丟棄、快捷欄消耗品與冷卻、整理、背包擴充、修理、裝備能力值（GetEquippedStat、通用道具公式、強化倍率）；決策 M5-1–M5-14 | ✅ 已實作（hksrc 行號；未實機驗證） |
| [18_pvp.md](18_pvp.md) | **PvP 對戰（milestone 6，U20）**：PvP 大廳（頻道、房間清單分頁、快速加入）、PvP 房（開房、加入、slot 與隊伍、房主設定、slot 開關的隊伍平衡、踢人）、開始條件、載入與亂入、擊殺／死亡／復活時間、3 秒結束、勝隊判定與排名（Result_TEAM／TEAM_DEATH／SURVIVAL）、PvpMatchResultTable 公式（rating、RP、AP、EXP、懲罰）、UpdatePvpResult 與 GUnitPVP；決策 M6-1–M6-14 | ✅ 已實作（hksrc 行號；未實機驗證） |
| [99_open_items.md](99_open_items.md) | **重建步驟**；協定／資產／Lua／DB 的待辦、待驗證項目，以及需要使用者決定的行為選項（❓） | 🟡 追蹤中 |
| [ref_events.md](ref_events.md) | **自動產生**：全部 3386 個 Event ID + payload + 處理元件 | 產生檔 |
| [ref_packets.md](ref_packets.md) | **自動產生**：1950 個封包/資料結構的欄位與 wire 型別（HK，附 TW 差異） | 產生檔 |
| [ref_db_sp.md](ref_db_sp.md) | **自動產生**：484 個 SP（475 HK live）的參數型別、結果欄位、DSN、呼叫點 | 產生檔 |
| [ref_sp_login.md](ref_sp_login.md) | **自動產生**：登入→進村莊流程 117 個 SP 的首次呼叫位置、repo SQL 有無、參數與結果欄位（`sp_flow.py --md`） | 產生檔 |
| [ref_lua_api.md](ref_lua_api.md) | **自動產生**：265 個 Lua 綁定類別 / 2265 個方法 / 232 個全域物件 | 產生檔 |
| [ref_events_global.md](ref_events_global.md) | **自動產生**：`OnlyGlobal/EventID_*_Global.h` 477 個事件的來源標記、HK 巨集狀態、HK 使用者、HK／TW 差異 | 產生檔 |
| [ref_errors.md](ref_errors.md) | **自動產生**：1407 個 NetError 錯誤碼（`Neterror/NetError_def_TW.h`）的編號、名稱、HK client 顯示的繁中訊息、原始韓文；已與 x2.exe 的字串表逐一比對 | 產生檔 |

## TS server（Phase 3，`_rewrite/server/`）

Bun 單一 process（U3）。結構、執行方式、進度見 [../server/README.md](../server/README.md)。目前完成：milestone 1a（client 啟動 → 角色列表，09 §2–§6）、milestone 1b（建角／刪角／暱稱、選角、背包、進入村莊、field 同步、TCP relay，09 §7、§12、§13；實作差異見 09 §12.9、§13.9 與 99「Milestone 1b 實作決策」）、1 人教學地城（U8：開房、開始、載入、stage／sub stage、NPC、離房、UDP relay，11 §7、10 §7；決策見 99「U8 教學地城實作決策」），都有端對端測試；milestone 2（U12，一般地城單人：快速開始、NPC 的 EXP／ED／道具掉落、拾取與背包、精力、耐久度、死亡、END_GAME → 結算 → 回村、中途離開懲罰，14）已實作，有單元與端對端測試。milestone 3（U15–U17，任務與技能：接受／放棄／完成與獎勵、各種進度、EPIC、每日任務、轉職、任務道具掉落、技能學習／技能欄／重設／技能頁，任務進度即時存檔，15）已實作，有單元與端對端測試。milestone 4（U18，隊伍與多人地城：邀請／加入／離開／踢人、隊長設定、準備、隊長開始地城、多人同房、EXP／ED 隊伍加成、MVP、多人結算，16）已實作，有單元與兩個 client 的端對端測試。milestone 5（U19，道具與商店：換裝與裝備能力值、NPC 商店買賣、丟棄、快捷欄消耗品、整理、背包擴充、修理，17）已實作，有單元與端對端測試。

## 機器可讀資料（`_rewrite/data/`）— 給 TS codegen 用

| 檔案 | 說明 |
|---|---|
| `eventids_hk.tsv`, `eventids_tw.tsv` | `section \t name \t id`；以 `gcc -E` 加國家巨集展開 `EventID_*.h` 後計數（兩者相同） |
| `packet_schema_hk.json`, `packet_schema_tw.json` | 結構定義：`structs{name:{fields[{name,type,array?}], order[], side}}`、`typedefs`、`enums` |
| `event_usage.json` | 每個 event 的 payload 型別、接收/送出元件、處理檔案 |
| `lua_bindings.json` | C++→Lua 綁定清單 + 腳本實際呼叫統計 |
| `event_global_hk.tsv` | `section \t id \t name \t markers \t hk_macro_state \t sent_by \t handled_by`（Global 事件來源） |
| `neterror_hk.tsv` | `id \t name \t ko \t tw`：NetError 錯誤碼（HK／TW 共用），`tw` 是 client 顯示的訊息 |
| `exe_wire_check_hk.json` | x2.exe 逐 byte wire 比對結果（見 08） |
| `exe_crosscheck_hk.json` | x2.exe PDB 型別／event enum／序列化順序比對（見 08 §5） |
| `db_callsites_hk.json` | 每個 DB 呼叫點：SP、檔案:行、事件、參數（fmt／運算式／C++ 型別／SQL 型別）、fetch 欄位、`hk_live`、`dsn`（07） |
| `db_sp_signatures_hk.json` | 每個 SP 的彙總簽章（參數、結果欄位、變體數、live、DSN）→ `ref_db_sp.md` |
| `stored_procs_used_hk.txt` | HK 原始碼（已去註解）中所有 SP 名稱（484） |
| `sp_flow_login_entries.txt` | D4 第 1 批的 DB handler 進入點（`sp_flow.py --list`）→ `ref_sp_login.md` |
| `kom_index_hk.tsv` | HK 資產全部 97,893 個 KOM 成員（kom、名稱、大小、壓縮大小、演算法、adler32） |
| `gamedata/*.json`、`gamedata/index.json` | TS server 執行時讀的腳本資料（方法呼叫紀錄，06 §2.5；milestone 2 起 20 份），`tools/extract_gamedata.ts` 產生；`gamedata/Items.json` 是 item.kim 的道具樣板（57,106 筆，只留 server 讀的欄位，14 §5.6），`tools/slim_items.py` 產生 |

## 工具（`_rewrite/tools/`）— 全部可重跑

| 工具 | 用途 |
|---|---|
| `cat.py` | 以 utf-8-sig → cp949 → big5 → cp1252 順序解碼並輸出原始碼（repo 混用編碼） |
| `mirror.py` | 把 header 複製到 `/tmp/mirror` 並將 `#include` 路徑轉小寫/斜線（讓 Linux gcc 能前處理） |
| `ev.c` + `evparse.py` | 以 gcc 展開 Event ID enum 並計算數值 |
| `pp.sh` | 對封包 TU 執行 `gcc -E`（自動為缺少的系統 header 建 stub） |
| `packet_schema.py` | 從前處理結果抽取結構、序列化順序（PUT 與 GET 交叉比對） |
| `event_usage.py` | 掃描 server `CASE/IMPL_ON_FUNC` 與 client `Handler_*` / `SendPacket` 得出 payload 型別 |
| `lua_bindings.py` | 抽取 lua_tinker 綁定 |
| `kom.py` | KOM v0.3 讀取 + XORCRC 解密 |
| `kom_pack.py` | KOM v0.3 寫入 + XORCRC 加密：`selftest`／`unpack`／`replace`／`pack`（05 §2.4、§7.3） |
| `ess.py` | `General.ess` 字串表 decode／encode／check（05 §8） |
| `extract_kom.py` | 批次解出 KOM 成員；`--std-luajit` 會把 LuaJIT header 改回官方格式 |
| `gen_docs.py` | 由 data 產生 `ref_*.md` |
| `exe_wire_check.py` | 原始碼 schema 與 x2.exe GetFrom/PutInto 逐 byte 比對（08 §4） |
| `udp_sync.py` | HK client P2P 同步 datagram（XPT 21–26）解碼／編碼與 selftest（10 §2.3） |
| `exe_crosscheck.py` | 原始碼與 x2.exe PDB 型別、event enum 比對（08 §5） |
| `kom_index.py` | 全部 KOM 的成員索引 → `kom_index_hk.tsv`（只讀 XML 目錄） |
| `kim.py` | `item.kim`（道具樣板二進位）dump/檢查（05） |
| `slim_items.py <item.kim> [gamedata_dir]` | Phase 3：item.kim → `data/gamedata/Items.json` + index.json 的 `Items` 項目（14 §5.6；regen_all.sh 在 extract_gamedata 之後執行，因為後者會重寫 index.json） |
| `ljdec/` | LuaJIT 2.0 反編譯器（`build.sh`） |
| `db_callsites.py` + `gen_db_ref.py` | 抽取 DB 呼叫點與 SP 簽章（只掃 `Release_HK` 會編譯的檔、去註解、型別解析、HK live 判定）並產生 `ref_db_sp.md`（07） |
| `xfile.py` + `mszip_inflate.py` | DirectX `.X`（bin/txt/bzip）解析：`tree`／`templates`／`json`／`stats`；inflate 處理 D3DX stored block 沒有 NLEN 的怪癖（12 §2） |
| `kogmesh.py` | KME／KSM（含碰撞／攻擊 frame）／KAC／XET／TET：`info`／`json`／`stats`／`selftest`（12 §3–§6） |
| `linemap.py` | 線地圖 Lua → JSON（client 語意、預設值、線群組）：`json`／`stats`／`selftest`（12 §7） |
| `effectscript.py` | 粒子／XMeshPlayer 腳本 tokenizer＋parser（錯誤訊息同 client）：`json`／`check`／`stats`／`selftest`（12 §8） |
| `fxinfo.py` | `.fx` 的參數、VS 表、technique／pass／render state：`json`／`md`／`selftest`（12 §10） |
| `unifdef.py` | 依 `server_defines_hk.h` 移除不成立的 `#if` 分支；`process(…, keep_lines=True)` 保留行號（輸出第 i 行 = 原檔第 i 行） |
| `sp_flow.py` | 從 handler 進入點遞迴找出 HK 實際執行的 SP（`--tsv`／`--md`），13 §0 |
| `sp_context.py` | 每個 SP 的呼叫點上下文（去 log／註解／不成立分支；`--window N`、`--window 0` 整個函式、`--list`），13 §0 |
| `gen_ts_proto.py [repo]` | Phase 3：由 `packet_schema_hk.json`／`eventids_hk.tsv`／`neterror_hk.tsv` 產生 `server/src/proto/gen/*`（結構、事件 payload 型別、NetError） |
| `extract_gamedata.ts <client_lua> <ServerResource/TW> <out>` | Phase 3：執行 client／server 腳本（wasmoon-lua5.1）並記錄單例方法呼叫 → `data/gamedata/`（06 §2.5；regen_all.sh 第 7 步，需要 `$LUAVM`） |
| `regen_all.sh [assets_dir]` | 一鍵重建所有 data 與 ref 文件 |
| `doccheck.py [--ctx]` | 文件交叉驗證（E3）：相對連結、`NN §x.y` 是否存在、`99 X12` 項目、`ERR_*`／事件／SP 名稱、原始碼檔名與行號（依上面的行號基準）；`--ctx` 另外做啟發式內容比對 |

重建流程（Linux，需 gcc/g++/python3）：見 [99_open_items.md#重建步驟](99_open_items.md#重建步驟)。

## 驗證方式說明

* **✅ 已驗證（原始碼）**：逐行閱讀實作並交叉比對 client/server 兩側的副本（`KncWX2Server/Common` vs `X2ServerProtocol`，`KNCSDK/Include` vs `Include_2010`）。
* **✅ 以真實資產驗證**：用 Python 重新實作後，對 HK 資產全部 173 個 KOM / 97,893 個成員解密、解壓並比對大小與 adler32，**0 錯誤**。
* **自動抽取**：以 `gcc -E -DSERV_COUNTRY_HK`（或 TW）展開所有 `#ifdef`，因此結果反映真正的 HK/TW 編譯結果，而不是原始碼裡所有分支的聯集。
