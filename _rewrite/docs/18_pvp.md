# 18 · PvP 對戰（milestone 6）

> 狀態：**已實作**（2026-12-05）。範圍依使用者決定 U20 = PvP 對戰（完整）：PvP 大廳與房間（建立／加入／快速加入／離開／踢人／隊伍與準備／房主設定）、對戰開始與載入、亂入、擊殺與死亡、復活、勝負判定、結算（rating／rank、RP、AP、EXP）、回到等待狀態。
>
> 行號基準：`/tmp/hksrc/KncWX2Server`（HK 版 unifdef 後的原始碼，見 00「原始碼行號的基準」）。GS 端在 `GSUserPvp.cpp`、`GSUserRoomCommon.cpp`；房間在 CenterServer 的 `PvPRoom.cpp`、`Room.cpp`、`RoomUserManager.cpp`、`RoomSlot.cpp`、`ResultProcess.cpp`；房間清單在 GameServer 的 `RoomListManager.cpp`、`PVPList.cpp`；公式在 TW `PvpMatchResultTable.lua`。原版 GS ↔ Center 的往返（ERM_*）跟 M2 的地城房一樣改成同一個行程內同步呼叫（M6-3）。

實作：`server/src/game/pvproom.ts`（KPvPRoom + KRoom + KRoomUserManager + KRoomSlot + KResultProcess 的 PvP 部分、房間清單）、`server/src/game/pvp.ts`（PvpMatchResultTable 公式、`UpdatePvpResult`、rank）、`server/src/game/gameserver.ts` 的 PvP 區塊（GS 端事件、ERM → EGS 轉送、`ERM_UPDATE_PVP_UNIT_INFO_NOT` 的處理）、`server/src/db/game.ts` 的 `updatePvp`（GUnitPVP）、`data/gamedata/PvpMatchResultTable.json`（等級 → PvP EXP）。

## 1. 資料

- `PvpMatchResultTable.json`：`tools/extract_gamedata.ts` 從 TW `PvpMatchResultTable.lua` 的 `AddPvpExpRewardInfo(lv, exp)`（L490–569）抽出，1..80 級（lv1 0、lv2 74、lv80 35525）；沒有的等級是 0。其他公式（K factor、勝率期望值、rating／RP／AP／EXP）是 lua 函式，直接移植成 TS（§5.3）。
- 房間清單 templet（TW `RoomListData.lua`）固定寫在 `pvproom.ts` 的 `PVP_ROOM_LISTS`（§2）。
- 復活時間：TW `PvPDropTable.lua` L27 的 `CALCULATE_REBIRTH_TIME`，移植成 `rebirthTime()`（§4.2）。
- RP／AP 上限：TW `PvpMatchData.lua` 的 `SetMaxRankingPoint(200000)`、`SetMaxArenaPoint(100000)`（`PvpMatchManager.cpp` L72–95 讀入）；rating 上限 `PE_END` 3300（XSLUnit.h L242）。

## 2. 大廳與房間清單

