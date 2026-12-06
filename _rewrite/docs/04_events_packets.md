# 04 · Event ID 與封包結構

## 1. Event ID 編號

* 來源：`KncWX2Server/Common/EventID_System.h`、`EventID_Client.h`、`EventID_Server.h`，以 `_ENUM(x)` 巨集展開成三個連續的 enum：
  ```c
  enum ENUM_SYSTEM_EVENT_ID { E_HEART_BEAT /*0*/, ..., E_SYSTEM_EVENT_ID_END /*20*/ };
  enum ENUM_CLIENT_EVENT_ID { E_CLIENT_EVENT_ID_BEGIN = E_SYSTEM_EVENT_ID_END /*20*/, EGS_GOOD_JOB_1_REQ /*21*/, ..., EGS_CLIENT_EVENT_ID_END /*1324*/ };
  enum ENUM_SERVER_EVENT_ID { E_SERVER_EVENT_ID_BEGIN = EGS_CLIENT_EVENT_ID_END /*1324*/, ... /*最後 3385*/ };
  ```
* 已核對 `Common/Event.h` L14–22：三個 enum 名稱與 `*_BEGIN = 前一段 *_END` 的寫法如上。`E_CLIENT_EVENT_ID_BEGIN`（20）與 `E_SERVER_EVENT_ID_BEGIN`（1324）只是別名，**不佔編號**、也不在 tsv 中；所以 SYS = 0..19（+ `E_SYSTEM_EVENT_ID_END` 20）、CLI = 21..1323（+ `EGS_CLIENT_EVENT_ID_END` 1324）、SRV = 1325..3384（+ `EVENT_EVENTID_SENTINEL` 3385）。第一個 SRV 事件是 1325 `DBE_SERVER_ON_REQ`。
* 客戶端 `X2Lib/X2ServerEvent.h`：`EVENT_X2_STARTUP = E_SYSTEM_EVENT_ID_END (20)`，接著 `#include "EventID_Client.h"` → **同樣從 21 開始**（已驗證；舊備忘中的「20 或 21」問題已解決：**21**）。
* 總數：3386 個名稱（含 `*_END` 哨兵）。**HK 與 TW 完全相同**（三個檔案內沒有作用中的國家 `#ifdef`）。
* 每段的最後（`*_END`／`EVENT_EVENTID_SENTINEL` 之前）**無條件** `#include` 對應的 `OnlyGlobal/EventID_*_Global.h`：CLI 1173..1323（151 個）、SRV 3059..3384（326 個）、SYS 0 個。這些檔案裡的 `//#ifdef SERV_*` 全都被註解掉，只是功能來源的標記，**所有國家編號相同**。逐一的來源標記、HK 是否定義該巨集、HK 中誰送／誰處理：[ref_events_global.md](ref_events_global.md)（A6）。CLI 的 151 個中 client 用到 58 個、完全沒有程式使用 85 個；HK 與 TW 只差 8 個計費事件的使用者（TW 有 GASH 點數儲值）。
* 完整列表：[ref_events.md](ref_events.md)（id、名稱、payload、處理元件）。機器可讀：`data/eventids_hk.tsv`。
* **任何插入/刪除 `_ENUM` 都會讓後面的編號全部位移**，所以 TS 端必須照 tsv 產生常數，不能自己編號。

### 1.1 命名慣例

| 前綴 | 方向 |
|---|---|
| `E_*` (0–19) | Session 層系統事件 |
| `EGS_*` | Client ↔ GameServer（絕大多數 client 事件） |
| `ECH_*` | Client ↔ ChannelServer（登入驗證、伺服器/頻道清單） |
| `ETR_*` | Client ↔ TCP Relay（`TRUser`，P2P 失敗時中繼） |
| `ERM_*` `ECN_*` `ELG_*` `EGB_*` `EPM_*` `DBE_*` `ENX_*` … | 伺服器之間 / 伺服器 ↔ DB thread（**不出現在 client wire 上**） |

後綴 `_REQ` / `_ACK` / `_NOT`。

