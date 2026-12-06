# 09 HK 登入流程（逐封包）

> 範圍：從 x2.exe 啟動到角色進入村莊（`XS_VILLAGE_MAP`）為止，每一個 TCP/UDP 封包、伺服器端的處理鏈（Channel / Login / Game / DB thread）、FSM 狀態轉移，以及每一步呼叫的 SP。
> 依據：HK 展開後的原始碼樹（`mk_country_tree.py … hk`，以下行號都是這棵樹的行號）、HK config（`*/config/TW/*_HK_SERVICE.lua`）、HK 資產（`datai015.kom:Config_HK_SERVICE.lua`）。
> 封包欄位順序 = `data/packet_schema_hk.json` 的 `order`（04 §3：PUT/GET 順序與宣告順序一致）。完整欄位表見 [ref_packets.md](ref_packets.md)。

## 0. 總覽

```
x2.exe ID PASS                        (GASH launcher 傳入 argv)
 │
 ├─[Channel 連線 #1] XS_LOGIN    ECH_VERIFY_ACCOUNT  (首次：GASH 驗證 → 發 OTP)
 ├─[Channel 連線 #2] XS_LOADING  ECH_VERIFY_ACCOUNT  (IDVerified：OTP 驗證 → 換新 OTP)
 ├─[Channel 連線 #3] XS_SERVER_SELECT
 │      ECH_VERIFY_ACCOUNT (OTP 再換一次) → ECH_GET_SERVERGROUP_LIST → ECH_GET_CHANNEL_LIST
 │      → 自動選頻道 → [Game TCP 連線] EGS_CONNECT → ECH_DISCONNECT（關掉 channel）
 │
 └─[Game 連線]
        EGS_VERIFY_ACCOUNT (Login server 驗 OTP → 換新 OTP) ─┬→ ENX_USER_LOGIN_NOT
        EGS_CHECK_MACHINE_ID / EGS_GET_CREATE_UNIT_TODAY_COUNT │
        [UDP] XPT_PORT_CHECK  ←───────────────────────────────┘ (兩者都到才開始)
        EGS_STATE_CHANGE_SERVER_SELECT → EGS_CURRENT_TIME → EGS_SELECT_SERVER_SET
        → EGS_CHARACTER_LIST (+ EGS_SECOND_SECURITY_INFO_NOT + EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK)
        → (使用者點選角色) EGS_SELECT_UNIT → EGS_SELECT_UNIT_1..5_NOT + ACK
        → EGS_GET_MY_INVENTORY → EGS_STATE_CHANGE_FIELD → XS_VILLAGE_MAP
```

伺服器 FSM：

| FSM | 狀態值 | 本流程中的轉移 |
|---|---|---|
| Channel `KCHFSM` | 1 INIT、2 LOGINED、3 WAIT_QUEUE、4 EXIT | VERIFY 成功 → `I_TO_AUTHENTICATED`（INIT→LOGINED）；排隊 → `I_TO_WAIT_QUEUE` |
| Game `KGSFSM` | 0 ZERO、1 INIT、2 EXIT、3 UID_UPDATED、4 LOGINED、5 CHECK_SECOND_PW、6 SERVER_SELECT、7 FIELD_MAP、8 ROOM | INIT →(ELG_NEXON_USER_AUTHENTICATE_ACK) UID_UPDATED →(ELG_REGISTER_USER_ACK) LOGINED →(STATE_CHANGE_SERVER_SELECT) SERVER_SELECT [→ CHECK_SECOND_PW] →(SELECT_UNIT) FIELD_MAP |
| Login `KDefaultFSM` | （GS 與 Login 之間的伺服器 session） | 本流程只要求 GS session 已是 `S_LOGINED` |

HK 相關設定（全部已核對）：

| 設定 | 值 | 來源 |
|---|---|---|
| Channel `SetUseKogOTP` | `true` | config_ch_HK_SERVICE.lua L25 |
| Channel `SetAuthFlag` | `AF_GLOBAL_SERVICE` | 同上 L51 |
| Channel GASH | `InitGASHAuthValue('300159','HJ')`，172.21.112.7:5411/5412/5413 | 同上 L88-90 |
| Login `SetUseKogOTP` / `SetAuthFlag` | `true` / `AF_GLOBAL_SERVICE` | config_lg_HK_SERVICE.lua L22 / L50 |
| Login `SetPublisherCheckGameServerLogin` | `false`（→ 走 `ELG_REGISTER_USER_ACK`，不走 `_GLOBAL_PUBLISHER_ACK`） | 同上 L35 |
| GS `SetUseKogOTP` / `SetAuthFlag` | `true` / `AF_GLOBAL_SERVICE` | config_gs_HK_SERVICE.lua L38 / L80 |
| GS `SetServerGroupNum` | `1`（`SINGLE_SERVER_GROUP`） | 同上 L100 |
| GS `SetUseVersion` | `VE_SERVICE` → config_gs.ini `[Version] Service Version` | 同上 L6 |
| GameSysVal `SetMachineIDBlock` / `SetMachineIDDuplicateCheck` | `True` / `False`（`True`/`False` 是 client `Enum.lua` 的 1/0，見 §9.4） | ServerResource/TW/GameSysValTable.lua L147/L150 |

## 1. 啟動前提（client）

* **帳密來源 = 命令列**（`X2Main.cpp` L738-787）：`XP_GAMANIA_HK` 一律先把 `m_bManualLogin = false`，然後讀 `__argv[1]`=ID、`__argv[2]`=Password，用 `ConvertCharToWCHAR`（`MultiByteToWideChar(CP_ACP)`）轉成 UTF-16。
  缺任何一個 → `ShellExecute("http://www.elsonline.com.hk/news/guide_130425.asp")` 後 `exit(0)`（這個網址字串在 x2.exe 中，已確認）。`X2.cpp` L292 另外檢查 `__argv[1] == NULL` 就直接結束。
  → TS 版的啟動器只要用 `x2.exe <ID> <PASS>` 啟動即可。HK 只有自動登入，沒有登入 UI。
* **Channel 位址**：`Config_HK_SERVICE.lua`（`datai015.kom`）`AddChannelServerIP_LUA("202.80.109.178", 9400)`，port 9400。改向方法見 04 §6。
* **Client 版本字串**：`SetClientVersion_LUA("V4.0313.7")`。這個字串會放進 `EGS_CONNECT_REQ.m_wstrVersion`，GS 會和 `config_gs.ini` 的版本**完全比對**。
  ⚠ repo 裡的 `GameServer/config/TW/config_gs.ini` 寫的是 `V4.0313.3`，**比資產舊**。TS server 必須設定成 **`V4.0313.7`**，否則會回 `ERR_CONNECT_00`（client 跳出 STR_ID_727 後結束）。
* 單一執行個體：`CreateMutex("ElswordX2")`，已經存在就結束。

## 2. Channel 連線 #1 — `XS_LOGIN`（首次驗證）

### 2.1 Client → Channel

`CX2StateLogin::TryVerifyAccount`（~L360）：如果還沒有 `ServerProtocol` 就先建立；如果還沒連上就 `ConnectedToChannelServer(ip, 9400)`（TCP + SA 交握，見 02）。接著：

`ECH_VERIFY_ACCOUNT_REQ`（639）`KECH_VERIFY_ACCOUNT_REQ { bool m_bLogin, wstring m_wstrID, wstring m_wstrPassword, int m_iChannelingCode, string m_strMachineID, bool m_bIDVerified }`

| 欄位 | 值 |
|---|---|
| m_bLogin | `!IsIDVerified()` = **true** |
| m_wstrID / m_wstrPassword | argv 的 ID / Password |
| m_iChannelingCode | 沒有設定 → ctor 預設 `0`（ClientPacket.h L4616） |
| m_strMachineID | **沒有設定** → 空字串（Login 狀態的 REQ 不填，L387-393） |
| m_bIDVerified | 沒有設定 → ctor 預設 `false` |

### 2.2 Channel server 處理

`KChannelUser ECH_VERIFY_ACCOUNT_REQ`（ChannelUser.cpp L413）：

1. `VERIFY_STATE(S_INIT)`；有 RepeatEventFilter（同一對 REQ/ACK 重送會被擋）。
2. `CheckIP` 失敗 → ACK `ERR_CONNECT_05` 後 `ReserveDestroy`（HK `CIT_CHECK_IP_ALLOW`，名單在 config）。
3. `KODBC::IsInvalidMarkIn(ID)` → ACK `ERR_ODBC_00`。
4. `AF_GLOBAL_SERVICE` + KogOTP + `!m_bIDVerified` → `RequestPublisherLogin`（ChannelUserAuth_TW.cpp L41）：
   `KEPUBLISHER_AUTHENTICATION_REQ{ActorUID, IP, ServiceAccountID=ID, ServicePassword=Password, bServerUseKogOTP}` → `SiKGASHAuthManager()->QueueingEvent`。
5. GASH（GASHAuth.cpp L147-216）回 `EGASH_AUTHENTICATION_ACK`，`m_strResultCode`：
   * `1` → `EPUBLISHER_AUTHENTICATION_ACK{iOK=NET_OK, iResult=1, wstrID=GASH 回傳的 AccountID, wstrIP}`。
   * `0` → 依 `m_strOutString` 分：`Wrong_OTP`→`ERR_GASH_12`、`Wrong_EventOTP`→`ERR_GASH_13`、`ServiceAccount_Locked_COMMLOCK`→`ERR_GASH_16`、`ServiceAccount_Locked`→`ERR_GASH_17`、其他→`ERR_VERIFY_20`。
   * `-1` → `ERR_VERIFY_21`；其他 → `ERR_UNKNOWN`。
6. `EPUBLISHER_AUTHENTICATION_ACK`（L846）：`VERIFY_STATE(S_INIT)`、`ProcessLoginResultCount`。
   * 成功 → AccountDB `DBE_CH_USER_GENERAL_LOGIN_REQ{ServiceAccountID=ack.m_wstrID, PublisherUID, IP, ChannelingCode, PurchaseTok, bServerUseKogOTP}`。
   * 失敗 → `ECH_VERIFY_ACCOUNT_ACK{iOK, UserID/Passport/PurchaseTok=""}`，接著 `ReserveDestroy`（`ERR_GAMEFORGE_00/01/02` 例外，HK 用不到）。
7. **AccountDB `DBE_CH_USER_GENERAL_LOGIN_REQ`**（ChannelAccountDBThread.cpp L94）：
   1. `mup_auth_global_user N'id'` → `(iOK, iUserUID)`；iOK 對應：`-1→ERR_VERIFY_04`、`-2→ERR_VERIFY_18`、`-3→ERR_VERIFY_19`、`-5→ERR_VERIFY_11`、`-7→ERR_VERIFY_06`、其他→`ERR_UNKNOWN`。
   2. 如果是 `ERR_VERIFY_04`（帳號不存在）→ **自動建帳號**：`mup_create_global_user N'id', N'ip', PublisherUID, 0, 0, N'ServiceAccountID', 0, ChannelingCode` → `(iOK, iUserUID, bPlayGuide, bInternalUser, bGuestUser)`。
   3. 成功 → 產生 OTP：`boost::mt19937(timeGetTime())` + `uniform_int<>(0, INT_MAX)` → `_itow(…, 10)`（十進位字串，1～10 字元）→ `mup_update_user_otp UserUID, N'otp'` → `(iOK)`；`m_wstrPurchaseTok = 請求值`。
8. `DBE_CH_USER_GENERAL_LOGIN_ACK`（L895）→ client：

`ECH_VERIFY_ACCOUNT_ACK` `KECH_VERIFY_ACCOUNT_ACK { int m_iOK, UidType m_iUserUID, wstring m_wstrPassport, int m_iChannelingCode, wstring m_wstrCurrentTime, wstring m_wstrUserID, wstring m_wstrPurchaseTok }`

| 欄位 | 值 |
|---|---|
| m_iOK | DB 結果 |
| m_iUserUID | UserUID |
| m_wstrPassport | **新 OTP** |
| m_iChannelingCode | 請求值 |
| m_wstrCurrentTime | `CTime::GetCurrentTime().Format("%Y-%m-%d %H:%M:%S")`（伺服器本地時間；HK = UTC+8） |
| m_wstrUserID | GASH 回傳的帳號 |
| m_wstrPurchaseTok | 請求值 |

成功 → `StateTransition(I_TO_AUTHENTICATED)`（INIT→LOGINED）；失敗 → `ReserveDestroy`。

### 2.3 Client 收到 ACK

`CX2StateLogin::Handler_ECH_VERIFY_ACCOUNT_ACK`（L396）：`IsValidPacket(iOK)` 成功時：

1. `SetServerCurrentTime(m_wstrCurrentTime)` → `MassFileMapping()`，**依伺服器時間決定 KOM 的替換組合**（05 §4.6）。
2. 如果 Passport 不是空字串：`SetIDVerified(true)`、`SetUserID(m_wstrUserID)`、`SetUserPassword(m_wstrPassport)`、`SetPurchaseToken`、`_AhnHS_SetUserIdW`。**從這裡開始，client 的「密碼」就是 OTP。**
3. `StateChangeLoading` → `XGM_STATE_CHANGE XS_LOADING`。

失敗（`ERR_VERIFY_20` 等）→ 跳訊息後結束。

## 3. Channel 連線 #2 — `XS_LOADING`

`CX2StateLoading` 建構子：

1. **`g_pData->ResetServerProtocol()`**（~L91）：`SAFE_DELETE(m_pServerProtocol)` 後重新建立。舊的 `CX2ServerProtocol` 釋放 `KUserProxy` 的 shared_ptr → `~KUserProxy` → `End()` → `~KSession` 呼叫 `CloseSocket()`。
   → **連線 #1 會被直接關閉，不會送 `ECH_DISCONNECT_REQ`**。Server 端看到的是 socket 關閉（`OnDestroy`）。TS server 一定要能正常處理這種直接斷線。
2. `ConnectToChannelServer()`（L745）：建立新的 TCP 連線（新的 SA、新的 sequence）。失敗 → STR_ID_735，`KQT_CONNECT_FAILED` 後結束。
3. `ECH_VERIFY_ACCOUNT_REQ`（L770）：`m_wstrID`、`m_wstrPassword`（= OTP）、`m_bLogin = true`、`m_bIDVerified = IsIDVerified()` = **true**、`m_strMachineID = GetMachineId()`。

Server 端：`m_bIDVerified` → `RequestKOGOTPLogin`（ChannelUserAuth_TW.cpp L80）→ AccountDB `DBE_CH_USER_KOGOTP_LOGIN_REQ{ServiceAccountID=ID, OTP=Password, IP, PurchaseTok=""}`：

**AccountDB `DBE_CH_USER_KOGOTP_LOGIN_REQ`**（ChannelAccountDBThread.cpp L231）：

1. `IsInvalidMarkIn(OTP)` → `ERR_UNKNOWN`。
2. `mup_auth_global_user N'id'` → `(iOK, iUserUID)`；錯誤碼對應與 §2.2 相同，但沒有 `-7`，**也不會自動建帳號**（失敗就直接結束）。
3. `mup_verify_user_otp UserUID, N'otp'` → `(iOK)`；不是 0 → `ERR_UNKNOWN`。
4. 產生新 OTP（同 §2.2 7.3）→ `mup_update_user_otp`；`m_wstrPurchaseTok = 請求值`（= `""`）。

`DBE_CH_USER_KOGOTP_LOGIN_ACK`（ChannelUser.cpp L943）→ `ECH_VERIFY_ACCOUNT_ACK{iOK, UserUID, Passport=新 OTP, UserID, PurchaseTok=""}`。
⚠ **`m_wstrCurrentTime` 是空字串，`m_iChannelingCode` 沒有設定**（兩者都是 ctor 預設值 `L""` / `0`，ClientPacket.h L4652-4660）。成功 → `I_TO_AUTHENTICATED`；失敗 → `ReserveDestroy`。

Client `CX2StateLoading::Handler_ECH_VERIFY_ACCOUNT_ACK`（L784）：再呼叫一次 `SetServerCurrentTime` + `MassFileMapping`；如果 Passport 不是空字串就更新 ID 和密碼。**不會斷線**。
空時間的效果：`KncUtil::ConvertStringToCTime` 遇到長度不足 19 字元的字串會回 false，不會修改 CTime，但 `SetServerCurrentTime` 仍然會重設 `m_TickCountAtGetTime`。所以伺服器時間會「倒退」這段經過的秒數，影響可以忽略。為了和原版位元組一致，TS server 預設也送空字串（99 A2）。

Loading 完成後切到 `XS_SERVER_SELECT`。

## 4. Channel 連線 #3 — `XS_SERVER_SELECT`

### 4.1 重新連線並驗證

`CX2StateServerSelect::ConnectToChannelServer`（L5508）：`IsChConnected()` 就先 `DisconnectFromChannelServer()`，然後**無條件再呼叫一次** `DisconnectFromChannelServer()`，`m_bSentEGS_CONNECT_REQ = false`，接著 `ConnectedToChannelServer(GetPickedChannelServer())`。
→ 連線 #2 也是 client 直接關閉的。

`Handler_ECH_VERIFY_ACCOUNT_REQ`（L5549）：`m_wstrID`、`m_wstrPassword`（OTP）、`m_bLogin = !IsIDVerified()` = **false**、`m_bIDVerified = true`、`m_strMachineID`。Server 端同 §3 → OTP 再換一次。
ACK（L5568）成功：`SetIDVerified(true)`、`SetUserPassword(Passport)`、`SetServerCurrentTime`（空字串）+ `MassFileMapping`，接著**連續送出** `Handler_ECH_GET_SERVERGROUP_LIST_REQ()`、`Handler_ECH_GET_CHANNEL_LIST_REQ()`。失敗：`ERR_VERIFY_20` → 結束；其他 → 訊息框。

### 4.2 伺服器群組清單

`ECH_GET_SERVERGROUP_LIST_REQ`（無 payload；client 等待 100 s）。
Server（ChannelUser.cpp L1011）：`VERIFY_STATE(S_LOGINED)` → `ECH_GET_SERVERGROUP_LIST_ACK`（`KPacketOK{m_iOK=NET_OK}`）→ `ECH_GET_SERVERGROUP_LIST_NOT{ map<int,KServerGroupInfo> m_mapServerGroupList }`。

`KServerGroupInfo { int m_iOrder, int m_iServerGroupUID, wstring m_wstrServerGroupName, wstring m_kServerIP, u_short m_usMasterPort, u_short m_usNCUDPPort, bool m_bEnable }`；map key = `m_iServerGroupUID`。
資料來源：`KChannelServer::RefreshServerGroupList` → LogDB `DBE_SERVERGROUP_LIST_REQ` → `P_LServerList_By_ServerSetID_SEL ServerGroupID` → 7 欄依序如上（ChannelLogDBThread.cpp L556）。

### 4.3 頻道清單與排隊

`ECH_GET_CHANNEL_LIST_REQ`（無 payload；100 s）。Server（L552）：

* `S_WAIT_QUEUE` → 只回 `ECH_GET_CHANNEL_LIST_ACK{NET_OK}` 後繼續往下（會再送一次 ACK，原始碼如此）；`S_LOGINED` 以外的其他狀態直接 return。
* 送 `ECH_GET_CHANNEL_LIST_ACK{NET_OK}`。
* 排隊模式 `SiKWaitQueueManager()->GetMode()`：
  * `WQ_NONE` → 第一次就 `RegPassedUser`。
  * `WQ_CCU_LIMIT` → `IsCanEnterChannel()` 不允許時：`RegWaitUser` + `ECH_WAIT_QUEUE_MESSAGE_NOT{m_iWaitUserCount, m_bPassed}` + `I_TO_WAIT_QUEUE` 後 return。
  * `WQ_ENTRY_BAN` → 一律排隊（同上）。
* 最後 `SendChannelList()`（L831）→ `ECH_GET_CHANNEL_LIST_NOT{ int m_iServerGroupID, map<int,KChannelInfo> m_mapChannelList, map<int,KChannelBonusInfo> m_mapChannelBonusList }`。