- 大廳：`EGS_OPEN_PVP_ROOM_LIST_REQ`（GSUserPvp.cpp L31，S_FIELD_MAP）→ `KRoomListManager::OpenPVPRoomList`（RoomListManager.cpp L60）：非 GM 等級 < `PE_PVP_LIMIT_LEVEL` → `ERR_ROOM_LIST_03`；列出 ID m_nStartPVPID(3)..99 的頻道，只加 PCC_PLAY（和活動中的 PCC_TOURNAMENT），最後加 PCC_FREE，`m_iConnectChannelID` = FREE 的 ID，`SetRoomListID`。成功 → 離開 field（REASON_01）、離開隊伍（REASON_01）、離開配對、自動組隊。
- `EGS_CHANGE_PVP_ROOM_LIST_REQ`（L71）→ `ChangePVPRoomList`（L175）：類型不是 PVP／FREE_PVP 或不存在 → `ERR_CHANNEL_04`；class ∉ {FREE, PLAY, TOURNAMENT} → `_04`；目前沒有 room list → `_02`；TOURNAMENT 沒有活動 → `_09`。
- TW RoomListData.lua：1 SQUARE；3 FREE_PVP/PCC_FREE；4 FREE_PVP/TOURNAMENT；5 FREE_PVP/PCC_PLAY；6 RLT_PVP/RECRUIT；7 E1；8 E2；9 E3；10 OFFICIAL（`SetPvpOffcialRoomListID(10)`）。
- （補充研究 2026-12-05）`PVP_PAGE_NUM = 12`（RoomListManager.h L15）。TW RoomListData.lua：3 FREE（RLT_FREE_PVP）、4 TOURNAMENT、5 PLAY、6 RECRUIT、7 E1、8 E2、9 E3（RLT_PVP）、10 OFFICIAL；FREE／TOURNAMENT／PLAY 的 VP 範圍 `PE_RECRUIT`..`PE_END`（3300；PE_RECRUIT 在 XSLUnit.h L242 的 PVP_EMBLEM 沒有定義 → 0）。`OpenPVPRoomList`（RoomListManager.cpp L60）：3..99 迴圈，只放 PLAY（和活動中的 TOURNAMENT），最後放 FREE；`PE_PVP_LIMIT_LEVEL = 3`、`ET_PVP_DRAWN_TIME = 30`（Enum.h L144／L86）。
- PVPList（PVPList.cpp）：每頁 12（`PVP_PAGE_NUM`）；新房間插在最前面；依 `m_PVPGameType` 另有 TEAM／TEAM_DEATH／SURVIVAL 三個清單。`GetRoomInfoPage`：空 → total 1、view 1；total = size/12（≥1），size%12 > 0 且 size > 12 → +1；view 超過 → 夾到 total。`GetWaitingRoomUID`（快速加入）：TEAM 要 RS_WAIT 且有空位；DEATH／SURVIVAL 只要有空位（可亂入）；道具模式要相同；`rand() % n` 選一個。
- 大廳狀態：GS 的使用者仍是 S_FIELD_MAP，只是 FieldUID = 0、RoomListID > 0。`SendLeavePVPLobby`（GSUserFunction.cpp L4948：RoomListID > 0 → 0）只在三個地方呼叫：`OnDeselectUnit`（L3829）、`EGS_STATE_CHANGE_FIELD_REQ`（GSUserField.cpp L112）、GSUserRelationship.cpp L1064；`OnDeselectUnit` 的離房另有 `SetRoomListID( 0 )`（L3970）。一般的離房（`EGS_LEAVE_ROOM_REQ`、被踢）**不**清 RoomListID，使用者回到原本的大廳清單。實作相同。

## 3. 房間

### 3.1 建立、加入、快速加入

- `EGS_CREATE_ROOM_REQ`（GSUserRoomCommon.cpp L37，S_FIELD_MAP，repeat filter）：RoomListID = 使用者的；guest 等級限制 `ERR_GUEST_USER_02`；`IsSinglePlayDungeon` → `ERR_ROOM_30`；RT_PVP：channel class 由 room list 決定，NONE → `_30`；非 PLAY：`IsValidWinKillNum` 否 → `ERR_ROOM_47`、`IsValidPvpPlayTime` 否 → `_30`；RT_DUNGEON → `ERR_ROOM_46`；其他 `ERR_ROOM_00`；觀戰 → 權限 < SUPERIOR `ERR_ROOM_35`。→ `ERM_OPEN_PVP_ROOM_REQ`。
- `ERM_OPEN_PVP_ROOM_REQ`（PvPRoom.cpp L1761，S_INIT）：SetRoomInfo、MT_NONE、PNT_NONE、Reset、`AssignTeam(gameType)`；TOURNAMENT 且非 SURVIVAL → 關 slot 2、3、6、7；`EnterRoom(info, true)` 失敗 → `ERR_ROOM_30`；→ S_WAIT；GM（CheckAuthLevel）帶 CN IP；ACK `{m_iOK, m_RoomInfo, m_vecSlot, m_vecObserverSlot}`；房間清單 `ERR_ROOM_14`（新增）。
- GS：`EGS_ROOM_LIST_REQ`（GSUserRoomCommon.cpp L1320，VERIFY_STATE_ACK S_FIELD_MAP）：公式戰清單 → ERR_UNKNOWN；RoomListID > 0 才查。`EGS_JOIN_ROOM_REQ`（L387，repeat filter S_FIELD_MAP）：房間不在清單／清單 ID 不同 → `ERR_ROOM_16`；公式戰清單 → `_53`。`EGS_QUICK_JOIN_REQ`（L562）：`GetWaitingRoomUID`，0 → `ERR_ROOM_07`（ACK 102 = KEGS_JOIN_ROOM_ACK）。`ERM_JOIN_ROOM_ACK`（L495）：成功 → SetRoomUID、I_TO_ROOM、SendLeaveField(01)。`ERM_BAN_USER_NOT`（L912）：SetRoomUID(0)、I_TO_FIELD_MAP、`EGS_BAN_USER_NOT`。`ERM_LEAVE_GAME_ACK`（GSUserPvp.cpp L567）：轉送 + 關掉 PvP buff。

