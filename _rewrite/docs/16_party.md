# 16 · 隊伍與多人地城（milestone 4）

> 狀態：**已實作**（2026-12-05）。範圍依使用者決定 U18 = 隊伍 + 多人地城（完整）：建立／邀請／離開隊伍、隊長設定（地城、人數、道具分配、等級限制、換隊長、踢人）、準備、隊長開始地城、多人同房、EXP／ED 隊伍加成、MVP、多人結算。
>
> 行號基準：`/tmp/hksrc/KncWX2Server`（HK 版 unifdef 後的原始碼，見 00「原始碼行號的基準」）。Center 的隊伍在同一個程序裡（U3），GS 送 EPM_* 給 Center 的地方改成直接呼叫 `PartyManager`，Center 送回 GS 的 EPM_* 改成呼叫 `PartyGS` 介面。

## 1. 結構

| 原版 | TS | 說明 |
|---|---|---|
| `KCnPartyManager`／`KCnParty`／`KCnPartyUserManager`（NewCnParty.cpp、CnPartyUserManager.cpp） | `src/game/party.ts` 的 `PartyManager`／`Party`／`PartyMember` | FSM、成員與候選人、計時器、所有 EPM_* 處理 |
| GS 端（GSUserNewParty.cpp、NewPartyListManager.cpp） | `src/game/gameserver.ts`「milestone 4: party」一節 | EGS_* 檢查、`PartyGS`（EPM_* 的 GS 處理）、開房 |
| `KField::SetParty`（Field.cpp） | `src/game/field.ts` `Field.setParty` | 隊員在 field 上互相可見、`EGS_UPDATE_PARTY_UID_NOT` |
| `KDungeonRoom` 的 `ERM_PARTY_OPEN_DUNGEON_ROOM_REQ` | `src/game/room.ts` `DungeonRoom.partyOpen` | 多人開房 + 倒數 |
| `KRoomUserManager` 加成、`ResultProcess` MVP | `room.ts` `partyBonus`、`result.ts` | §3 |

GSUser 新增 `partyUid`、`candidatePartyUid`（`m_kUserPartyManager`）與 `partyMembers`（field 用的隊員清單）。`SelectedUnit.denyParty` 來自 `GUnit.deny_opt[2]`（`KDenyOptions`：0 = DOS_ON = 拒絕，預設 1 = 允許）。

## 2. 隊伍

### 2.1 FSM 與計時器

`KCnPartyFSM`：`S_INIT` → `S_MAKING_PARTY`（邀請第一個人時）→ `S_WAIT`（第一個人接受）→ `S_CHECK_PLAY_CONDITION` → `S_ACCEPT_FOR_PLAY` → `S_PREPARE_FOR_PLAY` → `S_WAIT`；成員 ≤ 1 時 `S_CLOSE`（`CloseParty`）。`KCnParty::Tick`（NewCnParty.cpp L179）與 `KCnPartyUserManager::Tick`（CnPartyUserManager.cpp L25）由 `PartyManager.tick()` 每 200 ms 執行：

| 計時 | 時間 | 逾時 |
|---|---|---|
| 候選人（`PARTY_INVITE_TIME_LIMIT`，XSLPartyManager.h） | 7 s | 邀請者收到 `EGS_INVITE_PARTY_DENY_NOT{ERR_PARTY_19}`，候選人移除 |
| `TE_FIRST_INVITE`（S_MAKING_PARTY） | 7 s | `CloseParty( NOT_CLOSE_PARTY_REASON_02 )` |
| `TE_CHECK_PLAY_CONDITION` | 5 s | 隊長 `EGS_QUICK_START_DUNGEON_GAME_ACK{ERR_PARTY_45}`，回 S_WAIT（M4-8） |
| `TE_ACCEPT_FOR_PLAY` | 10 s | 全員 `EGS_PARTY_GAME_START_FAILED_NOT{NOT_PARTY_GAME_START_FAILED_01}` |
| `TE_PREPARE_FOR_PLAY` | 5 s | 全員 `EGS_PARTY_GAME_START_FAILED_NOT{ERR_PARTY_23}` |