`KChannelInfo { int m_iServerUID, int m_iChannelID, wstring m_wstrChannelName, int m_iServerGroupID, wstring m_wstrIP, u_short m_usMasterPort, u_short m_usNCUDPPort, int m_iMaxUser, int m_iCurrentUser, int m_iCurPartyCount, int m_iPlayGamePartyCount }`（map key = ChannelID）。
`KChannelBonusInfo { bool m_bEnable, int m_iBeginLv, int m_iEndLv, int m_iPerExp, int m_iPerED }`。
資料來源：`RefreshChannelList` → LogDB `DBE_CHANNEL_LIST_REQ{ServerGroupID}` → `P_LChannelList_SEL ServerGroupID`（11 欄依 `KChannelInfo` 順序）；每個頻道再查 `P_LChannelReward_SEL ServerGroupID, ChannelID` → `(ChannelID, BeginLv, EndLv, PerExp, PerED)`，有資料就 `m_bEnable = true` 並放進 bonus map（ChannelLogDBThread.cpp L198）。

> TS 版的實作：頻道清單 = GS 行程的註冊表（IP、MasterPort、NCUDPPort、MaxUser、目前人數），不需要真的跑 LogDB。

### 4.4 Client 自動選頻道並連到 GS

`Handler_ECH_GET_CHANNEL_LIST_NOT`（L5200）：

1. `SetServerGroupID(m_iServerGroupID)`，把頻道放進 `m_vecChannelInfo`（依 map 順序 = ChannelID 由小到大），bonus 放進 `m_mapChannelBonusInfo`，更新小地圖的頻道下拉選單。
2. 正在等 `EGS_DISCONNECT_FOR_SERVER_SELECT_ACK` 時就停在這裡。
3. 選出 `m_iMaxUser - m_iCurrentUser` **最大**的頻道（`<` 比較，所以同分時取 index 最小的）；找不到 → index 0。
4. `Handler_EGS_CONNECT_REQ(channel.m_wstrIP, channel.m_usMasterPort)`。

**`Handler_EGS_CONNECT_REQ`**（L4662）：IP 空字串或已經送過就 return。`LoginErrorCheck()` 通過時：

1. 已經連著 GS 就先斷線 → `ConnectedToGameServer(ip, port)`（TCP + SA）。
2. `EGS_CONNECT_REQ`（26）`{ wstring m_wstrVersion = "V4.0313.7" }`，等 `EGS_CONNECT_ACK` 60 s。
3. **緊接著 `Handler_ECH_DISCONNECT_REQ()`**：`ChUserProxy_SetIntendedDisconnect(true)` → `SendChID(ECH_DISCONNECT_REQ)`（無 payload），等 ACK 100 s。
   Channel（L657）：`VERIFY_STATE(INIT|LOGINED|WAIT_QUEUE)`，排隊中就 `UnRegWaitUser` → `SendID(ECH_DISCONNECT_ACK)` → `ReserveDestroy`。
   Client 收到 ACK（L5296）→ `DisconnectFromChannelServer()`；只有 `m_bReservedConnectionToChannelServer` 時才重新連 channel（`ERR_CONNECT_04` 的情況）。

GS 連線失敗 → 「重新連線 channel」確認框（STR_ID_29884）。

## 5. Game server：連線與帳號驗證

### 5.1 EGS_CONNECT

GS `EGS_CONNECT_REQ`（GSUserSession.cpp L230）：`VERIFY_STATE(S_INIT)` → `OnConnectReq`（GSUserFunction.cpp L2601）：

1. `m_wstrVersion != GetMainVersion()` → `EGS_SERVER_CHECK_HACK_USER_REQ{HCT_CHECK_GAME_VERSION}`、ACK `ERR_CONNECT_00`、`ReserveDestroy`。
2. 人數：`(ActorCount + ChannelChangeWaiting) - 1 >= MaxUser`（MaxUser ≤ 0 視為 1）→ `ERR_CONNECT_04`、`ReserveDestroy`。
3. 成功：`EGS_CONNECT_ACK { int m_iOK = NET_OK, int m_UDPPort = NCUDP port, int m_iChannelID }`。

Client（L4775）：`SetServerUDPPort(m_UDPPort)` → `Handler_EGS_VERIFY_ACCOUNT_REQ()`。`ERR_CONNECT_00` → STR_ID_727 後結束；`ERR_CONNECT_04` → 回到伺服器選擇並斷開 GS；其他 → `KQT_CONNECT_FAILED` 後結束。

### 5.2 EGS_VERIFY_ACCOUNT

Client（L4851）`EGS_VERIFY_ACCOUNT_REQ`（30）= `KUserAuthenticateReq { bool m_bDebugAuth=false, wstring m_wstrUserID, wstring m_wstrPasswd = OTP, wstring m_wstrHWID = GetNxHWID(), string m_strMachineID, int m_iChannelingCode (未設定 → ctor 0), bool m_bManualLogin (未設定 → ctor false) }`，等 60 s；另外 `OnFrameMove_GameServerConnect` 在 180 s 內沒收到就結束程式。MachineID 是空字串時會寄一封 hack mail。

GS `EGS_VERIFY_ACCOUNT_REQ`（L253）：

1. `VERIFY_STATE_REPEAT_FILTER(S_INIT)`；強制 `m_bDebugAuth = false`。
2. 組 `KELG_NEXON_USER_AUTHENTICATE_REQ{ m_kAuthenticateReq = 請求, m_kNexonAccountInfo.m_wstrLoginIP = 對端 IP, m_uChannelCode = (UINT8)ChannelingCode }`。
3. `IsInvalidMarkIn(UserID)` → ACK `ERR_ODBC_00` 後 return（只有 AF_INTERNAL 會另外檢查密碼）。
4. `MachineIDDuplicateCheck`（HK = False，略過）。`SetMachineID`。
5. `SendToLoginServer(ELG_NEXON_USER_AUTHENTICATE_REQ)`，重設 `TM_INIT` 計時器。

**Login server**（LoginUser.cpp L987）：`VERIFY_STATE(S_LOGINED)`，`m_bServerUseKogOTP = GetUseKogOTP()` = true → AccountDB。

**Login AccountDB `ELG_NEXON_USER_AUTHENTICATE_REQ`**（LoginAccountDBThread.cpp L135）：

1. 密碼 = `m_wstrPasswd`（只有 AF_NEXON_KOREA 會改用 IP）。
2. `mup_auth_user bDebugAuth(0), N'id', N'otp', uiAge, uiNexonSN` → **12 欄**：`iOK, nUserUID, wstrName, iAuthLevel, bPlayGuide, bInternalUser, BlockEndTime, BlockReason, bIsRecommend, wstrRegDate, wstrLastLogin, uiNexonSN`（全部寫進 `m_kAccountInfo`／`m_kNexonAccountInfo`）。
   repo 中的 `DataBase/SQL_Project/.../mup_auth_user.sql` 是 2009 年的舊版（10 欄；前 9 欄相同，第 10 欄起不同，見 07 §3.2），**以 C++ 的 FETCH 為準**。舊版可以看出：**`bDebugAuth = 0` 時 SP 不比對密碼**；`AuthLevel < 0` 且 `EndDate` 已過期會自動解除封鎖；`MInternalID` 決定 `bInternalUser`。
3. iOK 對應：`-1→ERR_VERIFY_04`、`-2→ERR_VERIFY_05`、`-3→ERR_VERIFY_06`、其他→`ERR_UNKNOWN`。`ERR_VERIFY_04` 只有 `AF_NEXON_KOREA` 會建帳號；**HK 直接 `goto end_proc`**（帳號在 Channel 階段就已經建立）。
4. 成功且 KogOTP：`mup_verify_user_otp UserUID, N'otp'`（不是 0 → `ERR_UNKNOWN`）→ 產生新 OTP → `mup_update_user_otp` → `m_kAccountInfo.m_wstrOTP = 新 OTP`。
5. `mup_get_hackerlist UserUID` → `0 HUT_NORMAL / 1 HUT_AGREE_HACK_USER / 2 HUT_DISAGREE_HACK_USER` → `m_cHackingUserType`。
6. `mup_get_UserUID_Count UserUID` → 多列 `(iLogType, iCountValue)` → `m_mapAccCountInfo`。
7. 之後還有駭客程序清單等附加查詢（同函式 L390 以後，見 ref_db_sp 中 `ELG_NEXON_USER_AUTHENTICATE_REQ` 的列）。

**GS `ELG_NEXON_USER_AUTHENTICATE_ACK`**（GSUserSession.cpp L347）：`VERIFY_STATE(S_INIT)`。

* `ERR_VERIFY_24` → 直接轉成 `EGS_VERIFY_ACCOUNT_ACK`。
* `OnNexonUserAuthenticateAck`（GSUserFunction.cpp L2653）：
  * Login 回傳失敗 → ACK `{iOK, m_kAccountInfo}`（`ERR_ACCOUNT_BLOCK_00` 會改成 `NET_OK` 送出，但仍然斷線）、`ReserveDestroy`。
  * **同一台 GS 上已經有相同 UserUID 的 actor** → 送 `EGS_SERVER_CHECK_HACK_USER_REQ{HCT_CHECK_OVERLAP_ACCOUNT}`、ACK `ERR_VERIFY_00`，**新舊兩條連線都 `ReserveDestroy`**。（跨 GS 的重複登入由 Login `RegUser` 處理，§11.1。）
  * 成功：`UpdateUID(UserUID)`（actor 的 UID 從暫時值改成 UserUID）、`SetName(ID)`、複製 Name/AuthLevel/InternalUser（`UAL_SUPERDEVELOPER` 降成 `UAL_DEVELOPER`）、`m_kNexonAccountInfo`（`uiNexonSN == 0` 時改用 UserUID）、Recommend、封鎖資訊、`m_cHackingUserType`、帳號計數，以及 `SetIsUseOTP(m_uSecureCode)`；同時填 ACK 的 `m_uiNexonSN`、`m_cHackingUserType`、`m_wstrAdURL = GameSysVal 廣告 URL`、`m_bSex`、`m_uiAge`。
* 成功：
  1. `ELG_REGISTER_USER_REQ{UserID=GetName(), ChannelID, uiIP, byteCanTry=0, byteGuestUser, cAuthLevel, ucChannelCode, strMachineID}` → Login。
  2. **`EGS_VERIFY_ACCOUNT_ACK`** → client（欄位見下表）。
  3. `SetAccountInfo`、**`I_TO_UID_UPDATED`（1→3）**。
  4. `m_bJoinAccount` 時記錄新帳號 IP log；`FirstHackShieldAuth`（失敗 → 斷線）；`InitAccountAbuser`。
  5. 依 `LastLogin` 與每天 06:00 的重置點，判斷是否給二次安全獎勵（`ERI_SECOND_SECURITY`）。
  6. AccountDB `DBE_KEYBOARD_MAPPING_INFO_READ_REQ`（`P_MUserKeyBoard_GET`）→ `EGS_KEYBOARD_MAPPING_INFO_NOT`；`DBE_CHAT_OPTION_INFO_READ_REQ`（`P_MChatOption_GET`）→ `EGS_CHAT_OPTION_INFO_NOT`（GS 原樣轉給 client）。

`KEGS_VERIFY_ACCOUNT_ACK { int m_iOK, KAccountInfo m_kAccountInfo, char m_cHackingUserType, wstring m_wstrAdURL, bool m_bSex, UINT32 m_uiAge, UINT32 m_uiNexonSN, wstring m_wstrClientIP, UINT8 m_uChannelCode, wstring m_wstrChannelUserID }`
`KAccountInfo { UidType m_nUserUID, wstring m_wstrID, wstring m_wstrName, int m_iAuthLevel, bool m_bInternalUser, KAccountOption{bool m_bPlayGuide}, KAccountBlockInfo{wstring m_wstrEndTime, wstring m_wstrBlockReason}, bool m_bIsRecommend, bool m_bIsGuestUser, wstring m_wstrOTP, wstring m_wstrRegDate, wstring m_wstrLastLogin }`

| 欄位 | 值 |
|---|---|
| m_kAccountInfo | Login ACK 的內容；`m_bIsGuestUser = IsGuestUser()`；**`m_wstrOTP` = 新 OTP** |
| m_cHackingUserType | Login ACK 的值（`mup_get_hackerlist`） |
| m_wstrAdURL | `SiKGameSysVal()->GetAdvertisementURL()` |
| m_bSex / m_uiAge / m_uiNexonSN | Login ACK 的 `m_kNexonAccountInfo`（NexonSN 為 0 時用 UserUID） |
| m_wstrClientIP | 對端 IP 字串 |
| m_uChannelCode / m_wstrChannelUserID | Login ACK 的 `m_kNexonAccountInfo` |
| （ctor 只初始化 `m_uChannelCode = 0`、`m_wstrChannelUserID = L""`；其他 POD 欄位在成功路徑上都會被設定） | |

**Login `ELG_REGISTER_USER_REQ`**（LoginUser.cpp L1035）：`VERIFY_STATE(S_LOGINED)`。

* 連線封鎖 → `ELG_REGISTER_USER_ACK{ERR_ACCOUNT_BLOCK_00}`；交易封鎖 → `ELG_TRADE_BLOCK_NOT{true}`；`MachineIDBlock` 名單命中 → `ERR_CHECK_MACHINE_ID_00`。
* `RegUser`（UserList.cpp L469）：UserUID ≤ 0 → `ERR_USER_REGISTRATION_01`；空 ID → `_02`；GSUID ≤ 0 → `_05`；之後是重複 UserUID/UserID/MachineID 的處理（§11.1）。
* `AF_GLOBAL_SERVICE`：失敗 → GS `E_KICK_USER_NOT`；成功 → AccountDB `DBE_UPDATE_IS_LOGIN_NOT{UserUID, true}`（`mup_update_islogin`、`mup_update_UserUID_Count`）；`PublisherCheckGameServerLogin == false` → `UnRegAuthWaitUser` + **`ELG_REGISTER_USER_ACK{NET_OK}`**。

**GS `ELG_REGISTER_USER_ACK`**（GSUserSession.cpp L548）：`VERIFY_STATE(S_UID_UPDATED)`；失敗 → `Kick(iOK)`。成功：

1. **`I_TO_LOGINED`（3→4）**。
2. PC 房 = false / type -1 → **`ENX_USER_LOGIN_NOT{ bool m_bIsGameBang=false, KPcBangReward m_kPcBangReward }`** → client。
3. AccountDB `DBE_UPDATE_LOGIN_TIME_NOT`（`mup_update_login_time`）；GameDB `DBE_GET_WISH_LIST_REQ`（`gup_get_WishList`）。

### 5.3 Client 收到 VERIFY ACK 之後

`Handler_EGS_VERIFY_ACCOUNT_ACK`（L4897）成功時：

1. `Handler_EGS_CHECK_MACHINE_ID_REQ()` → `EGS_CHECK_MACHINE_ID_REQ{string m_strMachineID}`。
   GS（GSUserSecurity.cpp L916）：`MachineIDBlock == false` → `ACK{NET_OK, 原值}`；HK 是 `True` → 空字串或長度 > 24 → `EGS_SERVER_CHECK_HACK_USER_REQ{HCT_CHECK_MACHINE_ID}` + `Kick(ERR_CHECK_MACHINE_ID_00)`；接著檢查非法字元、hash → Login 封鎖名單（完整流程見 §11.2）。
2. `m_wstrOTP` 不是空字串 → `SetIDVerified(true)`、`SetUserPassword(OTP)`。
3. `SetPublicIp(m_wstrClientIP)`；`m_cHackingUserType == HUT_AGREE_HACK_USER` → `SetHackingUser(true)`。
4. 非自動重連時：`ResetMyUser(kEvent)` → `Handler_EGS_GET_CREATE_UNIT_TODAY_COUNT_REQ()`（無 payload）。
   GS（GSUserGameCommon.cpp L6748）→ GameDB `P_GUnit_CreateCNT_GET` → `EGS_GET_CREATE_UNIT_TODAY_COUNT_ACK{ UidType m_iUserUID, map<int,int> m_mapCreateCharCountToday }`（單一伺服器群組直接轉送）。
5. 失敗：`ERR_VERIFY_00/01/24` → 訊息框；其他 → `KQT_VERIFY_ACCOUNT` 後結束。

### 5.4 UDP port check（XPT_PORT_CHECK）

`OnFrameMove_GameServerConnect`（L718）：在 **`ENX_USER_LOGIN_NOT` 已收到** 且 **`m_bEGS_VERIFY_ACCOUNT_ACK`** 時（只做一次）→ `SetPCRoom` → `Handler_KXPT_PORT_CHECK_REQ()`：

送到 `ConnectedGameServerIP : m_UDPPort`（`EGS_CONNECT_ACK.m_UDPPort`）的 UDP 封包 `XPT_PORT_CHECK_REQ`（`X2UDPPacket.h`，`#pragma pack(1)`）：
`KXPT_PORT_CHECK_REQ { UidType m_UserUID (8B), u_long m_InternalIPAddress (4B), USHORT m_usInternalPort (2B) }` = 14 bytes（raw struct，不是 KSerializer）。

Server（`Common/Socket/LBSUdpEcho.cpp` L223）：大小必須是 `sizeof(KXPT_PORT_CHECK_REQ)`；`KActorManager::Get(m_UserUID)` 存在 → `SetP2PIP/Port`（UDP 來源位址）、`SetP2PInternalIP/Port`（REQ 內容）；不論 actor 是否存在都回 `XPT_PORT_CHECK_ACK{ u_long m_IPAddress = 來源 IP, int m_Port = 來源 port }`（8 bytes）。
UDP datagram 就是 `[u8 ID = 17][14 bytes]`，沒有其他標頭；完整 ID 表與 relay 協定見 [10_udp.md](10_udp.md)。

Client 重試：每 0.5 s 一次，10 次後換下一個本機 IP（`IncreaseMyIPIndex`），所有 IP 都失敗時**自己造一個 ACK**（本機 IP/port）後繼續。
→ **沒有 UDP 也能登入**（只是多等幾秒），但 server 端的 `P2PIP/Port` 會是空的，之後 `KUnitInfo.m_wstrIP/m_usPort` 會帶空值，影響 P2P。

收到 ACK（`Handler_KXPT_PORT_CHECK_ACK` L5065；UDP 收包在 L826）：`SetMyExtPort(ack.m_Port)` → `Handler_EGS_STATE_CHANGE_SERVER_SELECT_REQ()`。

## 6. 伺服器選擇階段（GS）

| # | Client → GS | GS 處理 | GS → Client |
|---|---|---|---|
| 1 | `EGS_STATE_CHANGE_SERVER_SELECT_REQ`（無 payload，`CX2State` 基底） | `VERIFY_STATE(LOGINED|FIELD_MAP|ROOM)`；LOGINED → ACK OK；FIELD/ROOM → 離開房間或 field、`OnDeselectUnit`…；最後 **`I_TO_SERVER_SELECT`（4→6）** | `EGS_STATE_CHANGE_SERVER_SELECT_ACK{int m_iOK}` |
| 2 | `EGS_CURRENT_TIME_REQ`（無 payload） | GSUserGameCommon.cpp L3976，沒有狀態檢查 | `EGS_CURRENT_TIME_ACK{ wstring m_wstrCurrentTime = "%Y-%m-%d %H:%M:%S", __int64 m_tCurrentTime = time_t }` |
| 3 | `EGS_SELECT_SERVER_SET_REQ{int m_ServerSetID}` ⚠ 結構沒有 ctor，client 也**沒有設定** `m_ServerSetID`（堆疊上的未定義值），server 也不讀 | `VERIFY_STATE(SERVER_SELECT)`；AuthLevel 為 `UAL_BLOCKED_2..9` → `ERR_VERIFY_11` + 封鎖資訊後斷線 | `EGS_SELECT_SERVER_SET_ACK{ int m_iOK, wstring m_wstrIP = GS 本機 IP, u_short m_usPort = MasterPort, KAccountBlockInfo }` |
| 4 | `EGS_CHARACTER_LIST_REQ`（無 payload） | `VERIFY_STATE_REPEAT_FILTER(LOGINED|SERVER_SELECT)`：GameDB `DBE_CHARACTER_LIST_REQ(UserID)` + AccountDB `DBE_GET_SECOND_SECURITY_INFO_REQ` | 見下 |