### 3.2 成員、slot、隊伍

- 房間成員（RoomUserManager.cpp）：`EnterRoom(info, bConsiderTeam)`（L670）：BaseHP ≤ 0 失敗；觀戰者進 UT_OBSERVER；第一個人是房主；`FindEmptySlot`（L4399）：考慮隊伍 → 各隊空位數，取最多的隊（map 順序，同數取先的 = RED），該隊第一個空位；否則第一個空位（open 且未占用）。`LeaveRoom`（L912）：房主且人數 > 1 → `AppointNewHost`（L4498：非房主、非 NPC；優先遊戲中的、再比 zombie／ping；否則第一個）。`LeaveGame`（L1017）：EndGame + 換房主。
- 隊伍：slot `AssignTeam`（RoomSlot.cpp L27）：TEAM／TEAM_DEATH → slot/4 == 0 RED 否則 BLUE；SURVIVAL → team = slot id；初始 TEAM。`ChangeTeam`（L1100）：同隊 → true；目標隊第一個 open 空位。`CheckTeamChange`（L1149，亂入平衡）：自己 RED 且 (遊戲中 RED − 遊戲中 BLUE) > 1 且 BLUE 總數 < 4 → true（BLUE 對稱）。`OpenSlotTeam／CloseSlotTeam`（L3092／L3166）：另一半（slot < 4 → 4..7，否則 0..3）找第一個同狀態（關閉且空／開啟且空）的 slot 一起開關，`iTeamBalanceSlotID`；找不到 → 失敗。
- Slot（RoomSlot.cpp）：S_INIT(1 = SS_EMPTY) ／ S_CLOSED(2) ／ S_ASSIGNED(3)；`GetRoomSlotInfo`：state + 使用者狀態 − S_INIT（上限 SS_PLAY），team，host／ready／pitin／trade。Close 已占用 → 失敗；Open 已占用 → true（不變）。

### 3.3 房主設定與開始

- KPvPRoom（PvPRoom.cpp）：8 人；`SetRoomInfo`（L148）：SURVIVAL 一定是道具模式；Dungeon = 教學、NORMAL。Tick：PLAY 中 SURVIVAL／TEAM_DEATH `CheckRebirth`，`CheckEndPlay`；道具模式掉落物每 `GetPVPItemChangeTime` 換一次（`EGS_CHANGE_PVP_ITEM_NOT`）；公式戰只剩 NPC → 關房。
- `ERM_GAME_START_REQ`（L1921，S_WAIT）：非觀戰者要房主；非 PLAY：`IsValidWinKillNum` 否 → `ERR_ROOM_47`、`IsValidPvpPlayTime` 否 → `_30`；TEAM_DEATH：GM → 全員準備，否則準備人數 < 2 → `ERR_ROOM_12`、任一隊準備 < 1 → `_12`，然後 `DeathTeamBalance`；TEAM：GM → 全員準備，否則 RED 人數 ≠ BLUE → `ERR_ROOM_11`、`IsAllPlayerReady` 否 → `ERR_ROOM_10`；SURVIVAL：非 GM 準備 < 2 → `_12`；TOURNAMENT 準備 ≠ 4 且非 GM → `ERR_ROOM_38`；`m_sWorldID == 0` → `ERR_ROOM_36`；`m_sWorldID` = REQ 的；StartGame；ACK OK；`ERM_GAME_START_NOT{m_cRoomState, m_iGameType, m_iDungeonID = 教學, m_sWorldID, m_vecSlot}` 全房；房間清單 `ERR_ROOM_15`（變更）。
- `IsValidWinKillNum`（XSLRoom.cpp L11）：TEAM 0；TEAM_DEATH 4/8/…/28；SURVIVAL 3/6/9/12。`IsValidPvpPlayTime`（L72）：TEAM 50/200/300/400；TEAM_DEATH、SURVIVAL 50/200/500/800/1100。PGT：TEAM 0、TEAM_DEATH 1、SURVIVAL 2；TN：NONE −1、RED 0、BLUE 1。

## 4. 遊戲

### 4.1 Tick、載入、亂入、離開