v1 只有一個程序，GS 的檢查是同步呼叫，所以 CHECK 與 PREPARE 階段會立刻結束；真正會逾時的只有等待隊員同意（M4-9）。

隊伍規則：最多 4 人（`PE_MAX_PARTY_NUM`）；隊伍名稱 `자동생성파티`；`KPartyInfo()` 預設 public、`m_cGetItemType` = 1；隊長換人時由 UID 最小的成員接任（`m_mapMember` 的第一個）。除了開始遊戲以外的 Center 處理都要求 `S_WAIT`（否則 `ERR_WRONG_STATE_00`）。GS 端沒有隊伍時一律回 `ERR_PARTY_03`（離開回 `ERR_PARTY_01`）。

### 2.2 `KPartyUserInfo`（`GetPartyUserInfo`）

GSUID、頻道、FieldUID、UnitUID、class、暱稱、等級、狀態（在村莊 = 1、`m_iStateCode` = MapID；在地城房 = 7、`m_iStateCode` = 地城 ID + 難度）、rank／官方賽次數／rating、P2P 的外部與內部 IP／port。`m_bHost`／`m_bReady` 由 Center 填入。

### 2.3 邀請：`EGS_INVITE_PARTY_REQ`（GSUserNewParty.cpp L30）

GS 依序檢查：

1. 邀請者在地城房（含倒數）→ `ERR_PARTY_48`（PvP／訓練房 49／56 不在 v1）。
2. 邀請者沒有隊伍：本身是別隊的候選人 → `ERR_PARTY_60`。有隊伍：找不到 → `ERR_BATTLEFIELD_12`；成員 + 候選人已滿 → `ERR_PARTY_52`。
3. 找受邀者（`ELG_INVITE_PARTY_FIND_RECEIVER_ACK` L275；v1 只有一個 GS）：以 UnitUID 找，不在線 → `ERR_PARTY_07`；以暱稱找（不分大小寫），不在線時暱稱存在 → `ERR_SEARCH_UNIT_03`，不存在 → `ERR_SEARCH_UNIT_04`。
4. 受邀者：自己 → `ERR_PARTY_12`（M4-4）；GM（邀請者不是 GM）→ `ERR_GM_CHAR_DENY_00`；拒絕邀請選項 → `ERR_PARTY_19`；已是候選人 → `ERR_PARTY_60`；已在隊伍 → `ERR_PARTY_54`；在地城房 → `ERR_PARTY_50`。

沒有隊伍 → `EPM_CREATE_PARTY_BY_INVITE_REQ`（NewCnParty.cpp L979）：建立隊伍（S_MAKING_PARTY，邀請者為隊長，`m_cPartyType` 固定 `PT_DUNGEON_PARTY`，M4-1），受邀者成為候選人；隊長收到 `EGS_INVITE_PARTY_ACK{NET_OK, 受邀者 UID, relay}`（GS 在 `EPM_CREATE_PARTY_BY_INVITE_ACK` L1661 設定 PartyUID），受邀者收到 `EGS_INVITE_PARTY_NOT{PartyUID, 隊長 UID, 隊長暱稱, 隊伍種類, relay}`（GS 設定候選 PartyUID）。

有隊伍 → `EPM_INVITE_PARTY_REQ`（L1089）：S_MAKING_PARTY 或遊戲中 → `ERR_PARTY_07`；不是隊長 → `ERR_PARTY_26`；已是成員或候選人 → `ERR_PARTY_12`；滿 → `ERR_PARTY_15`。成功時 ACK 與 NOT 同上。

### 2.4 回覆：`EGS_INVITE_PARTY_REPLY_NOT`（L363 → NewCnParty.cpp L1220）

