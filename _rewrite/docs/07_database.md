# 07 — 資料庫層（KODBC / Stored Procedures）與 SQLite 重寫方針

> 範圍：HK 建置的伺服器（`*_2003.vcproj` 的 `Release_HK` 設定，`SERV_COUNTRY_HK`）。
> 原始碼行號都以 `/tmp/hksrc`（`tools/mk_country_tree.py` 產生、已展開 HK `#ifdef` 的樹）或 repo 原檔為準，會個別註明。
> 自動產生的資料：
> * `data/db_callsites_hk.json`：每個呼叫點一筆，記錄 SP、檔案:行、函式/事件、參數（格式符號、運算式、C++ 型別、SQL 型別）、fetch 欄位、`hk_live`、`dsn`。
> * `data/db_sp_signatures_hk.json`：每個 SP 一筆的彙總簽章。
> * `data/stored_procs_used_hk.txt`：SP 名單。
> * `docs/ref_db_sp.md`：SP 完整契約表。
>
> 工具是 `tools/db_callsites.py` + `tools/gen_db_ref.py`，由 `tools/regen_all.sh` 第 6 步呼叫。
>
> **使用者決策（2026-12-05）**
> * SQLite schema 依領域自行設計。
> * Log DB：回傳資料的 SP 逐一實作，純寫入的寫進通用 log 表。
> * 計費：本地模擬商城與點數。
> * 07 只寫完整呼叫契約；每個 SP 讀寫哪些表的語意，留到實作該功能時再從 C++ handler 反推。

## 1. 架構總覽

```
KGSUser / KCnServer …  ──SendToGameDB(DBE_xxx_REQ, pkt)──►  KDBLayer::QueueingEvent
        ▲                                                │ 依目的 performer class 選 DBThreadManager
        │                                                ▼
        └────── SendToUser(uid, DBE_xxx_ACK) ◄── K*DBThread::ProcessEvent → IMPL_ON_FUNC(DBE_xxx_REQ)
                                                          │ DO_QUERY(...) → KODBC::Query → SQLExecDirectW
                                                          │ BeginFetch / FETCH_DATA / Fetch / EndFetch
```

* **事件路由**（`Common/DBLayer.cpp` `KDBLayer::QueueingEvent`，L250 起）：目的 performer class 對應到 DB 種類。
  * `PC_ACCOUNT_DB`→`DC_ACCOUNT`、`PC_GAME_DB`→`DC_GAME`、`PC_LOG_DB`→`DC_LOG`、`PC_SMS_DB`→`DC_SMS`（還要 `m_bSMSEnable`）。
  * `PC_GAME_DB_2ND`、`PC_LOG_DB_2ND`、`PC_KOG_BILLING_DB`、`PC_PUBLISHER_BILLING_DB` 各對應同名的 `DC_*`。
  * 找不到對應的 DBThreadManager 時只寫一行 `cerr` 就**丟掉事件**，不回 ACK。
* **執行緒**：每種 DB 有一個 `KDBThreadManager`，底下開 N 條 `KSubThread`，N 由 config `AddDB` 的第 3 個參數決定。
  * 所有 thread 從同一個 `std::queue` 取事件（`Common/ThreadManager.cpp` L67 `GetKEvent`），每條 thread 各自持有一個 `KODBC` 連線。
  * 因此**同一 DB 的不同事件可能平行、亂序執行**。原始系統的正確性依賴 SP 內部的交易與鎖。
  * TS 重寫：bun:sqlite 是同步的，在同一個 JS 執行緒依序執行即可。這比原版更嚴格（全序），不會破壞相容性。
* **Handler 巨集**（repo 原檔 `Common/Event.h` L161-163）：`IMPL_ON_FUNC(ID)` 的參數是 `kPacket_`（型別 `K##ID`），`IMPL_ON_FUNC_NOPARAM`、`_IMPL_ON_FUNC(ID, T)` 類推。
  * HK 計數：IMPL_ON_FUNC 296、NOPARAM 28、_IMPL_ON_FUNC 85。
  * 慣例：`LAST_SENDER_UID` 是送出者的 UID，回覆用 `SendToUser( LAST_SENDER_UID, DBE_xxx_ACK, kPacket )`。

### 1.1 HK 實際建立的 DB thread（DSN 對應）

由各伺服器的 `CreateDBThread()` 加上 HK config（`config/TW/config_*_HK_SERVICE.lua`）的 `DBLayer:AddDB(DC, dsn, threads, false)` 推得。工具會自動計算，結果見 `db_callsites.py` 的輸出 `HK live thread classes`。

| 伺服器 | DC | file DSN | threads | thread class（原始碼檔） |
|---|---|---|---|---|
| Login (`config_lg`) | DC_ACCOUNT | Account.dsn | 5 | KLoginAccountDBThread |
| | DC_GAME | Game01_SOLES.dsn | 15 | KLoginGameDBThread |
| | DC_LOG | Log_SOLES.dsn | 5 | KLoginLogDBThread |
| Channel (`config_ch`) | DC_ACCOUNT | Account.dsn | 20 | KChannelAccountDBThread |
| | DC_LOG | Log_SOLES.dsn | 5 | KChannelLogDBThread |
| Center (`config_cn`) | DC_ACCOUNT | Account.dsn | 5 | KCnAccountDBThread（無 DO_QUERY） |
| | DC_GAME | Game01_SOLES.dsn | 15 | KCnGameDBThread |
| | DC_LOG | Log_SOLES.dsn | 5 | KCnLogDBThread |
| Game (`config_gs`) | DC_ACCOUNT | Account.dsn | 10 | KGSAccountDBThread |
| | DC_PUBLISHER_BILLING | GashBilling.dsn | 5 | KGSGASHBillingThread（`Common/OnlyGlobal/AuthAndBilling/TW/`） |
| | DC_KOG_BILLING | Billing.dsn | 5 | KGSBillingDBThread |
| | DC_GAME | Game01_SOLES.dsn | 15 | KGSGameDBThread |
| | DC_LOG | Log_SOLES.dsn | 10 | KGSLogDBThread |
| Global (`config_gb`) | DC_ACCOUNT | Account.dsn | 5 | KGlobalAccountDBThread |
| | DC_LOG | Log_SOLES.dsn | 3 | KGlobalLogDBThread |