### 1.2 只有 client 可見的事件需要 byte-exact

重寫的 TS server 會取代所有原版伺服器程序，因此 **SRV 區段（id ≥ 1325；1324 是 CLI 的 END）的事件只是原版伺服器的內部訊息格式，不需要相容**（可以參考其語意，但 TS 內部可以直接呼叫函式）。
需要 byte-exact 的只有：
* SYS 區段中 client 實際會收送的：0 `E_HEART_BEAT`、1 `E_ACCEPT_CONNECTION_NOT`、4 `E_DISABLE_HB_CHECK_REQ`（工具）、13 `E_CHECK_SEQUENCE_COUNT_NOT`（client 驗證失敗時送出的 1 byte `char 0`）。
* CLI 區段（21..1323）中被 client 送出或接收的事件（ref_events 中 `handled_by` 或 `sent_by` 含 `X2Lib` 者）。

## 2. Payload 的決定方式

`tools/event_usage.py` 掃描 **HK 前處理後**的原始碼樹（`tools/mk_country_tree.py` 用 `unifdef.py` 移除不作用的 `#if` 分支）：

| 位置 | 樣式 | 型別來源 |
|---|---|---|
| Server `ProcessEvent` | `CASE( EV )` → `ON_EV( anTrace_, KEV& )`；`_CASE( EV, KType )`；`CASE_NOPARAM( EV )` | 巨集參數 |
| Server handler | `IMPL_ON_FUNC( EV )`（型別 = `K` + EV）、`_IMPL_ON_FUNC( EV, KType )`、`IMPL_ON_FUNC_NOPARAM( EV )` | 巨集參數 |
| Client 接收 | `case EV:` → `Handler_EV( hWnd, uMsg, wParam, lParam )` 內 `KType kEvent; DeSerialize( pBuff, &kEvent )` | 區域變數型別 |
| 送出端 | `SendPacket( EV, kPacket )`、`SendToXX( ..., EV, kPacket )`、`SendID( EV )`（= 無 payload）；client 另有 `SendChPacket`／`SendChID`（Channel）、`SendTRPacket`／`SendTRID`（TR） | 往回追 `kPacket` 宣告 |

* 優先採用接收端型別；client 事件優先採用 client-session 類別（`KGSUser*`、`KChannelUser*`）與 `X2Lib` 的 handler。
* `<none>` = 無 payload（`SendID` / `*_NOPARAM`）。KSerBuffer 長度 0。
* `KEGS_XXX` 很多是 `typedef`：例如 `typedef KPacketOK KEGS_XXX_ACK;`，`typedef KUserAuthenticateReq KEGS_VERIFY_ACCOUNT_REQ;`。ref_events 會標出 `= 實際結構`。
* 統計（HK）：CLI 1304 個中 1043 個有使用紀錄；261 個在 HK 編譯結果中完全沒有收送（死事件/其他國家用）。88 個無 payload。

## 3. 結構定義與序列化順序

* 來源：`Common/CommonPacket.{h,cpp}`、`ClientPacket.*`、`SystemPacket.*`、`ServerPacket.*`、`OnlyGlobal/Packet/*_Global.*`。
  `DECL_PACKET( EV )` 宣告 `struct K<EV>`；`DECL_DATA( KName )` 宣告資料結構；序列化在 `.cpp` 的 `SERIALIZE_DEFINE_PUT/GET` 中以 `PUT(x)` / `GET(x)`（或 `KTDXPUT`）列出。
* `tools/packet_schema.py` 用 `gcc -E -DSERV_COUNTRY_HK`（TW 另跑一次）展開後解析：
  * HK：1950 個結構（1946 個有序列化器）、323 個 typedef、89 個 enum；**所有序列化器 PUT 與 GET 順序一致**（自動比對，0 差異）。
  * TW：1957 個結構、91 個 enum。