- Center：`KPvPRoom::Tick`（L63）、`CheckRebirth`（L987：elapsed ≥ delay 且 ready → 遊戲中才 `RE_BIRTH_NOT{pos, uid}` + SetDie(false)；移除）、`ReserveEndPlay`／`CheckEndPlay`（L1050／L1056，3 秒）、`IntrudeTeamBalance`（L1072）、`DeathTeamBalance`（L1111 → RoomUserManager L1252：依準備人數差 2–3 移 1 人、差 4 移 2 人，從後面的人開始）。`KRoom::EndPlay`（Room.cpp L588）：`END_GAME_NOT{m_cRoomState = 目前狀態（PLAY）, m_iWinTeam = DecideWinTeam(), slots}` 給 UL_PLAY，之後才 `EndPlay` + I_TO_RESULT；`KPvPRoom::DecideWinTeam`（L862）= `DecidePVPWinTeam`（只算 S_RESULT 的人 → 此時一律 TN_NONE）。`KPvPRoom::EndPlay`（L259）：`m_bEndPlay = false` → KRoom::EndPlay → RESULT_DATA_NOT{playTime = TM_PLAY+0.5, gameType, rematch} → 非 FREE/PLAY/TOURN 先 `DECREASE_ENDURANCE_PVP_NOT` → Result_* → FREE/PLAY/TOURN 把 rating/RP/AP/KF/EXP 歸零 → 廣播 UL_RESULT → 每個結果中的人 `UPDATE_PVP_UNIT_INFO_NOT{memberCount, playTime, official, current*, rank}`，非 FREE/PLAY/TOURN 才填 rating/RP/AP/KF/EXP 與（非和局）win／lose。

### 4.2 死亡、擊殺、復活

- `ERM_USER_UNIT_DIE_REQ`（L2653）：PLAY；`IncreaseNumKill(killer)` 失敗 → m_iOK = ERR_SLOT_07（繼續）；MD 同；`IncreaseNumDie` 失敗 → ACK 後 return；SetDie；TEAM 且沒有 killer → 被殺者的敵隊 +1，否則 killer 隊 +1；`CALCULATE_REBIRTH_TIME`（PvPDropTable.lua L27：clamp(15+3·(我隊−敵隊), 0, 30)，戴復活戒指再 −4、≤4 → 0）；rebirth 資訊（pos = RE_BIRTH_POS 設定的）；`DIE_NOT{killer/md（兩個都成功才填，否則 −1）, killed, npc}`；PLAY：SURVIVAL `CURRENT_KILL_SCORE_NOT`、TEAM_DEATH 再加 `CURRENT_TEAM_KILL_SCORE_NOT`；ACK 給死者（m_fReBirthTime）；killer、MD killer（不同人時）各收一個 ACK{OK, 0}；`CheckIfPlayEnd` → ReserveEndPlay。`DIE_COMPLETE`（L3000）：PLAY/RESULT，ready = true，ACK + NOT。`RE_BIRTH_POS`（L3034）：PLAY，失敗 `ERR_ROOM_17`。`MY_USER_UNIT_INFO`（L3049）：PLAY；SetRoomUserInfo → `CHANGE_ROOM_USER_INFO_NOT`；SetHP(m_fHP)；ACK；全員回報 → EndPlay。`LEAVE_GAME`（L3085）：LOAD/PLAY/RESULT；LeaveGame 失敗 `ERR_ROOM_19`；PLAY：TD/SURV `*_BREAK(REASON_00)`、TEAM 只有 lose = 1，FREE/PLAY/TOURN 歸零（lose 0）→ `UPDATE_PVP_UNIT_INFO_NOT`；ACK；LOAD → CheckAllPlayerFinishLoading；PLAY → CheckIfPlayEnd（還有人遊戲中 → Reserve，否則 EndPlay + EndGame）；RESULT → CheckResultSuccess；`LEAVE_GAME_NOT`。`STATE_CHANGE_GAME_INTRUDE`（L3266）：LOAD/PLAY；IsAbleToIntrude 否 → 其錯誤碼；TOURN `_37`、OFFICIAL `_53`；SetReady、StartGame（個人）失敗 `_18`；IntrudeTeamBalance；LOAD 時進度 100；ACK；`STATE_CHANGE_GAME_INTRUDE_NOT{state, slot}`。`INTRUDE_START`（L3348）：LOAD/PLAY；StartPlay（個人）失敗 `_18`；ACK；`INTRUDE_START_NOT{state, pos, slot, false}`；對他送 KILL_SCORE（TD 再送 TEAM_KILL_SCORE）。`CHANGE_TEAM`（L3423）：WAIT/LOAD/PLAY，不可亂入時只限 WAIT（`_09`）；失敗 `ERR_SLOT_01`；NOT{uid, team, slot}。`CHANGE_MAP`（L3465）：WAIT、房主；m_sShowPvpMapWorldID。`CHANGE_WINNING_NUM_KILL`（L3493）：WAIT、房主、`_47`。`CHANGE_PLAY_TIME_LIMIT`（Room.cpp L1498）：WAIT、房主、PvP 時間不合法 `_30`。`CHANGE_PVP_ROOM_PUBLIC／NAME`（L4053／L4086）：WAIT、房主（VERIFY_HOST 用錯 ACK id = SLOT_OPEN_ACK）；先 NOT 後 ACK。`CHANGE_SLOT_OPEN`（L2545）：WAIT、房主、TOURN `ERR_SLOT_02`；TEAM/TD 用 Open/CloseSlotTeam（另一半第一個同狀態的 slot 一起開關，NOT 的 m_TeamBalanceSlotIndex）；其他 Open/CloseSlot。`KPvPRoom::SetRoomInfo`（L148）：Dungeon = `DI_TUTORIAL_ELSWORD`(30030)、DL_NORMAL；m_bCanIntrude = REQ 的。`KRoom::GetRoomInfo`（Room.cpp L225）：不填 m_iPVPChannelClass（房間清單 `SendRoomListInfo` 才填）。