Client：`EGS_CURRENT_TIME_ACK` → `g_pData->SetServerCurrentTime(wstr)` + `SetServerCurrentTimeInt64` → 一般情況送 `EGS_SELECT_SERVER_SET_REQ`（自動重連時改送 SELECT_UNIT）。`EGS_SELECT_SERVER_SET_ACK` 成功 → `m_sbSelectedServerSet = true` → `EGS_CHARACTER_LIST_REQ`。

**角色清單**（`DBE_CHARACTER_LIST_REQ`，GSGameDBThread.cpp L14648，經由 `KStoredProcedure`）：
`gup_get_user_info`（`GetUnitSlotNum`）→ `P_GUnit_Userinfo_GET_20131212`（`GetUnitInfo`）→ `P_GItem_Equipped_Item_SEL` + `gup_get_attribute`（`GetEquipItemList`）→ `P_GUnitLastPosition_GET`（`GetLastPosition`）
→ `EGS_CHARACTER_LIST_1ST_ACK`（內部）→ 單一群組 → `EGS_CHARACTER_LIST_ACK`（L6372）：每個 `KUnitInfo` 由 server 重新填入 `m_iOwnerUserUID`、`m_nStraightVictories=0`、`m_wstrIP/m_usPort = P2P`（§5.4）、`m_ucLevel = ExpTable.CheckLevelUp(1, EXP)`、Now/Next base EXP、能力值表…（unit class 不存在 → `ERR_CREATE_UNIT_03`）。
`KEGS_CHARACTER_LIST_ACK` 含 `map<int,int> m_mapServerGroupUnitSlot`、`map<int,vector<KUnitInfo>> m_mapServerGroupUnitInfo`（key = ServerGroupID）。

**二次密碼**（`DBE_GET_SECOND_SECURITY_INFO_ACK`，GSUserSecurity.cpp L376）：`mup_get_second_pw_Info`、`mup_get_Comebackuser_info`…
→ `EGS_SECOND_SECURITY_INFO_NOT{m_iOK, m_bUseSecondPW}`；`m_bUseSecondPW` → **`I_TO_CHECK_SECOND_PW`（6→5）**（之後 `EGS_AUTH_SECOND_SECURITY_REQ` 驗證通過才回到 6）；回鍋使用者 → `EGS_COME_BACK_USER_NOT`；
最後 GameDB `DBE_MY_UNIT_AND_INVENTORY_INFO_LIST_REQ`（`gup_get_user_info`、`P_GUnit_Userinfo_GET`、`P_GItemSocket_Random_SEL`、`P_GItem_Equipped_Item_SEL`、`gup_get_attribute`、`gup_get_my_guild_info`、`P_GBankShare_CHK`）→ **`EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK`**。

Client 會用到兩份清單（`CHARACTER_LIST_ACK` 建立角色按鈕；`MY_UNIT_AND_INVENTORY_INFO_LIST_ACK` 設旗標，`OnFrameMove` 依此判斷）。**角色數 = 0 → `XS_CREATE_UNIT`**（建角流程屬於 99 A1-c）。

## 7. 選角 → 進入村莊

### 7.1 EGS_SELECT_UNIT

Client（L2433）：`GetIsValideCheckKomScript() == false` → `SetQuitType(ERR_CLIENT_QUIT_03)` + `SendQuitMsgToServer()`（KOM 腳本完整性檢查失敗時，client 會自己回報）。⚠ 2014 原版 client 啟動時連不到 patch HTTP 伺服器就會走到這裡，原版 server 收到 `EGS_CLIENT_QUIT_REQ` 會斷線；TS 的處理方式見 05 §5.1／99 A17（發行版 exe 沒有這段，值永遠是 true）。二次安全尚未通過就 return。體驗帳號而且 Lv ≥ 20 → STR_ID_40。
`EGS_SELECT_UNIT_REQ{ UidType m_iUnitUID, set<int> m_setCodeEventScriptID }`（client 只填 UnitUID），等 30 s。

GS（GSUserGameCommon.cpp L541）：`VERIFY_STATE_WARN_REPEAT_FILTER(SERVER_SELECT)`；使用二次安全但未通過 → `ERR_VERIFY_21` + hack 檢查；依事件開關加入 `CEI_OLD_YEAR_EVENT_2013`/`CEI_NEW_YEAR_EVENT_2014`/`CEI_CHECK_POWER`。
→ GameDB `DBE_GAME_SELECT_UNIT_REQ` → `Query_SelectUnit`（**57 個 SP**，本體 51 + `Query_GetInventory` 6，含條件式呼叫；逐一語意見 13 §5：`gup_select_unit_new`、`gup_get_unit_info_by_unituid`、`P_GSkill_Expand_SEL`、`P_GUnitLastPosition_GET`、…、`P_GEventTradeCount_GET`；完整清單見 ref_sp_login）
→ `DBE_GAME_SELECT_UNIT_ACK`（L592）：`ERR_SELECT_UNIT_07`（不是自己的角色）→ 記錄 abuser；暱稱 `__DELETED__` → `ERR_SELECT_UNIT_06`；目前在 boss field → 改成可進入的村莊並設 `m_bIgnoreLastTouch`
→ AccountDB `DBE_ACCOUNT_SELECT_UNIT_REQ`（`mup_insert_MessengerSN`、`P_MQuests_Complete_GET`、`P_MQuests_Repeat_GET`、`P_MQuests_GET`）
→ `DBE_ACCOUNT_SELECT_UNIT_ACK`（L669）：新角色交易封鎖判斷 → `OnAccountSelectUnitAck`（GSUserFunction.cpp L2867；把資料載入 `KGSUser`、背包只保留裝備欄，**L3120 `I_TO_FIELD_MAP`（6→7）**）
→ `SendSelectUnitACK`（L10866）：依序送 **`EGS_SELECT_UNIT_1_NOT`、`_2_NOT`、`_3_NOT`、`_4_NOT`、`_5_NOT`、`EGS_SELECT_UNIT_ACK`**，接著視情況送 `EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT`、`EGS_GLOBAL_MISSION_UPDATE_NOT`、`EGS_CHECK_POWER_RESULT_NOT` 等，並發出多個 DB 事件
→ `OnSelectUnitSuccess`（L3579）：`DBE_GET_POST_LETTER_LIST_REQ`、`ELG_GET_GUILD_INFO_REQ`、`ERM_CHECK_MY_PSHOP_AGENCY_INFO_REQ`。

⚠ **順序限制**：client 一收到 `EGS_SELECT_UNIT_1_NOT`（L2667）就會送 `EGS_GET_MY_INVENTORY_REQ`，而 GS 處理這個 REQ 要求 `S_FIELD_MAP`。原版在送出 1_NOT 之前就已經轉到 FIELD_MAP（L3120 早於 L10923）。**TS server 也必須先轉移狀態，再送 1_NOT。**

Client `EGS_SELECT_UNIT_ACK`（L2977）：必要時重新載入 ItemManager、初始化信箱和派對 UI → `Handler_EGS_CHECK_BALANCE_REQ()`（點數，見 07 Billing）→ `GetUIPetList()->Handler_EGS_GET_RIDING_PET_LIST_REQ(0)`。`ERR_SELECT_UNIT_06` / `ERR_WRONG_STATE_00` → 訊息框。

### 7.2 EGS_GET_MY_INVENTORY

GS（L747）：`VERIFY_STATE(FIELD_MAP)` → `m_kInventory.GetSelectUnitInventoryInfo` → N 個 `EGS_SELECT_UNIT_INVENTORY_INFO_NOT` → `EGS_GET_MY_INVENTORY_ACK{ int m_iOK, bool m_bIsRecommend, bool m_bSharingBank }`。

Client（L3376）：不是體驗帳號、`!m_bIsRecommend` 而且 `m_bCheckRecommend` → `EGS_RECOMMEND_USER_REQ("", true)`；教學中 → `EGS_CREATE_TUTORIAL_ROOM_REQ`；最後位置在 battle field（`VMI_BATTLE_FIELD_RUBEN_FIELD_01 ≤ MapID < VMI_BATTLE_FIELD_END`）→ HP > 0 時 `EGS_JOIN_BATTLE_FIELD_REQ`，否則回到村莊；其他 → `EGS_STATE_CHANGE_FIELD_REQ`。

### 7.3 EGS_STATE_CHANGE_FIELD

Client（L4310）：`m_iMapID` = 角色最後所在的 MapID（不是有效村莊或 EXP ≤ 0 → `VMI_RUBEN`），從 LineMap 計算起始位置後 `SetVillage`；`m_bUseWarpItem` 未設定（false）。
`EGS_STATE_CHANGE_FIELD_REQ{ int m_iMapID, bool m_bUseWarpItem }`。

GS（GSUserField.cpp L31）：`VERIFY_STATE_REPEAT_FILTER(SERVER_SELECT|FIELD_MAP|ROOM)` → `CheckEnterTheVillage`（失敗 → `GetLastError()` + `m_iLimitLevel`/`m_iRequireDungeonID`）→ 已經在 field → `ERM_LEAVE_FIELD_REQ`；否則 `VerifyMapID`（失敗 → `ERR_FIELD_00`）→ `SetMapID` → **`EGS_STATE_CHANGE_FIELD_ACK{ int m_iOK, int m_iLimitLevel, int m_iRequireDungeonID }`** → 有 buff 時送 `EGS_UPDATE_BUFF_INFO_NOT`；接著處理離開 PVP 大廳、交易、個人商店。

Client（L4406）成功 → `XGM_STATE_CHANGE XS_VILLAGE_MAP`。之後的 field 加入（`EGS_FIELD_LOADING_COMPLETE_REQ` → `ERM_JOIN_FIELD_REQ`）與 TCP relay 見 §13。

## 8. Client 等待 ACK 的時限

`AddServerPacket(ID, sec)`；沒有指定時用 `m_fServerTimeOut`（`Config_HK_SERVICE.lua` `SetServerTimeOut(20)` → 20 s）。

| ACK | 秒 |
|---|---|
| EGS_CONNECT_ACK / EGS_VERIFY_ACCOUNT_ACK | 60（VERIFY 另外有 180 s 強制結束） |
| EGS_SELECT_UNIT_ACK | 30 |
| ECH_GET_CHANNEL_LIST / ECH_DISCONNECT / ECH_GET_SERVERGROUP_LIST / EGS_DISCONNECT_FOR_SERVER_SELECT | 100 |
| EGS_CREATE_TUTORIAL_ROOM_ACK | 40 |
| AGREE_HACK_USER | 500 |
| 其他（ECH_VERIFY_ACCOUNT_ACK、CURRENT_TIME、SELECT_SERVER_SET、CHARACTER_LIST、GET_MY_INVENTORY、STATE_CHANGE_FIELD…） | 20 |

## 9. TS 重寫的實作要點

### 9.1 帳號驗證（取代 GASH）

HK 原版的第一次驗證交給 GASH（外部服務），TS 版必須自己實作 `EPUBLISHER_AUTHENTICATION` 的結果。**使用者已決定（99 A1-a）**：
本地 `account` 表存 ID + 密碼雜湊。第一次登入（`!m_bIDVerified`）比對 argv 密碼：成功 → 走 `GENERAL_LOGIN` 的流程（找不到帳號時自動建立，與 `mup_create_global_user` 相同）；失敗 → `ERR_GASH_03`（600，client 顯示「帳號不正確」；使用者決定 U5，原本的 `ERR_GASH_12` 字串是 Beanfun 升級說明，不適合本地帳號）。

### 9.2 OTP

* 長度 1～10 的十進位字串（`[0, 2^31-1]`）。SP 參數是 `nvarchar(20)`。
* **每次驗證都會換新**：Channel #1 發出 → #2 驗證後換 → #3 驗證後換 → GS VERIFY 驗證後換（放在 `KAccountInfo.m_wstrOTP`）。換頻道（§11.5 第 7 步）、回到伺服器選擇後重新連 GS（§11.4）時也會再驗證並換新。
* client 永遠拿「最後收到的 OTP」當密碼。server 只需要存每個帳號目前的 OTP（`mup_verify_user_otp` 比對 → `mup_update_user_otp` 覆寫）。
* 亂數來源不需要和 mt19937 一致（client 看不出差別）。

### 9.3 位元組相容需要注意的地方

* `ECH_VERIFY_ACCOUNT_ACK`：KOGOTP 路徑的 `m_wstrCurrentTime` 為空字串、`m_iChannelingCode` 為預設值（§3）。
* `EGS_SELECT_SERVER_SET_REQ.m_ServerSetID` 是未定義值，一定不能拿來驗證。
* 版本字串 `V4.0313.7`。
* client 直接關閉 socket（連線 #1、#2）時，server 必須清掉 session，不能當成錯誤處理。

### 9.4 Server 腳本依賴 client 腳本

所有 server 的 config 都 `SimLayer:AddPath(ServerResource)` + `AddPath(ClientScript)`（例如 config_gs_HK_SERVICE.lua L96-97）。`KAutoPath` 依序搜尋：執行目錄 → 加入的路徑（`InitDirectory` 會遞迴加入子目錄）。
server 啟動時讀的 `Enum.lua`、`DungeonEnum.lua`、`DLG_Map_Enum.lua` 等**都是 client 的腳本**（ServerResource 裡沒有）。`ServerResource/TW/*.lua` 中含有 `True` 的 1,894 行（以及 `False`） 也是靠 client `Enum.lua` 的 `True = 1`、`False = 0` 才有值；沒有載入的話會變成 nil → `lua_tinker::read<bool>` → `lua_tonumber(nil) = 0` → **false**。
→ TS server 必須先從 KOM 載入 client 的 Enum 系列腳本，再執行 ServerResource（99 B8）。

## 10. 尚未展開的分支（在 99 追蹤）

* A1-a：取代 GASH 的本地驗證方式（已決定：本地帳號 + 自動建立，§9.1）。
* A1-b：✅ 已展開，見 §11。
* A1-c：✅ 已展開，見 §12（建角、暱稱、今日建角數、刪角、改名、二次密碼）。
* A1-d：✅ 已展開，見 §13（選角封包組成、伺服器端重算、進入村莊、field 同步、TR）。battle field／教學房 → 99 A13。
* A3：✅ UDP 格式見 [10_udp.md](10_udp.md)。

## 11. 重複登入、MachineID、回到伺服器選擇、換頻道（A1-b）

以下行號以 `/tmp/hksrc`（HK 展開樹）為準。

### 11.1 重複登入

有兩層檢查：

| 層 | 位置 | 條件 | 結果 |
|---|---|---|---|
| 同一台 GS | `OnNexonUserAuthenticateAck`（GSUserFunction.cpp L2653） | `KActorManager` 已經有相同 UserUID 的 actor | 新連線：`EGS_SERVER_CHECK_HACK_USER_REQ{HCT_CHECK_OVERLAP_ACCOUNT}` + `EGS_VERIFY_ACCOUNT_ACK{ERR_VERIFY_00}`；**新舊兩條都 `ReserveDestroy`**（§5.2） |
| 跨 GS | Login `KUserList::RegUser`（UserList.cpp L469-908），由 `ELG_REGISTER_USER_REQ` 呼叫 | 見下 | 見下 |

**`RegUser(iUserUID, iGSUID, kInfo, bChannelChanged)` 的判斷順序：**

1. UserUID ≤ 0 → `ERR_USER_REGISTRATION_01`；UserID 空 → `_02`；GSUID ≤ 0 → `_05`。
2. **MachineID 重複**（L522-560）：只在 `VersionFlag != VF_OPEN_TEST` 且 `GameSysVal MachineIDDuplicateCheck == true` 時檢查。**HK 是 `False` → 整段略過。**
   條件：MachineID 非空、已在 `m_mapMachineID`（`std::map<string, …>`）裡、新使用者 `AuthLevel < UAL_GM`、`AuthFlag != AF_INTERNAL` → 送 `E_KICK_USER_NOT(ERR_USER_REGISTRATION_10)` 給舊的 GS user，回傳 `ERR_USER_REGISTRATION_10`。
3. **UserUID 已在 `m_mapUserUID`**（L561-726）：
   * 舊項目是 null → 直接取代。
   * 舊項目的 GSUID == 這次的 GSUID → 取代（同一台 GS 的重連；同時存在兩個 actor 的情況已在上一層擋掉）。
   * 舊項目的 GS 仍然連著 Login → 送 `E_KICK_USER_NOT(ERR_VERIFY_01)` 給舊 GS 上的那個 UserUID，**回傳 `ERR_USER_REGISTRATION_00`（這次登入失敗）**。
   * 舊 GS 已經斷線（server 掛掉留下的殘留資料）→ 這次的 GS 找不到 → `ERR_USER_REGISTRATION_07`；否則取代。
   * 每次「取代」都會把 `m_mapUserID[UserID]` 換成新項目，MachineID 非空時插入 `m_mapMachineID`（`insert`，已有相同 key 就不覆蓋）。
4. 沒有舊項目 → 插入 `m_mapUserUID`、`m_mapUserID`（同名舊項目先刪）、`m_mapMachineID`，更新同時在線人數。
5. `end_proc`：`AF_NEXON_KOREA` 以外（HK）→ `RegAuthWaitUser` + `RequestRegUser`（海外版認證請求），回傳 `NET_OK`。

**Login `ELG_REGISTER_USER_REQ` 收到 `RegUser` 結果後**（LoginUser.cpp L1035-1127，HK = `AF_GLOBAL_SERVICE`）：失敗 → `E_KICK_USER_NOT{int iOK}` 給**新的** GS user（payload 是 `KELG_REGISTER_USER_ACK{int m_iOK}`，序列化起來就是一個 int）。注意：GS 在送 `ELG_REGISTER_USER_REQ` 的同時就已經送出 `EGS_VERIFY_ACCOUNT_ACK{NET_OK}`（§5.2），所以 client 會先看到驗證成功，然後才被斷線。

**GS `E_KICK_USER_NOT`**（GSUserSession.cpp L1074，沒有 VERIFY_STATE）→ `Kick(int)`（GSUserFunction.cpp L2043）：把錯誤碼轉成統計用的斷線原因，然後 `SetDisconnectReason` + `ReserveDestroy`。不會送任何封包給 client（GM 踢人例外）。

| 錯誤碼 | 斷線原因 | 其他動作 |
|---|---|---|
| `ERR_VERIFY_01` | `Diff_Server_Connect` | —（舊連線：`m_bReportDisconnectToLogin` 維持 true） |
| `ERR_USER_REGISTRATION_00` | `Diff_Server_Connect` | **`m_bReportDisconnectToLogin = false`**（新連線：Login 的名單裡是舊項目，不能讓它去刪） |
| `ERR_ADMIN_COMMAND_07` | `GM_Kick_User` | 先送 `EGS_SERVER_CHECK_HACK_USER_REQ{HCT_KICK_BY_GM}` |
| `ERR_USER_REGISTRATION_01..09` | `User_Reg_Error` | |
| `ERR_CHANNEL_CHANGE_03` | `Channel_Change` | |
| `ERR_ACCOUNT_BLOCK_00` | `GameServer_Account_Block` | |
| `ERR_CHECK_MACHINE_ID_00` | `MachineID_Block` | |
| `ERR_USER_REGISTRATION_10` | `Same_MachineID_Connect` | |
| 其他 | `Unknown` | |

**結果（跨 GS 重複登入的時序）：**

1. 新連線 → `RegUser` 失敗 `_00` → 新連線被踢，不通知 Login。
2. 舊連線收到 `ERR_VERIFY_01` → 被踢 → `OnDestroy` → `SendDisconnectEvent` → `ELG_USER_DISCONNECT_REQ` → Login `UnRegUser` + `DBE_UPDATE_IS_LOGIN_NOT{false}`。
3. 兩邊都斷線；使用者重新登入才會成功（「後登入者讓雙方都下線」）。