- GS：不是這個隊伍的候選人 → 接受時回 `EGS_JOIN_PARTY_NOT{ERR_PARTY_18}`。
- 拒絕（`RR_NOT_ACCEPT`／`RR_BUSY`）：移除候選人，隊長收到 `EGS_INVITE_PARTY_DENY_NOT{ERR_PARTY_19 或 ERR_PARTY_42, UID}`；S_MAKING_PARTY 的隊伍關閉（`NOT_CLOSE_PARTY_REASON_00`）。
- 接受：候選人 → 成員。S_MAKING_PARTY 時隊長與新成員都收到完整的 `EGS_JOIN_PARTY_NOT{NET_OK, [KPartyInfo], 全部成員, UID 清單, relay}`，隊伍進入 S_WAIT；S_WAIT 時新成員收到完整資訊，其他成員只收到新成員的 `KPartyUserInfo`。
- GS 的 `EPM_JOIN_PARTY_NOT`（L1688）：已經在別的隊伍 → 以 `NOT_LEAVE_PARTY_REASON_05` 離開新隊伍（不回 ACK）；否則清掉候選、設定 PartyUID、轉送。
- 每次成員變動 → `EPM_SEND_UPDATE_PARTY_MEMBER_LIST_NOT` → field 的 `SetParty`（§2.8）。

### 2.5 離開、關閉、踢人

- `EGS_LEAVE_PARTY_REQ`（L393 → NewCnParty.cpp L1440）：候選人直接移除；成員 → `LeaveMember`（L773）：離開者收到 `EGS_LEAVE_PARTY_NOT`，其餘成員收到 `{離開者, 新隊長, PartyUID, UID 清單, false, reason}`；不是成員 → `ERR_PARTY_01`。`NOT_LEAVE_PARTY_REASON_05` 不回 ACK；client 送來的 05 改成 01（M4-3）。
- 離開後成員 ≤ 1 → `CloseParty`（L872）：每個候選人 → 隊長 `EGS_INVITE_PARTY_DENY_NOT{ERR_PARTY_19}` + 候選人的 GS 清掉候選；所有成員 `EGS_CLOSE_PARTY_NOT{PartyUID, reason}`，GS 清掉 PartyUID。
- 離開時隊伍在 S_CHECK_PLAY_CONDITION／S_ACCEPT_FOR_PLAY → 重新檢查是否全員通過；S_PREPARE_FOR_PLAY → 隊長收到 `ERR_PARTY_23`。
- GS 的 `EPM_LEAVE_PARTY_ACK`（L424）：OK 或 `ERR_PARTY_01` → 清掉隊伍與候選、更新 field；由 `EGS_LEAVE_PARTY_REQ` 發起而且人在地城房 → 以 `NOT_LEAVE_ROOM_REASON_00` 離房，送 `EGS_LEAVE_ROOM_ACK`。
- GS 的 `EPM_LEAVE_PARTY_NOT`（L537）：PartyUID 與自己的不同就忽略。
- 踢人 `EGS_PARTY_BAN_USER_REQ`（L1510 → NewCnParty.cpp L2341）：踢自己 → `ERR_ROOM_26`；不是隊長 → `ERR_PARTY_26`；不是成員 → `ERR_ROOM_17`。隊長收到 ACK，被踢者的 GS（`EPM_PARTY_BAN_USER_NOT` L2258）清掉 PartyUID，在 S_WAIT 的地城房就離房並清空暫存背包（遊戲中不離房，M4-10），送 `EGS_PARTY_BAN_USER_NOT`；之後 `LeaveMember( NOT_LEAVE_PARTY_REASON_07 )`，≤ 1 人就關閉。

### 2.6 開始地城（`EGS_QUICK_START_DUNGEON_GAME_REQ` L930，有隊伍時）