**HK 不會建立、因此其中的 SP 不會被執行的部分**（已編譯進 exe，但永遠不會執行）：

* `*SMSDBThread`（Login/Channel/Center/Game/Global 都有）：HK config 沒有 `AddDB(DC_SMS…)`，也沒有呼叫 `SetSMSEnable`。包含 `SMS.dbo.SMS_Send` 與 raw `INSERT INTO SC_TRAN(...)`。
* `GSGameDBThread2nd`、`GSLogDBThread2nd`：HK config 是 `SimLayer:SetServerGroupNum( 1 )`（`config_gs_HK_SERVICE.lua` L100）。所有 `SendToGameDB2nd` / `SendToLogDB2nd` 都在 `DOUBLE_SERVER_GROUP` 分支裡（`GSUserGameCommon.cpp` L6376 起、`ChannelManager.cpp` L73、`GameServer.cpp` L474），而 SOLES 對 SOLES 的分支走的是一般的 `SendToGameDB`。
* `GSRelayDBThread`：沒有任何 `DC_*` 會建立它，`P_ES*` 3 個 SP 是死碼。
* `LoginBillingDBThread`：`config_lg` 沒有 `DC_KOG_BILLING`（`EBP_BillOrder_GameServer_SET`、`EBP_BillOrder_Result`）。
* `GlobalGameDBThread`：`config_gb` 沒有 `DC_GAME`。
* `Common/ODBC/StoredProcedure.cpp`（`KStoredProcedure`）：有編譯進去，但沒有任何呼叫者。
* `Common/DBConnectionManager.cpp`：只有 `DBLayer:SetManagerDBConnectionInfo` 會用到，HK config 沒有呼叫（`temp_get_info`）。

## 2. KODBC 語意（`Common/ODBC/Odbc.cpp`、`Odbc.h`；行號為 repo 原檔）

### 2.1 查詢字串的組成（`Common/SubThread.h`）

| 巨集 | 行為 |
|---|---|
| `DO_QUERY(query, argfmt, % a % b …)` | `wstrQuery = boost::str( boost::wformat( query L" " argfmt ) % a % b … )`。`boost::io::format_error` 會被 catch → 寫 log → `goto end_proc`。再來 `KSPProfileHelper` 計時，`m_kODBC.Query()` 失敗 → `goto end_proc`。 |
| `DO_QUERY_NO_ARG(wstr)` | 直接把字串送給 `Query()`；有 profiler。 |
| `DO_QUERY_NO_PROFILE(...)` | 同 `DO_QUERY`，但沒有 profiler。 |
| `DO_QUERY_DB_THREAD(dbID, (fmt % …))` | 跨 DB 的版本，HK 沒有使用。 |

* HK 呼叫點數（目前樹中，已去掉註解；不含 `hk_live` 過濾）：`DO_QUERY` 654、`DO_QUERY_NO_ARG` 29、`DO_QUERY_NO_PROFILE` 49，共 26 個檔。
  * HK 實際會執行的呼叫點（`hk_live`）有 669 個：DO_QUERY 608、NO_PROFILE 34、NO_ARG 22，另有手工組字串 5 個。
* 格式符號出現次數：`%d` 1842、`N'%s'` 328、`'%s'` 5、`N'%d'` 1、`%s` 1、`%f` 1。
* **boost::wformat 的實測行為**（用 boost 1.84 header 實測，`/tmp/bstl/t.cpp`）。MSVC 7.1 的 `<ostream>` overload 集合相同，所以結論適用：
  * `%d` 搭配 `bool` 輸出 `1`/`0`；`__int64` 輸出完整的 64 位元十進位。
  * `unsigned char`/`byte`/`UCHAR` 在寬字元串流中會提升成 int，輸出**數字**。純 `char` 則會輸出**字元本身**（例如 7 → U+0007）。HK 中有 29 個 live 參數是 `byte`/`UCHAR` 加 `%d`，都正常；沒有任何 live 參數是純 `char`。
  * `float`/`double` 加 `%d` 不會截斷，輸出 6 位有效數字的 general 格式（`1.5`、`12.3457`）。出現在 `P_GUnitPVP_Season2_UPT` 的 `m_fKFactor`（GSGameDBThread.cpp L3288、L3355）。`%f` 則固定小數 6 位（`P_GCouple_Info_UPD_RegDate` L13951）。
  * `N'%s'` **不做任何跳脫**（`ab'c` → `N'ab'c'`）。防注入完全依賴 §5 的過濾函式，以及欄位本身的來源（多半是伺服器內部的資料）。
  * 參數比格式符號少 → `too_few_args`；比較多 → `too_many_args`。兩者都會在 `DO_QUERY` 內被 catch，然後 `goto end_proc`。
* `KODBC::Query`（L311）：
  * 長度超過 `QUERY_BUFFER_SIZE`（4096）只寫 log，**照樣執行**。
  * `SQLExecDirectW(…, SQL_NTS)`。
  * 遇到 `SQL_ERROR` 且 SQLSTATE 是 `08S01`（連線中斷）或 `24000`（游標狀態無效）時，會重新連線並重試一次。
  * 最長耗時的查詢記在 `ms_kMaxProcessingInfo`。

### 2.2 讀取結果

* `BeginFetch()`（L583）：呼叫 `SQLFetch`。沒有資料列或失敗 → `EndFetch()` 並回傳 false。
  * 慣用寫法：`if( m_kODBC.BeginFetch() ) { FETCH_DATA( a >> b ); m_kODBC.EndFetch(); }`。
* `Fetch()`（L610）：多列模式，`while( m_kODBC.Fetch() ) { FETCH_DATA( … ); }`。遇到 `SQL_NO_DATA` 時會自動 `EndFetch()`。
* `EndFetch()`（L622）：`SQLCloseCursor`。**只會讀第一個 result set**（沒有 `SQLMoreResults`）。
  * SP 裡較早的 `SELECT`（若沒有 `SET NOCOUNT ON` 或中間有其他 SELECT）會影響讀到哪一個 result set。KOG 的 SP 一律在結尾 `END_PROC: SELECT @iOK [, …]`。
