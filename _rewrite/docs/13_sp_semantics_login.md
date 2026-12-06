# 13 — 登入→進村莊 SP 語意（D4 第 1 批）

> 範圍：從 Channel 認證到角色進入村莊為止（09 的流程），HK build 實際執行、**而且 repo 裡沒有可信 SQL** 的 stored procedure。這份文件寫的是重寫時要照做的契約：參數、結果、空列行為、iOK→NetError 對應、推測的資料表與副作用，以及 SQLite／TS 的實作方式。
>
> * 每個 SP 的參數／結果欄位（型別、順序、C++ 目的變數）自動產生在 **`ref_sp_login.md`**（117 列）。本文件只寫**語意**，不重複列欄位。
> * 行號一律是 repo 原檔的行號。函式沒寫檔名時：GDB = `GameServer/GSGameDBThread.cpp`，ADB = `GameServer/GSAccountDBThread.cpp`，LDB = `LoginServer/LoginAccountDBThread.cpp`，LGDB = `LoginServer/LoginGameDBThread.cpp`，CADB = `ChannelServer/ChannelAccountDBThread.cpp`，CLDB = `ChannelServer/ChannelLogDBThread.cpp`，GLDB = `GameServer/GSLogDBThread.cpp`。
> * KODBC 的共通語意（`BeginFetch`／`Fetch`、NULL 保留預設值、只讀第一個 result set）見 07 §2.2，這裡不再重複。

## 0. 方法與工具

| 工具 | 作用 |
|---|---|
| `tools/sp_flow.py` | 給一組 handler 進入點（`檔案:函式名` 或 `檔案:行號`），在 HK 巨集條件下（`unifdef` keep_lines）找出函式本體中**實際會執行**的 `exec`，並遞迴展開同類別的 `Query_*`／`Get*`／`m_kSP.*` 呼叫。`--md` 輸出含參數／結果欄位的表（= `ref_sp_login.md`）。 |
| `data/sp_flow_login_entries.txt` | 本批的進入點清單（Channel 6、Login 7、GS GameDB 9、GS AccountDB 14、GS LogDB 6）。 |
| `tools/sp_context.py` | 對每個 SP 印出呼叫點前後的程式碼（去掉 log、註解與 HK 不成立的 `#ifdef`），用來逐一閱讀空列與 iOK 分支。`--window 0` 印整個函式。 |
| `tools/unifdef.py` | 新增 `process(text, defs, keep_lines=True)`：被移除的行與指示行換成空行，**輸出第 i 行 = 原檔第 i 行**。 |

**為什麼要重新走訪**：原本的第 1 批清單（98 個）是用 `db_sp_signatures_hk.json` 的 `sites` 行號推出來的，但那些行號來自舊的預處理樹，跟原檔不一致（例如 `gup_get_resurrection_stone_autopay` 記在 L900，實際在 L1624）。`sp_flow.py` 直接在原檔上走訪，多找到 **18 個漏掉的 SP**：

* `Query_SelectUnit` 裡 6 個：`gup_get_resurrection_stone_autopay`（**必要列**）、`P_GAdvertisementEvent_SEL`、`gup_select_event_account_nor`、`gup_select_event_account_acc`、`gup_get_rank_myrecord`、`gup_get_Character_Count`。
* 其他 12 個：`mup_create_nx_user`、`gup_get_PShop_info`、`gup_update_PShop_info_IsPShopOpen`、`P_GCouple_Info_SEL_PartnerInfo`、`mup_get_comeback_logout`、`mup_update_Comebackuser_finish`，以及 GS 開機的 `P_LServerList_By_PublicIP_SEL`、`P_LCenterProxy_By_ServerSetID_SEL`、`P_LLoginProxy_By_ServerSetID_SEL`、`P_LServerList_UPD`、`P_LChannelList_By_ServerUID_SEL`、`P_LGlobalProxy_By_ServerSetID_SEL`。

最後結果：**117 個 SP**，其中 99 個沒有 repo SQL，18 個有舊版 SQL（`gup_get_unit_info_by_unituid`、`gup_create_unit` 等；舊版只能當參考，07 §3.2）。

**`sp_context.py` 的 bug 修正**：壓縮 log 時，原本只有遇到 `END_LOG` 才會結束 `START_LOG` 區塊。有些 log 是以 `;` 結尾而不是 `END_LOG`（例如 `gup_get_notecnt` 的 else 分支，GDB L2395），結果後面的程式碼整段被吃掉，看起來像 `else { return false; }`。現在 `;` 也會結束區塊。修正後重讀確認：`gup_get_notecnt` **沒有資料列 → 0**，不是必要列；`gup_get_henir_reward_cnt` 的 switch 完整可見。

### 0.1 名詞

* **空列**：`BeginFetch()` 回傳 false（SP 沒有回傳任何資料列）。
* **必要列**：空列時 handler 會失敗（回錯誤碼）的 SP。TS 版必須保證這些列存在（§1）。
* **iOK 初值**：handler 在呼叫 SP 前給 iOK 的值。空列時 iOK 保持初值，所以「空列」和「iOK = 初值」會走同一條路。

### 0.2 `Query_SelectUnit` 的回傳值沒有人看

`DBE_GAME_SELECT_UNIT_REQ`（GDB L10411）與 `DBE_CHANNEL_CHANGE_GAME_SELECT_UNIT_REQ`（L10450）都**忽略 `Query_SelectUnit` 的 bool 回傳值**，只看 `kAck.m_iOK`。所以：

* 「`return false`」只代表後面的欄位不會再填；結果是成功還是失敗，取決於當時的 `m_iOK`。
* `DO_QUERY` 失敗 → `end_proc` → `m_iOK = ERR_SELECT_UNIT_05`（L3591）。
* `m_iOK` 在 L844（讀到角色資料後）被設成 `NET_OK`，之後只有明確設定錯誤碼的分支才會失敗。**例外是 `P_GSkillSlot_New_INS` 失敗（L2197）：直接 `return false`，但沒有改 `m_iOK`。結果是選角「成功」，但背包、任務、寵物等欄位全是空的。** → TS 版改成回 `ERR_SELECT_UNIT_05`（依 99 U1「原版 bug 全修」）。

## 1. 必要資料列總表

TS 版的做法：**建角交易一次建立全部必要列**（§8.3），讀取 SP 維持原版的嚴格行為，資料壞掉時就能直接看出來，不會被預設值蓋過。