1. GS：已在房間 → `ERR_BATTLEFIELD_08`。Center `EPM_PARTY_GAME_START_REQ`（L1759）：不是隊長 → `ERR_PARTY_26`；成員 ≤ 1 → `ERR_BATTLEFIELD_09`。使用的是**隊伍設定的地城**（REQ 裡的地城不使用）。
2. S_CHECK_PLAY_CONDITION：每個成員的 GS 做 `CheckForDungeonGameStart`（精力 `ERR_ROOM_27`、活動地城 `ERR_PARTY_22`、需要道具 `ERR_DUNGEON_REQUIRE_ITEM_00` + 彈窗；成員已在房間 `ERR_BATTLEFIELD_08`）。失敗 → 隊長 `EGS_QUICK_START_DUNGEON_GAME_ACK{iOK, 失敗者 UID, 暱稱}`，回 S_WAIT（`FailProcessPlayCondition` L566）。
3. 全員通過（`CheckAllMembersPlayCondition` L506）→ `ChangeAllReady(false)`、隊長 `EGS_QUICK_START_DUNGEON_GAME_ACK{NET_OK}`、全員 `EGS_PARTY_GAME_START_OPINION_CHECK_NOT{地城, 難度, 模式}`，進入 S_ACCEPT_FOR_PLAY。
4. `EGS_PARTY_GAME_START_OPINION_CHECK_REPLY_NOT`（L1095 → NewCnParty.cpp L1855）：拒絕 → 全員 `EGS_PARTY_GAME_START_FAILED_NOT{NOT_PARTY_GAME_START_FAILED_00, UID}`；同意 → ready。隊長以外全部 ready（`CheckAllMembersAcceptForPlay` L679）→ S_PREPARE_FOR_PLAY。
5. 每個成員的 GS（`EPM_CHECK_FOR_PARTY_GAME_START_REQ` L1927）：必須在村莊（S_FIELD_MAP、不在房間），否則 `ERR_UNKNOWN` → 全員 `FAILED_NOT{ERR_PARTY_23}`。全員通過 → S_WAIT、`playing = true`、`EPM_PARTY_OPEN_DUNGEON_ROOM_NOT` 給隊長的 GS（L2030）。
6. 隊長的 GS 開房：`KRoomInfo{RT_DUNGEON, 隊伍名稱, private, 隊伍的地城／難度／模式, m_cGetItemType, m_MaxSlot = 隊伍人數上限, m_iPartyUID}`；`DungeonRoom.partyOpen` 讓隊長先進房（房主），其他成員依 UID 進房，`SetAllReady`，與單人相同的 3 秒倒數（`EGS_GAME_START_TIME_COUNT_NOT` 給全員；U14 的倒數房間記在每個成員上）。倒數結束 → `StartGame` → 每個成員的 GS 處理 `ERM_PARTY_OPEN_DUNGEON_ROOM_NOT`（L1193，與 14 §1 相同）並送 `EGS_PARTY_GAME_START_NOT`。開房失敗 → `playing = false`，全員 `FAILED_NOT{ERR_PARTY_23}`（M4-5）。
7. 之後的載入、stage、NPC、結算都是 14 的多人版本：stage／sub stage 等待所有成員、`EGS_*_NOT` 廣播給房間全員。
8. 隊長離開房間（結算後回村或中途離開）→ `EPM_END_GAME_NOT`（L2035）：`ChangeAllReady(false)`、`playing = false`（不是隊長送的會被忽略）。

### 2.7 隊長的設定