* `operator>>`（L629-1105）：每呼叫一次，欄位索引 `m_usColumNum` 就加 1，並呼叫 `SQLGetData`。
  * **欄位值為 NULL 時直接 return，變數保持原值**。這也是 handler 一定會先給預設值的原因，例如 `kPacket.m_iOK = NetError::ERR_ODBC_01`。
  * 讀取失敗 → `throw std::exception("DB Query Exception")`。`FETCH_DATA` 會 catch 並寫 log，所以**同一個 `>>` 鏈中後面的欄位都不會被讀到**，保持原值。
* C 型別對應：

| C++ 目的型別 | SQL_C_* | 備註 |
|---|---|---|
| `bool` | STINYINT | `val = (tmp != 0)` |
| `char` | STINYINT | |
| `wchar_t` | WCHAR | |
| `short` | SSHORT | |
| `int` / `UINT` / `DWORD` | SLONG | `UINT`/`DWORD` 也是用 signed 讀 |
| `UCHAR` | UTINYINT | |
| `USHORT` | SSHORT | |
| `LONGLONG` / `ULONGLONG` | SBIGINT | `UidType` = `__int64` |
| `std::string` / `char*` | CHAR，1024 bytes buffer | |
| `std::wstring` / `wchar_t*` | WCHAR，1024 bytes buffer | 最多 511 個字元 |
| `float` | FLOAT | |
| `KSerBuffer` | BINARY | |
| `time_t` | TYPE_TIMESTAMP | 轉成 `struct tm`（`tm_isdst=0`）再 `mktime`，也就是當成**伺服器本地時間**。`-1` → throw |

* 時間：多數日期是以 `nvarchar` 字串讀回（`m_wstrRegDate` 等），由 SQL Server 的 `CONVERT(nvarchar, …)` 產生。實作 SQLite 時統一輸出 `YYYY-MM-DD HH:MM:SS` 的本地時間字串（HK = UTC+8，無日光節約）。
  * **格式已決定（D2）：一律 `YYYY-MM-DD HH:MM:SS`（`CONVERT(…,120)`，19 個字元、補零）**。理由：
    * server 與 client 解析日期字串都只用 `KncUtil::ConvertStringToCTime`（KncUtil.h L280；HK server 樹 119 處、client 31 處，x2.exe 也連結同一份）。它要求**長度 ≥ 19**，以 `-`、空白、`:` 切成 6 個 token，秒數 token 允許 `.`（`_wtoi` 會忽略小數），日期 1..31 等範圍檢查不過就回 false。所以 120 與 121（帶毫秒）都能解析，但少於 19 個字元（例如沒補零、只有日期）會失敗。
    * 原版有兩種來源：SP 明確 `CONVERT(nvarchar, …, 120)`（Database2 快照中 7 處，全部是 120），或直接回傳 `datetime`/`smalldatetime` 欄位、由 ODBC 以 `SQL_C_WCHAR` 讀成 `yyyy-mm-dd hh:mm:ss[.fff]`。統一用 120 對兩者都相容。
    * client 端另有 2 處只取前 10 個字元顯示（`X2PostBox.cpp` L3430 信件日期、`X2UIGuild.cpp` L519 公會成立日），120 格式正好是日期部分。
    * 「沒有日期」要回 **NULL**：`>>` 遇到 NULL 保留預設值（多為空字串），C++ 有用 `compare(L"") == 0` 判斷「未設定」的地方（例如 `GSUserFunction.cpp` L11119 `m_wstrDestroyDate`）。原始碼中的哨兵值只有 `L"2000-01-01 00:00:00"`（16 處，預設／過去時間）與 `L"2050-01-01 00:00:00"`（1 處，無期限），TS 版沿用。
    * `time_t` 欄位（`TYPE_TIMESTAMP`）照 §4.1 第 5 點：存 UTC epoch，輸出本地時間（UTC+8）。

### 2.3 錯誤碼慣例

* SP 的第一個結果欄位幾乎都是 `@iOK`（live 且有讀結果的 627 個呼叫點中，433 個的第一欄是 `iOK`/`m_iOK`/`iRet` 等）。
  * `0` = `NetError::NET_OK`，負值 = SP 自訂的錯誤（例如 `-1` 角色不存在、`-11` 交易內 INSERT 失敗）。
* Handler 慣例：先設預設值 `ERR_ODBC_01` 或 `ERR_UNKNOWN`；`DO_QUERY` 失敗就直接 `end_proc` 回傳 ACK；`iOK != NET_OK` 時改成**功能專屬的錯誤碼**（例如 `ERR_QUEST_10`）再回傳。
  * 也就是說，**SP 的 iOK 數值大多不會直接傳給 client**，但有部分 handler 會把 SP 的負值對應到不同的 NetError（逐 handler 不同，實作時要讀 C++ handler）。
* SQL 中 trailing 的 `@iOK [int] = 0` 是 KOG 慣用的「有預設值的參數當區域變數用」，C++ 不會傳。所以 SQL 參數數量通常等於 C++ 參數數量 +1。

## 3. SP 目錄（契約）

完整表格見 **`docs/ref_db_sp.md`**，資料來源是 `data/db_sp_signatures_hk.json`。每一列包含：

* SP 名稱、HK live、DSN、是否有 repo SQL 原始碼。
* **參數**：依 exec 字串順序列出每個參數的 SQL 型別（由 C++ 型別推得：`__int64`/`UidType`→bigint、int→int、short→smallint、byte/UCHAR→tinyint、bool→bit、float→real、wstring→nvarchar）。格式字串中的常值以反引號標示。
* **結果**：`1`（BeginFetch 單列）或 `N`（while Fetch 多列）+ 依序讀取的欄位 `成員名:型別`。
* 呼叫點，以及呼叫形式的變體數。

### 3.1 統計