* 完整欄位表：[ref_packets.md](ref_packets.md)；JSON：`data/packet_schema_{hk,tw}.json`。
* **陣列欄位**（例如 `m_charServerSN[SERVER_SN]`）：PUT 逐元素展開，名稱記為 `name[i]`，ref_packets 依原樣列出每個元素。
* 欄位宣告了但**沒有被序列化**的（重寫時不要送）：
  `KBuffFactor.m_uidMesGameUnit`、`KBuffFactor.m_bIsMesGameUnitNpc`、`KUserConnectTimeEventInfo.m_bRepeatEvent`、`KEGS_REPAIR_ITEM_REQ.m_iItemUID`、`KDBE_CHANGE_UNIT_CLASS_ACK.m_iTheNumberOfSkillPagesAvailable`、`KELG_CHECK_WEDDING_HALL_INFO_REQ.m_StartPosIndex`、`KELG_GAME_USER_AUTHENTICATE_ACK.m_bJoinAccount`、`KTradeShareItemInfo.m_wstrRegDate`。
* 沒有序列化器的結構（不會上線）：`KDungeonNextStageData`、`KEGS_JOIN_PARTY_INVITE_DENY_NOT`、`KDBE_CCU_AGENT_ACK`、`KELG_CHAT_OBSERVATION_NOT`（1950 − 1946 = 4）。另有 2 個序列化器是空的（`KEGIANT_COMMON_NULL_SERVER`／`_CLIENT`，0 個欄位，只在 CN Giant 計費內部使用）。
* **與 08 §4 的對應**（以 x2.exe 驗證）：client 能讀的 953 個結構、只寫出的 64 個結構，wire 順序全部與本節的 schema 相同。exe 中沒有獨立 GetFrom 的 17 個（08 §4.3）分成三類：11 個 handler 存在、GetFrom 被 ICF 合併但 wire 相同（A8 校對時更正：舊版 08 把其中 8 個誤列為「client 不處理」，包括登入必經的 `KECH_GET_SERVERGROUP_LIST_NOT`），2 個 HK client 不處理（`KEGS_BOSS_FIELD_LOG_NOT`、`KEGS_BUFF_SKILL_INFO_CONVEY_NOT`），4 個沒有 event 使用。08 §4.3 的這 4 個（含 `KItemQuantityUpdate`、`KKeyboardMappingInfo`）與上一點「沒有序列化器」的 4 個不是同一份清單：前者是 exe 裡找不到 GetFrom，後者是原始碼裡沒有 SERIALIZE 宣告。也就是說本節的 schema 可以直接作為 TS codegen 的唯一來源。

### 3.1 讀取寬容度（重要）

KSerializer 讀取時**不要求把 buffer 讀完**。原版 client 有好幾處用較短的結構讀較長的封包（只取前綴），例如 `EGS_LEAVE_ROOM_ACK` 在地城結算畫面用 `KEGS_SELECT_REWARD_BOX_ACK{m_iOK}` 讀取。
TS server 送出時一律送完整結構（ref_events 中的 payload）；TS client 讀取時也應容許多餘尾巴。

## 4. 接收端型別衝突（HK 前處理後）

`data/event_conflicts_hk.json`。分類：`alias`（不同名稱但 wire 完全相同）3 個、`prefix`（部分接收者只讀前綴）10 個、`none`（部分接收者忽略 payload）1 個、`REAL` 16 個。

**`REAL` 中只有 1 個與 client 有關**，已人工確認：

| id | 事件 | 結論 |
|---|---|---|
| 423 | `EGS_APPLY_COUPON_REQ` | Client → GS 送 `KEGS_APPLY_COUPON_REQ{wstr m_wstrCouponSerial, int m_iCouponType}`，由 `GSUserCashShop_Global.cpp` 處理。`KPurchaseCoupon` 版本只存在於韓國 Nexon 計費 thread（`NexonBilling.cpp`）的內部轉送，與 client 無關 |

其餘 15 個（`DBE_SERVER_ON_ACK`、`ENX_BT_*`、`ERM_*`、`ELG_*`、`EGB_*`）都是伺服器內部事件，同一個 id 被不同的伺服器程序以不同結構使用（例如 `DBE_SERVER_ON_ACK` 在 Login/Channel/Game/Center 各有一種）。因為 TS 會重寫整個伺服器端，**這些不影響相容性**。