| SP | 呼叫處 | 空列時 | 誰負責建立 |
|---|---|---|---|
| `gup_select_unit_new` | 選角 L678 | `ERR_SELECT_UNIT_05` | 建角（`GUnit` 本身） |
| `gup_get_unit_info_by_unituid` | 選角 L789／建角 L9604／刪角 L9918 | 選角 `_SELECT_UNIT_00`；建角 `ERR_CREATE_UNIT_03`；刪角 `ERR_SELECT_UNIT_00` | 建角 |
| `P_GUnitLastPosition_GET` | 選角 L937 | `_05`（角色清單中空列沒關係） | 建角（MapID = `VMI_RUBEN` 20000） |
| `P_GUnitPVP_Season2_GET` | 選角 L1081／建角 | 選角 `_05`；建角 `ERR_CREATE_UNIT_03` | 建角 |
| `P_GUnitPlayInfo_SEL` | 選角 L961 | `_05` | 建角 |
| `gup_get_unit_lastpoint` | 選角 L1172 | `_05` | 建角（RealDataED = 0） |
| `gup_get_resurrection_stone` | 選角 L1599 | `ERR_SELECT_UNIT_03` | 建角（舊 SQL 用變數預設 0 回一列，所以**實際上總會有列**；TS 照做：沒有記錄也回 0） |
| `gup_get_resurrection_stone_autopay` | 選角 L1624 | `ERR_SELECT_UNIT_03` | 同上：沒有記錄也回 `(0, '2000-01-01 00:00:00')` |
| `P_GDenyOption_SEL` | 選角 L2426 | `ERR_COMMUNITY_OPT_02` | 建角（舊 SQL：Q1..4 = 1） |
| `gup_get_henir_reward_cnt` | 選角 | iOK 初值 `ERR_ODBC_01`（L663）→ 空列或 iOK ≠ 0 都是 `_05` | SP 內部建立／每日重置，**一律回一列 `iOK = 0`** |
| `P_GSkillSlot_New_INS` | 選角（沒有任何 A 組技能欄時，每頁一次） | iOK 初值 0；`iOK ≠ 0` → 見 §0.2 | — |
| `gup_create_unit_set_promotion` | 建角 | iOK ≠ 0 → `ERR_CREATE_UNIT_03` | 建角交易內回 0 |
| `mup_get_MessengerSN` | ADB `GetMessengerSN` | `ERR_SELECT_UNIT_04` | 見 §6.1（TS 版：serial 固定 0，不查表） |
| `mup_insert_MessengerSN` | ADB 建角 | iOK ≠ 0 → `ERR_CREATE_UNIT_07` | TS 回 0 |
| `P_LServerList_By_PublicIP_SEL`／`P_LChannelList_By_ServerUID_SEL` | GS 開機 | `ERR_VERIFY_02`／`_15`，開機失敗 | 設定檔（07 §4.3.1） |

不是必要列、空列時有特定預設值的 SP：

| SP | 空列時的值 |
|---|---|
| `P_GSkill_Expand_SEL` | 可用頁數 1、目前頁 1（目前頁 < 1 或 > 可用頁數時也改成 1） |
| `gup_get_cash_skill_point_info` | CSPoint 0、MaxCSPoint 0、`'2000-01-01 00:00:00'` |
| `P_GSkillSlot2_New_SEL`（B 組） | 4 格 `Init()`、到期日 `'2000-01-01 00:00:00'` |
| `P_GPShopInfo_SEL_ShopCheck` | 到期 `'2000-01-01 00:00:00'`、未開店、`AST_NONE` |
| `P_GVIPTicket_SEL` | `m_trWarpVipEndData = 0` |
| `gup_get_notecnt` | 技能筆記最大頁數 0 |
| `gup_get_guild_member_grade` | 等級、榮譽值保持 0 |
| `P_GCouple_Info_SEL` | `m_cRelationshipType` 預設 0 = `RT_SOLO` → 對象清空 |
| `mup_get_Comebackuser_info`／`mup_get_comeback_logout` | 不是回歸玩家 |
| `mup_get_second_pw_Info` | 未使用第二組密碼 |
| `mup_get_hackerlist` | `HUT_NORMAL` |
| `gup_get_user_info` | 角色欄數 0（**但 SP 本身會在第一次時建立 `GUser`**，見 §4.1） |
| `P_GUnit_CreateCNT_GET` | 今日已建 0 隻 |

## 2. Channel server

### 2.1 頻道／伺服器清單（CLDB）

| SP | 語意 |
|---|---|
| `P_LChannelList_SEL(ServerGroupID)` | 每列 = 一個 GS 頻道（11 欄，`ref_sp_login`）。以 `ChannelID` 為 key 放進 `m_mapChannelList`（同 ID 後列被忽略）。另外在 CCU 查詢（`DBE_GET_CONCURRENT_USER_INFO_REQ`）中用來加總人數。TS：由設定檔產生；`m_iCurrentUser`／`m_iCurPartyCount`／`m_iPlayGamePartyCount` 即時計算。 |
| `P_LChannelReward_SEL(ServerGroupID, ChannelID)` | 頻道加成（BeginLv、EndLv、PerExp、PerED）。對清單中**每個頻道**呼叫一次。有列且回傳的 ChannelID 相同 → `m_bEnable = true`，放進 `m_mapChannelBonusList`；ChannelID 不同 → 只寫 log。空列 → 沒有加成。GS 開機時也會呼叫（GLDB L1121，`DBE_SERVER_ON_REQ`）：ChannelID 不同 → `ERR_VERIFY_15`，開機失敗；**這裡只有 `PerExp > 0 || PerED > 0` 才 enable**（和頻道清單的判斷不同）。TS：設定檔 `[[game]].bonus = {beginLv, endLv, perExp, perED}`（可省略），SP 回傳時 ChannelID 一律等於查詢值。 |
| `P_LServerList_By_ServerSetID_SEL(ServerGroupID)` | 伺服器群組清單（排序、群組 UID、名稱、Channel IP、port、UDP port、enable）。描述的是 **Channel server**（07 §4.3.1）。 |

### 2.2 認證（CADB）

HK 實際用的是 `DBE_CH_USER_GENERAL_LOGIN_REQ`（GASH 驗證成功之後）與 `DBE_CH_USER_KOGOTP_LOGIN_REQ`（重連時用 OTP），流程見 09 §2。**TS 版以本地帳號取代 GASH（99 A1-a）**，下面的 SP 改成直接查本地帳號表。

| SP | 語意 |
|---|---|
| `mup_auth_global_user(AccountID)` | `(iOK, UserUID)`。iOK 初值 `ERR_ODBC_01`（GENERAL CADB L115、KOGOTP CADB L344）。**沒有資料列 → 初值留著 → 走 switch 的 default → `ERR_UNKNOWN`**（兩條路徑相同）。對應：-1 → `ERR_VERIFY_04`（沒有帳號）、-2 → `_18`、-3 → `_19`、-5 → `_11`、-7 → `_06`（只在 GENERAL；KOGOTP 分支沒有 -7）、其他 → `ERR_UNKNOWN`。GENERAL 路徑遇到 `ERR_VERIFY_04` → `mup_create_global_user` 自動建帳號；KOGOTP 路徑不建，直接結束。 |
| `mup_create_global_user(AccountID, IP, PublisherUID, 0, 0, ServiceAccountID, 0, ChannelingCode)` | `(iOK, UserUID, bPlayGuide, bInternalUser, bGuestUser)`（CADB L196）。iOK ≠ 0 只寫 log，ACK 帶 SP 回的原值（不是 NetError 碼）；沒有資料列 → 維持 `ERR_VERIFY_04`。 |
| `mup_update_user_otp(UserUID, OTP)` | OTP = `boost::mt19937` 產生的 `[0, INT_MAX]` 十進位字串。Channel（CADB L254／L460）：iOK ≠ 0 只寫 log，但 `m_iOK` 已被 SP 的原值蓋掉 → ACK 失敗、client 收到未定義的錯誤碼；Login（LDB L527）：→ `ERR_UNKNOWN`。**沒有資料列或查詢失敗 → `m_iOK` 仍是前一步的 `NET_OK`**：ACK 成功，但新 OTP 沒有存進 DB（下次用 OTP 重連一定失敗）。副作用：帳號的 OTP 欄位 = OTP。TS：用 `crypto.getRandomValues`（99 C3），存 hash 或明文皆可（只在本機比對）。 |
| `mup_verify_user_otp(UserUID, OTP)` | iOK ≠ 0 → `ERR_UNKNOWN`（CADB L416、LDB L483）。成功後立刻換一組新 OTP（一次性）。**原版 fail-open**：`m_iOK` 在這之前已經是 `mup_auth_*` 的 `NET_OK`，所以 SP 沒有回資料列、或 `DO_QUERY` 失敗（`goto end_proc`）時，**OTP 沒驗證就登入成功**（Channel ACK `NET_OK`；Login 跳過 hackerlist／UserUID_Count 直接回 `NET_OK`）。→ §9 #10。 |
| `mup_get_release_tick()` | 每列 `(Type, ReleaseTick)`：封鎖清單的版本號。Channel 只看 `BT_MACHINE_ID_BLOCK`；tick 比 server 記住的大才會重新載入。 |
| `mup_get_add()` | 被封鎖的 MachineID 清單（`varchar`）。TS：SQLite `machine_block`（99 U6），CLI 增刪時 tick + 1。 |