**`OnDestroy` → `SendDisconnectEvent(usEventID = -1)`**（GSUserFunction.cpp L465、L1142）：
有選角色 → 先 `OnDeselectUnit(EGS_CLIENT_QUIT_REQ, true)`（§11.3）。之後 FSM 在 `S_UID_UPDATED` 以上，且 `m_bReportDisconnectToLogin == true` → `ELG_USER_DISCONNECT_REQ{u_short m_usEventID, map<int,int> m_mapAccCountInfo}` → Login（LoginUser.cpp L1195）：`UnRegUser(UserUID)`、AccountDB `DBE_UPDATE_IS_LOGIN_NOT{UserUID, false, mapAccCountInfo}`；**只有** EventID 是 `EGS_DISCONNECT_FOR_SERVER_SELECT_REQ` 或 `EGS_DISCONNECT_FOR_CHANNEL_CHANGE_REQ` 時才回 `ELG_USER_DISCONNECT_ACK`（原樣回傳）。

**TS 重寫：** 原版行為（後登入者讓雙方都下線）可以照做。Login 名單用一個 `Map<UserUID, {gsId, userId, machineId, channelId, …}>` 即可。HK 的 `MachineIDDuplicateCheck = False`，那段可以不做（或做成設定）。

### 11.2 `EGS_CHECK_MACHINE_ID`

Client 在 `EGS_VERIFY_ACCOUNT_ACK` 成功後送出（§5.3）。MachineID 由 client 產生：`CSystemInfo::GetMachineId()` 的 16 bytes → **標準 base64**（`A-Za-z0-9+/`，有 `=` 補位）→ 24 個字元。

**GS `EGS_CHECK_MACHINE_ID_REQ`**（GSUserSecurity.cpp L916）：

1. `MachineIDBlock == false` → `EGS_CHECK_MACHINE_ID_ACK{NET_OK, 原值}`，結束。**HK 是 `True`**，繼續。
2. 空字串或長度 > 24 → `EGS_SERVER_CHECK_HACK_USER_REQ{HCT_CHECK_MACHINE_ID}` + `Kick(ERR_CHECK_MACHINE_ID_00)`。
3. `KODBC::IsInvalidMarkInForMachineID`（含 SQL 危險字元）→ 同上。
4. `CheckValidMachineID`（UserSecurityManager.cpp L81）不通過 → 同上：
   * 長度 < 16 → 失敗；
   * `d = base64_decode(s)`；`GetHashFromMachineID(d)` = `d[14..15]` 的 LE u16（d 不足 16 bytes 時為 0）；
   * `MakeHashFromMachineID(d)` = `Σ_{i=0..5} LE_u16(d[2i..2i+1]) × (i+3)`，取 mod 65536（d 不足 16 bytes 時為 0）；
   * 兩者不相等 → 失敗。
5. → Login `ELG_CHECK_MACHINE_ID_REQ`（LoginUser.cpp L3990，payload 同 `KEGS_CHECK_MACHINE_ID_REQ`）：`AccountBlockManager::IsBlockedMachineID` → `ELG_CHECK_MACHINE_ID_ACK{ERR_CHECK_MACHINE_ID_00 或 NET_OK, MachineID}`。
6. GS `ELG_CHECK_MACHINE_ID_ACK`：先 `SetMachineID`；失敗 → `EGS_SERVER_CHECK_HACK_USER_REQ{HCT_CHECK_BLOCK_MACHINE_ID}` + `Kick(ERR_CHECK_MACHINE_ID_00)`；成功 → **原樣轉成 `EGS_CHECK_MACHINE_ID_ACK`** 給 client。

Client `Handler_EGS_CHECK_MACHINE_ID_ACK`（X2State.cpp L7620）：成功時，若 `m_strMachineID` 與自己重新算出的值不同 → `EGS_REPORT_HACK_USER_NOT` + hack mail + `SetFindHacking(true)`。**所以 ACK 必須回傳原值。**

**封鎖名單來源：** Login 定期送 `DBE_CHECK_ACCOUNT_BLOCK_LIST_REQ`（LoginAccountDBThread.cpp L671）：`mup_get_release_tick` → 依 type 變化分別查 `mup_get_rejected_user`（連線封鎖）、`mup_get_TradeBlock_user`（交易封鎖）、`mup_get_add`（MachineID 封鎖）→ `KAccountBlockManager::UpdateAccountBlockList`。`ELG_REGISTER_USER_REQ` 也會查 MachineID 封鎖（§5.2，`MachineIDBlock == true` 時）。

**TS 重寫：** 第 1～4 步照做（client 永遠送合法的值，驗證不會誤判）；封鎖名單做成 SQLite `machine_block` 表 + 管理 CLI 指令即可，不需要 release tick 輪詢。

### 11.3 `OnDeselectUnit`（離開角色）

`KGSUser::OnDeselectUnit(usEventID, bOnDestroy)`（GSUserFunction.cpp L3808）。CharUID ≤ 0 → 直接 return。否則依序：

1. 離開 PvP 大廳／配對／自動組隊／隊伍（換頻道時，有隊伍會先送 client `EGS_LEAVE_PARTY_ACK`）、離開 field。
2. 交易中 → `ERM_BREAK_TRADE_REQ`；個人商店 → `ERM_BREAK_PERSONAL_SHOP_REQ` 或 `ERM_LEAVE_PSHOP_AGENCY_REQ`。
3. 在房間裡 → 依房間類型送 `ERM_LEAVE_SQUARE_REQ`／`ERM_LEAVE_TC_ROOM_REQ`／`ERM_LEAVE_ROOM_REQ`（離開原因：client crash = `_23`、換頻道 = `_29`、IOCP = `_33`、其他 = `_01`），清掉 RoomUID，`S_ROOM` → `I_TO_FIELD_MAP`。
4. 推薦人登出通知、寵物／騎寵／buff／帳號任務、師徒資訊的收尾。
5. **`WriteUnitInfoToDB(true, usEventID)`** → GameDB `DBE_UPDATE_UNIT_INFO_REQ{…, m_bFinal = true, m_iEventID = usEventID}`（GSGameDBThread.cpp L4844 起，約 25 個 `Query_Update*`：EXP/ED、PvP、位置、背包數量/耐久/位置/刪除、副本與訓練所通關、技能欄、任務、稱號、寵物、buff…，屬於「存檔」契約，細節留到實作時依 ref_db_sp 補齊）。
6. Login `ELG_UNIT_DISCONNECT_NOT{UidType m_iUnitUID, set<UidType> m_setFriendUID, int m_iGuildUID}`、Global `EGB_UNIT_DISCONNECT_NOT{UnitUID}`；角色登出次數 log。

**`DBE_UPDATE_UNIT_INFO_ACK`**（GSUserSession.cpp L60）：把「已寫入 DB」的值記為新的基準（EXP、ED、PvP、背包數量/耐久/位置、復活石、寵物），然後依 `m_iEventID`：

| m_iEventID | 動作 |
|---|---|
| 0 | 無（一般定期存檔） |
| `EGS_STATE_CHANGE_SERVER_SELECT_REQ` | `EGS_STATE_CHANGE_SERVER_SELECT_ACK{NET_OK}`、`UnregCharInfo`、`ResetUnitInfo`、`I_TO_SERVER_SELECT` |
| `EGS_DISCONNECT_FOR_SERVER_SELECT_REQ` | `UnregCharInfo`、`ResetUnitInfo`、`SendDisconnectEvent(同 ID)` |
| `EGS_DISCONNECT_FOR_CHANNEL_CHANGE_REQ` | `UnregCharInfo`、`ResetUnitInfo`、`SendDisconnectEvent(同 ID)` |
| `ERM_APPROVE_TRADE_REQ`／`EGS_BUY_PERSONAL_SHOP_ITEM_REQ`／`EGS_CREATE_PSHOP_AGENCY_REQ`／`EGS_PICK_UP_FROM_PSHOP_AGENCY_REQ` | 交易／商店：先存檔再繼續的流程（不在登入範圍） |

### 11.4 回到伺服器選擇（角色選擇畫面）

**(a) 從遊戲中回到角色選擇**（系統選單 → `CX2StateMenu::ProcessStateChangeServerSelectWithOptionWindow`，X2StateMenu.cpp L3876）：
client 設 `m_sbSelectedServerSet = false`，經 `StateAutoChanger` → `Handler_EGS_STATE_CHANGE_SERVER_SELECT_REQ`（X2State.cpp L8102，無 payload，等 500 s）。

GS `EGS_STATE_CHANGE_SERVER_SELECT_REQ`（GSUserSession.cpp L1250，`VERIFY_STATE(S_LOGINED, S_FIELD_MAP, S_ROOM)`）：

* `S_LOGINED` → `ACK{NET_OK}`。
* `S_FIELD_MAP`／`S_ROOM`：`S_ROOM` → 先 `I_TO_FIELD_MAP`；`m_cHackingUserType == HUT_DISAGREE_HACK_USER` 且 `OnDisagreeHackUserFunc` → `ACK{ERR_HACK_USER_02}` + 斷線；有角色 → `OnDeselectUnit(EGS_STATE_CHANGE_SERVER_SELECT_REQ)` 後 return（ACK 由 §11.3 的 DB ACK 送出）；沒有角色 → `ResetUnitInfo` + `ACK{NET_OK}`。
* 最後 `I_TO_SERVER_SELECT`。

Client 收到 ACK 成功 → `EGS_UPDATE_PLAY_STATUS_NOT` → `XS_SERVER_SELECT`。

**(b) 進入 `XS_SERVER_SELECT` 時仍連著 GS 且 `!m_sbSelectedServerSet`**（X2StateServerSelect.cpp L330）→ 重設旗標 → `Handler_EGS_DISCONNECT_FOR_SERVER_SELECT_REQ`（L5313：`UserProxy_SetIntendedDisconnect(true)`，無 payload，等 100 s）→ 接著 `ConnectToChannelServer()`（回到 §4 的 Channel 連線 #3 流程）。
同一個 REQ 也用在「選了別的頻道的角色」（L1037）和「進入教學」（L866）：先離開目前的 GS，再連到目標頻道並自動選角（`m_bSend_EGS_DISCONNECT_FOR_SERVER_SELECT_ACK_For_Auto_Connection`）。

GS `EGS_DISCONNECT_FOR_SERVER_SELECT_REQ`（GSUserSession.cpp L2227，`VERIFY_STATE(S_SERVER_SELECT, S_FIELD_MAP, S_CHECK_SECOND_PW)`）：有角色 → `OnDeselectUnit(同 ID)`（存檔 ACK 再呼叫 `SendDisconnectEvent`）；沒有 → 直接 `SendDisconnectEvent(EGS_DISCONNECT_FOR_SERVER_SELECT_REQ)`。

Login 回 `ELG_USER_DISCONNECT_ACK` → GS（L2273）：`m_bLogoutFail = false`、**`m_bReportDisconnectToLogin = false`**、送 `EGS_DISCONNECT_FOR_SERVER_SELECT_ACK`（無 payload）、斷線原因 `Channel_Change`、`ReserveDestroy`。
Client `Handler_EGS_DISCONNECT_FOR_SERVER_SELECT_ACK`（L5333）→ `DisconnectFromGameServer`；auto-connection 模式下選頻道（人最少的頻道／依等級的頻道／指定頻道）→ `Handler_EGS_CONNECT_REQ` → 從 §5.1 重新開始（密碼 = 上次拿到的 OTP）。

### 11.5 換頻道（遊戲中，小地圖／社群視窗）

每個頻道是一台獨立的 GS。換頻道 = 在目標 GS 上「預約」→ 離開目前的 GS → 連到目標 GS 並一次完成連線、驗證、選角 → 加入 field。

```
client                 GS(來源)            Center              GS(目標)             Login
EGS_CHECK_CHANNEL_CHANGE_REQ{ChannelID} ─►
                       ECN_CHECK_CHANNEL_CHANGE_REQ ─► ─────────► (預約 UnitUID)
                       ◄─ ECN_CHECK_CHANNEL_CHANGE_ACK ◄──────────
◄─ EGS_CHECK_CHANNEL_CHANGE_ACK{iOK}
EGS_DISCONNECT_FOR_CHANNEL_CHANGE_REQ ─►  OnDeselectUnit → DB 存檔 → ELG_USER_DISCONNECT_REQ ────────────► UnRegUser
◄─ EGS_DISCONNECT_FOR_CHANNEL_CHANGE_ACK ◄──────────────────────────────────── ELG_USER_DISCONNECT_ACK
(斷線、ETR_UNIT_DISCONNECT、連到目標 GS)
EGS_CONNECT_CHANNEL_CHANGE_REQ ────────────────────────────────────────────►
                                                            ELG_CHANNEL_CHANGE_NEXON_USER_AUTHENTICATE_REQ ─►
                                                            ◄─ …_ACK（OTP 驗證 + 換新 OTP）
                                                            ELG_CHANNEL_CHANGE_REGISTER_USER_REQ ─► RegUser(…, true)
                                                            ◄─ …_ACK
                                                            GameDB DBE_CHANNEL_CHANGE_GAME_SELECT_UNIT_REQ
                                                            AccountDB DBE_CHANNEL_CHANGE_ACCOUNT_SELECT_UNIT_REQ
◄─ EGS_CONNECT_CHANNEL_CHANGE_ACK ◄───────────────────────────────────────── (+ OnSelectUnitSuccess)
XPT_PORT_CHECK（UDP）、ConnectTR
EGS_JOIN_FIELD_CHANNEL_CHANGE_REQ{MapID, vPos} ─────────────────────────────► ERM_JOIN_FIELD_CHANNEL_CHANGE_REQ
◄─ EGS_JOIN_FIELD_CHANNEL_CHANGE_ACK{iOK}
```

**1. Client `Handler_EGS_CHECK_CHANNEL_CHANGE_REQ(iChannelId)`**（X2State.cpp L5413）：`m_vecChannelInfo` 裡找得到就送該 ID，找不到送 0；等 30 s。

**2. 來源 GS `EGS_CHECK_CHANNEL_CHANGE_REQ`**（GSUserSession.cpp L1442，`S_FIELD_MAP`，REPEAT_FILTER）：

| 檢查 | 錯誤 |
|---|---|
| 不在 field（FieldUID ≤ 0）或在房間／房間列表 | `ERR_CHANNEL_CHANGE_09` |
| 選角後未滿 5 秒（`TM_UNIT_DURATION`，選角時 restart，GSUserFunction.cpp L3227） | `ERR_CHANNEL_CHANGE_10` |
| 目標 = 目前頻道 | `ERR_CHANNEL_CHANGE_07` |
| `ChannelManager` 找不到該頻道的 GS UID（頻道表來自 `DBE_CHANNEL_LIST_ACK`） | `ERR_CHANNEL_CHANGE_01` |
| 正在配對／在 match 裡 | `ERR_MATCH_MAKING_20` |

通過 → Center `ECN_CHECK_CHANNEL_CHANGE_REQ{SourGSUID, DestGSUID, UserUID, CharUID, KChannelChangeInfo}`（CnServer.cpp L525 只轉送給目標 GS）。
`KChannelChangeInfo`（`GetChannelChangeInfo`，GSUserFunction.cpp L7943）= 連線時間活動計時、裝備中的稱號、PC 房旗標／類型、PC 房道具、`m_nUnitSlot`、召喚中的騎寵 UID。

**3. 目標 GS `ECN_CHECK_CHANNEL_CHANGE_REQ`**（GameServer.cpp L1182）：`(MaxUser − (目前人數 + 預約人數)) / MaxUser < 0.05` → `ERR_CHANNEL_CHANGE_08`；同一個 UnitUID 已預約 → `_05`；否則 `NewChannelChangeUser(CharUID, info)` → `NET_OK`。**預約 15 秒後過期**（`KChannelManager::Tick`）。ACK 經 Center 送回來源 GS 的該角色 → client `EGS_CHECK_CHANNEL_CHANGE_ACK{iOK}`（`KPacketOK`）。

**4. Client 收到成功** → `Handler_EGS_DISCONNECT_FOR_CHANNEL_CHANGE_REQ`（L5464，`SetIntendedDisconnect(true)`，無 payload，等 30 s）。
來源 GS（L2250，`S_FIELD_MAP`）：同 §11.4 (b)，EventID 換成 `EGS_DISCONNECT_FOR_CHANNEL_CHANGE_REQ`；Login 回 ACK 後送 `EGS_DISCONNECT_FOR_CHANNEL_CHANGE_ACK`（無 payload）並斷線。

**5. Client `Handler_EGS_DISCONNECT_FOR_CHANNEL_CHANGE_ACK`**（L5481）：斷 GS、`SendTRID(ETR_UNIT_DISCONNECT)` 後斷 TR、清除 premium buff → `Handler_EGS_CONNECT_CHANNEL_CHANGE_REQ`（L5516）：連線到目標頻道的 `m_wstrIP:m_usMasterPort`（失敗 → 回 `XS_SERVER_SELECT`），送：

`KEGS_CONNECT_CHANNEL_CHANGE_REQ { KEGS_CONNECT_REQ m_kConnectReq{m_wstrVersion = "V4.0313.7"}, KEGS_VERIFY_ACCOUNT_REQ m_kVerifyAccountReq{UserID, Passwd = 目前的 OTP, HWID, bDebugAuth = bManualLogin = GetManualLogin(), strMachineID}, KEGS_SELECT_UNIT_REQ m_kSelectUnitReq{m_iUnitUID = 目前角色} }`，等 60 s。

**6. 目標 GS `EGS_CONNECT_CHANNEL_CHANGE_REQ`**（L1546，`S_INIT`）：

1. 預約不存在／取出失敗 → `ERR_CHANNEL_CHANGE_06`；取出後套用 PC 房旗標。
2. `OnConnectReq`（版本檢查等，§5.1）失敗 → 它的 iOK。
3. `bDebugAuth` 強制改成 false；`IsInvalidMarkIn(UserID)` → `ERR_ODBC_00`。
4. （`MachineIDDuplicateCheck`，HK = False，略過。）`SetMachineID`。
5. Login `ELG_CHANNEL_CHANGE_NEXON_USER_AUTHENTICATE_REQ{ConnectAck, SelectUnitReq, UserAuthReq{AuthenticateReq, LoginIP}, ChangeUserInfo}`。
   以上失敗都會送 `EGS_CONNECT_CHANNEL_CHANGE_ACK{iOK}` + 斷線（`Channel_Change_Fail`）。

**7. Login**（LoginUser.cpp L1011 → LoginAccountDBThread.cpp L418）：和 §5.2 的 `ELG_NEXON_USER_AUTHENTICATE_REQ` 相同的 `mup_auth_user` → `mup_verify_user_otp`（KogOTP）→ **換新 OTP**（`mup_update_user_otp`）→ `mup_get_hackerlist` → `mup_get_UserUID_Count`，**另外**讀 `mup_get_second_pw_Info` → `{bUseSecondPW, wstrSecondPW, iFailedCount, wstrLastAuthDate}`。OTP 錯誤 → `ERR_UNKNOWN`。

**8. 目標 GS `ELG_CHANNEL_CHANGE_NEXON_USER_AUTHENTICATE_ACK`**（L1676，`S_INIT`）：`OnNexonUserAuthenticateAck`（同 §5.2，含同一台 GS 的重複檢查）失敗 → ACK + 斷線。成功：
Login `ELG_CHANNEL_CHANGE_REGISTER_USER_REQ{…, KELG_REGISTER_USER_REQ m_kRegUserReq{UserID, ChannelID, IP, byteCanTry = 0, byteGuestUser, AuthLevel, MachineID}}`、**`I_TO_UID_UPDATED`**、`FirstHackShieldAuth`、`InitAccountAbuser`、二次密碼狀態（`bUseSecondPW == true` 時直接當作已通過 `SetSuccessSecondSecurity(true)`）→ client **`EGS_SECOND_SECURITY_INFO_NOT{iOK, bUseSecondPW}`**。

**9. Login `ELG_CHANNEL_CHANGE_REGISTER_USER_REQ`**（LoginUser.cpp L1129）：交易封鎖 → `ELG_TRADE_BLOCK_NOT{true}`；`RegUser(…, bChannelChanged = true)`（舊 GS 已經 `UnRegUser`，一般不會撞到 §11.1）；`AF_GLOBAL_SERVICE`：失敗 → **直接 return，不回 ACK**（目標 GS 停在 `S_UID_UPDATED`，GS 的 Tick 沒有逾時處理，只能等 client 60 s 逾時）；成功 → `DBE_UPDATE_IS_LOGIN_NOT{true}`。`UnRegAuthWaitUser` → `ELG_CHANNEL_CHANGE_REGISTER_USER_ACK`。