* SP 總數 484，其中 **HK live 475**。另外 1 個非 SP 查詢（SMS `INSERT INTO SC_TRAN`，死碼）。
* 先前用 grep 得到的 490 個名單包含 8 個被註解掉的呼叫（`/* */` 區塊，例如 `ChannelAccountDBThread.cpp` L366-493 的 GASH 登入 handler），也漏掉了手工組字串的 SP。現在的名單改由 `db_callsites.py` 產生（會先去掉註解）。
* 依 DSN 分（live）：

| DSN | SP 數 | 只回傳 iOK | 回傳單列資料 | 回傳多列資料 | 無結果 |
|---|---|---|---|---|---|
| Game01_SOLES | 258 | 136 | 67 | 51 | 4 |
| Log_SOLES | 140（含 `P_ReleaseTick_SEL`，它同時也在 GlobalAccountDBThread.cpp L92 經由 Account.dsn 呼叫） | 83 | 12 | 25 | 20 |
| Account | 55（含 `P_ReleaseTick_SEL`） | 28 | 12 | 13 | 2 |
| Billing | 18 | 6 | 5 | 7 | 0 |
| GashBilling | 5 | 1 | 3 | 1 | 0 |

* 型別解析：live 參數 2476 個，其中 127 個無法靜態判定 C++ 型別（在 ref 中標成 `int?`/`?`；格式符號是 `%d` 就代表整數，只是寬度未知）。live 結果欄位 1604 個，只有 1 個無法判定。
  * 無法判定的主要來源是 Profiler（`vecDump[ui].m_*` → `gup_insert_querystats`/`P_QueryStats_INS`/`mup_insert_querystats`）、迭代器 `*vit`、標量 vector 的索引存取，以及跨函式傳入的區域變數。實作時以 SQL 端的 bigint/int 寬容處理即可。
* **呼叫形式有變體的 live SP 共 21 個**。大多只是型別解析的差異；真正的形式差異有：
  * `EBP_BuyCashItemTake_SET`：4 或 5 個參數。
  * `gup_admin_update_unit_gamepoint`、`gup_insert_inventory_size`、`gup_update_item_position`：有的呼叫點會讀 iOK，有的不讀。
  * `P_LServerList_By_PublicIP_SEL`：Center（CnLogDBThread.cpp L185）與 Game（GSLogDBThread.cpp L538）讀 12 欄，第 12 欄是 `m_cServerRollType`；Login/Channel/Global 只讀前 11 欄。SQLite 實作應**回傳 12 欄**（因為 `>>` 依序讀取，沒被讀到的欄位無害）。
  * `P_GItem_Total_Pshop_New`：手工組字串，參數 0 或 14 組 × 元素數。
* 手工組字串（`std::wstring` 用 `+= boost::str(boost::wformat(...))` 逐元素附加，最後交給 `DO_QUERY_NO_ARG(wstrQuerySP.c_str())` 執行）：
  * `P_GItem_Total_Trade_New`：CnGameDBThread.cpp L385→L449、L548→L577。
  * `P_GItem_Total_Pshop_New`：LoginGameDBThread.cpp L1460→L1522、L1589→L1624、L1721→L1763。
  * 這些 SP 的參數是「固定前綴 + 每個物品一組重複參數」，結果是 `m_iOK` + 一組固定長度的 `iItemUID[k]`（交易 20 個、個人商店 15 個）。extractor 已把執行點與組字串點合併。

### 3.2 repo 中的 SQL 原始碼（只能參考，不是權威）

* `DataBase/Database2/Database1`：395 SP、216 表，屬於另一款遊戲的 DB 專案（表名如 `CSGACoupleSystem`，SP 如 `RGMO_rank_grandchaser_*`），**HK 用到的 SP 一個都不在這裡**。
* `DataBase/Database2/Database2`：132 SP、68 表，是 Elsword Game DB 的**舊快照**。HK live 的 SP 中有 **54** 個在這裡（全部是 `gup_*`），涉及 31 張表：
  `GBlacklist GDeletedNickNameHistory GDenyOption GDungeonClear GIs30Min GItem GItemAttribute GItemEnchant GItemEndurance GItemInventorySize GItemPeriod GItemQuantity GItemWishList GPost GPost_BlackList GQuests GQuests_Complete GQuests_Repeat GRecommend GResurrectionStone GResurrectionStoneCnt GSkill GSkillSlot GSpirit GTitle_Complete GTitle_Mission GTrainingCenter GTutor GUnit GUnitNickName GUser`
  * 參數相容性（把有預設值的參數當成可省略）：53 個相容。**`gup_insert_item` 不相容**：SQL 有 9 個參數（6 個必填），C++ 傳 11 個（GSGameDBThread.cpp L2391）→ 快照比 2014 年的版本舊。
* `DataBase/SQL_Project/SQL_Project`：4 個 Account SP，腳本日期 2009-03-11/12。**已與 HK C++ 比對（D6）**：

  | SP | HK 呼叫點 | 參數 | 結果欄位 | 結論 |
  |---|---|---|---|---|
  | `mup_auth_user` | LoginAccountDBThread.cpp L159（`ELG_NEXON_USER_AUTHENTICATE_REQ`）、L442（換頻道） | SQL 5 必填 + 5 個有預設值；C++ 傳 5 個 ✓ | SQL 回 10 欄，C++ 讀 **12 欄**。前 9 欄意義與順序相同（iOK、UserUID、UserName、AuthLevel、PlayGuide、InternalUser、EndDate、Reason、IsRecommend）；第 10 欄起不同：SQL 是 `ISNULL(SkillOption,0)`，C++ 是 `wstrRegDate`、`wstrLastLogin`、`uiNexonSN` | 舊版。商業邏輯（-1/-2/-3、`bDebugAuth=0` 不比對密碼、過期封鎖自動解除、`MInternalID`）可參考，輸出欄位以 C++ 為準（09 §5.2） |
  | `mup_create_user` | LoginAccountDBThread.cpp L102（`DBE_NEW_USER_JOIN_REQ`） | 4 個 ✓ | 2 欄（iOK、UserUID）✓ | 相容。但只有 `EGS_NEW_USER_JOIN_REQ`（GS `S_INIT` 狀態）會用到，HK 正常登入流程不會送；TS 版依 U2 的原則**不開放**這條建帳號路徑（帳號只在 Channel 驗證時自動建立，99 A1-a） |
  | `mup_create_nx_user` | LoginAccountDBThread.cpp L230 | C++ 傳 8 個，SQL 只有 7 個必填（第 8 個 `iChannelCode` 會落到 `@iOK`） | SQL 第 5、6 欄是常數 `0, 1`，C++ 讀成 `bIsRecommend`、`wstrRegDate` | 不相容，但只在 `AF_NEXON_KOREA` 分支執行；**HK（`AF_GLOBAL_SERVICE`）走 `default` → `goto end_proc`，永遠不會呼叫** |
  | `gup_get_tool_login_history` | 無 | — | — | HK 樹中沒有任何呼叫（GM 工具用），不需要 |