## 5. 結算

### 5.1 流程

- **`EndPlay`（L259）**：`KEGS_END_GAME_PVP_RESULT_DATA_NOT{m_iPlayTime = TM_PLAY+0.5, m_iGameType, m_iRematchCount}`；依模式 `Result_TEAM／SURVIVAL／TEAM_DEATH`（ResultProcess）。**FREE／PLAY／TOURNAMENT 頻道：每人 rating／RPoint／APoint／KFactor 增量／EXP 全部 0，`ERM_UPDATE_PVP_UNIT_INFO_NOT` 也不帶 rating／EXP／勝敗，統計一律當和局**。只有其他頻道（公式戰 = 配對）才有：`ERM_DECREASE_ENDURANCE_PVP_NOT`（耐久）、rating／RP／AP／rank／KFactor、EXP、勝敗。`m_bIsHeroNPC`、`m_bOfficialMatch`。廣播給 UL_RESULT。

### 5.2 勝負與排名

- `Result_TEAM`（ResultProcess.cpp L89）：`m_cWinTeam = DecidePVPWinTeam`；TN_NONE 或公式戰取消 → 和局（每人只填 kill／MD kill／death，`m_bWin` false，不排序）。只算 S_RESULT 的成員。勝隊 → `m_bWin`。rating：(勝 ∨ 自己排位中 ∨ 敵隊不是排位隊) → KFactor 增量 = `PvpMatchResultTable::GetKFactor(officialCnt, winBefore, win, rating, kfactor, redistribution)`、rating = `GetRatingPvpResult(myTeamRating, enemyTeamRating, rating, win, kf+inc, 兩隊的排位狀態相同)`；RP = `GetRPointPvpResult(my, enemy, win, kill, mdkill, death, matchType, npcType)`；AP = `GetAPointPvpResult(rating, win, kill, mdkill, matchType, npcType)`；EXP = `GetExpPvpResult(level, win, kill, mdkill, matchType, npcType)`；PC 房／GEV 加成／premium（v1 = 0）；等級 ≥ `GetLimitsLevel` → EXP 0。非和局：依序 bubble sort（穩定、每次比相鄰）MD kill 大→小、kill 大→小、HP%（同 kill 與 MD kill 時）大→小、level（同 HP%）小→大、slot（同 level）小→大；`m_nRanking` = 1..；全部 slot 都在結果中（`GetNumTotalSlot() == GetNumResultPlayer()`）時第一個勝者是 MVP。
- `DecidePVPWinTeam`（L1420）：S_RESULT 成員按隊伍加總 HP%（TEAM_DEATH：死亡算 100）、等級；只剩 ≤ 1 隊：經過時間 < `ET_PVP_DRAWN_TIME` → TN_NONE（提早離開），否則剩下那隊勝（沒有人 → NONE）。否則 `m_nMaxAlive = GetTeamScore(team)`，從 map 第一隊（RED 0）開始：分數高者勝；同分 HP 總和高者勝；再同 → 平均等級（整數除法）低者勝；全同 → 先前的（RED）。
- `Result_SURVIVAL`（L314）：結果人數 ≤ 1 且經過 < `ET_PVP_DRAWN_TIME` → 和局；獎勵永遠 0；排序同上（HP 用 die→100）；第一名 MVP（全員都在結果中時）；排名 ≤ max(1, n/2) → `m_bWin`；等級上限 EXP 0。
- `Result_TEAM_DEATH`（L499）：同 TEAM，只是 HP 用 die→100。