**10. 目標 GS `ELG_CHANNEL_CHANGE_REGISTER_USER_ACK`**（L1816，`S_UID_UPDATED`）：失敗 → ACK + 斷線。成功 → **`I_TO_LOGINED` → `I_TO_SERVER_SELECT`**（3→4→6）→ GameDB `DBE_CHANNEL_CHANGE_GAME_SELECT_UNIT_REQ`（`Query_SelectUnit`，和一般選角相同的 57 個 SP；HK 開啟的 code event `CEI_OLD_YEAR_EVENT_2013`／`CEI_NEW_YEAR_EVENT_2014`／`CEI_CHECK_POWER` 會放進 `m_setCodeEventScriptID`）。

**11. `DBE_CHANNEL_CHANGE_GAME_SELECT_UNIT_ACK`**（L1865，`S_SERVER_SELECT`）：失敗（`ERR_SELECT_UNIT_07` = 選了不屬於帳號的角色 → 另外記 ED/道具 abuser）→ ACK + 斷線；暱稱 `__DELETED__` → `ACK{ERR_SELECT_UNIT_06}`（**沒有斷線**）；最後位置是 boss field → 換成等級可進入的村莊。→ AccountDB `DBE_CHANNEL_CHANGE_ACCOUNT_SELECT_UNIT_REQ`（`P_MQuests_GET`、`P_MQuests_Complete_GET`、`P_MQuests_Repeat_GET`、`mup_insert_MessengerSN`）。

**12. `DBE_CHANNEL_CHANGE_ACCOUNT_SELECT_UNIT_ACK`**（L1929）：新角色交易封鎖判斷；`OnAccountSelectUnitAck(…, true)`（§7.1；**它會 `I_TO_FIELD_MAP`**）；`SetAccountInfo`；還原 `KChannelChangeInfo`（活動計時、稱號、PC 房道具、`m_nUnitSlot`、騎寵 → 排入 `EGS_SUMMON_RIDING_PET_REQ{bNeedAck = false}`）；`SendUpdateChangeEquippedItem` → **`EGS_CONNECT_CHANNEL_CHANGE_ACK{NET_OK, ConnectAck, VerifyAccountAck（含新 OTP）, ChangeUserInfo}`** → `OnSelectUnitSuccess(…, true)`（§7.1）。

**13. Client `Handler_EGS_CONNECT_CHANNEL_CHANGE_ACK`**（L5614）：成功 → 存新 OTP、設定目前頻道 ID 與該頻道的 UDP port、`XPT_PORT_CHECK_REQ`（§5.4）、`ConnectTR()`、`Handler_EGS_JOIN_FIELD_CHANNEL_CHANGE_REQ`。失敗 → 斷 GS、回 `XS_SERVER_SELECT`；`ERR_UNKNOWN`（OTP 錯）→ **結束程式**。

**14. `EGS_JOIN_FIELD_CHANNEL_CHANGE_REQ{int m_iMapID = 目前村莊, VECTOR3 m_vPos = 目前位置 + (0, 10, 0)}`**（等 60 s）→ 目標 GS（L2048，`S_FIELD_MAP`）：MapID 不等於 `GetMapID()`、已有 FieldUID、`VerifyMapID` 或 `GetFieldUID` 失敗 → `ERR_FIELD_00`；`CheckEnterTheVillage` 失敗 → `GetLastError()`。成功 → 有隊伍時送 `EPM_REQUEST_UPDATE_PARTY_MEMBER_LIST_NOT`、`ERM_JOIN_FIELD_CHANNEL_CHANGE_REQ{FieldUID, FieldUserInfo(vPos), FieldOption, 好友 UID}` → field；`ERM_JOIN_FIELD_CHANNEL_CHANGE_ACK` → `SendUpdatePartyUnitInfo` → `EGS_JOIN_FIELD_CHANNEL_CHANGE_ACK{iOK}`。Client 成功時只更新小地圖的頻道顯示。

**原版的缺陷（重寫時修正，不影響 client 相容）：**

* `KEGS_CONNECT_CHANNEL_CHANGE_ACK` 沒有 ctor：第 12 步 `OnAccountSelectUnitAck` 失敗時 `m_iOK` 是未初始化的值，而且仍然會呼叫 `OnSelectUnitSuccess`。→ 重寫時回明確的錯誤碼並斷線。
* 第 9 步 Login 失敗時不回 ACK。→ 重寫時回 `ELG_CHANNEL_CHANGE_REGISTER_USER_ACK{iOK}`，讓 GS 送 ACK + 斷線。
* 第 6 步 `MachineIDDuplicateCheck` 失敗時 `Kick` 後沒有 return（HK 關閉，不會走到）。

**TS 重寫的實作要點：**

* 如果所有頻道放在同一個 process，Center 轉送可以簡化成直接呼叫目標頻道的 `ChannelManager`；但預約（15 s 過期、5% 容量保留）和「先離開 → 再連線」的時序要保留，因為 client 會真的斷線再連到另一個 IP:port（`m_vecChannelInfo` 的 `m_wstrIP`/`m_usMasterPort`）。所以**每個頻道都需要自己的 TCP port**（以及 UDP port，`m_usNCUDPPort`）。
* TR（TCP relay，`GameServer/TRServer.*`、`ETR_*`）在換頻道和進入 field 時都會連線（`CX2TFieldGame::ConnectTR` → `ConnectedToTCPRelay(TRServerIp = 目前 GS 的 IP, UnitUID)`）。**port 在兩端都寫死 9301**（`KTRServer::Init` L131、X2ServerProtocol.cpp L90 的預設參數）。所以同一台機器上的多個 GS process 會搶同一個 port；TS 版若所有頻道在同一個 process，共用一個 9301 的 TR listener 即可（以 UnitUID 識別）；若要分 process，每個頻道就要用不同的 IP（例如 127.0.0.x）。格式見 99 A11。

## 12. 建角、刪角、暱稱、今日建角數、二次密碼（A1-c）

以下行號以 `/tmp/hksrc`（HK 展開樹）為準。GS 行號：`GSUserGameCommon.cpp`（簡稱 UGC）、`GSGameDBThread.cpp`（GDB）、`GSAccountDBThread.cpp`（ADB）、`GSUserSecurity.cpp`（USec）。

### 12.0 共通：伺服器群組路由

HK 只有一個伺服器群組：`config_gs_HK_SERVICE.lua` `SetServerGroupNum(1)`（SINGLE），`KBaseServer::m_iServerGroupID` 預設 0（`SGI_SOLES`；啟動參數 `argv[2]` 或 Center 下發的 `KServerInfo` 可以覆寫，HK 沒有用到）。Client 送出的 `m_iServerGroup` 也是 `SGI_SOLES = 0`。

建角／暱稱檢查／刪角／改名的 GS handler 都有同一段 `switch( GetServerGroupID() )`：

| GS 群組 | 封包的 `m_iServerGroup` | 送往 |
|---|---|---|
| SOLES | SOLES | GameDB |
| SOLES | GAIA | GameDB2nd（建角、刪角還要求 `DOUBLE_SERVER_GROUP`；改名沒有檢查） |
| GAIA | GAIA／SOLES | GameDB／GameDB2nd |
| 其他 | — | 只有 `AF_INTERNAL` 才送 GameDB（HK 是 `AF_GLOBAL_SERVICE`） |

**沒有對到任何分支時完全不回 ACK**（client 卡在等待畫面直到逾時），這是原版的缺陷。TS 版只有一個 GameDB：`m_iServerGroup != 0` 一律回該功能的錯誤 ACK（建議：建角 `ERR_CREATE_UNIT_03`、檢查暱稱 `ERR_RESTORE_NICK_NAME_04`、刪角 `ERR_DELETE_UNIT_05`、改名 `ERR_RESTORE_NICK_NAME_04`）。**已決定（99 U1）：修正。**

### 12.1 暱稱規則（建角、檢查、改名共用）

GS 依序檢查：

1. **長度**：`WideCharToMultiByte(CP_ACP, …)` 後的 byte 數必須是 1..12（舊版 `EGS_CHANGE_NICK_NAME_REQ` 另外要求 ≥ 2）。CP_ACP 是 GS 主機的系統碼頁，HK 主機是 cp950（Big5），所以中文字算 2 bytes，**最多 6 個中文字或 12 個英數**。Client `CX2Main::IsInvalidNickName`（X2Main.cpp L9251）也用 client 主機的 CP_ACP 做同樣的 1..12 檢查。→ TS 版用設定值 `nickname.codepage`（預設 `cp950`）計算長度。
2. **字元過濾**（非 GM，`GetAuthLevel() < UAL_GM`）：`CXSLStringFilter::CheckIsValidString(FT_NICKNAME)`（XSLStringFilter.cpp L55）。先轉大寫；`AF_GLOBAL_SERVICE` 下每個字元只允許 `U+4E00..U+9FA5`（CJK）、`A..Z`、`0..9`，韓文 `U+AC00..U+D7AF` 一律拒絕；再比對 `m_BanNickNameList`（完全相同）、`m_BanNickNameWordList`、`m_BanWordList`（包含），以及空白、`"`、`/`、`\` 等。名單來自 **`StringFilter.lua`**（`GSSimLayer.cpp` L733 `RegScriptName`）。這個檔只在 client 的 `data036.kom` 裡（1,163 行，`AddNickNameFilter`／`AddNickNameWordFilter`／`AddWordFilter`／`AddPostWordFilter`），是 server 依賴 client 腳本的又一個例子（99 B8）。
3. **SQL 危險字元**：`KODBC::IsInvalidMarkIn`（`Odbc.cpp` L1168；repo L1171）：`' " ; -- 空白 全形空白 \t , ` ^ & * + = | { } : ? < > ♪`。
4. **PvP NPC 名稱**：`SiKPvpMatchManager()->IsExistPvpNpcName` → `ERR_CREATE_UNIT_01`（與「名稱已存在」相同）。

錯誤碼依功能而不同，見各小節。

### 12.2 建角

**Client**（X2StateCreateUnit.cpp）：

* 進入 `XS_CREATE_UNIT` 時先送 `EGS_GET_CREATE_UNIT_TODAY_COUNT_REQ`（L140，§12.4）。
* 選職業 `m_SelectUnitType`（`CX2Unit::UNIT_TYPE` 1..9：ELSWORD、ARME、LIRE、RAVEN、EVE、CHUNG、ARA、ELESIS、ADD）。數值剛好等於初始 `UNIT_CLASS` 1..9（`UC_ELSWORD_SWORDMAN` … `UC_ADD_NASOD_RULER`）；GS 的 `IsInitNormalJob`（XSLUnit.cpp L590）只接受 1..9。
* L7-21 的轉職道具 ID 只用在預覽（`EquipPromotionItem` L908），不會送給 server。
* 先檢查暱稱：`EGS_ENTRY_POINT_CHECK_NICK_NAME_REQ{m_iServerGroup, m_wstrNickName}`（L840-870，§12.3）；成功後跳確認視窗（伺服器名 + 暱稱），按確定才送建角。
* `CreateErrorCheck`（L1916）：`UC_NONE` → STR_ID_559；`IsInvalidNickName`。
* 送 **`EGS_CREATE_NEW_UNIT_REQ{std::wstring m_wstrNickName, int m_iClass, int m_iServerGroup}`**（L1793-1812），等 `EGS_CREATE_UNIT_ACK`。
* ACK（~L1813）：`_01`／`_04`／`_06`（顯示 `m_wstrEnableDate`）／`_08` → 暱稱欄的提示；其他錯誤 → `IsValidPacket` 的一般錯誤視窗。成功 → `new CX2Unit(m_kUnitInfo)`、`SetServerGroupID`、`AddUnit`、`SetIsPlayingTutorial(true)` → 切到 `XS_SERVER_SELECT`；`CX2StateServerSelect` 建構時看到 `GetIsPlayingTutorial()` 會選最後一個角色並直接 `EnterTutorial()`（L271-284）。
* Client 自己限制每天每個伺服器 4 隻（`TODAY_CREATE_UNIT_MAX_NUMBER_SERVER = 4`，L24）。

**GS `EGS_CREATE_NEW_UNIT_REQ`**（UGC L6466）：`VERIFY_STATE_REPEAT_FILTER(S_SERVER_SELECT)`（重複送出會被過濾，ACK = `EGS_CREATE_UNIT_ACK`）。

| 檢查 | 錯誤 |
|---|---|
| `GetUnitTemplet(iClass) == NULL` | `ERR_CREATE_UNIT_03` |
| `!IsInitNormalJob(iClass)` | `ERR_CREATE_UNIT_11` |
| 長度（§12.1-1） | `ERR_CREATE_UNIT_04` |
| 過濾（§12.1-2） | `ERR_CREATE_UNIT_08` |
| PvP NPC 名稱 | `ERR_CREATE_UNIT_01` |
| `IsInvalidMarkIn` | `ERR_ODBC_00` |

→ §12.0 路由 → `DBE_GAME_CREATE_UNIT_REQ{UserUID, 暱稱, iClass}`。

**GameDB `DBE_GAME_CREATE_UNIT_REQ`**（GDB L5292）：

1. `gup_create_unit(@UserUID, N'暱稱', @UnitClass)` → `iOK, UnitUID, EnableDate`。對應：-1 → `_00`（帳號已刪除）、-2 → `_01`（名稱已存在）、-3 → `_05`（角色欄位已滿）、-10 → `_02`（交易錯誤）、-222 → `_06`（刪除後 14 天內不能再用，`m_wstrEnableDate` = 可用日期）、-23 → `_09`（**一天只能建 4 隻**，NetError 說明「캐릭터는 하루에 네번만 생성할 수 있습니다」）。
2. `gup_get_unit_info_by_unituid(UnitUID)` → 16 欄：UnitUID、UnitClass、EXP、Level、ED、BaseHP、AtkPhysic、AtkMagic、DefPhysic、DefMagic、SPoint、NickName、MapIDDummy、Spirit、bIsSpiritUpdated、RecommendUnitUID。沒有資料列 → `_03`。
3. `P_GUnitPVP_Season2_GET(UnitUID)` → 12 欄：OfficialMatchCnt、Rating、MaxRating、RPoint、APoint、IsWinBeforeMatch、Rank、Win、Lose、KFactor、IsRedistributionUser、PastSeasonWin。沒有資料列 → `_03`。
4. `gup_create_unit_set_promotion(UnitUID)`：`iOK != 0` → `_03`。
5. → `DBE_GAME_CREATE_UNIT_ACK`（`KEGS_CREATE_UNIT_ACK`）。

**`gup_create_unit` 的語意**（DB 專案內的版本較舊：沒有 -10／-23，只替職業 1..4 放預設技能；HK 實際版本的原始碼不在 repo，只有 ref_db_sp.md 的簽章）：

* `GUser.Deleted` → -1；存活角色數 ≥ `GUser.USSize` → -3；`GUnitNickName` 已有同名 → -2；`GDeletedNickNameHistory` 14 天內有同名 → -222（`EnableDate = RegDate + 14 天`）；（HK 版）今日已建 4 隻 → -23。
* 交易內插入：`GUnit`（Exp 0、Level 1、SPoint 1、LastPosition 20000 = `VMI_RUBEN`）、`GUnitNickName`、`GDenyOption`（Q1..4 = 1）、`GQuests`（quest 13、sub0 = 1）、預設技能 + `GSkillSlot`、`GSpirit = GResurrectionStoneCnt.StartSpirit`。
* 回傳 `SELECT iOK, UnitUID, ISNULL(NickDate, '2000-01-01 00:00')`。
* `USSize` 預設值：DB 專案的 `gup_get_user_info` 首次建立 `GUser` 時寫 50，`gup_create_promotion_unit` 寫 6。Client 顯示上限來自 `m_mapServerGroupUnitSlot`（§6）。→ TS 設定值 `game.unitSlotsDefault`。
* **預設技能**：TS 版不要寫死，改用 `CXSLSkillTree::GetUnitClassDefaultSkill`（6 個 ID）。資料來源是 client 的 `SkillData.lua`（L323 起，`g_pSkillTree:AddDefaultSkill_LUA({UNIT_CLASS, id1..id6})`）：

| 初始職業 | 預設技能（其餘為 0） |
|---|---|
| 1 SWORDMAN | 1001、1205 |
| 2 VIOLET_MAGE | 2001、2200 |
| 3 ELVEN_RANGER | 3001、3202 |
| 4 FIGHTER | 4000、4205 |
| 5 NASOD | 5001、5205 |
| 6 IRON_CANNON | 6000、6203 |
| 7 MARTIAL_ARTIST | 7001、7204 |
| 8 ELESIS_KNIGHT | 8001、8200 |
| 9 ADD_NASOD_RULER | **HK 的 `SkillData.lua` 沒有這一筆**（HK 2014-03 應該還沒開放愛德；`GetUnitClassDefaultSkill` 會回 false）→ TS 版建角時沒有預設技能就不插入 |

**GS `DBE_GAME_CREATE_UNIT_ACK`**（UGC L298，`S_SERVER_SELECT`）：失敗 → `EGS_CREATE_UNIT_ACK`。成功 → `GetPvpRankForClient`；AccountDB `DBE_ACCOUNT_CREATE_UNIT_REQ`（ADB L365：`mup_insert_MessengerSN(UserUID, ServerGroupID, UnitUID)`，失敗 → `ERR_CREATE_UNIT_07`；`VF_INTERNAL` 時直接 OK）；帳號尚未設定推薦人時再送 `DBE_RECOMMEND_USER_NOT`（`mup_update_isrecommend`，不回 ACK）。

**GS `DBE_ACCOUNT_CREATE_UNIT_ACK`**（UGC ~L313）：失敗 → ACK。`GetUnitTemplet == NULL` → `ACK{_03}`，但**沒有 return**，後面又送一次 ACK（原版缺陷，建議 TS 版加 return；列在 99 A12）。Level = `ExpTable::CheckLevelUp(1, EXP)`；設定 `m_iNowBaseLevelEXP`／`m_iNextBaseLevelEXP`；加入 `m_setMyUnitUIDList`；`kStat += StatTable::GetUnitStat(class, level)` → **`EGS_CREATE_UNIT_ACK{NET_OK, m_kUnitInfo, m_vecSkillSlot（永遠是空的）, m_wstrEnableDate}`**；LogDB `DBE_CHARACTER_LEVELUP_NOT`（`P_LCharLvUp_SET`）、`ELOG_USER_CHARACTER_LOG_NOT`（`LT_CREATE_CHARACTER`，`P_LCharacterLog_INS`）。

舊版 `EGS_CREATE_UNIT_REQ`（UGC L199）HK client 已不再送出，不需實作。

### 12.3 暱稱檢查（建角前）

**`EGS_ENTRY_POINT_CHECK_NICK_NAME_REQ{int m_iServerGroup, wstring m_wstrNickName}`**（UGC L6655）。Client 等待時顯示 STR_ID_29402（欄位已滿時 STR_ID_29886）。

* 長度錯 → `ERR_RESTORE_NICK_NAME_06`；過濾或 `IsInvalidMarkIn` → `_05`。
* 路由（§12.0）：default 分支在 `AF_INTERNAL` 時**什麼都不做**（不回 ACK），否則回 `ERR_HERO_PVP_USER_LIST_01`。
* GameDB（GDB L14683）：`gup_check_nickname(N'暱稱')`；-1 → `_02`（已存在）、-2 → `_03`（暫時不能使用）、其他非 0 原值回傳。
* ACK = **`EGS_ENTRY_POINT_CHECK_NICK_NAME_ACK`**（`KEGS_CHECK_NICK_NAME_ACK{int m_iOK, UidType m_iUnitUID, wstring m_wstrNickName}`），GS L6738 直接轉送。

`EGS_CHECK_NICK_NAME_REQ`（GSUserRelationship L735）是遊戲中查詢他人用的，與建角無關。

### 12.4 今日建角數

**`EGS_GET_CREATE_UNIT_TODAY_COUNT_REQ`**（無 payload，UGC L6748）→ GameDB `DBE_GET_CREATE_UNIT_TODAY_COUNT_REQ{m_iUserUID}`（GDB L14713）：`P_GUnit_CreateCNT_GET(@UserUID)` → `int`（沒有資料列 = 0）→ `m_mapCreateCharCountToday[GS 的 ServerGroupID] = 次數` → `EGS_GET_CREATE_UNIT_TODAY_COUNT_1ST_ACK`（內部事件，L6756）。SINGLE → 直接送 client；DOUBLE → 再問 GameDB2nd，合併後送出（L6771）。