* 其餘 **421 個 live SP 沒有任何 SQL 原始碼**（P_G* 約 100、P_L* 約 75、P_Stats/P_S* 約 35、mup_* 約 40、EBP_* 18…），語意只能從 C++ handler 反推（使用者決策：實作時再做）。

## 4. SQLite 重寫方針（bun:sqlite）

### 4.1 總則

1. **以 SP 為單位的 TS 介面**：每個 live SP 對應一個 `sp.<name>(args): Row | Row[] | void`。輸入順序與型別依照 `ref_db_sp.md`，輸出欄位順序與型別依照 C++ 的 `>>` 順序。DB thread 的 handler 邏輯（`IMPL_ON_FUNC`）照搬 C++ 流程，只把 `DO_QUERY`/`FETCH_DATA` 換成函式呼叫。
   * 不在執行期組 SQL 字串，一律用 prepared statement 加 bind。所以 §2.1 的格式化細節只影響「哪些原始行為會失敗」的判斷（見 §6）。
2. **NULL 語意**：回傳 `null`/`undefined` 的欄位要讓呼叫端**保留預設值**。TS 端的 `fetchInto(target, row, cols)` 遇到 null 就跳過，以重現 KODBC 的行為。
3. **iOK**：每個會讀 iOK 的 SP 都必須回傳 iOK，數值沿用 C++ handler 會判斷的值（0 成功；負值依 handler 而定）。只回傳 iOK 的 SP 有 136 + 83 + 28 + 6 + 1 個。
4. **交易**：SP 內原本的 `BEGIN TRAN … COMMIT/ROLLBACK` 用 `db.transaction(fn)` 包起來；`@@IDENTITY` 換成 `lastInsertRowid`。
5. **時間**：DB 內一律存 UTC epoch 秒（INTEGER），輸出時轉成 HK 本地時間（UTC+8）的字串或 `time_t`。原 `mktime` 把 DB 時間當作伺服器本地時間，HK 伺服器在 UTC+8，所以 `time_t` 欄位 = 正確的 UTC epoch。
6. **UID**：`UidType` 是 64 位元。SQLite INTEGER 可容納，TS 端用 `bigint`（`db.query(...).safeIntegers(true)` 或逐欄轉換）。UID 的位元配置見 03（`0-39 uid、48-55 server、56-61 group`）。新角色/物品 UID 由 SQLite 的 AUTOINCREMENT 產生，只用低 40 位。

### 4.2 Schema 方針（使用者決策：依領域自行設計）

* 表名與欄位名**以 Database2 的 31 張表為基準**（`GUser`、`GUnit`、`GUnitNickName`、`GItem` + `GItemQuantity/Endurance/Period/Enchant/Attribute/Socket`、`GSkill`/`GSkillSlot`、`GQuests*`、`GPost*`、`GTitle_*` …）。
  * Database2 把物品的子屬性分成多張 1:1 表；SQLite 可以合併進 `GItem` 的欄位，但 SP 的輸出欄位必須維持 C++ 的順序。
* 沒有原始碼的領域（公會、寵物、個人商店、配對、活動、PVP 賽季、技能頁…）依照 SP 名稱與 C++ 參數、結果欄位，設計新的表。命名延續前綴：G* = Game、M* = Account、L* = Log、E* = Billing。
* 3 個 SQLite 檔對應 3 個 DSN 群組：`account.db`（Account）、`game.db`（Game01_SOLES）、`log.db`（Log_SOLES），計費另外用 `billing.db`（Billing + GashBilling）。
  * 原系統是跨 DB 的 SP（`P_ReleaseTick_SEL` 會同時經由 Account.dsn 與 Log_SOLES.dsn 被呼叫），在 TS 裡可以 `ATTACH`。
* Schema 與 SP 實作要依功能分批進行。第一批（登入到進入城鎮）由 03/04 的登入流程決定：`mup_auth_user` 系列 → 伺服器/頻道清單（`P_LServerList_*`、`P_LChannelList_*`）→ 角色清單（`gup_get_unit_info_by_unituid` 等）→ 選角 → 背包。第一批的逐 SP 語意、必要列與 schema 見 **13**。

### 4.3 Log_SOLES（使用者決策：分流）