| REQ（GS 行號） | GS 檢查 | Center 檢查（NewCnParty.cpp） | 成功 |
|---|---|---|---|
| `EGS_PARTY_CHANGE_READY_REQ`（L610） | ready = true 時做 `CheckForDungeonGameStart`（隊伍的地城） | L1626：隊長 → `ERR_PARTY_32` | ACK + `READY_NOT{UID, ready}` 給全員 |
| `EGS_PARTY_CHANGE_DUNGEON_REQ`（L753） | 地城或模式無效 → `ERR_PARTY_22`；精力 → `ERR_ROOM_27`；前置地城未通關（GM 除外）→ `ERR_ROOM_06` | L1669：不是隊長 → 26 | ACK、設定、`CHANGE_DUNGEON_NOT`、`ChangeAllReady(false)` |
| `EGS_PARTY_CHANGE_HOST_REQ`（L1483） | — | L2056：不是隊長 → 26；對象不是成員 → 27；新隊長的 GS（L2051）：精力或需要道具不足 → 31 | 舊隊長 ACK、`CHANGE_HOST_NOT{前, 後, false}`、`ChangeAllReady(false)` |
| `EGS_PARTY_CHANGE_NUM_OF_PER_REQ`（L1606） | — | L2233：不是隊長 → 26；與目前相同或小於成員 + 候選人 → 28；不在 1..4 → 28（M4-2） | ACK + NOT |
| `EGS_PARTY_CHANGE_GET_ITEM_TYPE_REQ`（L1579） | — | L2310：不是隊長 → 26 | ACK + NOT |
| `EGS_PARTY_CHANGE_CHECK_MIN_LEVEL_REQ` | — | L2561：不是隊長 → 26；值相同 → 43；開啟時有成員等級 < 地城最低等級 − 2 → `ERR_CHANGE_PARTY_MIN_LEVEL_CHECK_FAILE` | ACK + NOT |

`ChangeAllReady(false)`（CnPartyUserManager.cpp L916）：每個非隊長成員設成未準備，並各送一次 `EGS_PARTY_CHANGE_READY_NOT` 給全員。

`EPM_UPDATE_PARTY_USER_INFO_NOT`（NewCnParty.cpp L1379）：GS 在進入 field、升級、進入地城房時送出；Center 廣播 `EGS_UPDATE_PARTY_USER_INFO_NOT{UID, 狀態, 狀態碼, class, 等級}`；進入 field（`bChangeField`）的非隊長成員改成未準備並送 `READY_NOT`。

### 2.8 field：`KField::SetParty`

隊員清單改變時更新 field 使用者的隊伍集合：不在視野內的新隊員以 `EGS_CHANGE_USER_LIST_IN_SECTOR_NOT` 新增、離開隊伍而且不在視野內的人刪除，`m_iPartyUID` 更新，`EGS_UPDATE_PARTY_UID_NOT{UID, PartyUID}` 送給自己與廣播對象（隊員、看得到自己的人）。field 同步（`EGS_FIELD_UNIT_SYNC_DATA_BROAD_NOT`）本來就會送給隊員（09 §13.5）。進入 field 時用目前的隊員清單（`partyMembers`）。

### 2.9 GS 的 `SendLeaveParty`

有隊伍或候選隊伍時：選角取消／斷線／換伺服器 → `NOT_LEAVE_PARTY_REASON_01`；在地城遊戲中（房間不在 S_WAIT／S_RETURN_TO_FIELD，`m_bNotLeaveParty = false`）離房 → `NOT_LEAVE_PARTY_REASON_02`（M4-7）。結算後回村不會離開隊伍。

## 3. 隊伍獎勵

### 3.1 加成比例（KRoomUserManager，ResultData_new.lua）

依**存活的遊戲中成員**數（至少 1）：1 → 0、2 → 0.5、3 → 1.0、4 → 1.5；再乘難度係數：普通 1.0、困難 2.0、專家 2.25（HK 的 ResultData 沒有 `PartyDifficultyBonus`，用 TW 版的值，TW／CN／EU 相同）。`partyBonus(v) = trunc(v × 比例 × 難度係數)`。

### 3.2 EXP（NPC 死亡）

`contribution = clamp(Σ傷害 / 最大 HP, 1, 1.5) / 存活人數`，每個存活成員各自抽掉落（14 §2）。每個沒死的成員：`m_iEXP` = NPC EXP，`m_iPartyEXP = partyBonus(m_iEXP)`；兩者都在當下加到角色上（`EGS_NPC_UNIT_DIE_NOT` 的 `m_EXPList`）。成員造成的傷害（`m_mapDamageByUser`）累計起來給 MVP 用。

### 3.3 ED

撿起 ED 袋的成員：`m_iBonusED = partyBonus(ED)`，`m_iTotalED = ED + 加成`，兩者都加到角色上與結算的 ED。

### 3.4 結算