**`KEGS_GET_CREATE_UNIT_TODAY_COUNT_ACK{UidType m_iUserUID, map<int,int> m_mapCreateCharCountToday}`**。Client（X2StateCreateUnit L3052）只認 key 0（SOLES）與 1（GAIA），值 ≥ 4 時把該伺服器按鈕設為不能按。

TS 版：「今日」的計算方式和 `gup_create_unit` 的 -23 一致（同一個計數 `P_GUnit_CreateCNT_GET`：`GUnit.reg_date` ≥ UTC+8 當天 00:00，已刪除的角色也算）。

### 12.5 刪角

**Client**（X2StateServerSelect L1061-1084）：選角畫面按刪除 → 確認視窗（`DLG_UI_Character_Selection_Delete_Unit_New.lua`）→ **`EGS_ENTRY_POINT_DELETE_UNIT_REQ{UidType m_iUnitUID, UidType m_iUserUID（client 不填）, int m_iServerGroup}`**（L3171），等 `EGS_DELETE_UNIT_ACK`。成功：剩 0 隻 → STR_ID_701 + 切到 `XS_CREATE_UNIT`；否則重新送 `EGS_CHARACTER_LIST_REQ`。

**GS**（UGC L6576）：`VERIFY_STATE_REPEAT_FILTER(S_LOGINED | S_SERVER_SELECT)`。

* `IsUseSecurity() && !GetSuccessSecondSecurity()` → `ERR_VERIFY_21`（HK 實際不會發生，§12.7）。
* `m_kUserRelationshipManager.GetRelationshipType() != RT_SOLO`（情侶／結婚）→ `ERR_DELETE_UNIT_06`。
* 路由（§12.0）→ GameDB `DBE_GAME_DELETE_UNIT_REQ{m_iUnitUID, m_iUserUID = GetUID()}`；**不管有沒有送出**都會呼叫 `m_kUserTutorialInfo.OnDeleteUnitReq`。

**GameDB**（GDB L5519，預設 `iOK = ERR_ODBC_01`）：

1. `gup_get_unit_info_by_unituid` → 取 UnitClass、Level、NickName 放進 ACK；沒有資料列 → `ERR_SELECT_UNIT_00`。
2. `gup_get_my_guild_info(UnitUID)` → `GuildUID, GuildName`。有公會時：`Query_GetGuildMemberGrade` 失敗 → `ERR_GUILD_19`；會長 → `ERR_GUILD_35`（會長不能刪角）；否則 `gup_delete_guild_member(UnitUID, GuildUID)`：-1 → `ERR_GUILD_19`、-2 → `ERR_GUILD_26`、其他 → `ERR_UNKNOWN`。
3. `gup_delete_unit(UserUID, UnitUID)`：-1 → `ERR_DELETE_UNIT_00`（找不到）、-2 → `_06`（情侶狀態）、其他非 0 → `_05`。DB 專案的舊版只有 UnitUID 一個參數，語意：`GUnit.DelDate = now + 1 分`（軟刪除，`Deleted` 是計算欄位）、`GTutor` 一併刪除、`GUnitNickName.NickName = NULL`、名稱寫入 `GDeletedNickNameHistory`（建角 -222 的 14 天限制來源）、角色的 `GItem` 全部 `DelDate`。
4. → `DBE_GAME_DELETE_UNIT_ACK`（`KEGS_DELETE_UNIT_ACK{m_iOK, m_iUnitUID, m_uiKNMSerialNum, m_iGuildUID, m_wstrNickName, m_ucLevel, m_cUnitClass}`）。

**GS `DBE_GAME_DELETE_UNIT_ACK`**（UGC L448，`S_SERVER_SELECT`）：失敗 → ACK；成功 → AccountDB `DBE_ACCOUNT_DELETE_UNIT_REQ`（ADB L694：`GetMessengerSN` = `mup_get_MessengerSN(ServerGroupID, UnitUID)` → `m_uiKNMSerialNum`；`VF_INTERNAL` 時直接 OK）。

**GS `DBE_ACCOUNT_DELETE_UNIT_ACK`**：OK 且 `AuthLevel` 是 `NORMAL`／`BLOCKED_1` → LogDB `DBE_DELETE_UNIT_STAT_NOT`（`P_UnitStatistics_Delete_SET`）。OK 時：從 `m_setMyUnitUIDList` 移除、`ELOG_USER_CHARACTER_LOG_NOT{LT_DELETE_CHARACTER, …}`、`OnDeleteUnitAck`；`GuildUID > 0` → Login `ELG_UPDATE_KICK_GUILD_MEMBER_NOT`；在排行榜上 → `ELG_FIND_DELETE_CHAR_IN_RANKING_NOT`（注意它用 `GetCharUID()`，選角畫面時是 0，原版的小缺陷）；`GuildUID <= 0` → `ELG_DELETE_APPLY_JOIN_GUILD_REQ{bDeleteChar = true}`（清除公會加入申請）。最後送 **`EGS_DELETE_UNIT_ACK`**（AccountDB 失敗時也送）。

### 12.6 暱稱修改（`__DELETED__` 角色的改名）

伺服器合併等情況下暱稱會被設成 `__DELETED__`。Client 在角色清單中把它顯示成 STR_ID_29404（「變更暱稱」）並顯示改名標記（L2015、L6605）；選這種角色時 client 不送選角，改開改名視窗（L2273 `OpenRenameMsgBox`；IME 輸入 → `IsInvalidNickName` → 送 check → 確認視窗 → 送正式修改，L1119-1155）。Server 端也會擋：選角回 `ERR_SELECT_UNIT_06`（§7.1，換頻道見 §11.5 第 11 步）。改名封包：

**`EGS_ENTRY_POINT_CHANGE_NICK_NAME_REQ{int m_iServerGroup, UidType m_iUnitUID, wstring m_wstrNickName, bool m_bCheckOnly}`**（client L7210；先送 `bCheckOnly = true`（L1137），確認後再送 `false`（L1155）），等 `EGS_CHANGE_NICK_NAME_ACK`。

**GS**（UGC L6776，`S_SERVER_SELECT`；ACK = `EGS_CHANGE_NICK_NAME_ACK`）：長度 → `ERR_RESTORE_NICK_NAME_06`；過濾、`IsInvalidMarkIn` → `_05`；PvP NPC 名稱 → `ERR_CREATE_UNIT_01`；路由（§12.0；default 分支不回 ACK）→ GameDB `DBE_CHANGE_NICK_NAME_REQ`。

**GameDB**（GDB L7052）：

* `bCheckOnly`：`gup_check_nickname(N'名稱')`；沒有資料列 → `_04`；-1 → `_02`、-2 → `_03`、其他 → `_04`。
* 否則：`gup_restore_nickname(UnitUID, N'名稱')`；沒有資料列 → `_04`；-1 → `_00`（角色不存在）、-2 → `_01`（不是 `__DELETED__`）、-3 → `_02`（已存在）、-4 → `_03`（刪除名單中）、-5 → `_04`（交易失敗）、其他 → `_04`。（語意參考 DB 專案的 `gup_restore_nick_name`，那一版多一個 UserUID 參數。）
* → `DBE_CHANGE_NICK_NAME_ACK`（`KEGS_CHANGE_NICK_NAME_ACK{m_iOK, m_iUnitUID, m_wstrNickName, m_bCheckOnly}`）。

**GS `DBE_CHANGE_NICK_NAME_ACK`**（UGC L2407）：OK → LogDB `ELOG_CHANGE_NICK_NAME_NOT`（`P_StatsNickNameRestore_INS`）→ 轉送 client。Client（L3284）：`bCheckOnly` 時 `_00`..`_06` 只顯示訊息；成功後再送正式修改，最後更新角色清單上的名稱。

舊版 `EGS_CHANGE_NICK_NAME_REQ`（UGC L2352）HK client 不送。TS 版若一開始不支援伺服器合併，就不會出現 `__DELETED__` 角色；但 handler 仍應實作（成本低，且 GM 工具可能用到）。

### 12.7 二次密碼（安全鍵盤）

**HK 實際上是關閉的**：repo 原檔 `ServerDefine_TWHK.h` L743 與 client defines 都有 `SERV_DISABLE_SECOND_SECURITY`。

* Client：選角畫面「建立安全鍵盤」按鈕強制隱藏（X2StateServerSelect L10450）；選單／選項的入口也被 `#if defined(SERV_SECOND_SECURITY) && !defined(SERV_DISABLE_SECOND_SECURITY)` 拿掉。
* GS `EGS_CREATE_SECOND_SECURITY_REQ`（USec L581）：直接回 `EGS_CREATE_SECOND_SECURITY_ACK{NET_OK}` **而不寫 DB**（log 註解：「已經關閉二次密碼，大概是改過的 client 送進來的」）。
* 所以只有在 DB 中原本就有二次密碼的帳號才會走到驗證流程。TS 版的新帳號永遠沒有 → `EGS_SECOND_SECURITY_INFO_NOT{NET_OK, m_bUseSecondPW = false}`，client 設 `m_bEnableUnitSelectBySecondSecurity = true`，可以直接選角。

為了完整，仍記錄原版流程（TS 版可以只實作 INFO_NOT 與 CREATE 的 no-op，其餘回 `ERR_SECOND_SECURITY_NO_USE`）：

| 封包 | GS 處理 | AccountDB SP |
|---|---|---|
| （角色清單時）`DBE_GET_SECOND_SECURITY_INFO_REQ` | §6；`bUseSecondPW` → `I_TO_CHECK_SECOND_PW`；失敗次數 ≥ 10 → `INFO_NOT{ERR_SECOND_SECURITY_AUTH_FAILED_LIMIT}`，client 顯示 STR_ID_12352 後結束 | `mup_get_second_pw_Info` → `bUse, PW, FailedCount, LastAuthDate`；以及回鍋使用者的 `mup_get_Comebackuser_info` 等 |
| `EGS_AUTH_SECOND_SECURITY_REQ{UserUID, wstring PW}` | `S_CHECK_SECOND_PW`／`S_SERVER_SELECT`；PW → `KServerSNMaker::GetCRCFromString` 後比對；`FailedCount < 10` 且相同 → SUCCESS，否則 FAILED | `mup_update_second_pw_authsuccess`／`mup_update_second_pw_authfailed`（回傳新的失敗次數） |
| `DBE_SEUCCESS_SECOND_SECURITY_ACK` | `I_TO_SERVER_SELECT`、`ACK{OK, 0}`；距上次成功跨過 06:00 → 加 `ERI_SECOND_SECURITY` 獎勵 | — |
| `DBE_FAILED_SECOND_SECURITY_ACK(int n)` | `ACK{n < 10 ? AUTH_FAILED : AUTH_FAILED_LIMIT, n}` | — |
| `EGS_CREATE_SECOND_SECURITY_REQ{PW}` | HK：直接 OK（見上） | （`mup_create_second_pw`） |
| `EGS_DELETE_SECOND_SECURITY_REQ{PW}` | 只比對，不刪除：空 → `DEFECT_PW`；不同 → `DIFFER_PW` | — |
| `EGS_DELETE_SECOND_SECURITY_VERIFY_REQ{PW, bDelete}` | 比對後 `bDelete` → 刪除；否則 `DELETE_FAILE`。**比對失敗時送錯成 `EGS_DELETE_SECOND_SECURITY_ACK`**（原版缺陷） | `mup_delete_second_pw` |
| `EGS_CHANGE_SECOND_SECURITY_PW_REQ{Old, New}` | 新 PW 格式（4..6 位數字、不可重複／連續 → `DEFECT_PW_1`／`_2`）；舊 PW 不同 → `DIFFER_PW`；新舊相同 → `DEFECT_PW_3` | `mup_update_second_pw` |
| `EGS_COMPARE_SECOND_SECURITY_PW_REQ(wstring)` | 未使用 → `NO_USE`；不同 → `DIFFER_PW` | — |
| `EGS_CHECK_SECOND_SECURITY_PW_CHRACTER_LIST_REQ(wstring)` | 同上；成功 → `I_TO_SERVER_SELECT` | — |

刪角的 `ERR_VERIFY_21` 檢查（§12.5）只在 `IsUseSecurity()` 時生效，HK 新帳號不會觸發。

### 12.8 TS 重寫的實作要點

* 四個功能的「沒有 ACK」路徑（§12.0，以及暱稱檢查／改名 default 分支）會讓 client 卡住；**已決定（99 U1）：TS 版改成明確的錯誤 ACK**。
* `DBE_ACCOUNT_CREATE_UNIT_ACK` 的 templet NULL 雙重 ACK：同上。
* 建角的 DB 交易（`gup_create_unit` + 讀回 + PvP 初值 + promotion）在 SQLite 中合併成一個交易；`mup_insert_MessengerSN`、`mup_get_MessengerSN` 是 Nexon messenger 用的，TS 版可以省略（`m_uiKNMSerialNum` 填 0），對 client 沒有影響。
* 預設技能、StringFilter 名單都從 client KOM 讀取（`SkillData.lua`、`StringFilter.lua`），與 99 B8 的「先載入 client 腳本」一致。
* 今日建角數上限 4：server（-23）和 client 都檢查；TS 版放在設定值 `gameplay.createUnitPerDay = 4`（client 的 4 寫死，所以 server 設更大也沒用）。

### 12.9 TS 實作（milestone 1b，`server/src/game/gameserver.ts`）

與上文原版行為不同或原文沒有寫到的地方（決策編號見 99「Milestone 1b 實作決策」）：

* **路由（§12.0）**：`groupRoutable(g)` = 封包的 `m_iServerGroup` 等於設定 `server.serverGroupID`，而且該值是 0 或 1。不成立時：建角 `ERR_CREATE_UNIT_03`、刪角 `ERR_DELETE_UNIT_05`、改名 `ERR_RESTORE_NICK_NAME_04`；暱稱檢查在 GS 群組是 0／1 時回 `ERR_RESTORE_NICK_NAME_04`（原版沒有 ACK 的情況，U1），GS 群組不是 0／1 時照原版 default 分支回 `ERR_HERO_PVP_USER_LIST_01`。
* **暱稱過濾**：GM（`AuthLevel ≥ UAL_GM`）略過 §12.1-2 的字元過濾，`IsInvalidMarkIn` 與 PvP NPC 名稱仍然檢查。名稱比對（已存在、14 天保留）不分大小寫（`COLLATE NOCASE`，SQL Server 預設 CI 定序，只影響 ASCII）。
* **建角**：檢查順序與錯誤碼同 §12.2 的表，`gup_create_unit` 的 6 種回傳值對應同 §12.2；**每一個失敗 ACK 都帶 `m_wstrEnableDate`**（SP 失敗時是 SP 回傳的 `ISNULL(NickDate, '2000-01-01 00:00')`：-222 = 可用日期，其他 = `2000-01-01 00:00:00`；GS 端檢查失敗時是空字串），`m_kUnitInfo` 是預設值（`m_iPcBangType = -1`、`m_iNewYearMissionStepID = -1`）。成功時讀回角色 + PvP 列，`m_ucLevel = CheckLevelUp(1, EXP)`、能力值 += `StatTable`、`m_cRank = GetPvpRankForClient`（正式賽 < 10 → `PVPRANK_RANK_ARRANGE`）。templet NULL 的雙重 ACK（§12.2 最後）：templet 在 DB 交易之前就檢查過（`_03`），之後不會再遇到，所以只有一次 ACK（U1／A12-2）。`gup_create_unit` 未知的回傳值 → `ERR_CREATE_UNIT_02`（13 §9-4）；DB 例外 → `ERR_ODBC_01`（13 §9-13）。
* **刪角**：`ERR_VERIFY_21` 分支拿掉（二次密碼關閉，U6；使用中時狀態是 `CHECK_SECOND_PW`，已被狀態過濾擋下）；情侶 `_06` 不會發生（沒有關係系統）；公會步驟略過。**別人的角色** → `ERR_DELETE_UNIT_00`，ACK 不帶該角色的暱稱／等級／職業（原版會把查到的資料放進 ACK）；不存在 → `ERR_SELECT_UNIT_00`。
* **改名**：正式修改（`m_bCheckOnly = false`）只接受自己帳號的角色，否則視同 `gup_restore_nickname` -1 → `ERR_RESTORE_NICK_NAME_00`（原版沒有擁有者檢查，任何人可以替別人的 `__DELETED__` 角色改名）。失敗 ACK 只回 UnitUID／`m_bCheckOnly`，成功才帶名稱。
* **角色清單（§6）**：任一角色的 templet 找不到 → `EGS_CHARACTER_LIST_ACK` 與 `EGS_MY_UNIT_AND_INVENTORY_INFO_LIST_ACK` 都回 `ERR_CREATE_UNIT_03`（原版 `goto end_proc` 的結果），不送 `EGS_SECOND_SECURITY_INFO_NOT`。清單的 `m_kLastPos` 依 §13.3-6 的規則修正（dungeon 通關紀錄以空集合計算，所以 boss field 會換成可進入的村莊），裝備欄來自 `P_GItem_Equipped_Item_SEL`。
* 測試：`server/test/unit.e2e.test.ts`（建角欄位、驗證順序、今日上限、狀態錯誤、暱稱檢查、14 天規則、擁有者檢查、改名、templet 缺失）。

## 13. 選角封包組成、伺服器端重算、進入村莊與 TCP relay（A1-d）

來源（HK 樹）：GameServer `GSUserGameCommon.cpp` L541（REQ）、L592（GameDB ACK）、L669（AccountDB ACK）；`GSGameDBThread.cpp` `Query_SelectUnit` L421–2045、`Query_GetInventory` L2050；`GSAccountDBThread.cpp` L410；`GSUserFunction.cpp` `OnAccountSelectUnitAck` L2867–3574、`OnSelectUnitSuccess` L3579、`SendSelectUnitACK` L10866；`GSUserField.cpp`、`Field.cpp`、`FieldUserManager.cpp`、`FieldUser.h`、`SectorID.cpp`、`TR*.cpp`；client `X2Main.cpp` L3314、`X2StateField.cpp`、`X2TFieldGame.cpp` L257／L2629、`X2ServerProtocol/TRUser.*`。

### 13.0 時序總覽

```
Client                     GS (KGSUser)                 GameDB / AccountDB        Field (GS 內)        TR (GS 內, :9301)
EGS_SELECT_UNIT_REQ ───►  DBE_GAME_SELECT_UNIT_REQ ──► Query_SelectUnit (§13.2)
                          ◄── DBE_GAME_SELECT_UNIT_ACK
                          （錯誤 → 只送 EGS_SELECT_UNIT_ACK）
                          DBE_ACCOUNT_SELECT_UNIT_REQ ► MessengerSN + 帳號任務
                          ◄── DBE_ACCOUNT_SELECT_UNIT_ACK
                          OnAccountSelectUnitAck（§13.3，含 6→7 轉移）
◄── WORLD/GLOBAL_MISSION_UPDATE_NOT
◄── EGS_SELECT_UNIT_1..5_NOT, EGS_SELECT_UNIT_ACK
◄── OnSelectUnitSuccess 的後續 NOT
EGS_GET_MY_INVENTORY_REQ ► … （§7.2）
EGS_STATE_CHANGE_FIELD_REQ ► … （§7.3）
（client 換到 XS_VILLAGE_MAP）
TCP connect :9301 ─────────────────────────────────────────────────────────────────────────────────►
ETR_REG_UID(UnitUID) ──────────────────────────────────────────────────────────────────────────────►  註冊
EGS_OPTION_UPDATE_REQ ──► 存 m_kFieldOption
EGS_FIELD_LOADING_COMPLETE_REQ ► ERM_JOIN_FIELD_REQ ───────────────────────────────► EnterField
                          ◄── ERM_JOIN_FIELD_ACK ◄──────────────────────────────── │ ETR_CHANGE_USER_LIST_IN_SECTOR_NOT ─► 
◄── EGS_FIELD_LOADING_COMPLETE_ACK                                                                     ◄── EGS_CHANGE_USER_LIST_IN_SECTOR_NOT（經 TR）
EGS_FIELD_UNIT_SYNC_DATA_NOT ► ERM_FIELD_UNIT_SYNC_DATA_NOT ─────────────────────► MoveUser ─► ETR_* ─►
                                                                                                       ◄── EGS_FIELD_UNIT_SYNC_DATA_BROAD_NOT（經 TR）
```