**本地帳號的對應（A1-a、U5）**：`mup_auth_global_user` 找不到帳號 → 以 argv 密碼自動建立（`mup_create_global_user`）；密碼錯 → 回 `ERR_GASH_03`（600，在 GASH 驗證這一層回，不會進到這個 SP）。

## 3. Login server

### 3.1 帳號認證（LDB `ELG_NEXON_USER_AUTHENTICATE_REQ` L178、換頻道 L733）

| SP | 語意 |
|---|---|
| `mup_auth_user(bDebugAuth, UserID, Password, Age, NexonSN)` | 12 欄（09 §5.2）。iOK 對應：-1 → `ERR_VERIFY_04`、-2 → `_05`、-3 → `_06`、其他 → `ERR_UNKNOWN`。空列 → iOK 維持初值。`Password` 在 `AF_NEXON_KOREA` 且非 debug 時是登入 IP，其他情況是 passwd（HK 是 OTP，見下）。舊 SQL 的商業邏輯可以參考：`bDebugAuth = 0` 時不比對密碼；`AuthLevel < 0` 且封鎖到期 → 自動解除。 |
| `mup_create_nx_user(…8 個參數)` | 只有 `dwAuthFlag == AF_NEXON_KOREA` 時才會在 `ERR_VERIFY_04` 後呼叫；其他 flag → `goto end_proc`。**HK 不會用到**（帳號已在 Channel 端建立）。 |
| `mup_verify_user_otp` → `mup_update_user_otp` | `m_bServerUseKogOTP` 時：用登入密碼（= Channel 給的 OTP）驗證，然後換新 OTP。任一個 iOK ≠ 0 → `ERR_UNKNOWN`。 |
| `mup_get_hackerlist(UserUID)` | 只在前面都成功時呼叫（L583）。0 → `HUT_NORMAL`、1 → `HUT_AGREE_HACK_USER`、2 → `HUT_DISAGREE_HACK_USER`、其他 → log。空列 → 0。TS：固定 0。 |
| `mup_get_UserUID_Count(UserUID)` | 每列 `(LogType, Count)` → `m_mapAccCountInfo`（帳號層級的累計計數）。 |
| `mup_get_second_pw_Info(UserUID)` | 換頻道路徑也會讀（L1078），只是把值帶給 GS。 |
| `mup_update_islogin(UserUID, bIsLogin)` | `DBE_UPDATE_IS_LOGIN_NOT`：iOK 只寫 log。接著對 `m_mapAccCountInfo` 每一筆呼叫 `mup_update_UserUID_Count(UserUID, Type, Count)`（iOK 也只寫 log）。 |
| `mup_get_rejected_user()`／`mup_get_TradeBlock_user()` | 封鎖清單（連線封鎖、交易封鎖）的 UserUID 列表，依 `mup_get_release_tick` 的版本號重新載入。TS：`account_block(user_uid, type)` 表，第一版是空的。 |

### 3.2 Login GameDB（開機與關係系統）

| SP | 語意 |
|---|---|
| `gup_get_PShop_info()` | Login 開機（`DBE_LOAD_PSHOP_AGENCY_REQ` L1566）：所有個人商店代理的列表（8 欄）。之後每家店用 `P_GPShopItem_SEL` 讀商品；過期的店呼叫 `gup_update_PShop_info_IsPShopOpen(UnitUID, 0)` 關閉（iOK 只寫 log）。**TS：個人商店代理不在第一版範圍 → 回 0 列。** |
| `P_GPShopItem_SEL(UnitUID)` | 代理商店的商品（27 欄）。第一版回 0 列。 |
| `P_GCouple_Info_SEL_PartnerInfo(AcceptUnitUID)` | 關係系統查詢對象資訊（iOK、Level、Class、最後登出時間），`ELG_RELATIONSHIP_INFO_REQ` 用。第一版只有在有情侶資料時才會被呼叫，所以實際上用不到；仍照簽章回傳。 |
| `P_GItem_Equipped_Item_SEL(UnitUID)` | 見 §4.1（Login 端用在關係資訊）。 |

## 4. GS GameDB：角色清單／建立／刪除／暱稱

### 4.1 角色清單（`DBE_MY_UNIT_AND_INVENTORY_INFO_LIST_REQ` GDB L8903）

依序呼叫：

1. `gup_get_user_info(UserUID, UserID)` → `nUnitSlot`。**有副作用**：舊 SQL 在 `GUser` 沒有這個 UserUID 時會先 INSERT（`USSize = 50`），然後回 `USSize`。HK 的 `CHAR_SLOT_MAX = 11`（`XSLUnit.h` L413）。→ TS：第一次時建立 `GUser`，`unit_slot = game.unitSlotsDefault`（09 §12.2 已定義的設定值）。
2. `P_GUnit_Userinfo_GET(UserUID)` → 每列一個角色（15 欄）。
   * 無效的職業（`CXSLUnit::IsValidUnitClass` 為 false）→ 跳過（L9160–9166）。
   * `OfficialMatchCnt < 10` → `m_cRank = PVPRANK_RANK_ARRANGE`（排位中）。
   * 角色數 > `nUnitSlot` 只寫 log。
3. 對每個角色：`P_GItem_Equipped_Item_SEL(UnitUID)`（16 欄，只取裝備中的物品，用 `m_sSlotID` 放進 `m_mapEquippedItem`；sockets 去掉尾端的 0）、`P_GItemSocket_Random_SEL`（同上規則）、`P_GUnitLastPosition_GET`（清單中空列 → 保持預設值）。
4. `P_GBankShare_CHK(UserUID)`：多列模式，**最後一列的 iOK 為準**；0 → `m_bSharingBank = true`。TS：銀行共用不在第一版 → 回一列 `iOK = -1`。

### 4.2 建立角色（`DBE_GAME_CREATE_UNIT_REQ` GDB L9508）

| SP | 語意 |
|---|---|
| `gup_create_unit(UserUID, Nick, Class)` | `(iOK, UnitUID, EnableDate)`。-1 → `ERR_CREATE_UNIT_00`、-2 → `_01`、-3 → `_05`、-10 → `_02`、-222 → `_06`（`EnableDate` = 可再使用日期）、-23 → `_09`（今日已建 4 隻）；其他 → 寫 log，**ACK 帶原始負值**（U1：TS 改回 `ERR_CREATE_UNIT_02`）。細節與預設技能見 09 §12.2。 |
| `gup_get_unit_info_by_unituid` | 讀回剛建的角色（必要列）。 |
| `P_GUnitPVP_Season2_GET` | 讀回 PvP 初值（必要列）。 |
| `gup_create_unit_set_promotion(UnitUID)` | 推廣角色的設定（KR 活動）。iOK ≠ 0 → `_03`。TS：交易內 no-op，回 0。 |

### 4.3 刪除角色（`DBE_GAME_DELETE_UNIT_REQ` GDB L9812）