* **37 個回傳資料的 Log SP 逐一實作**。它們其實是伺服器登錄與營運設定，不是 log：
  * 伺服器/頻道/Proxy 登錄：`P_LServerList_SEL`、`P_LServerList_By_PublicIP_SEL`、`P_LServerList_By_ServerSetID_SEL`、`P_LServerList_CCU_SEL`、`P_LServerList_Verify_Connect_SEL`、`P_LChannelList_SEL`、`P_LChannelList_By_ServerUID_SEL`、`P_LCenterProxy_By_ServerSetID_SEL`、`P_LCenterProxy_By_ServerUID_SEL`、`P_LLoginProxy_By_ServerSetID_SEL`、`P_LLoginProxy_By_ServerUID_SEL`、`P_LGlobalProxy_By_ServerSetID_SEL`、`lup_get_LGlobalProxy`、`P_LToolServerList_SEL`。
  * 營運/活動設定：`P_EventInfo_SEL`、`P_DropEvent_SEL`、`P_LChannelReward_SEL`、`P_LEvent_*_SEL`（Christmas、GlobalMission、RandomEnchant）、`P_LExpo_Event_SEL`、`P_LDefense_Crystal_SEL`、`P_ReleaseTick_SEL`、`P_LSquareTable_SEL`、`P_LModuleTable_SEL`、`P_LHackProcessList_SEL`、`P_AbuserList_SEL`。
  * 排行與統計：`P_Rank_SpaceTime_{Day,Week,Month}_SEL`、`P_StatCCUMinute_Nowtime_SEL`。
  * 有狀態的寫入：`P_LArenaUIDCreate_SEL`、`P_LBossFieldLog_INS`、`P_LExchangeLimitInfo_GET`、`P_LExchangeLimitItem_GET`、`P_LExchangeLimitLog_INT`、`P_LModuleTable_INS`。這些會回傳產生的 UID 或剩餘次數，必須真的維護狀態。
  * 伺服器登錄類（`P_LServerList_*`、`*Proxy*`、`P_LChannelList_*`）的資料，等同原本營運人員維護的設定表。TS 版改由設定檔（JSON/TOML）在開機時灌進 `log.db`，`*_UPD`（例如 `P_LServerList_UPD`、`P_LServerList_CCU_UPD`）則照常更新 CCU 與狀態。格式與 HK 實際值見 §4.3.1。

#### 4.3.1 伺服器登錄設定（D7）

**原版怎麼取得自己的設定**：每個伺服器啟動時只帶命令列的 ServerGroupID，然後用自己的 IP 呼叫 `P_LServerList_By_PublicIP_SEL(ServerGroupID, ServerClass, IP)`（GSLogDBThread.cpp L538），取回 `KServerInfo`（12 欄：UID、Name、ServerGroupID、ServerClass、PublicIP、PrivateIP、MasterPort、NCUDPPort、MaxUser、CurrentUser、On、ServerRollType），再由 `KBaseServer::SetServerInfo`（BaseServer.cpp L580–610）設定 **TCP listen port = `m_usMasterPort`、UDP port = `m_usNCUDPPort`**。也就是說 port 不在 config Lua／ini 裡，全部在 DB。

**HK 實際值**（能確認的）：

| 項目 | 值 | 來源 |
|---|---|---|
| Channel 位址 | `202.80.109.178:9400` | client `Config_HK_SERVICE.lua`（04 §6） |
| ServerGroup | 1 組，ID 0（`SetServerGroupNum(1)`，`SINGLE_SERVER_GROUP`） | config_gs_HK_SERVICE.lua L100（09 §0） |
| DB 名稱 | `Account`、`Game01_SOLES`、`Log_SOLES`、`Billing`、`GashBilling`（file DSN） | 各 config 的 `AddDB` |
| TR port | 9301（兩端寫死） | 09 §13.6 |
| GS／Login／Center／Global 的 IP、port、UDP port、ServerUID、頻道清單 | **不在 repo 中**（只存在正式機的 `Log_SOLES` DB） | — |

**TS 設定檔（單一 Bun 程序、一個頻道，99 U3）**：開機時由這份設定產生 `LServerList`／`LChannelList` 的列，SP 照常查詢。

```toml
[server]
publicIP   = "127.0.0.1"   # 寫進 KChannelInfo.m_wstrIP（client 用它連 GS 與 TR）與 KServerGroupInfo.m_kServerIP（= Channel server 位址，搭配 [channel].port）
serverGroupID = 0
serverGroupName = "Elsword HK"

[channel]                  # Channel server（Config_HK_SERVICE.lua 重新打包後指向這裡，99 U6）
port = 9400

[[game]]                   # 第一版只有一個（99 U3）
serverUID   = 1
channelID   = 1
name        = "頻道 1"
port        = 9300         # m_usMasterPort
udpPort     = 9310         # m_usNCUDPPort（EGS_CONNECT_ACK.m_UDPPort 與 XPT_PORT_CHECK 用，10 §1）
maxUser     = 500
rollType    = 0            # SRT_NONE

[tr]
port = 9301                # 不可改（client 寫死）；enforceClientPort = false 時才允許其他值（只給測試用）
timeoutSec = 600           # 註冊後無封包逾時（99 U6-5）
enforceClientPort = true
```

Milestone 1b 新增的設定（完整清單與預設值見 `server/config.example.toml`、`server/src/config.ts`）：

| 鍵 | 預設 | 用途 |
|---|---|---|
| `server.gameDataDir` | `""` = `_rewrite/data/gamedata` | `tools/extract_gamedata.ts` 的輸出目錄（06 §2.5） |
| `gameplay.unitSlotsDefault` | 11 | 新帳號的 `GUser.unit_slot`（09 §12.2 的 `USSize`） |
| `gameplay.createUnitPerDay` | 4 | `gup_create_unit` 的 -23（client 也寫死 4，設更大沒用） |
| `gameplay.startSpirit` | 4800 | 新角色的 `GSpirit`（`GResurrectionStoneCnt.StartSpirit`；不可超過 SpiritTable 的 `MAX_SPIRIT`） |
| `nickname.codepage` | `cp950` | 暱稱長度的 CP_ACP（09 §12.1-1；`utf8` 只給其他主機的測試） |
| `pvp.initial.rating`／`kfactor` | 1000／200 | 新角色的 `GUnitPVP`（99 U11） |

* `KServerInfo.m_iServerClass` 依角色填 `ESC_GAME`/`ESC_CHANNEL`/…；同一個程序內的 Login/Center/Global 不需要對外 port，只產生供 `P_LServerList_SEL` 回傳的列（UID 2..）。
* Proxy 類 SP（`P_LCenterProxy_*`、`P_LLoginProxy_*`、`P_LGlobalProxy_*`）在單一程序中只會回傳指向自己的一列，或直接不呼叫。
* `ECH_GET_SERVERGROUP_LIST_NOT` 的 `KServerGroupInfo` 描述的是 **Channel server**（`P_LServerList_By_ServerSetID_SEL`，client 用它的 IP/port 重連 channel，X2StateServerSelect L5520），不是 GS。
* 頻道名稱、`m_iMaxUser` 會直接顯示在 client 的頻道清單；`m_iCurrentUser` 由 TS 即時計算，不用存 DB。
* **其餘 103 個**（純寫入或只回傳 iOK）：寫進通用表 `LGenericLog(id INTEGER PRIMARY KEY, sp TEXT, ts INTEGER, server_uid INTEGER, args TEXT /* JSON 陣列，依 ref 的參數順序 */)`，有讀 iOK 的就回傳 `iOK = 0`。