## 5. HK 與 TW 差異（封包層）

| 項目 | 差異 |
|---|---|
| Event ID | 無 |
| 新增結構（TW） | `KEGS_CHARGE_POINT_NOT`、`KEGASH_GET_GASHPOINT_REQ`、`KEGASH_DECREASE_GASHPOINT_REQ`、`KEGASH_USE_GASH_LOG_NOT`、`KEPUBLISHER_CHARGE_POINT_REQ/ACK`、`KELOG_CHARGE_POINT_NOT`（Gash 點數，`SERV_BILLING_ADD_GASH_POINT`） |
| `KItemInfo`（TW） | 多 `UidType m_iGoldTicketKeyUID`（`SERV_GOLD_TICKET`）→ **所有含物品的封包 TW ≠ HK** |
| `KDBE_USE_ITEM_IN_INVENTORY_REQ/ACK`（TW） | 多 `UidType m_iItemUID`（`SERV_GOLD_TICKET`；GS ↔ DB thread 的內部事件，不上線，HK 不受影響） |
| 事件使用 | TW 多 8 個事件有使用者（上面的 Gash 點數儲值；逐一列表見 [ref_events_global.md](ref_events_global.md) 末節） |
| 已核對 | 以 `packet_schema_{hk,tw}.json` 自動比對：兩邊都有的結構中只有上面 3 個（`KItemInfo`、`KDBE_USE_ITEM_IN_INVENTORY_REQ/ACK`）的欄位不同；TW 多 7 個結構、HK 沒有自己獨有的結構（A8） |
| 功能巨集 | HK：`SERV_DISABLE_SECOND_SECURITY`；client HK：`REFORM_ENTRY_POINT_FOR_ONE_SERVER_GROUP`、`REMOVE_INVITE_PARTY_SERVER_BUTTON`；client TW：`SERVER_INTEGRATION_CHANNEL_NAME_FIX` |

## 6. HK client 實際連線資訊（`Config_HK_SERVICE.lua`，從 HK 資產解出）

```lua
g_pMain:SetClientVersion_LUA("V4.0313.7")
g_pMain:SetSubClientVersion_LUA("3")
g_pMain:SetNationFlag(NF_HK)
g_pMain:AddChannelServerIP_LUA("202.80.109.178", 9400)
g_pMain:SetDefaultChannelServerIPIndex(0)
g_pMain:SetChannelServerPort(9400)
g_pMain:SetServerTimeOut(20)
```

* HK client 在 `_SERVICE_` 下讀 `Config_HK_SERVICE.lua`（`X2Main.cpp`）。Channel 伺服器位址是 **IP 字面值**（不能用 hosts 改），所以要讓原版 x2.exe 連到 TS server，必須：
  (a) 修改這個 Lua 後重新打包進 KOM（格式已完全掌握，見 05；需重新產生 LuaJIT bytecode 並 XORCRC 加密），或
  (b) 在網路層把 202.80.109.178:9400 導向 TS server（例如本機 loopback alias / 防火牆 NAT）。
  **已決定（99 U6）：採用 (a)**，`kom_pack.py replace` 已實測 round-trip（05 §1）。
* 預設 channel port 9400；game server 位址由 channel 伺服器在伺服器清單中下發。

## 7. 登入流程（HK client，概要）

> **逐封包的完整流程見 [09_login_flow.md](09_login_flow.md)**；本節只保留概要（A8 已依 09 校正）。

HK client 的狀態順序：`XS_START_UP` → `XS_LOGIN` → `XS_LOADING` → `XS_SERVER_SELECT`（HK 未定義 `ELSWORD_NEW_BEGINNING`，所以用 `CX2StateServerSelect`，不是 `CX2StateBeginning`）→ 選角 → `XS_VILLAGE_MAP`/field。
HK 由 GASH launcher 以 argv 傳入 ID／密碼（09 §1），`XS_LOGIN` 不顯示輸入框。