1. `gup_get_unit_info_by_unituid` 讀角色（必要列，空列 → `ERR_SELECT_UNIT_00`），取得職業、等級、暱稱，供 ACK 與統計用。
2. 有公會時：`Query_GetGuildMemberGrade`（`gup_get_guild_member_grade`）→ 會長 → `ERR_GUILD_35`；查詢失敗 → `ERR_GUILD_19`（實際上不會發生，見 §9）。不是會長 → `gup_delete_guild_member(UnitUID, GuildUID)`：-1 → `ERR_GUILD_19`、-2 → `ERR_GUILD_26`、其他非 0 → `ERR_UNKNOWN`。
3. `gup_delete_unit(UserUID, UnitUID)`：-1 → `ERR_DELETE_UNIT_00`、-2 → `_06`、其他非 0 → `_05`。副作用（推測，依 -222 規則與舊 SQL）：角色標記刪除；暱稱寫進 `GDeletedNickNameHistory`。
4. 成功後送 `DBE_DELETE_UNIT_STAT_NOT` → `P_UnitStatistics_Delete_SET`（log）。

### 4.4 暱稱

| SP | 語意 |
|---|---|
| `gup_check_nickname(Nick)` | 只回 iOK。**改名路徑**（`DBE_CHANGE_NICK_NAME_REQ` L12515）：-1 → `ERR_RESTORE_NICK_NAME_02`、-2 → `_03`、其他／空列 → `_04`。**入口檢查路徑**（`DBE_ENTRY_POINT_CHECK_NICK_NAME_REQ` L25090）：初值 `ERR_ODBC_01`，-1 → `_02`、-2 → `_03`，**其他值原樣回傳**（default 沒有處理）。入口檢查另外會先查 `P_GDeletedNickNameHistory_SEL(Nick, iNickKeepDay)`（L25122）。TS：兩條路徑都把未知值對應到 `_04`（U1）。 |
| `gup_restore_nickname(UnitUID, Nick)` | 被刪暱稱角色（`__DELETED__`）重新命名。-1 → `ERR_RESTORE_NICK_NAME_00`、-2 → `_01`、-3 → `_02`、-4 → `_03`、-5／其他／空列 → `_04`。成功 → ACK 帶新暱稱，並送 `ELOG_CHANGE_NICK_NAME_NOT`（→ `P_StatsNickNameRestore_INS`，log；99 U1：只在真的改名時寫）。 |
| `P_GUnit_CreateCNT_GET(UserUID)` | 今日已建立的角色數（空列 → 0），放進 `m_mapCreateCharCountToday[ServerGroupID]`。和 `gup_create_unit` 的 -23 用同一個計數。TS：`SELECT COUNT(*) FROM GUnit WHERE user_uid=? AND reg_date >= 今天 00:00（UTC+8）`，**已刪除的角色也算**。 |
| `gup_get_WishList(UserUID)` | 商城願望清單 `(Slot, ItemID)`，進村莊後 client 會要求（`DBE_GET_WISH_LIST_REQ`）。TS：`MWishList` 表，第一版可以是空的。 |

### 4.5 新角色的 PvP 初值（`GUnitPVP`，D4 第 2 批的前置）

原版的初值**不在任何原始碼裡**：舊 SQL `gup_create_unit` 是 PvP 第 2 季之前的版本，不會插入 PvP 資料；C++ 建角後只用 `P_GUnitPVP_Season2_GET` 讀回 12 欄（GDB L9669–9700，沒有資料列 → `ERR_CREATE_UNIT_03`），所以初值是 MSSQL 端（SP 或表格預設值）決定的，repo 與 HK 資產都沒有。可以從程式碼推出的**限制**：

| 欄位 | 限制與來源 |
|---|---|
| `rank`（`m_cRank`） | 必須在 `PVPRANK_RANK_E`(2)..`PVPRANK_RANK_SSS`(9)。`KUserPvpManager::AdjustInitValue`（UserPvpManager.cpp L171）只寫錯誤 log；更嚴重的是 `CXSLUnit::ComputeNewPVPRank`（XSLUnit.cpp L122）對 NONE／ARRANGE 回 `PVPRANK_NONE`(0)，`UserPvpManager.cpp` L268 再拿它跟 `PE_NONE`(-1) 比 → 不相等 → 角色的牌位被設成 0，**之後永遠卡在 NONE**。排位中的顯示（`ARRANGE`）是 GS 依 `official_match < 10` 換掉的（GSUserFunction.cpp L17836／L17841、GDB L9076），不是存在 DB 裡的值。 |
| `rating`、`max_rating` | `0..3300`（`KPMV_RATING_MIN／MAX`，UserPvpManager.h L23–24；超出會被夾回來並寫 log）。牌位區間（XSLUnit.cpp L131–138）：E [0,250)、D [150,550)、C [450,950)、B [850,1350)、A [1250,1850)、S [1750,2350)、SS [2250,2950)、SSS ≥ 2850。`rank` 應該是從 E 開始用 `ComputeNewPVPRank` 走到 `rating` 所在的區間，否則第一次結算時 RPoint 會被當成升／降牌位而重設。 |
| `kfactor` | `0..500`（`KPMV_KFACTOR_MIN／MAX`）。排位期間（`official_match < 10`、非重新分配使用者）`GET_K_FACTOR` 只會在勝負跟上一場不同時 × 0.8（ServerResource `PvpMatchResultTable.lua` 第二個 `GET_K_FACTOR`），排位結束後才依 rating 改成 60／48／36／24／12（或 32）。所以初值 = 排位賽的波動幅度，**一定要 > 0**，否則排位 10 場 rating 都不會動。 |
| `apoint`、`rpoint` | `apoint ≥ 0`（`KPMV_AP_MIN`）；兩者都從 0 開始最合理。 |
| 其他 | `official_match`、`win`、`lose`、`past_season_win` = 0；`win_before`、`redistribution` = false（新角色不是重新分配使用者）。 |

第一版沒有 PvP（99 U8），這些值只會出現在角色清單／選角封包裡，client 只看 `official_match < 10` → 顯示排位中。**TS 決策（99 U11，使用者決定）**：設定 `pvp.initial = { rating: 1000, kfactor: 200 }`。建角時寫入 `rating = max_rating = 1000`、`kfactor = 200`、`rank = computeNewPvpRank(RANK_E, rating)`（1000 → `PVPRANK_RANK_B`(5)），其餘欄位 0／false。設定值超出上表範圍時，啟動就報錯，不會默默夾回來。K = 200 時排位賽第一場的變動約 ±100（`K × (結果 − 期望勝率)`，雙方同分時期望勝率 0.5），勝負交替時每次 × 0.8。

## 5. GS GameDB：`Query_SelectUnit`（GDB L626–3598）

依原始呼叫順序。「→ 欄位」是寫進 ACK 的欄位，完整對照見 09 §13.2。