### 4.4 計費（使用者決策：本地模擬商城與點數）

* `Billing.dsn`（KOG 商城，`KGSBillingDBThread`）18 個 SP，`GashBilling.dsn`（`KGSGASHBillingThread`）5 個。
* `billing.db` 維護以下資料，並依 C++ handler 的流程（購買 → 扣點 → `EBP_BuyCashItemTake_SET` 領取 → 送禮 / 優惠券）回傳相同的欄位與 iOK：
  * 每個帳號的點數餘額（`KGlobalCashInfo` 的各個欄位）。
  * 商品清單（由 HK 資產的商城腳本或 `EBP_BillEvent_SEL` 等 SP 的資料灌入）。
  * 訂單 / 交易序號（`iTransNo`，bigint）。
  * 禮物、優惠券。
* 不連任何外部金流。給點方式（使用者決定，99 D3）：新帳號建立時寫入 `billing.initialCashPoint`，另外以 GM 指令／管理 CLI 補點。

## 5. 字串過濾（防注入 / 禁字），`Odbc.cpp` L1132-1320

這些函式是**伺服器業務邏輯的一部分**，例如暱稱或信件含禁字時會回錯誤碼給 client，所以 TS 版必須照搬，即使改用參數綁定已經不會被注入。

| 函式 | 呼叫次數（HK 樹） | 禁止的字元 / 字串 |
|---|---|---|
| `IsInvalidMarkIn` | 42 | `g_szInvalidMark`（L1132）：`'` `"` `;` `--` 半形空白 全形空白 U+3000 tab `,` `` ` `` `^` `&` `*` `+` `=` `\|` `{` `}` `:` `?` `<` `>` `♪`。被註解掉、所以**允許**的有：`~` `@` `-` `[` `]` `.` |
| `RemoveInvalidMark` | 2 | 同上，把每個 mark 換成 `*` |
| `IsInvalidMarkInForLetter` | 11 | 只禁 `'` |
| `IsInvalidMarkInForCheat` | 3 | `;` `--` 全形空白 U+3000 tab `,` `~` `` ` `` `@` `^` `&` `*` `-` `+` `=` `\|` `{` `}` `[` `]` `:` `?` `<` `>` `.` `♪`（U+266A）。**不禁** `'`、`"`、半形空白 |
| `IsInvalidMarkInForMachineID` | 2 | ForCheat 的全部，加上 `'` `"` 半形空白；去掉 `+` `=`（被註解掉） |

* 另外有 `boost::replace_all(s, L"'", L"''")` 2 處、`'`→`_` 1 處（把字串常值安全化）。TS 版改用 bind 後，這 3 處要**保留語意上的效果**：`'`→`''` 的效果是「原字串照存」，所以 bind 時直接存原字串；`'`→`_` 則要真的替換。
* **2 個全形字元的 code point（D8 已確認）**：原始檔是 cp949，在韓文 Windows 上以 `L"..."` 編譯。cp949 `A1 A1` = **U+3000**（IDEOGRAPHIC SPACE，原註解「넓은 공백 - 'ㄱ' 누르고 한자 변환」），cp949 `A2 DC` = **U+266A**（♪ EIGHTH NOTE，原註解「음표」）。四張表都有這兩個字元（`ForLetter` 除外）。
* 比對方式是 `std::wstring::find(子字串)`：`--` 是兩個字元的子字串，所以單一 `-` 在 `IsInvalidMarkIn` 中是允許的。比對以 UTF-16 code unit 進行，沒有大小寫或正規化處理。
* TS 轉寫（精確，順序照原始碼；`RemoveInvalidMark` 依此順序逐一 `replaceAll(..., '*')`）：

```ts
const INVALID_MARK = ["'", '"', ';', '--', ' ', '\u3000', '\t', ',', '`', '^', '&', '*', '+', '=', '|', '{', '}', ':', '?', '<', '>', '\u266A'];
const INVALID_MARK_LETTER = ["'"];
const INVALID_MARK_CHEAT = [';', '--', '\u3000', '\t', ',', '~', '`', '@', '^', '&', '*', '-', '+', '=', '|', '{', '}', '[', ']', ':', '?', '<', '>', '.', '\u266A'];
const INVALID_MARK_MACHINE_ID = ["'", '"', ';', '--', ' ', '\u3000', '\t', ',', '~', '`', '@', '^', '&', '*', '-', '|', '{', '}', '[', ']', ':', '?', '<', '>', '.', '\u266A'];
const hasMark = (s: string, t: string[]) => t.some(m => s.includes(m));
```

## 6. 原始碼中的 bug 與特殊情況（重寫時的決策點）

| # | 位置 | 內容 | 原始行為 | 建議 |
|---|---|---|---|---|
| 1 | `GSGameDBThread.cpp` L6489（`DBE_ADMIN_GET_SKILL_REQ`）、L9232（`DBE_EXPIRE_CASH_SKILL_POINT_REQ`） | `P_GSkill_New_UPD` 的格式字串是 `L"%d, %d, %d, %d %d"`，少了一個逗號 | 5 個符號對 5 個參數，boost 不會丟例外；送出的 `exec dbo.P_GSkill_New_UPD a, b, c, d e` 會讓 MSSQL 語法錯誤 → `Query` 失敗 → `goto end_proc`。**現金技能點到期時，技能沒有被更新**（同一個 SP 的其他 5 個呼叫點正常） | 預設**修正**（照 5 個參數執行）；`compat.skillExpireBug = true` 時重現原始行為（使用者決定，99 D1） |
| 2 | `GSGASHBillingThread.cpp` L184 | `DO_QUERY( L"exec dbo.spCoupenItemList '%d','%d'", L"", % a % b )`：格式符號寫在 query 字串裡，argfmt 是空字串 | boost 照樣格式化（query 與 argfmt 會串接）→ 結果正確，只是多一個尾端空白 | 正常實作 |
| 3 | `GSGameDBThread.cpp` L7177（`gup_insert_blacklist`） | `FETCH_DATA( kPacket.m_iOK >> …m_wstrNickName; )`：括號內多一個 `;` | 巨集展開成 `m_kODBC >> … ;;`，無影響 | — |
| 4 | `gup_insert_item` | repo 的 SQL 只有 9 個參數，C++ 傳 11 個 | repo 的快照過時 | 以 C++ 為準 |
| 5 | `KODBC::operator>>(time_t)` | `tm_isdst=0` 加上 `mktime` | 依伺服器本地時區 | 以 UTC+8 固定時區實作 |
| 6 | 多執行緒 | 同 DB 的事件平行處理 | 有競態的可能 | 單執行緒依序執行（更嚴格） |
| 7 | 路由不到的 DB 事件 | 例如 HK 沒建 SMS thread 時的 `SendToSMSDB` | 寫 log 後丟棄，不回 ACK | TS 版同樣丟棄並寫 warning，不能自己捏造 ACK |

## 7. 驗證與重現

```bash
python3 _rewrite/tools/mk_country_tree.py . /tmp/hksrc hk          # 產生 HK 前處理樹
python3 _rewrite/tools/db_callsites.py /tmp/hksrc _rewrite/data/packet_schema_hk.json \
        _rewrite/data/db_callsites_hk.json _rewrite/data/db_sp_signatures_hk.json