### 5.3 公式

- **公式**（TW PvpMatchResultTable.lua，經 lua_tinker：`call<int>` = `(int)lua_tonumber` 向 0 截斷，`call<float>` = float）：
  - `GET_K_FACTOR(cnt, winBefore, win, rating, kf, redistribution)`：cnt < 10 且非重新分配：cnt > 0 且 (winBefore == win) == false → kf·0.8，否則 kf；否則 cnt > 29 且 rating < 1851 → 32；rating > 2350 → 12；> 1850 → 24；> 1350 → 36；> 950 → 48；≥ 0 → 60；其他 32。回傳 結果 − kf。
  - `GET_EXPECT_OF_VICTORY(my, enemy)` = 1/(1+10^((enemy−my)/400))。
  - `GET_RATING_PVP_RESULT(my, enemy, rating, win, kf, arrange)` = kf·((win?1:0) − E)；arrange 且輸 → ×0.5。
  - `GET_RANKING_POINT_PVP_RESULT(my, enemy, win, kill, md, death, mt, npc)`：常數 TD3 16、TD2/TD1/T3/T2 14、其他 12；max(C·(w−E), −6) + min(12, max(−4, kill+md−death))；英雄 NPC ×2。
  - `GET_ARENA_POINT_PVP_RESULT(rating, win, kill, md, mt, npc)`：勝 TD3 8／TD2 6／TD1 4／T3 5／T2 5／其他 2，敗 2／1.5／1／1.25／1.25／0.5；kill 上限 TD3/TD2/T3/T2 10、TD1 3、其他 0；floor((w + min(上限, kill+md))·(floor(rating·0.01)+10) + 0.5)；英雄 NPC ×10。
  - `GET_EXP_PVP_RESULT(expByLv, win, kill, md, mt, npc)` = expByLv·((win?1:0.2) + 0.2·min(kill+md, 3))·(TD3/TD2 2、TD1 1.5、T3 1.25、T2 1.1、其他 1)；expByLv = `AddPvpExpRewardInfo(lv, exp)`（1..80，沒有 → 0）。
  - 懲罰：RP −60；AP = −5·`GET_ARENA_POINT_PVP_RESULT(rating, true, 0, 0)`（mt、npc 為 nil → 「其他」：(2+0)·(floor(r/100)+10)）。
  - MATCH_TYPE：T1 0、T2 1、T3 2、TD1 3、TD2 4、TD3 5。

### 5.4 `UpdatePvpResult`（GS）

- `KUserPvpManager::UpdatePvpResult`（UserPvpManager.cpp L397）：`AddRatingAndRankUpDownProcess`（L213：夾在 [0, PE_END]，MaxRating 跟著漲；有增減才 `ComputeNewPVPRank`，NONE → false；升級 RP = 0；降級 RP = 新 rank 的值 E67 D111 C156 B156 A200 S200 SS289；rank 有變 → true）為 false 時才 `AddRPoint`（[0, MaxRankingPoint]）；`AddAPoint`（[0, MaxArenaPoint]）；`AddKFactor`（[0, 500]）；`UpdateWinLose`（任一 > 1 → 失敗；公式戰更新 WinBeforeMatch）；公式戰且非 outRoom → 公式戰次數 +1。
- GS 收到 `ERM_UPDATE_PVP_UNIT_INFO_NOT`（實作 `onUpdatePvpUnitInfo`）：EXP（`addExp`，等級上限）→ `updatePvpResult` → 同步 `unit.pvp`／`apoint`／`rank`／`info` → `game.updatePvp`（GUnitPVP：official_match、rating、max_rating、rpoint、apoint、win_before、rank、win、lose、kfactor）→ 升級檢查 → 還在房內（非 outRoom）時 `ERM_SET_UNIT_INFO_NOT`（房間的 KRoomUserInfo 更新）→ `EGS_UPDATE_UNIT_INFO_NOT` → `WriteUnitInfoToDB`。