1. **Channel 連線 #1**（`XS_LOGIN`）：TCP 連 channel → SA 交握（02 §5）→ `ECH_VERIFY_ACCOUNT_REQ{m_bLogin = true, m_bIDVerified = false}` → 原版由 GASH 驗證（TS：本地帳號，99 A1-a／U5）→ `ECH_VERIFY_ACCOUNT_ACK{m_wstrPassport = OTP, m_wstrCurrentTime, …}`。
   **`m_wstrCurrentTime` 只有這一次有值**，client 用它決定 KOM 替換組合（05 §4.6、99 A2）；格式 `%Y-%m-%d %H:%M:%S`。之後 client 一律用 `UserID + OTP` 當帳密。
2. **Channel 連線 #2**（`XS_LOADING`）與 **#3**（`XS_SERVER_SELECT`）：都是 `ECH_VERIFY_ACCOUNT_REQ{m_bIDVerified = true}`，KOGOTP 驗證並**每次換新 OTP**；這兩次 ACK 的 `m_wstrCurrentTime` 是空字串（原版如此，99 U6 決定照做），client 保留連線 #1 的時間。#3 之後 `ECH_GET_SERVERGROUP_LIST_REQ` → `ECH_GET_CHANNEL_LIST_REQ` → 自動選頻道。
3. **Game 連線**：TCP 連 GS（IP/port 來自頻道清單）→ `EGS_CONNECT_REQ{m_wstrVersion = "V4.0313.7"}` → `EGS_CONNECT_ACK{m_UDPPort}` → `ECH_DISCONNECT_REQ`（關掉 channel）→ `EGS_VERIFY_ACCOUNT_REQ`（Login server 驗 OTP、再換新）→ `EGS_CHECK_MACHINE_ID`／`EGS_GET_CREATE_UNIT_TODAY_COUNT` → UDP `XPT_PORT_CHECK`（10 §3）→ `EGS_STATE_CHANGE_SERVER_SELECT_REQ` → `EGS_CURRENT_TIME_REQ`（GS 的時間，字串 + `__int64`）→ `EGS_SELECT_SERVER_SET_REQ` → `EGS_CHARACTER_LIST_REQ` → `EGS_SELECT_UNIT_REQ` → `EGS_SELECT_UNIT_1..5_NOT` + ACK → `EGS_GET_MY_INVENTORY_REQ` → `EGS_STATE_CHANGE_FIELD_REQ` → 進村莊（`EGS_OPTION_UPDATE_REQ` + `EGS_FIELD_LOADING_COMPLETE_REQ`，09 §13.4）＋ TR 連線（GS IP:9301，09 §13.6）。
4. Server 端 `KGSUser` 是 FSM（`Common/GSFSM.cpp`，狀態值依 `GSFSMState_def.h` 順序：`STATE_ZERO_NO_USE`=0、`S_INIT`=1、`S_EXIT`=2、`S_UID_UPDATED`=3、`S_LOGINED`=4、`S_CHECK_SECOND_PW`=5、`S_SERVER_SELECT`=6、`S_FIELD_MAP`=7、`S_ROOM`=8）。轉移：
   `S_INIT → S_UID_UPDATED → S_LOGINED → S_SERVER_SELECT ⇄ {S_FIELD_MAP, S_CHECK_SECOND_PW}`、`S_FIELD_MAP ⇄ S_ROOM`、`S_ROOM → S_FIELD_MAP`；任何狀態可 → `S_EXIT`；`S_EXIT → S_INIT`。
   每個 handler 開頭以 `VERIFY_STATE(( n, S_a, S_b... ))` 檢查目前狀態（`Common/FSM/support_FSM.h`）：不符合時直接 return（只記 log，不回應）；`_VERIFY_STATE_ACK( varg, EV, KAck )` 版本則回送 `m_iOK = NetError::ERR_WRONG_STATE_00` 的 ACK。
   ChannelServer 使用 `CHFSM`：`S_INIT`=1、`S_LOGINED`=2、`S_WAIT_QUEUE`=3、`S_EXIT`=4。