| # | SP | 空列 | iOK／特殊處理 |
|---|---|---|---|
| 1 | `gup_select_unit_new(UnitUID, UserUID)` | `_05` | `(iOK, CreateDate, LastLoginDate, SupplyCnt, Quantity)`。-10 → `ERR_SELECT_UNIT_07` + `m_nWrongUnitUID`（角色不屬於這個帳號）；其他非 0 → `_00`。**副作用**（推測，依欄位名與 log 事件名）：更新最後登入時間、每日發放復活石（SupplyCnt = 應發數量，Quantity = 發放後持有數）。`Quantity < SupplyCnt` → `ELOG_UPDATE_STONE_NOT`（log）。 |
| 2 | `gup_get_unit_info_by_unituid` | `_00` | 讀完設 `m_iOK = NET_OK`（L844）。 |
| 3 | `P_GSkill_Expand_SEL` | 1／1 | 見 §1。 |
| 4 | `P_GUnitLastPosition_GET` | `_05` | `(MapID, LastTouchLine, LastPosValue)`。MapID 40000–40027（戰場）在 TS 版換成該戰場的 `RETURN_VILLAGE_ID`（99 U8）。 |
| 5 | `P_GUnitPlayInfo_SEL` | `_05` | `(MaxHP, CurHP, MaxMP, CurMP, HyperGage, CharAbilCount)` → `m_kGamePlayStatus`（`CharAbilType` 由職業決定，不在 DB）。**新角色存全 0**：HK 開了 `SERV_CREATE_UNIT_INIT_STAT`，`KUserUnitManager::Init`（UserUnitManager.cpp L31）看到 `MaxHP <= 0` 就當成第一次登入，填 MP 300／300、HP = BaseHP；否則只把 MaxHP 改成 BaseHP。 |
| 6 | `P_GCoolTime_SEL` | 0 列 | 每列 `(Type, Slot, CoolTime)`：`CTT_SKILL`／`CTT_QUICK_SLOT`／`CTT_RIDING_PET`。 |
| 7 | `P_GUnitPVP_Season2_GET` | `_05` | 12 欄。 |
| 8 | `gup_get_unit_lastpoint` | `_05` | `m_iRealDataED`。GS 會比對 ED：非 GM 且不一致 → 視為駭客踢除（09 §13.3 第 5 點）。**TS：`GUnit.ed` 只有一份，SP 回同一個值。** |
| 9 | `gup_get_dungeon_clear` | 0 列 | `(DungeonID, MaxScore, MaxTotalRank, ClearTime)`。 |
| 10 | `gup_get_tc_clear` | 0 列 | 訓練所 `(TCID, ClearTime)`。 |
| 11 | `P_GEventDungeonData_GET` | 0 列 | `(DungeonID, PlayCnt, ClearCnt)` → `m_mapDungeonPlay`。 |
| 12 | `gup_get_resurrection_stone` | `_03` | 持有數。 |
| 13 | `gup_get_resurrection_stone_autopay` | `_03` | `(自動補給數, 最後補給日)`。 |
| 14 | `P_GEventEndYear_GET`／`P_GEventNewYear_GET`／`P_GEventElesisClassChange_GET` | 預設 | 只在 `m_setCodeEventScriptID` 有 `CEI_OLD_YEAR_EVENT_2013`／`CEI_NEW_YEAR_EVENT_2014`／`CEI_CHECK_POWER` 時呼叫（09 §7.1、§11.5）。EndYear 預設 = 目前等級（L1651）。TS：沒有開活動就不呼叫；有開時讀 `GEventCode` 表。 |
| 15 | `gup_get_quest_list` | 0 列 | 進行中任務 `(QuestID, 5 個 clear byte)`。 |
| 16 | `gup_get_quest_complete_list`／`gup_get_quest_Repeat_complete_list` | 0 列 | `(QuestID, CompleteDate)`，`m_iCompleteCount = 1`。兩份清單接在一起。 |
| 17 | `gup_get_title_list` | 0 列 | `(TitleID, EndDate, bEquipped)`。**多個稱號都標記為裝備中** → 保留第一個，`bResetTitle`：`gup_update_title_hang(Unit, 0, 0)`（全部卸下）再 `gup_update_title_hang(Unit, 0, 第一個 ID)`；iOK 只寫 log。 |
| 18 | `gup_get_title_mission_list` | 0 列 | `(MissionID, 5 個 smallint)`；已擁有該稱號 → 跳過。 |
| 19 | `gup_get_cash_skill_point_info` | 預設 | 見 §1。 |
| 20 | `gup_get_unsealed_skill_info` | 0 列 | 已解封的技能 ID。 |
| 21 | `P_GSkill_New_SEL` | 0 列 | `(SkillID, Level, CSPoint, Page)`；只收 `ID > 0 && Level > 0`。**`Page > 目前頁數` 就 push 一個新頁**（不管 Page 實際是幾，例如只有第 3 頁的技能也會變成第 1 頁）→ TS SP 必須 `ORDER BY page`，而且頁碼要連續。最後補空頁到可用頁數。 |
| 22 | `P_GSkillSlot_New_SEL` → 必要時 `P_GSkillSlot_New_INS` | 0 列 | A 組 `(4 個 ID, Page)`；頁碼超出範圍 → 忽略。**完全沒有有效列** → 4 格 `Init()`，每頁呼叫 `INS(Unit, 0,0,0,0, Page)`（upsert），iOK ≠ 0 → §0.2。目前頁的資料同時寫進 `m_UnitSkillData`。 |
| 23 | `P_GSkillSlot2_New_SEL` | 預設 | B 組 `(4 個 ID, Page, EndDate)`。 |
| 24 | `gup_get_notecnt`、`gup_get_note` | 0 | 技能筆記最大頁數；`(Page, MemoID)`。 |
| 25 | `P_GDenyOption_SEL` | `ERR_COMMUNITY_OPT_02` | 6 個 tinyint（好友、公會邀請、組隊、個人交易、情侶、PvP 練習）。 |
| 26 | `gup_select_blacklist` | 0 列 | 聊天黑名單 `(UnitUID, Nick)`。 |
| 27 | `gup_select_30min` | 0 列 | 有舊 SQL（`GIs30min`）。 |
| 28 | `P_GAdvertisementEvent_SEL(UserUID)` | 0 列 | 已看過的廣告活動 UID。 |
| 29 | `gup_select_event_account_nor(UserUID)`、`gup_get_remaintime(UnitUID)`、`gup_select_event_account_acc(UserUID)` | 0 列 | 連線時間活動：`(EventUID, EventTime)`；累積時間 `(EventUID, Cumulative)`（角色、帳號各一份）。 |
| 30 | `gup_friend_get_list`、`gup_friend_get_group_list`、`gup_friend_get_message` | 0 列 | 好友 `(UID, Nick, Group, Status)`，位置一律先設為離線；群組 `(Group, Name)`；好友訊息 `(UID, Nick, Type, Msg, RegDate)`。 |
| 31 | `gup_get_rank_myrecord` | 0 列 | 赫尼爾排名紀錄 `(StageCount, PlayTime, Level, Class, RegDate)`；UnitUID 與暱稱由 GS 補上。 |
| 32 | `gup_get_my_guild_info` → `gup_get_guild_member_grade` | 不是公會成員 | `(GuildUID, GuildName)`；`GuildUID > 0` 才查等級 `(Grade, Honor)`。`Grade == -1 \|\| Honor == -1` → 兩者歸 0（Grade 是 `u_char`，`== -1` 永遠不成立，§9）。 |
| 33 | `gup_get_pet_list` | 0 列 | 15 欄。召喚中的寵物 → `m_iSummonedPetUID`（超過一隻只寫 log，後面的蓋掉前面的）；`DestroyDate` 不是空字串而且已過期 → 視為沒有召喚。 |
| 34 | `gup_get_Character_Count` | 0 列 | 角色層級的累計計數 `(LogType, Count)` → `m_mapCharGameCount`。 |
| 35 | `P_GPShopInfo_SEL_ShopCheck` | 預設 | 代理商店狀態。 |
| 36 | `gup_get_henir_reward_cnt(Unit, Now)` | `_05` | `(iOK, Normal, Premium, Event)`；SP 內部依 Now 重置每日次數。iOK：0 → OK；-1／-2／-3／其他 → 全部 `_05`。 |
| 37 | `P_GVIPTicket_SEL` | 0 | `(VipEndDate, VipRegDate, Period)` → 傳送 VIP 到期時間。 |
| 38 | `P_GCouple_Info_SEL` | SOLO | `RT_SOLO` → 清空對象；否則把結婚日、最後獎勵日轉成 `time_t`。 |
| 39 | `P_GEventTradeCount_GET` | 0 | 交易次數活動。 |
| — | `Query_GetInventory`（L3604） | — | 依序：`gup_get_inventory_size`（`(Category, Slots)`）、`gup_get_item_list_pet`（`(ItemUID, PetUID)`）、`gup_get_attribute`（`(ItemUID, Slot 1..3, AttribID)` → `m_cAttribEnchant0..2`）、`gup_get_item_list_seal`（`(ItemUID, SealData)`）、`P_GItemSocket_Random_SEL`、`P_GItem_ItemList_SEL`（16 欄，全部物品）。`ST_PET` 類別的物品如果找不到所屬寵物 → 丟棄；其他依 `ItemUID` 放進結果。**只有 DO_QUERY 失敗才會回 false**，空背包是正常的。 |