- `m_nPartyBonusEXP` = 遊戲中累計的隊伍 EXP；通關／rank 加成的基數 = NPC EXP + 隊伍 EXP。
- MVP：成員 ≥ 3 人時，傷害**唯一最高**而且 > 0 的成員（死亡的成員不算，M4-12）：`m_bIsMVP = true`，`m_nMvpBonusEXP = trunc((NPC EXP + 隊伍 EXP) × 0.1)`。
- 死亡的成員 rank F，沒有通關／rank／MVP 加成。等級上限的 `ResetEXP` 也會清掉隊伍與 MVP 加成。
- `EGS_END_GAME_DUNGEON_RESULT_DATA_NOT` 含所有成員；每個成員的 GS 只加上還沒給的部分（通關、rank、MVP）。

道具：每個存活成員有自己的掉落清單（原版每人各抽一次），`m_cGetItemType` 會存在隊伍與房間上，但 v1 不改變拾取規則（M4-11）。

## 4. 決策

| # | 項目 | 做法 |
|---|---|---|
| M4-1 | 隊伍種類 | 只有地城隊伍：建立時 `m_cPartyType` 固定 `PT_DUNGEON_PARTY`（PvP 隊伍不在 v1） |
| M4-2 | 人數上限的值 | 1..4 以外回 `ERR_PARTY_28`（原版接受任何 char 值） |
| M4-3 | client 送來的離開原因 05 | 改成 01（05 是伺服器內部用、不回 ACK，client 會一直等） |
| M4-4 | 邀請自己 | `ERR_PARTY_12` |
| M4-5 | 開房失敗 | `playing = false` + 全員 `FAILED_NOT{ERR_PARTY_23}`（原版隊伍會一直停在遊戲中） |
| M4-6 | 隊伍不在可回覆狀態時接受邀請 | `EGS_JOIN_PARTY_NOT{ERR_PARTY_18}`（原版什麼都不送） |
| M4-7 | GS 的離開原因 | 選角取消／斷線 01；地城遊戲中離房 02 |
| M4-8 | 檢查條件逾時的錯誤碼 | `ERR_PARTY_45` |
| M4-9 | GS 檢查同步完成 | 單一程序，CHECK／PREPARE 立即結束 |
| M4-10 | 遊戲中被踢 | 不離房（原版房間不在 S_WAIT 時離房失敗 `ERR_SLOT_05`），結束後回村 |
| M4-11 | 道具分配方式 | 只儲存與轉送；掉落仍是每人各自的清單 |
| M4-12 | MVP | 死亡的成員不能是 MVP |
| M4-13 | 不做的系統 | 公開隊伍列表、隊伍 fever、回歸加成、自動組隊、PvP 隊伍、隊伍聊天、`EGS_UPDATE_PARTY_MEMBER_STATUS_NOT`、battle field、跨伺服器（`m_iServerGroupID` 不使用） |

## 5. 測試

- `test/m4.test.ts`：假的 `PartyGS` + 可控時鐘：建立／加入（第三人只收到自己的資訊）、拒絕、候選與 S_MAKING_PARTY 逾時、非候選人回覆、離開與換隊長、關閉、`REASON_05`、準備／地城／人數／道具／等級限制／換隊長／踢人、開始流程（檢查失敗、拒絕、同意逾時、開房、`EPM_END_GAME_NOT`）、PREPARE 失敗；加成比例、結算的隊伍 EXP 與 MVP；`Field.setParty`。
- `test/m4.e2e.test.ts`：兩個 client：以暱稱邀請 → 加入 → field 的 `EGS_UPDATE_PARTY_UID_NOT` → 準備 → 隊員不能開始、隊長開始 → 同意 → 倒數 → 同一個房間 → 載入與 stage → NPC 死亡的隊伍 EXP → END_GAME → 兩人結算 → 回村後隊伍保留；邀請錯誤（不存在的暱稱、已在隊伍、自己、拒絕選項）、拒絕邀請、離開後關閉、斷線離隊。