python3 _rewrite/tools/gen_db_ref.py _rewrite/data/db_sp_signatures_hk.json \
        _rewrite/docs/ref_db_sp.md _rewrite/data/stored_procs_used_hk.txt .
```

預期輸出：`call sites 707 distinct SPs 485`、`HK live: sites 669 SPs 475`、`params 2591 unresolved 137 | result cols 1745 unresolved 1`。

`db_callsites.py` 的要點：

* 只掃描 `*_2003.vcproj` 的 `Release_HK` 會編譯的檔案。
* 先去掉 `//` 與 `/* */` 註解。
* 型別解析依序查詢：packet schema 的 struct → header 的 struct 解析 → header 方法的回傳型別索引 → 作用域內的宣告（包含多變數宣告與 `BOOST_TEST_FOREACH(T, v, c)` / `BOOST_FOREACH(T v, c)`）。宣告的範圍以各個 fetch 的位置為界。
* `hk_live` = 檔案所屬的 thread class 有出現在 `CreateDBThread` 與 HK config `AddDB` 的交集裡。

已知的限制：

* extractor 不會分析 handler 本身是否可達（例如只有 GM 指令或已停用的功能才會送出的 DBE 事件）。`hk_live` 只代表 thread 存在。
* event 到 handler 的可達性已用 `tools/dbthread_reach.py` 交叉確認（99 D5），見 §7.1。

### 7.1 DB thread 事件的可達性（`data/dbthread_reach_hk.json`）

```bash
python3 _rewrite/tools/dbthread_reach.py /tmp/hksrc _rewrite/data/db_callsites_hk.json _rewrite/data/dbthread_reach_hk.json
# handled 363 | no sender 14 | not dispatched 0 | SPs only from unreachable 4
```

方法：HK 樹中所有 `*DBThread*.cpp` 的 `IMPL_ON_FUNC*`／`_IMPL_ON_FUNC` 共 363 個事件，全部都有 `CASE` 派送。再在整棵樹（去掉註解，排除 handler、`CASE`、`_ENUM`、`DECL_PACKET` 等宣告行）中找事件名稱的其他出現位置當作「送出者」。

**沒有任何送出者的 14 個事件**（送出程式碼被註解掉或不存在，TS 版不必實作）：

| 事件 | handler | 只被它使用的 SP |
|---|---|---|
| `ELOG_CHAT_LOG_NOT` | CnLogDBThread | `P_ChatLog_INS`（`Room.cpp` 的送出段落已被 `/* 070709 … */` 註解掉） |
| `DBE_REG_ABUSER_AUTOMATIC_NOT` | GSLogDBThread | `P_AbuserList_INS` |
| `DBE_ITEM_EXCHANGE_LIMIT_CHECK_REQ` | GSAccountDBThread | `P_MEvent_ExchangeQuantity_UPT` |
| `DBE_INSERT_CONNECT_EVENT_REQ` | GlobalLogDBThread | `lup_insert_pirate_EventInfo` |
| `DBE_UPDATE_SERVER_INFO_REQ` | GSLogDBThread、LoginLogDBThread | （`P_StatCCUMinuteGuestUser_INS` 另有其他呼叫者）；送出點 hksrc `BaseServer.cpp` L377（repo L486）已註解 |
| `DBE_DELETE_RANKING_INFO_NOT` | LoginLogDBThread | （`P_Rank_SpaceTime_*_DEL` 另有其他呼叫者） |
| `DBE_INSERT_TRADE_ITEM_REQ`、`DBE_PREPARE_REG_PSHOP_AGENCY_ITEM_REQ`、`DBE_UPDATE_SHARE_ITEM_REQ` | GSGameDBThread | — |
| `DBE_CHECK_REWARD_FROM_RELAY_DB_JP_EVENT_REQ`、`DBE_UPDATE_USER_INFO_TO_RELAY_DB_JP_EVENT_NOT`、`DBE_UPDATE_REWARD_COMPLETE_JP_EVENT_NOT` | GSRelayDBThread（日本活動） | — |
| `EBILL_EXCHANGE_CASH_REQ`、`EBILL_EXCHANGE_CASH_RESERVE_REQ` | LoginBillingDBThread | — |

結論：475 個 HK live SP 中，**只有 4 個**（`P_ChatLog_INS`、`P_AbuserList_INS`、`P_MEvent_ExchangeQuantity_UPT`、`lup_insert_pirate_EventInfo`）可以確定不需要。其餘 349 個事件都有送出者；送出者是否只在 GM 指令或停用功能中，要在實作各功能時再判斷（D4 的「做到才反推」原則）。