## 6. GS AccountDB

### 6.1 選角／建角附帶（ADB L608、L670、L903）

* `GetMessengerSN` = `mup_get_MessengerSN(ServerGroupID, UnitUID)`：初值 `ERR_ODBC_01`，空列 → `ERR_SELECT_UNIT_04`。
* 選角時 serial 為 0 → `mup_insert_MessengerSN(UserUID, ServerGroupID, UnitUID)`：失敗 → `m_iOK = NET_OK`（serial 保持 0，**照樣成功**）；成功 → 再讀一次。
* 建角時 `mup_insert_MessengerSN` 失敗 → `ERR_CREATE_UNIT_07`。
* **TS：Nexon messenger 不存在，`m_uiKNMSerialNum` 一律 0，三個 SP 都不實作**（09 §12.8；99 U1 的「MessengerSN 失敗 → 32」只在保留查詢時才有意義，TS 版不會失敗）。
* 帳號任務：`P_MQuests_Complete_GET`、`P_MQuests_Repeat_GET`（`(QuestID, Date)`，`m_iCompleteCount = 1`）、`P_MQuests_GET`（`(QuestID, 5 個 clear byte)`）。和角色任務格式相同，只是以 UserUID 為 key（`MQuests*` 表）。

### 6.2 其他

| SP | 語意 |
|---|---|
| `mup_update_login_time(UserUID)` | `DBE_UPDATE_LOGIN_TIME_NOT`，iOK 只寫 log。 |
| `mup_update_isrecommend(UserUID)` | `DBE_RECOMMEND_USER_NOT`（建角後、帳號還沒設定推薦人時），iOK 只寫 log。副作用：`MUser.is_recommend = 1`。 |
| `mup_get_Comebackuser_info(UserUID)` | `(bIsComeBack, BuffEndDate)`；到期日已過 → false。 |
| `mup_get_comeback_logout(UserUID)` | 最後連線日；非空時用 `CheckIsComeBackUser` 判斷是否為回歸玩家（GS 端的條件表）。不是回歸玩家但 DB 標記為是 → `mup_update_Comebackuser_finish(UserUID)`（iOK 只寫 log）。**TS：回歸玩家活動不在第一版；`mup_get_comeback_logout` 回空字串，其他兩個回「不是」。** |
| `mup_get_second_pw_Info(UserUID)` | `(bUse, SecondPW, FailedCount, LastAuthDate)`；`bUse && FailedCount >= 10` → `ERR_SECOND_SECURITY_AUTH_FAILED_LIMIT`。 |
| `mup_create_second_pw`／`mup_delete_second_pw`／`mup_update_second_pw` | iOK 直接放進 ACK。 |
| `mup_update_second_pw_authsuccess(UserUID, Now)` | `(iOK, Now)`。 |
| `mup_update_second_pw_authfailed(UserUID)` | `(iOK, FailedCount)`；FailedCount 超過 10 時改成 10。 |
| `P_MUserKeyBoard_GET(UserUID)` | 每列 `(iResult, Key, Value)`；`iResult == -1` = 沒有資料（忽略），其他非 0 → 錯誤碼放進 ACK。初值 `NET_OK`。 |
| `P_MChatOption_GET(UserUID)` | 每列 `(iResult, Index, Value)`，規則同上。 |

**第二組密碼**：99 U6 決定預設關閉。`mup_get_second_pw_Info` 回 `bUse = 0`，其他 SP 照簽章實作（`MSecondPW` 表），供日後開啟。

## 7. GS LogDB／開機

* **開機（`DBE_SERVER_ON_REQ` GLDB L849）**：`P_LServerList_By_PublicIP_SEL`（自己的 `KServerInfo`，空列 → `ERR_VERIFY_02`）、`P_LCenterProxy_*`／`P_LLoginProxy_*`／`P_LGlobalProxy_By_ServerSetID_SEL`（`(ProxyID, IP, Port)` 列表）、`P_LServerList_UPD(Group, UID, 1)`（上線旗標；iOK ≠ 0 → `ERR_VERIFY_08`）、`P_LChannelList_By_ServerUID_SEL`（ChannelID，空列或 ≤ 0 → `ERR_VERIFY_15`）、`P_LChannelReward_SEL`（§2.1）。→ **TS：單一程序（99 U3），全部由設定檔決定，開機時不查 DB**；保留這些 SP 只是為了讓 `log.db` 的伺服器表可供查詢（07 §4.3.1）。
* **log 類**：`P_LCharLvUp_SET`（升級）、`P_LCharacterLog_INS`（17 個參數的角色 log）、`P_StatsNickNameRestore_INS`、`P_UnitStatistics_Delete_SET`、`ELOG_UPDATE_STONE_NOT` → 結果只寫 log，TS 寫進 `LGenericLog`（07 §4.3）。

## 8. SQLite schema（第 1 批）

命名延續 07 §4.2（G* = game.db、M* = account.db、L* = log.db）。時間欄位一律存 UTC epoch 秒，輸出時轉成 `YYYY-MM-DD HH:MM:SS`（UTC+8，07 §2.2 D2）；`'2000-01-01 00:00:00'`（UTC+8）對應 epoch `946684800 − 8×3600 = 946656000`，由輸出層處理。

### 8.1 account.db

```sql
CREATE TABLE MUser (
  user_uid      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash       TEXT NOT NULL,              -- A1-a：argon2id（Bun.password）
  name          TEXT NOT NULL DEFAULT '',
  auth_level    INTEGER NOT NULL DEFAULT 0, -- <0 = 封鎖
  block_end     INTEGER,                    -- NULL = 無
  block_reason  TEXT,
  internal_user INTEGER NOT NULL DEFAULT 0,
  play_guide    INTEGER NOT NULL DEFAULT 1,
  is_recommend  INTEGER NOT NULL DEFAULT 0,
  guest_user    INTEGER NOT NULL DEFAULT 0,
  otp           TEXT,                       -- 一次性，verify 後換新
  is_login      INTEGER NOT NULL DEFAULT 0,
  reg_date      INTEGER NOT NULL,
  last_login    INTEGER
);
CREATE TABLE MUserCount   (user_uid INTEGER, log_type INTEGER, value INTEGER, PRIMARY KEY(user_uid, log_type));
CREATE TABLE MSecondPW    (user_uid INTEGER PRIMARY KEY, use INTEGER NOT NULL DEFAULT 0, pw TEXT, failed INTEGER NOT NULL DEFAULT 0, last_auth INTEGER);
CREATE TABLE MChatOption  (user_uid INTEGER, idx INTEGER, value INTEGER, PRIMARY KEY(user_uid, idx));
CREATE TABLE MUserKeyBoard(user_uid INTEGER, key INTEGER, value INTEGER, PRIMARY KEY(user_uid, key));
CREATE TABLE MQuests      (user_uid INTEGER, quest_id INTEGER, c0 INTEGER, c1 INTEGER, c2 INTEGER, c3 INTEGER, c4 INTEGER, PRIMARY KEY(user_uid, quest_id));
CREATE TABLE MQuestsComplete(user_uid INTEGER, quest_id INTEGER, complete_date INTEGER, repeat INTEGER NOT NULL, PRIMARY KEY(user_uid, quest_id));
CREATE TABLE MWishList    (user_uid INTEGER, slot INTEGER, item_id INTEGER, PRIMARY KEY(user_uid, slot));
CREATE TABLE account_block(user_uid INTEGER, type INTEGER, PRIMARY KEY(user_uid, type));   -- rejected / trade block
CREATE TABLE machine_block(machine_id TEXT PRIMARY KEY);                                  -- 99 U6
CREATE TABLE release_tick (type INTEGER PRIMARY KEY, tick INTEGER NOT NULL);
```