### 13.1 錯誤路徑與 ACK 形式

| 階段 | 條件 | 送給 client |
|---|---|---|
| GameDB ACK（L592） | `Query_SelectUnit` 失敗 | **只有** `EGS_SELECT_UNIT_ACK{m_iOK}`；`_07` 另外登記 abuser（`m_nWrongUnitUID`） |
| GameDB ACK | 暱稱 `__DELETED__` | `EGS_SELECT_UNIT_ACK{ERR_SELECT_UNIT_06}`（client 進入改名流程，§12.6） |
| GameDB ACK | 最後位置是 boss field | 改成 `GetPossibleEnterVillageMapID`，設 `m_bIgnoreLastTouch`，繼續 |
| AccountDB ACK（L669） | `VERIFY_STATE(S_SERVER_SELECT)` | 狀態錯 → 依 VERIFY 巨集 |
| AccountDB ACK | `m_iOK != OK` 或 `OnAccountSelectUnitAck` 失敗 | **仍然送 1..5_NOT + ACK**（`m_iOK` 是錯誤碼，內容是半成品）；不呼叫 `OnSelectUnitSuccess` |

`Query_SelectUnit` 的錯誤碼：`gup_select_unit_new` 無資料 → `_05`、回傳 -10 → `_07`、其他非 0 → `_00`；`gup_get_unit_info_by_unituid` 無資料 → `_00`；最後位置／PlayInfo／PvP／lastpoint／背包／henir reward 失敗 → `_05`；復活石失敗 → `_03`；`P_GDenyOption_SEL` 無資料 → `ERR_COMMUNITY_OPT_02`。`OnAccountSelectUnitAck`：templet NULL → `_01`；體驗帳號超過等級 → `ERR_GUEST_USER_02`（**此時已轉到 FIELD_MAP**，原版缺陷，列入 99 A12）。

### 13.2 `Query_SelectUnit`：SP 順序與欄位來源

SP 呼叫順序與空列／錯誤碼見 13 §5（57 個；`ref_db_sp` 的 52 個是用過時行號算的）。下表是 **封包欄位 ← 來源** 的對照，TS 版的 SQLite 查詢只要能產生同樣的值即可，不需要照 SP 切分。

**`KUnitInfo`（1_NOT `m_kUnitInfo`）**

| 欄位 | 來源 |
|---|---|
| `m_nUnitUID`、`m_cUnitClass`、`m_iEXP`、`m_ucLevel`（之後重算）、`m_iED`、`m_kStat`（BaseHP／AtkP／AtkM／DefP／DefM，之後加上 StatTable）、`m_wstrNickName`、`m_iSpirit` | `gup_get_unit_info_by_unituid`（`SPoint` 欄位讀出但不用；`RecommendUnitUID` → 4_NOT；`IsSpiritUpdated` → 5_NOT） |
| `m_UnitSkillData.m_nTheNumberOfSkillPagesAvailable`／`m_nActiveSkillPagesNumber` | `P_GSkill_Expand_SEL`（無資料時 1／1） |
| `m_kLastPos{m_iMapID, m_ucLastTouchLineIndex, m_usLastPosValue}` | `P_GUnitLastPosition_GET`（之後由 §13.3 第 6 步修正） |
| `m_iOfficialMatchCnt, m_iRating, m_iMaxRating, m_iRPoint, m_iAPoint, m_bIsWinBeforeMatch, m_cRank, m_iWin, m_iLose, m_fKFactor, m_bIsRedistributionUser, m_iPastSeasonWin` | `P_GUnitPVP_Season2_GET`（**依此順序 12 欄**）；`m_cRank` 之後經 `GetPvpRankForClient` 轉換 |
| `m_mapDungeonClear`／`m_mapTCClear`／`m_mapDungeonPlay` | `gup_get_dungeon_clear`／`gup_get_tc_clear`／`P_GEventDungeonData_GET` |
| `m_mapEquippedItem`（key = SlotID） | 背包中 `ST_E_EQUIP` 的物品 |
| `m_ucOldYearMissionRewardedLevel`、`m_iNewYearMissionStepID`、`m_ucCheckPower*`／`m_iCheckPowerTime`／`m_bCheckPowerShowPopUp` | 事件開關打開時的 `P_GEventEndYear_GET`、`P_GEventNewYear_GET`、`P_GEventElesisClassChange_GET`；關閉時預設值（等級、-1、false） |
| `m_iTitleID` | `gup_get_title_list` 中裝備中的稱號（多個時以 `gup_update_title_hang` 修正） |
| `m_iCSPoint`、`m_iMaxCSPoint`、`m_wstrCSPointEndDate` | `gup_get_cash_skill_point_info`（預設 0／0／`"2000-01-01 00:00:00"`） |
| `m_UnitSkillData.m_aEquippedSkill`／`SlotB`／`m_wstrSkillSlotBEndDate` | `P_GSkillSlot_New_SEL`（無資料 → 每頁 `P_GSkillSlot_New_INS`）、`P_GSkillSlot2_New_SEL` |
| `m_kUserGuildInfo{GuildUID, GuildName, MemberShipGrade, HonorPoint}` | `gup_get_my_guild_info`、`gup_get_guild_member_grade` |
| `m_trWarpVipEndData` | `P_GVIPTicket_SEL`（無 → 0） |
| `m_iExchangeCount` | `P_GEventTradeCount_GET`（無 → 0）；`m_iEventQuestClearCount` 永遠 0 |
| `m_uiKNMSerialNum` | AccountDB `GetMessengerSN`（0 → `mup_insert_MessengerSN` 後再讀；insert 失敗時仍回 OK）。TS：填 0 |
| `m_iOwnerUserUID`、`m_cAuthLevel`、`m_wstrIP`／`m_usPort`（P2P）、`m_bIsGameBang`／`m_iPcBangType`、`m_nNowBaseLevelEXP`／`m_nNextBaseLevelEXP`、`m_iSpiritMax`、`m_vecBuffInfo`、`m_iSPoint` | GS 在 §13.3 填入／重算 |

**其他 NOT 欄位**

| NOT | 欄位 | 來源 |
|---|---|---|
| 1 | `m_mapInventorySlotSize` | `gup_get_inventory_size`（category → slot 數；之後 GS 依規則更新） |
| 1 | `m_mapItem` | `Query_GetInventory`（見下）→ **GS 只保留 `ST_E_EQUIP`**，其餘物品走 §7.2 的 `EGS_SELECT_UNIT_INVENTORY_INFO_NOT` |
| 1 | `m_iNumResurrectionStone`、`m_iNumAutoPaymentResStone`、`m_wstrAutoPayResStoneLastDate` | `gup_get_resurrection_stone`、`…_autopay` |
| 1 | `m_iRealDataED` | `gup_get_unit_lastpoint` |
| 1 | `m_wstrUnitCreateDate`、`m_wstrUnitLastLoginDate` | `gup_select_unit_new` |
| 1 | `m_iNewUnitTradeBlockUnitClass`、`m_bIsNewUnitTradeBlock`、`m_iNewUnitTradeBlockDay` | GameSysVal（設定值） |
| 1 | `m_vecUserSkillPageData`（每頁 SP／CSP／技能） | `P_GSkill_New_SEL`（id, lv, cs, page）；SP/CSP 由 GS 重算 |
| 1 | `m_vecSkillUnsealed` | `gup_get_unsealed_skill_info` |
| 1 | `m_cSkillNoteMaxPageNum`、`m_mapSkillNote` | `gup_get_notecnt`、`gup_get_note` |
| 1 | `m_kRelationshipInfo` | `P_GCouple_Info_SEL`；裝備中的 `SI_ETC_WS_COMMON_LOVE` 技能等級改成 `m_cRelationshipType`（A、B 兩組） |
| 2 | `m_vecQuest`、`m_vecCompletQuest` | `gup_get_quest_list`（id + 5 個 clear byte）、`gup_get_quest_complete_list`、`gup_get_quest_Repeat_complete_list`；帳號任務 `P_MQuests_*`（AccountDB）由 GS 合併 |
| 2 | `m_mapRandomQuestList` | GS QuestManager（每日隨機任務） |
| 3 | `m_vecMission`、`m_vecTitle` | `gup_get_title_mission_list`（略過已擁有的稱號）、`gup_get_title_list` |
| 3 | `m_vecPetList`、`m_iSummonedPetUID`、`m_vecCanEvolutionPetList`、`m_vecNeverSummonPetList` | `gup_get_pet_list`（15 欄）＋ GS 寵物管理器 |
| 3 | `m_mapPetItem` | `Query_GetInventory` 的寵物背包；**GS 在 Init 時清空**（註解「server 專用」） |
| 4 | `m_vecChatBlackList` | `gup_select_blacklist` |
| 4 | `m_kDenyOptions`（6 個 char） | `P_GDenyOption_SEL` |
| 4 | `m_bIsRecommend`、`m_iRecommendUnitUID` | GS 推薦人管理器、`gup_get_unit_info_by_unituid` |
| 4 | `m_vecTutorialDBUnitInfo` | GS 教學系統 |
| 4 | `m_vecConnectTimeEvent`、`m_vecHenirRanking` | **GS 清空後送出**（永遠是空的） |
| 4 | `m_vecCumulativeTimeEvent` | `gup_get_remaintime` 等 |
| 4 | `m_kMessengerInfo` | `gup_friend_get_list`、`gup_friend_get_group_list`、`gup_friend_get_message` |
| 4 | `m_kGamePlayStatus` | `P_GUnitPlayInfo_SEL`（MaxHP, CurHP, MaxMP, CurMP, Hyper, AbilCount）、`P_GCoolTime_SEL` |
| 5 | `m_bIsSpiritUpdated` | `gup_get_unit_info_by_unituid` |
| 5 | `m_mapCharGameCount` | **GS 清空** |
| 5 | `m_kPShopAgencyInfo` | `P_GPShopInfo_SEL_ShopCheck`、`P_GPShopItem_SEL` |
| 5 | `m_PacketHenirRewardCount` | `gup_get_henir_reward_cnt` ＋ GS DungeonManager 上限 |
| 5 | `m_bCashShopOpen` | GS ContentManager |
| 5 | `m_bFirstSelect` | GS：`select count == 0` |

`Query_GetInventory`（L2050）：`gup_get_inventory_size` → `gup_get_item_list_pet`（ItemUID → PetUID）→ `gup_get_attribute`（ItemUID, slot 1..3, enchant id → `m_kAttribEnchantInfo.m_cAttribEnchant0..2`）→ `gup_get_item_list_seal`（`m_ucSealData`）→ `P_GItemSocket_Random_SEL`（5 欄，**去掉尾端的 0**）→ `P_GItem_ItemList_SEL`（16 欄：ItemUID, ItemID, UsageType, Quantity, Endurance, Period, ExpirationDate, EnchantLevel, Socket0..4（同樣去掉尾端 0）, ExpandedSocketNum, SlotCategory, SlotID）。`SlotCategory == ST_PET` 的物品放到所屬寵物下（找不到寵物的直接丟掉），其他放 `m_mapItem`。

### 13.3 `OnAccountSelectUnitAck`：伺服器端重算（依序）

1. 設定 `m_iOwnerUserUID`、P2P IP／port、PC 房、`m_bCashShopOpen`。
2. `CXSLUnit` templet 找不到 → `ERR_SELECT_UNIT_01`。
3. `m_ucLevel = ExpTable.CheckLevelUp(1, EXP)`（**DB 的等級不採用**）；設定 `m_nNowBaseLevelEXP`／`m_nNextBaseLevelEXP`。
4. 能力值 = DB 的 `m_kStat` + StatTable（職業、等級）；`m_iSpiritMax`。
5. ED < 0 → abuser 記錄；非 GM 且 `m_iRealDataED` 與 ED 不一致 → 視為駭客踢除。
6. 最後位置修正：教學 → 保留；battle field → 不能進入時改成可進入的村莊，否則預設村莊；村莊／休息區 → 不能進入時同樣處理；其他 → `GetDefaultMapID`。
7. 背包 Init：位置修正（→ `DBE_UPDATE_INVENTORY_ITEM_POS_NOT`）、**`m_mapItem` 換成只有 `ST_E_EQUIP`**、更新 slot 數。
8. **`StateTransition(I_TO_FIELD_MAP)`**（6→7；§7.1 的順序限制）。
9. 技能樹 `InitEverySkillPage`（重算每頁的 SP／CSP）、技能筆記、B 組技能欄狀態。
10. 任務：`m_mapRandomQuestList`。
11. 稱號；`ELG_REGISTER_UNIT_NOT`、`EGB_REGISTER_UNIT_NOT`；推薦人狀態。
12. 時間事件、教學、寵物 Init（清空 `m_mapPetItem`）、個人商店、角色統計（清空 `m_mapCharGameCount`）。
13. 體驗帳號超過等級上限 → `ERR_GUEST_USER_02`。
14. 清空 `m_vecHenirRanking`、`m_vecConnectTimeEvent`。
15. **先送 `EGS_WORLD_MISSION_UPDATE_NOT`、`EGS_GLOBAL_MISSION_UPDATE_NOT`**（早於 1_NOT）。
16. Buff（世界 buff、PC 房、交易封鎖、回鍋）→ `ELG_UPDATE_USER_UNIT_BUFF_INFO_REQ`。
17. Henir 獎勵次數上限（DungeonManager）。
18. `m_UnitSkillData` 改用 `GetRoomUserInfo` 的結果；`m_bFirstSelect`；情侶資訊。
19. 事件 `CEI_2013_JUNGCHU_TITLE` 稱號。
20. Field boss 傳送門開啟中 → `EGS_BATTLE_FIELD_BOSS_GATE_OPEN_NOT`。

之後（L669）：`GetPvpRankForClient` → `SendSelectUnitACK` → `OnSelectUnitSuccess`：00:00–06:00 之間的自動補充復活石檢查、`DBE_GET_POST_LETTER_LIST_REQ`、有公會 → `ELG_GET_GUILD_INFO_REQ`、個人商店代理 → `ERM_CHECK_MY_PSHOP_AGENCY_INFO_REQ`；非換頻道時再送 `EGS_TIME_EVENT_INFO_NOT`（有事件時）、`EGS_PC_BANG_AUTH_RESULT_NOT`（有預約訊息時）、`DBE_RESET_PERIOD_ITEM_REQ`，並依選角次數處理事件。

AccountDB 部分（`GSAccountDBThread.cpp` L410）：`GetMessengerSN`（見上表）→ `P_MQuests_Complete_GET`、`P_MQuests_Repeat_GET`（都是 QuestID + 完成日期字串，`m_iCompleteCount = 1`）→ `P_MQuests_GET`（QuestID + 5 個 clear byte）。

### 13.4 進入村莊（field 加入）

原版**沒有 `EGS_JOIN_FIELD_REQ`**；加入 field 是由 `EGS_FIELD_LOADING_COMPLETE_REQ` 觸發的（`EGS_JOIN_FIELD_CHANNEL_CHANGE_*` 只用於換頻道，§11.5）。

Client（`STATE_CHANGE_FIELD_ACK` 成功後）：
1. `X2Main.cpp` L3314：`new CX2TFieldGame(worldId)` → 建構子 L257 `ConnectTR()`（§13.6）。
2. `CX2StateField` 建構子 L116：`EGS_OPTION_UPDATE_REQ{ KFieldOption{ short m_sLimitOption } }`（遊戲選項「場景細節」高／中／低 → 35／25／10）。GS（GSUserField L735）直接存 `m_kFieldOption`、回 `EGS_OPTION_UPDATE_ACK{OK}`，**沒有驗證數值**（`VerifyLimitOption` 被註解掉），已在 field 時也不會更新 field。
3. 第一次 `OnFrameRender`（地下城大廳除外）：`EGS_FIELD_LOADING_COMPLETE_REQ{ VECTOR3 m_vPos, u8 m_ucLastTouchLineIndex, u16 m_usLastPosValue }`。`m_usLastPosValue` = 在 line 上的比例（0..1，預設 0.5）以 **half float** 編碼。

GS `EGS_FIELD_LOADING_COMPLETE_REQ`（GSUserField L257）：
* `VERIFY_STATE_REPEAT_FILTER(SERVER_SELECT|FIELD_MAP)`。
* 沒有選角（`GetCharUID()==0`）、已經在 field（`GetFieldUID()>0`）、`CXSLMapData::GetFieldUID(MapID)` 找不到 → `EGS_FIELD_LOADING_COMPLETE_ACK{ERR_FIELD_00}`。
* 否則組 `KERM_JOIN_FIELD_REQ{ FieldUID, KFieldUserInfo（m_vPos 用 REQ 的值）, KFieldOption, 好友 UnitUID 集合, 派對成員集合（此時是空的，之後由派對更新補上） }`；在派對中 → `EPM_REQUEST_UPDATE_PARTY_MEMBER_LIST_NOT`；存最後位置；`SetFieldUID` 後送到 field。

Field `ERM_JOIN_FIELD_REQ`（Field.cpp L266）：FieldUID 不符 → `ERR_FIELD_00`；清掉殭屍（同 UnitUID 殘留）；`EnterField`（人數上限 3000、同 UID 已存在 → 失敗 `ERR_FIELD_00`）→ `ERM_JOIN_FIELD_ACK{OK, FieldUID}`；接著透過 TR：
* 給自己：`EGS_CHANGE_USER_LIST_IN_SECTOR_NOT{ m_vecNewUserList = 周圍玩家的 KFieldUserInfo, m_vecDelUserList = {} }`（周圍沒有人就不送）。
* 給周圍玩家：`{ m_vecNewUserList = [自己], {} }`。

GS `ERM_JOIN_FIELD_ACK`（L341）：成功 → 不是 FIELD_MAP 時轉移、任務「造訪村莊」、更新派對／公會成員資訊、`BTI_BUFF_WARM_ENERGE_OF_EL` buff（→ `ELG_UPDATE_USER_UNIT_BUFF_INFO_REQ`）；最後 `EGS_FIELD_LOADING_COMPLETE_ACK{m_iOK}`。Client 成功 → 完成「造訪村莊」任務、重設 NPC 指示與新手導覽。

**Field 物件**：`KFieldManager::Init` 依 `FieldManager:AddFieldInfo{ ID, TILE_INFO{NUM_X/Y/Z, SIZE_X/Y/Z}, MAP_INFO{MIN/MAX_X/Y/Z} }` 為每個村莊建立一個 field（HK 用 `ServerResource/TW/FieldData.lua`，21 個村莊，與根目錄版本相同）。FieldUID = `KncUid` pure = 索引、code = MapID。

### 13.5 Field 同步與可見範圍