## 6. GS 端事件

| 事件（REQ/ACK/NOT） | 狀態 | 實作 |
|---|---|---|
| `EGS_OPEN_PVP_ROOM_LIST_REQ` 73／74 | FIELD_MAP | §2；成功 → 離開 field（REASON_01）、離開隊伍（REASON_01） |
| `EGS_CHANGE_PVP_ROOM_LIST_REQ` 75／76 | FIELD_MAP | §2 |
| `EGS_ROOM_LIST_REQ` 80／81 | FIELD_MAP | §2（RoomListID > 0 才查 PvP 清單） |
| `EGS_CREATE_ROOM_REQ` 91／92 | FIELD_MAP | §3.1；RT_PVP 走 PvP 房，RT_DUNGEON → `ERR_ROOM_46` |
| `EGS_JOIN_ROOM_REQ` 95／96／97、`EGS_QUICK_JOIN_REQ` 101／102 | FIELD_MAP | §3.1 |
| `EGS_LEAVE_ROOM_REQ`、`EGS_BAN_USER_REQ` 112 | ROOM | §3.2、§4.1；被踢的人收到 `EGS_BAN_USER_NOT`（沒有內容）回到大廳 |
| `EGS_CHANGE_TEAM_REQ` 115、`EGS_CHANGE_READY_REQ` 118、`EGS_CHANGE_PITIN_REQ` 121、`EGS_CHANGE_MAP_REQ` 124、`EGS_CHANGE_SLOT_OPEN_REQ` 127、`EGS_CHANGE_PLAY_TIME_LIMIT_REQ` 130、`EGS_CHANGE_WINNING_NUM_KILL_REQ` 133、`EGS_CHANGE_PVP_ROOM_PUBLIC_REQ` 1189、`EGS_CHANGE_PVP_ROOM_NAME_REQ` 1192 | ROOM | §3.3（ACK = id+1、NOT = id+2） |
| `EGS_STATE_CHANGE_GAME_START_REQ` 142、`EGS_GAME_LOADING_REQ` 148、`EGS_STATE_CHANGE_GAME_INTRUDE_REQ` 145、`EGS_INTRUDE_START_REQ` 155 | ROOM | §3.3、§4.1 |
| `EGS_USER_UNIT_DIE_REQ` 172、`EGS_USER_UNIT_DIE_COMPLETE_REQ`、`EGS_USER_UNIT_RE_BIRTH_POS_REQ` 165、`EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ` 162、`EGS_LEAVE_GAME_REQ` 109 | ROOM | §4 |
| `EGS_STATE_CHANGE_RESULT_REQ` 204、`EGS_RESULT_SUCCESS_REQ` 278 | ROOM | §5.1 |

使用者在 PvP 房（`roomTypeOfUid` = RT_PVP）時，房間類事件先交給 PvP 處理（`onPvpRoomEvent`）；地城房的處理（M2）不變。斷線、選角取消、伺服器選擇、換 field 時的離房（`leaveRoomSilently`）也會處理 PvP 房（遊戲中的懲罰見 §4.1 `LEAVE_GAME`）。

## 7. 決策