### 8.2 game.db（角色核心）

```sql
CREATE TABLE GUser (user_uid INTEGER PRIMARY KEY, user_id TEXT, unit_slot INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, reg_date INTEGER);
CREATE TABLE GUnit (
  unit_uid INTEGER PRIMARY KEY AUTOINCREMENT,   -- 低 40 位（07 §4.1-6）
  user_uid INTEGER NOT NULL, unit_class INTEGER NOT NULL,
  exp INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 1, ed INTEGER NOT NULL DEFAULT 0,
  base_hp INTEGER, atk_p INTEGER, atk_m INTEGER, def_p INTEGER, def_m INTEGER,
  spoint INTEGER NOT NULL DEFAULT 1, spirit INTEGER NOT NULL, spirit_updated INTEGER NOT NULL DEFAULT 0,
  recommend_unit_uid INTEGER NOT NULL DEFAULT 0,
  map_id INTEGER NOT NULL DEFAULT 20000, last_touch_line INTEGER NOT NULL DEFAULT 0, last_pos_value INTEGER NOT NULL DEFAULT 0,
  max_hp INTEGER NOT NULL DEFAULT 0, cur_hp INTEGER NOT NULL DEFAULT 0, max_mp INTEGER NOT NULL DEFAULT 0,
  cur_mp INTEGER NOT NULL DEFAULT 0, hyper INTEGER NOT NULL DEFAULT 0, char_abil INTEGER NOT NULL DEFAULT 0,  -- P_GUnitPlayInfo_SEL
  skill_pages INTEGER NOT NULL DEFAULT 1, active_skill_page INTEGER NOT NULL DEFAULT 1,                   -- P_GSkill_Expand_SEL
  cs_point INTEGER NOT NULL DEFAULT 0, max_cs_point INTEGER NOT NULL DEFAULT 0, cs_end INTEGER,           -- cash skill point
  note_max_page INTEGER NOT NULL DEFAULT 0,
  res_stone INTEGER NOT NULL DEFAULT 0, res_autopay INTEGER NOT NULL DEFAULT 0, res_autopay_date INTEGER, res_supply_date INTEGER,
  deny_opt BLOB NOT NULL DEFAULT x'010101010000',                                                         -- 6 bytes（舊 SQL：Q1..4 = 1）
  reg_date INTEGER NOT NULL, last_login INTEGER, deleted INTEGER NOT NULL DEFAULT 0, del_date INTEGER
);
CREATE TABLE GUnitNickName (unit_uid INTEGER PRIMARY KEY, nick TEXT NOT NULL UNIQUE);   -- 1..12 bytes cp950（99 U6）
CREATE TABLE GDeletedNickNameHistory (nick TEXT, unit_uid INTEGER, reg_date INTEGER);
CREATE TABLE GUnitPVP (unit_uid INTEGER PRIMARY KEY, official_match INTEGER DEFAULT 0, rating INTEGER, max_rating INTEGER,
  rpoint INTEGER DEFAULT 0, apoint INTEGER DEFAULT 0, win_before INTEGER DEFAULT 0, rank INTEGER, win INTEGER DEFAULT 0,
  lose INTEGER DEFAULT 0, kfactor REAL, redistribution INTEGER DEFAULT 0, past_season_win INTEGER DEFAULT 0);
CREATE TABLE GSkill     (unit_uid INTEGER, page INTEGER, skill_id INTEGER, level INTEGER, cs_point INTEGER, PRIMARY KEY(unit_uid, page, skill_id));
CREATE TABLE GSkillSlot (unit_uid INTEGER, page INTEGER, b INTEGER, s0 INTEGER, s1 INTEGER, s2 INTEGER, s3 INTEGER, end_date INTEGER, PRIMARY KEY(unit_uid, page, b));
CREATE TABLE GSkillUnsealed(unit_uid INTEGER, skill_id INTEGER, PRIMARY KEY(unit_uid, skill_id));
CREATE TABLE GSkillNote (unit_uid INTEGER, page INTEGER, memo_id INTEGER, PRIMARY KEY(unit_uid, page));
CREATE TABLE GCoolTime  (unit_uid INTEGER, type INTEGER, slot INTEGER, cooltime INTEGER, PRIMARY KEY(unit_uid, type, slot));
CREATE TABLE GHenirReward(unit_uid INTEGER PRIMARY KEY, normal INTEGER DEFAULT 0, premium INTEGER DEFAULT 0, event INTEGER DEFAULT 0, reset_date INTEGER);
CREATE TABLE GQuests    (unit_uid INTEGER, quest_id INTEGER, c0 INTEGER, c1 INTEGER, c2 INTEGER, c3 INTEGER, c4 INTEGER, PRIMARY KEY(unit_uid, quest_id));
CREATE TABLE GQuestsComplete(unit_uid INTEGER, quest_id INTEGER, complete_date INTEGER, repeat INTEGER NOT NULL, PRIMARY KEY(unit_uid, quest_id));
CREATE TABLE GTitle     (unit_uid INTEGER, title_id INTEGER, end_date INTEGER, equipped INTEGER DEFAULT 0, PRIMARY KEY(unit_uid, title_id));
CREATE TABLE GTitleMission(unit_uid INTEGER, mission_id INTEGER, s0 INTEGER, s1 INTEGER, s2 INTEGER, s3 INTEGER, s4 INTEGER, PRIMARY KEY(unit_uid, mission_id));
CREATE TABLE GDungeonClear(unit_uid INTEGER, dungeon_id INTEGER, max_score INTEGER, max_rank INTEGER, clear_time INTEGER, PRIMARY KEY(unit_uid, dungeon_id));
CREATE TABLE GTCClear   (unit_uid INTEGER, tc_id INTEGER, clear_time INTEGER, PRIMARY KEY(unit_uid, tc_id));
CREATE TABLE GInventorySize(unit_uid INTEGER, category INTEGER, slots INTEGER, PRIMARY KEY(unit_uid, category));
CREATE TABLE GItem (
  item_uid INTEGER PRIMARY KEY AUTOINCREMENT, unit_uid INTEGER NOT NULL, item_id INTEGER NOT NULL,
  usage_type INTEGER NOT NULL, quantity INTEGER NOT NULL DEFAULT 1, endurance INTEGER NOT NULL DEFAULT 0,
  period INTEGER NOT NULL DEFAULT 0, expire INTEGER, enchant INTEGER NOT NULL DEFAULT 0,
  sock0 INTEGER DEFAULT 0, sock1 INTEGER DEFAULT 0, sock2 INTEGER DEFAULT 0, sock3 INTEGER DEFAULT 0, sock4 INTEGER DEFAULT 0,
  rsock0 INTEGER DEFAULT 0, rsock1 INTEGER DEFAULT 0, rsock2 INTEGER DEFAULT 0, rsock3 INTEGER DEFAULT 0, rsock4 INTEGER DEFAULT 0,
  expanded_socket INTEGER DEFAULT 0, attr1 INTEGER DEFAULT 0, attr2 INTEGER DEFAULT 0, attr3 INTEGER DEFAULT 0,
  seal INTEGER DEFAULT 0, pet_uid INTEGER, slot_category INTEGER NOT NULL, slot_id INTEGER NOT NULL, deleted INTEGER DEFAULT 0
);
CREATE INDEX GItem_unit ON GItem(unit_uid, deleted);
CREATE TABLE GChatBlackList(unit_uid INTEGER, target_uid INTEGER, PRIMARY KEY(unit_uid, target_uid));
CREATE TABLE GCharCount (unit_uid INTEGER, log_type INTEGER, value INTEGER, PRIMARY KEY(unit_uid, log_type));
```