* Client `EGS_FIELD_UNIT_SYNC_DATA_NOT{ VECTOR3 m_vPos, vector<KFieldFrameInfo{u8 StateID, u8 FrameCount}>, bool m_bIsRight, u8 LastTouchLineIndex, u16 LastPosValue }` 走 **GS 主連線**（全部都是 wait 狀態且不是強制同步時不送）。
* GS（GSUserField L492）：距上一次通過 < **1.5 s** → 丟棄（不重設計時器）；`S_FIELD_MAP` 且 `FieldUID == 0`（PvP 大廳）→ 忽略；否則轉給 field，並更新最後位置。`S_ROOM` 時另有處理（房間，不在本節範圍）。
* Field `ERM_FIELD_UNIT_SYNC_DATA_NOT`（Field.cpp L401）：`MoveUser` 計算 sector 變化 → 最多 3 個 `ETR_CHANGE_USER_LIST_IN_SECTOR_NOT`（給自己的新增／刪除、給新進入範圍的人「加我」、給離開範圍的人「刪我」）→ `ETR_FIELD_UNIT_SYNC_DATA_BROAD_NOT{UnitUID, Pos, Frames, IsRight}` 送給 broadcast 對象。
* **Sector**：依 TILE_INFO 把地圖切成格子；`SectorID = x<<16 | y<<8 | z`；格子 index = `(pos - MIN) / SIZE`，夾在 `[0, NUM-1]`。可見範圍 = 所在格與相鄰格（3×3×3，超出邊界的略過）。
* **可見名單**：每個玩家有 recv 名單（我看得到誰，上限 = `m_sLimitOption`）與 send 名單（誰看得到我）。進入新格子時雙向嘗試加入（recv 名單滿了就不加）；離開時雙向移除。**派對成員與好友不受範圍／上限限制**，永遠在新增／刪除通知內。
* Broadcast 對象 = 派對 ∪ 好友 ∪ send 名單（排序後去重）。
* 其他經 TR 廣播的事件（`TRWorkerThread.cpp`）：`EGS_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT`（含自己）、`EGS_UPDATE_PARTY_UID_NOT`、`EGS_CHAT_NOT`（field 聊天）、`EGS_CHANGE_USER_INFO_NOT`、`EGS_SUMMON_PET_NOT`、`EGS_PET_ACTION_NOT`、`EGS_PET_EVOLUTION_NOT`、`EGS_TOGGLE_INVISIBLE_NOT`、`EGS_COUPLE_MAKING_SUCCESS_NOT`、`EGS_RELATIONSHIP_EFFECT_NOT`、`EGS_SUMMON_RIDING_PET_NOT`、`EGS_UNSUMMON_RIDING_PET_NOT`。每個 `ETR_*` 都是「EGS 封包內容 + `vector<UidType> m_vecUID`（收件人）」，TR 把 EGS 部分送給每個收件人。

### 13.6 TCP relay（TR，99 A11）

**連線**：client 連到 **GS 的 IP**（`SetTRServerIp(wstrGameServerIP)`，X2StateServerSelect L4723／換頻道 X2State L5592）、**port 9301**（client 預設參數、server `TRServer.cpp` L131 `m_kAccepter.Init(9301, …, Nagle off)`，兩邊都寫死）。每個 GS 程序一個 TR listener（同一個 IP 只能跑一個 GS，見 99 A14）。

**Framing（與主連線不同，沒有加密）**：

```
u16 LE  len        // 包含這 2 bytes 自己；最小 3
KEvent  (len-2 bytes，§03 的 KSerializer 格式，big-endian 欄位)
```

* 沒有 SPI／IV／DES／HMAC，也沒有 `E_ACCEPT_CONNECTION_NOT` 交換。
* **Heartbeat**：client 每 30 s 送 3 bytes `03 00 00`（len = 3、1 byte 的 0）。server 端把它當 KEvent 解析會失敗，`m_usEventID` 保持 0 = `E_HEART_BEAT` → 只更新心跳時間。TS 版：`len == 3` 直接視為心跳。
* Server 收包：event id = `E_HEART_BEAT` → 心跳；`ETR_REG_UID`（568）→ 註冊；`ETR_UNIT_DISCONNECT`（569）→ 關閉；其他 → **丟進 relay 佇列，由 `TRWorkerThread` 當成 server 內部事件處理**（見下方安全問題）。每次收到任何封包都更新心跳時間。
* Server 送包（`KTRUser::MakeByteStream`）：`KEvent{ performer 0, UID 集合空, trace -1/-1, event id = EGS_*, 未壓縮 }`。client 收到後解壓（若有），用和主連線**同一個** window message 派送，所以 handler 與主連線相同。
* Client 送包：`SendTRPacket` 預設不壓縮；`SendTRID(ETR_UNIT_DISCONNECT)` 用 `SendID` 的預設 **壓縮**（空 payload 壓縮後仍有 zlib 資料）。KEvent 的 performer／UID 與主連線相同規則（server 不檢查）。
* 長度限制：雙方收包都要求 `len ≥ 3`（`MINIMUM_PACKET_SIZE = 3`，server `TRUser.h` L40、client `X2ServerProtocol/TRUser.h` L17），小於 3 → 斷線。`MAXIMUM_PACKET_SIZE = 512` 兩邊都有定義，但只有 client `KTRUser::SendID`（`TRUser.cpp` L217，檢查壓縮前 payload）使用，server 收／送都不檢查；所以**不是**線路上的上限。TS 版：client 合法的 TR 封包都很小（心跳 3 B、REG_UID、DISCONNECT），收到 > 512 B 可直接斷線（U2 白名單的延伸）。
* 緩衝：server 每個 TR 連線 send queue 32 KB；client 接收緩衝 64 KB。長度欄位只有 16 bits → **單一封包 < 65536 bytes**；`EGS_CHANGE_USER_LIST_IN_SECTOR_NOT` 在人多時要注意（每筆 `KFieldUserInfo` 含暱稱、裝備、寵物），TS 版超過時分批送。

**`ETR_REG_UID`**：payload = `i64 BE UnitUID`（`SendTRPacket(ETR_REG_UID, unitUID)`）。
* Server：已註冊過或 UID ≤ -1 → 忽略；否則 `REGISTERING`，下一個 tick 加入 `UnitUID → TRUser` 對照表；**同一 UnitUID 已存在 → 關閉新連線**。
* 計時：連線後 15 s 沒有註冊 → 關閉；註冊後 600 s（註解寫 60 s，實際程式是 600000 ms）沒有收到任何封包 → 關閉。
* Client 連線失敗 → 訊息框 `STR_ID_750`，`ConnectTR` 回 false。

**`ETR_UNIT_DISCONNECT`**（無 payload）：client 在回到伺服器選擇（X2StateServerSelect L326、L5750）、換頻道斷開 GS 前（X2State L5491，接著 `DisconnectFromTRServer`，連上新 GS 後 L5652 再 `ConnectTR`）時送出。Server → 立即關閉該 TR 連線。

**原版的安全問題**（TS 版建議修正，不影響原版 client）：
> **已決定（99 U2）：以下三項修正全部採用，不提供關閉選項。**

1. `ETR_REG_UID` 沒有任何驗證，任何人連上 9301 都能註冊任意 UnitUID（先註冊者勝出 → 真正的玩家收不到廣播，冒名者收到他人的 field 聊天）。TS：只接受「該 UnitUID 目前在本 GS 選角中，且來源 IP 與 GS 主連線相同」的註冊；已存在時以新的取代舊的（避免斷線重連被擋 600 s）。
2. client 送來的其他 event id 會被當成 server 內部 `ETR_*` 處理 → 可以偽造任意收件人的 `EGS_CHAT_NOT` 等。TS：client→TR 只接受 heartbeat、`ETR_REG_UID`、`ETR_UNIT_DISCONNECT`，其他丟棄。
3. `m_sLimitOption` 沒有驗證（§13.4）。TS：限制在 {10, 25, 35}，其他值當 35。

### 13.7 Battle field 與教學房

> **U8 實作狀態**：教學地城已完成（11 §7）。`EGS_CREATE_TUTORIAL_ROOM_REQ` 成功 → 完整的 1 人地城流程；離開房間後 client 以 `EGS_STATE_CHANGE_FIELD_REQ` 回村莊。離開教學後角色仍是 Lv1／EXP 0，**與原版相同**（99 T8 已查證）：教學 NPC 都是 `NO_DROP`，Center 的 `ERM_NPC_UNIT_DIE_REQ` 對 NO_DROP 的 NPC 走 else 分支，只廣播 `m_EXPList` 為空的 NOT（DungeonRoom.cpp L4768–L4789）；教學也不送 END_GAME。client 端自己處理這個情況：X2State.cpp L6678 在「剛離開教學、EXP ≤ 0、第一次進村莊」時把位置設成 Ruben 起點；而教學的觸發條件（Lv1 且 EXP 0）是 client 判斷，所以在打倒第一隻有 EXP 的怪物之前，每次選這個角色都會再進一次教學。

§7.2 中最後位置在 battle field 時的 `EGS_JOIN_BATTLE_FIELD_REQ`（GSUserBattleField.cpp L25，`S_FIELD_MAP|S_ROOM`），以及教學中的 `EGS_CREATE_TUTORIAL_ROOM_REQ`（GSUserRoomCommon.cpp L210，`S_SERVER_SELECT|S_FIELD_MAP`）都會進入 CenterServer 的房間系統（`SendToCnRoom`），屬於房間／戰鬥的範圍，另列 99 A13。

**A13 研究結果（client 端觸發條件）**，`X2StateServerSelect.cpp` 中 `EGS_GET_MY_INVENTORY_ACK` 的處理（L5455–5480）：

| 情況 | 觸發條件 | client 送出 | 第一版的影響 |
|---|---|---|---|
| 教學 | `g_pMain->GetIsPlayingTutorial()`。HK 定義了 `SERV_ARA_FIRST_SELECT_TUTORIAL`（client defines L1579）：`EGS_SELECT_UNIT_ACK` 處理中（L4214–4222）只要**選到的角色 `m_Level == 1 && m_EXP == 0`** 就設為 true；另外在選角畫面按「進入教學」（`EnterTutorial()` L1297）也會設定 | `EGS_CREATE_TUTORIAL_ROOM_REQ`（`RT_DUNGEON`、名稱 `tutorial`、密碼 `a*h97lk2`、1 人、`m_iDungeonID = DI_BATTLE_FIELD_TUTORIAL_<職業>`、`m_fPlayTime 19999`） | **每個新角色第一次登入都會走這條**。ACK 成功 → `XS_DUNGEON_ROOM` → 完整的地城遊戲流程（開始、載入、NPC、結果、離開房間）。ACK 失敗 → `IsValidPacket` 顯示錯誤訊息，留在選角畫面，教學旗標仍是 true，再選一次還是會送同一個 REQ → **卡住** |
| Battle field | 角色 `m_nMapID` 在 `[VMI_BATTLE_FIELD_RUBEN_FIELD_01 = 40000, VMI_BATTLE_FIELD_END = 40028)`（Enum.lua L4619/L4670）而且 HP > 0 | `EGS_JOIN_BATTLE_FIELD_REQ(mapID, lastTouchLine, lastPos)` | HP ≤ 0 時 client 自己改送 `EGS_STATE_CHANGE_FIELD_REQ(GetReturnVillageId(mapID))`（`BattleFieldData.lua` 的 `RETURN_VILLAGE_ID`）|
| 其他 | — | `EGS_STATE_CHANGE_FIELD_REQ()`（進村莊） | 第一版已涵蓋 |

不實作地城／battle field 時的最小作法（**需要使用者決定，見 99 A13**）：
* Battle field：server 在送 `EGS_SELECT_UNIT_ACK` 前，若角色 MapID 在 40000–40027，就換成該 battle field 的 `RETURN_VILLAGE_ID`（server 端讀同一份 `BattleFieldData.lua`，06 §2.4 的 37 份共用腳本之一），client 就會直接走「進村莊」。不需要任何 battle field 封包。
* 教學：只能 (a) 實作 1 人地城房間的完整流程；或 (b) server 對 `Level 1 / EXP 0` 的角色在 `EGS_SELECT_UNIT_ACK` 中回報 `m_EXP = 1`（DB 也寫入 1），讓 client 不觸發教學（選角畫面的「進入教學」按鈕仍會觸發，需另外回失敗）；或 (c) 回 `EGS_CREATE_TUTORIAL_ROOM_ACK` 失敗（會卡住，不建議）。

**決定（U8）**：第一版採 (a)，實作 1 人地城房間流程（協定見 11_dungeon_flow.md，99 A18）；battle field 採上面的「換成回城村莊」作法。

### 13.8 TS 重寫的實作要點

* 選角回應的順序：`WORLD_MISSION_UPDATE_NOT` → `GLOBAL_MISSION_UPDATE_NOT` → 1..5_NOT → `SELECT_UNIT_ACK` → `OnSelectUnitSuccess` 的 NOT。轉到 FIELD_MAP 必須在 1_NOT 之前（§7.1）。
* 錯誤時：DB 階段錯誤只送 ACK；GS 重算階段錯誤送 1..5_NOT + ACK（原版行為）。client 的 1_NOT handler（X2StateServerSelect L2481）也用 `IsValidPacket(m_iOK)` 檢查，錯誤時不會套用內容。TS 版建議錯誤時一律只送 ACK（列入 99 A12）。
* 等級、能力值、SP／CSP 一律由 server 依 client 腳本表重算，DB 只存 EXP、ED、基本能力、技能。
* 1_NOT 的 `m_mapItem` 只放裝備欄；其餘背包走 `EGS_GET_MY_INVENTORY`。4_NOT 的 `m_vecConnectTimeEvent`、`m_vecHenirRanking`，5_NOT 的 `m_mapCharGameCount`，3_NOT 的 `m_mapPetItem` 一律送空的。
* Field：每個村莊一個 field 物件，依 `FieldData.lua` 建立 sector 格子；可見名單演算法照 §13.5 實作（client 只看到 `CHANGE_USER_LIST_IN_SECTOR_NOT` 的新增／刪除，演算法細節不同也能運作，但人數上限要遵守）。
* TR：在每個 GS 的 IP 上監聽 9301；framing 見 §13.6；廣播一律走 TR（client 的 handler 與主連線相同，所以理論上走主連線也能收，但維持原版路徑最保險）。

### 13.9 TS 實作（milestone 1b）

程式：`server/src/game/selectunit.ts`（`Query_SelectUnit` + `OnAccountSelectUnitAck` 的重算）、`inventory.ts`、`field.ts`（field／sector／可見名單）、`server/src/net/tr.ts`（TR）、`gameserver.ts`（handler）。

**選角**
* 封包順序（測試鎖定）：`WORLD_MISSION_UPDATE_NOT(783)` → `GLOBAL_MISSION_UPDATE_NOT(1289)` → `1..5_NOT(42–46)` → `SELECT_UNIT_ACK(41)`；轉到 FIELD_MAP 在 783 之前。之後只有交易封鎖解除時的 `EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT`（見下）；其他 `OnSelectUnitSuccess` 的 NOT／DB 事件都屬於未實作的系統。
* **任何錯誤都只送 ACK 並留在 SERVER_SELECT**（U1／A12-4），包括 templet NULL（`_01`）。`_07`（別人的角色）與 ED < 0 只記 log（沒有 abuser 系統）。
* 1_NOT：A 組技能 = 建角時寫入的 `[特殊主動, 主動, 0, 0]`，等級取自已學技能；`SI_ETC_WS_COMMON_LOVE` 的等級 = 情侶類型（v1 永遠 0）；SP／CSP 由 `GetInitSkillPoint(level)` 減去已學技能重算；`m_mapItem` 只有 `ST_E_EQUIP`；`m_mapInventorySlotSize` 是 1..15 類別（基本值 + `gup_get_inventory_size` 的擴充值）；交易封鎖欄位照原版複製 **`KGameSysVal` 的值**（`m_bIsNewUnitTradeBlock`／`Day`／`UnitClass`，不是角色自己的狀態）。
* 2_NOT／3_NOT 的任務、任務完成、任務頁：沒有任務 templet → 空的。4_NOT：`m_kGamePlayStatus` 的 MaxHP = 能力值的 BaseHP（沒有裝備／被動加成），MP 300。5_NOT：`m_bCashShopOpen = true`（`ContentData.lua` `SetEnableCashShop(True)`），`m_bFirstSelect` = 讀出的 `CGCT_SELECT_CHAR == 0`，成功後 +1 寫回。
* `m_vecPassiveSkill` = 目前技能頁的全部已學技能（依 ID 排序）；公會被動是空的。PC 房、稱號事件、世界 buff、回鍋、field boss 傳送門（沒有 field boss → 永遠關閉）略過。
* 最後位置（§13.3-6，U8）：教學 2000 保留；battle field 40000–40027 → 該 field 的 `RETURN_VILLAGE_ID`，再做村莊的進入檢查；boss field → `GetPossibleEnterVillageMapID` + 忽略 touch line；不能進入的村莊／休息區 → 可進入的村莊；其他 → 20000。位置有改時寫回 DB。
* **新角色交易封鎖**（UGC L684–698、GSUserFunction L11045 `CheckTradeBlockUnit`）：`GameSysValTable` 開啟、建立未滿 5 天（或職業 < 設定職業）→ 角色帶交易封鎖旗標。原版每個 Tick 檢查，過了 `m_tReleaseTradeBlockTime` 而且還在遊戲中（state > SERVER_SELECT）時送一次 `EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT{"暱稱;"}` 並清掉旗標；TS 用一次性計時器實作（離開角色時取消；職業規則造成的封鎖不會解除，也不送）。

**背包（§7.2）**：`GetSelectUnitInventoryInfo` = 每個非空類別一個 `EGS_SELECT_UNIT_INVENTORY_INFO_NOT`（不含 BANK、E_EQUIP，類別遞增），然後 ACK。位置重複的道具移到 (0, 0) 並寫回 DB（`DBE_UPDATE_INVENTORY_ITEM_POS_NOT`），超出 slot 數的不放入背包。**ACK 的 `m_bSharingBank` 一律 false**：原版 L747 從來沒有設定它（銀行共用另外由角色清單的 ACK 告知，v1 `P_GBankShare_CHK` 回 -1 → 關閉）。

**進入村莊**
* `STATE_CHANGE_FIELD`：GM 不檢查等級／地城條件；失敗 → `ACK{err, limitLevel, requireDungeonID}`。已在 field → 先離開（送刪除名單給周圍）再 `SetMapID`；`VerifyMapID` 失敗 → `ERR_FIELD_00`。buff 資訊 NOT、離開 PvP 大廳、交易、個人商店、房間、epic quest 的副作用略過（v1 沒有這些系統）。
* `FIELD_LOADING_COMPLETE`：沒有選角或已在 field → `ERR_FIELD_00`；加入失敗時 `fieldUid` 歸 0（可以重試）。**ACK 先送，sector 新增名單後送**（原版 `ERM_JOIN_FIELD_ACK` 先回 GS，TR 的通知經過 worker thread）。`BTI_BUFF_WARM_ENERGE_OF_EL` 與「造訪村莊」任務略過。人數上限 3000（`FIELD_MAX_USER`）。
* `EGS_LEAVE_FIELD_NOT` 沒有 ACK（原版就沒有）。`EGS_OPTION_UPDATE_REQ` 存值並回 OK；`m_sLimitOption` 不在 {10, 25, 35} 時當 35（U2-3）；已在 field 時不更新 field（原版的 `ERM_OPTION_UPDATE_NOT` 被註解掉），下一次加入 field 時才生效。
* 同步：1.5 s 間隔在狀態檢查之前判斷（與原版相同，被丟棄的封包不重設計時器）。
* 離開角色（回到伺服器選擇、`EGS_CLIENT_QUIT_REQ`、`EGS_DISCONNECT_FOR_SERVER_SELECT_REQ`、斷線）一律：離開 field（周圍收到刪除名單）→ 寫入最後位置 → 關閉該角色的 TR 連線 → 取消交易封鎖計時器 → 清除角色。`CLIENT_QUIT` 的 reason 03 仍然只記 log（U4）。

**TR（§13.6、U2）**
* 註冊：只接受目前在本 GS 選角中、而且來源 IP 與 GS 主連線相同的 UnitUID；同一 UnitUID 再註冊 → 關閉舊連線、保留新的。不符合 → 關閉連線。連線後 15 s 沒有註冊 → 關閉；註冊後 `tr.timeoutSec`（600）無封包 → 關閉。
* Framing：`len < 3` → 關閉；**`len > 512` → 關閉**（只看標頭就判斷）；`len == 3` = 心跳；無法解析的 KEvent 丟棄、連線保留；client 送來的事件只處理心跳、`ETR_REG_UID`、`ETR_UNIT_DISCONNECT`，其他丟棄。
* 收件人沒有註冊 TR 時，該筆廣播直接丟棄（與原版相同：TR 找不到 UID 就不送）。單一 frame 超過 65535 bytes 時記錄錯誤並丟棄；recv 名單上限 35 讓 sector 名單遠小於這個值，所以 v1 沒有分批。

測試：`server/test/unit.e2e.test.ts`（兩個玩家的完整流程、field 錯誤、CLIENT_QUIT、templet 缺失、TR 註冊／framing、交易封鎖解除）、`server/test/modules.test.ts`（gamedata、cp950、PvP rank、sector、field、背包、SP、選角規則）。