| # | 項目 | 做法 |
|---|---|---|
| M6-1 | 資料來源 | 房間清單、公式、復活時間、RP／AP 上限用 TW lua（HK 沒有這些檔案）；EXP 表抽成 JSON，其他直接移植（§1） |
| M6-2 | 配對與公式戰 | 不在 v1：MatchType 一律 `MT_NONE`（公式走「其他」分支）、PvP NPC、英雄 NPC、公式戰清單（10）。client 能進的清單只有 FREE（3）和 PLAY（5）（TOURNAMENT 要活動），這兩個頻道原版就是**所有獎勵 0、不算勝敗**；有獎勵的路徑（清單 7–9 E1–E3）`CHANGE_PVP_ROOM_LIST` 進不去（原版也一樣，§2），實作與測試是直接設定 RoomListID |
| M6-3 | GS ↔ Center | 同一個行程內的 `PvpRoomManager`（跟地城房的 `RoomManager` 分開），ERM 往返改成同步呼叫；Center 的 Tick 用 GS 的計時器 |
| M6-4 | DB | `ERM_UPDATE_PVP_UNIT_INFO_NOT` 的結果同步寫 GUnitPVP（`updatePvp`）與 `WriteUnitInfoToDB`（EXP）；失敗只記 log |
| M6-5 | 復活 | `CALCULATE_REBIRTH_TIME` 照原版，復活戒指看 `KRoomUserInfo.m_bIsRingofpvprebirth` |
| M6-6 | 隊伍 rating | 一般房間的 `m_iRed/BlueTeamRating` 是 0（RoomUserManager.cpp L83 重設，只有配對房 L758 → L890 才計算），勝率期望值一律 0.5。照原版 |
| M6-7 | `END_GAME_NOT.m_iWinTeam` | 原版在 S_RESULT 之前算，一律 TN_NONE（−1）；照原版，勝隊看 `END_GAME_PVP_RESULT_DATA_NOT.m_cWinTeam` |
| M6-8 | PUBLIC／NAME 的房主檢查 | 原版 `VERIFY_HOST` 用錯 ACK id（SLOT_OPEN_ACK）；改成用各自的 ACK（`EGS_CHANGE_PVP_ROOM_PUBLIC_ACK`／`_NAME_ACK`） |
| M6-9 | `GetRoomInfo` 的 channel class | 照原版：房內的 KRoomInfo 不填 `m_iPVPChannelClass`（−1），只有房間清單填 |
| M6-10 | 結算之後 | `CheckResultSuccess` → `EndGame` → S_WAIT（照原版）；重賽（rematch）不在 v1 |
| M6-11 | 觀戰 | 不在 v1：建立時 `m_bObserver` → `ERR_ROOM_35`；加入時忽略 `m_bIsObserver` |
| M6-12 | 不做的掛勾 | 任務（PvP 任務、`PLAY_START` 的任務處理）、稱號、公會、寵物、隊伍、社群（`SendUpdatePVPUserInfo`）、PVP_USER_STATISTICS |
| M6-13 | 不做的功能 | 道具模式的掉落（`EGS_CHANGE_PVP_ITEM_NOT`）、復仇 buff、PC 房／活動／premium 加成、耐久度減少（只在公式戰）、PvP buff 關閉、GAME_OPTION 701、guest 限制、zombie／lan bug 檢查、tournament 活動（TOURNAMENT 清單永遠不出現） |
| M6-14 | 載入逾時 | 共用 M2 的 `CheckGameLoadingTimeOut`（每個逾時的人各送一次 NOT，見 room.ts） |

## 8. 測試

- `test/m6.test.ts`：公式（勝率期望值、K factor、rating、RP、AP、EXP、懲罰、合法的擊殺數／時間、復活時間、EXP 表）；`UpdatePvpResult`（RP／AP／K factor 上下限、RP 200000／AP 100000、升降級的 RP、rating [0, 3300]、勝敗 > 1、公式戰次數）；頻道清單、`ChangePVPRoomList`、分頁、快速加入；KPvPRoom：開房／加入（slot、隊伍、房主、ACK 欄位、錯誤）、房主設定（地圖、擊殺數、時間、名稱、slot 開關的隊伍平衡、踢人、非房主 `ERR_ROOM_08`）、開始條件與載入、TEAM_DEATH 完整一局（擊殺、復活時間、3 秒後結束、rating／RP／AP／EXP、回到 WAIT）、M6-6、FREE 頻道 0 獎勵、TEAM 的勝隊判定與等級上限、SURVIVAL 排名、遊戲中離開的懲罰、載入逾時、剩餘時間、時間到。
- `test/m6.e2e.test.ts`：兩個 client：等級不足 `ERR_ROOM_LIST_03` → 開大廳（頻道、離開 field）→ `ERR_CHANNEL_04` → 空清單 → 建立（`ERR_ROOM_47`、成功）→ 另一人看到房間（channel class）、`ERR_ROOM_16`、加入 → 準備、開始、載入、四次擊殺、3 秒後結束、FREE 0 獎勵 → 結算回 WAIT → 離房回大廳 → 快速加入（`ERR_ROOM_07`、成功）→ 踢人（`ERR_ROOM_08`、`EGS_BAN_USER_NOT`）→ 回村（房間消失、RoomListID 0）；有獎勵的清單（RoomListID 設為 7）：rating／RP／AP／EXP、GUnitPVP、`EGS_UPDATE_UNIT_INFO_NOT`、房內 KRoomUserInfo 更新，再一局遊戲中離房的 RP／AP 懲罰與剩下一人的結算。