`P_GItem_ItemList_SEL`／`P_GItem_Equipped_Item_SEL`／`P_GItemSocket_Random_SEL`／`gup_get_attribute`／`gup_get_item_list_seal`／`gup_get_item_list_pet` 都是 `GItem` 的投影（`gup_get_attribute` 對每個非 0 的 `attrN` 輸出一列 `(item_uid, N, attrN)`）。`P_GItem_Equipped_Item_SEL` = `slot_category = ST_E_EQUIP` 的列。

**第一版回 0 列、暫不建表的領域**（之後實作時再加表，SP 簽章不變）：好友／好友訊息、公會、寵物、個人商店代理、情侶、VIP 傳送券、赫尼爾排名、活動（廣告、連線時間、新年、Elesis、交易次數、活動地城）、技能 B 組到期、`gup_select_30min`。

### 8.3 建角交易（取代 `gup_create_unit` + `…_set_promotion`）

```ts
db.transaction(() => {
  const u = GUser.get(userUid);                    // 不存在 → iOK -1（gup_get_user_info 會先建，正常不會發生）
  if (u.deleted) return { iOK: -1 };
  if (aliveUnits(userUid) >= u.unit_slot) return { iOK: -3 };
  if (nickExists(nick)) return { iOK: -2 };        // COLLATE NOCASE（SQL Server 預設 CI 定序；只影響 ASCII）
  const del = deletedNickWithin(nick, 14 * 86400);  if (del) return { iOK: -222, enableDate: del + 14 * 86400 };
  if (createdToday(userUid) >= cfg.gameplay.createUnitPerDay) return { iOK: -23 };
  // 能力值欄位寫 0：GS 每次都會加上 StatTable(職業, 等級)（09 §12.2 的 DBE_ACCOUNT_CREATE_UNIT_ACK、§13.3-4），
  // DB 欄位只存「額外加成」；寫入 Lv1 的表值會變成雙倍
  const uid = GUnit.insert({ user_uid, unit_class, exp: 0, level: 1, ed: 0, stats: 0, spoint: 1, spirit: cfg.gameplay.startSpirit, map_id: 20000, deny_opt: DENY_DEFAULT, reg_date: now });
  GUnitNickName.insert(uid, nick);
  GUnitPVP.insert(uid, pvpInitial(cfg.pvp.initial)); // 必要列；rating=max_rating=1000、kfactor=200、rank=B（§4.5、99 U11）
  GHenirReward.insert(uid);
  GQuests.insert(uid, 13, [1,0,0,0,0]);            // 舊 SQL 的新手任務
  for (const s of defaultSkills(unitClass)) GSkill.insert(uid, 1, s, 1, 0);
  GSkillSlot.insert(uid, 1, 0, special, active, 0, 0); // A 組 = AddDefaultSkill 的前兩個 ID（type 7 特殊主動、type 6 主動），99 M4
  return { iOK: 0, unitUid: uid, enableDate: null };
})();
```

## 9. 原版缺陷與 TS 決策（依 99 U1：全修、沒有相容開關）

| # | 原版行為 | TS |
|---|---|---|
| 1 | `P_GSkillSlot_New_INS` 失敗 → `return false` 但 `m_iOK` 仍是 `NET_OK`，選角成功但資料不完整（§0.2） | 回 `ERR_SELECT_UNIT_05` |
| 2 | `u_char ucGuildMemberGrade == -1` 永遠不成立（`Query_GetGuildMemberGrade` 一律回 true；選角時只有 Honor == -1 才會歸 0） | SP 不回 -1；公會不在第一版，等實作公會時改成明確的 iOK 欄位 |
| 3 | 入口檢查暱稱：`gup_check_nickname` 的未知值原樣回傳（L25141） | 對應到 `ERR_RESTORE_NICK_NAME_04` |
| 4 | `gup_create_unit` 未知值原樣回傳 | `ERR_CREATE_UNIT_02` |
| 5 | `P_GSkill_New_SEL`：頁碼不連續或沒排序時，技能會被放到錯的頁 | SP `ORDER BY page, skill_id`，寫入端保證頁碼 1..N 連續 |
| 6 | `gup_get_pet_list`：多隻召喚中的寵物，後面的蓋掉前面的 | 寫入端保證最多一隻召喚中 |
| 7 | `mup_insert_MessengerSN` 失敗仍回 OK | 不實作（serial 固定 0） |
| 8 | `P_GBankShare_CHK` 多列時以最後一列為準 | 只回一列 |
| 9 | `mup_auth_global_user` 在 KOGOTP 路徑少了 -7 的對應 | 本地帳號不會回 -7 |
| 10 | OTP 驗證 fail-open：`mup_verify_user_otp` 沒有資料列或查詢失敗時，`m_iOK` 保留前一步的 `NET_OK` → 不驗證 OTP 就登入成功（Channel KOGOTP CADB L416、Login LDB L483） | 驗證函式只回 `true／false`；不是明確的 `true` 一律 `ERR_UNKNOWN`（與 OTP 錯誤相同），DB 例外也一樣 |
| 11 | `mup_update_user_otp` 沒有資料列或查詢失敗 → 仍回成功，但新 OTP 沒存（Channel 兩條路徑、Login） | 寫入失敗 → `ERR_UNKNOWN`；先寫入、成功後才把新 OTP 放進 ACK |
| 12 | Channel 的 `mup_update_user_otp`／`mup_create_global_user` iOK ≠ 0 時，ACK 直接帶 SP 原值（例如 -1），不是 NetError 碼 | 改成 `ERR_UNKNOWN` |
| 13 | 任何 `DO_QUERY` 失敗都 `goto end_proc`，送出的是**當下的** `m_iOK`（可能是 `NET_OK`）；這是 #10、#11 的共同原因，只要 handler 在某個 SP 之前已經把 `m_iOK` 設成 `NET_OK`，就有同樣的問題（選角例外：`Query_SelectUnit` 失敗時另外設 `_05`，見 §0.2） | TS 的 SP 層丟例外，handler 的最外層一律轉成該 handler 的失敗碼（找不到明確失敗碼時用 `ERR_UNKNOWN`）；不會因為 DB 錯誤而回成功 |

## 10. TS 實作要點

* 每個 SP 一個函式（07 §4.1-1）：`sp.gup_select_unit_new(unitUid, userUid): Row | null`。回 `null` = 空列；欄位值 `null` = 保留呼叫端預設值（`fetchInto`）。
* handler 照 C++ 的順序與分支寫，錯誤碼照本文件；**不要把多個 SP 合併成一個查詢**，否則空列與錯誤碼的對應會跑掉（09 §13.2 的表只是欄位來源，不是實作順序）。
* 「回 0 列」的 SP（§8.2 最後一段）統一用 `sp.empty()`，`sp_flow.py` 的清單就是待辦清單。
* 驗證：`tools/sp_flow.py --list data/sp_flow_login_entries.txt --tsv` 可以和 TS 端註冊的 SP 名稱做 diff，確認沒有漏掉。
