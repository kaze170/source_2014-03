# 11 · 1 人地城流程（教學地城，A18／U8）

本文件整理「新角色第一次選角 → 自動進教學地城 → 走到傳送點 → 回村莊」的完整封包流程，作為第一版 1 人地城房間實作的規格。原版的房間邏輯在 CenterServer（`KDungeonRoom`／`KRoom`／`KRoomUserManager`），GS 只負責轉送（`SendToCnRoom` → `ERM_*`，`ERM_*_ACK/NOT` → `EGS_*`）。重寫版依 U3 只有單一 Bun 程序，GS↔Center 之間改成直接呼叫函式，但 **client 看到的封包與順序必須和本文件一致**。

來源（行號都是 /tmp/hksrc 版本）：
* Center：`CenterServer/DungeonRoom.cpp`（OPEN L2312、GAME_START L2601、STAGE_LOAD L2655、STAGE_LOAD_COMPLETE L3401、SUB_STAGE_* L3503–3700、NPC_UNIT_CREATE L3804、NPC_UNIT_DIE L3951、OnLeaveRoom L5867）、`Room.cpp`（GetRoomInfo L225、Tick L69、GAME_LOADING L1289、CheckAllPlayerFinishLoading L525、StartGame／StartPlay／EndPlay L558–630、OnLeaveRoom L860）、`RoomUserManager.cpp`、`RoomUser.{h,cpp}`、`RoomSlot.cpp`、`RoomMonsterManager.cpp`。
* GS：`GameServer/GSUserRoomCommon.cpp`（教學 REQ L210、OPEN_ROOM_ACK、LEAVE_ROOM L706／ACK L756、GAME_START L939、GAME_LOADING、PLAY_START）、`GSUserDungeon.cpp`（STAGE／SUB_STAGE 轉送 L52–200）、`GSUserFunction.cpp` `GetRoomUserInfo` L6834。
* 共用資料：`Common/X2Data/XSLDungeon.cpp`（`GetNPCData` L227、`IsTutorialDungeon` L598、`IsSinglePlayDungeon` L908）、`XSLDungeonSubStage.cpp`（NPC 欄位預設值）、`XSLDungeonManager.cpp`。
* Client：`X2Lib/X2StateServerSelect.cpp`（觸發，見 09 §13.7）、`X2StateDungeonRoom.cpp`（L1804–1827 自動開始、GAME_START L1199–1296）、`X2StateDungeonGame.cpp`（建構子 L150–190 載入進度、OnFrameMove L645–800、PlayStartNot L1700、STAGE 處理 L1910–2115、MoveToRubenVillage L4682）、`X2DungeonGame.cpp`（StageStart L713、SubStageOpen L766、SUB_STAGE 封包 L1496–1700、GO_NEXT 觸發 L186–205／L830）、`X2Game.cpp`（LEAVE_ROOM_ACK L5831、NPC ACK L5122／L5303）、`KTDXLIB/KTDNUDP.cpp`（ConnectTestResult L1478、自我連線測試 L1566）。

---

## 1. 教學地城的資料

| 職業 | DungeonID（`DungeonEnum.lua`） | 資料檔（`DungeonData.lua` 的 `dataFileName`） |
|---|---|---|
| Elsword | 39600 `DI_BATTLE_FIELD_TUTORIAL_ELSWORD` | `Dungeon_Battle_Field_Tutorial_Elsword.lua` |
| Aisha | 39601 | `…_Aisha.lua` |
| Rena | 39602 | `…_Lena.lua` |
| Raven | 39603 | `…_Raven.lua` |
| Eve | 39604 | `…_Eve.lua` |
| Chung | 39605 | `…_Chung.lua` |
| Ara | 39606 | `…_Ara.lua` |
| Elesis | 39607 | `…_EL.lua` |
| Add | 39608 | `…_Add.lua` |

* 這 9 個 ID 同時屬於 `IsTutorialDungeon` 與 `IsSinglePlayDungeon`（另外還有舊教學 `DI_TUTORIAL_*` 與 `DI_EL_FOREST_GATE_NORMAL`，HK client 不會用到舊教學）。
* 教學地城只有 **1 個 stage、1 個 sub stage**。以 Elsword 為例：`STAGE0 { WORLD_ID = WI_BATTLE_FIELD_TUTORIAL, START_MOTION = FALSE, READY_NPC = {…}, SUB_STAGE0 { MAIN_LINE_SET 0, START_LINE_SET -1, END_LINE_SET 1, GO_TYPE GT_RIGHT, NPC_GROUP = { {NPC_ID NUI_TUTO_LOW_ACTOR, START_POS {4}, ACTIVE, NO_DROP}, {NPC_ID NUI_TUTO_BENDERS_ACTOR, START_POS {7}, ACTIVE, NO_DROP} }, TRIGGER_LIST = { … 劇情投影片 … } } }`。
* **沒有 CLEAR_CONDITION**：教學不會「通關」，也不會送 `EGS_END_GAME_REQ`。結束方式是 client 走到傳送點附近（`IsNearPortalLineMap`）後自己送 `EGS_LEAVE_ROOM_REQ`（§3.8）。
* **Server 必須讀地城腳本**：原版 GS／Center 都用 `CXSLDungeonManager::OpenScriptFile_AllDungeonScriptLoad` 讀 `DungeonData.lua` 與每一個 `dataFileName`（06 §2.4，全部在 KOM 中），`EGS_DUNGEON_STAGE_LOAD_NOT` 的 NPC 清單就是從這裡產生的（§3.4），client 依這份清單生成 NPC（`SetStageStaticNPC`）。腳本裡的函式（`CF_*`／`RF_*`／`PF_*`，會用到 client 物件）只會被定義、不會被 server 執行，所以 wasmoon 載入時不需要提供那些物件。

## 2. 狀態機

### 2.1 GS 使用者狀態（GSFSM）

`S_SERVER_SELECT(6)` →（教學 REQ，先 `I_TO_FIELD_MAP`）→ `S_FIELD_MAP(7)` →（開房成功）→ `S_ROOM(8)` →（離開房間成功）→ `S_FIELD_MAP(7)` →（`EGS_STATE_CHANGE_FIELD_REQ`，09 §7.3）→ 村莊。

### 2.2 房間狀態（`KRoomFSM`，`RoomFSMState_def.h`；封包中的 `m_RoomState`／`m_cRoomState` 就是這個值）

| 值 | 狀態 | client 名稱 |
|---|---|---|
| 1 | S_INIT | RS_INIT |
| 2 | S_CLOSE | RS_CLOSED |
| 3 | S_WAIT | RS_WAIT |
| 4 | S_TIME_COUNT | RS_TIME_COUNT |
| 5 | S_LOAD | RS_LOADING |
| 6 | S_PLAY | RS_PLAY |
| 7 | S_RESULT | RS_RESULT |
| 8 | S_RETURN_TO_FIELD | — |
| 9 | S_WAIT_FOR_DEFENCE | — |

教學只會經過：`INIT →(開房) WAIT →(GAME_START) LOAD →(全員載入 100%) PLAY →(最後一人離開) CLOSE`。

### 2.3 房間使用者狀態與 slot

* 地城房固定 **4 個 slot**（`KDungeonRoom` 建構子 `Init(RT_DUNGEON, 4)`）；client 送的 `m_MaxSlot = 1` 會被 `SetRoomInfo` 忽略，所以 `KRoomInfo.m_MaxSlot` 回 4（開放中的 slot 數）、`m_JoinSlot` 回 1。
* `SLOT_STATE`：`SS_EMPTY 1, SS_CLOSE 2, SS_WAIT 3, SS_LOADING 4, SS_PLAY 5`。有人的 slot = `SS_WAIT +（使用者狀態 − S_INIT）`，超過 `SS_PLAY` 時一律回 `SS_PLAY`：等待中 3、載入中 4、遊戲中／結果 5。
* 唯一的玩家在 slot 0，`m_bHost = true`。`SetHost(true)` 同時設定 ready，`IsReady() = (host || ready) && !trade`。空 slot：`SS_EMPTY`、四個 bool 都是 false、`KRoomUserInfo` 預設值。
* 每個玩家的 `m_iLoadingProgress`、`m_bStageLoaded`、`m_iStageID`／`m_iSubStageID`（GO_NEXT 用）在 §3 中說明。

## 3. 逐封包流程

圖例：C = client、S = server（GS + Center 合併）。括號內是事件 ID（`eventids_hk.tsv`）。「ACK」若沒特別寫，型別都是 `KPacketOK{ int m_iOK }`。

### 3.0 時序總覽

```
C: EGS_GET_MY_INVENTORY_ACK 處理中，教學中 → EGS_CREATE_TUTORIAL_ROOM_REQ(93)
S:   EGS_CREATE_TUTORIAL_ROOM_ACK(94){OK, RoomInfo, vecSlot, CNIP}       [GS: SERVER_SELECT→FIELD_MAP→ROOM；房間 INIT→WAIT]
C: XS_DUNGEON_ROOM（不顯示 UI）→ EGS_STATE_CHANGE_GAME_START_REQ(142){sWorldID 0, iDungeonID = ID + 難度}
S:   EGS_STATE_CHANGE_GAME_START_ACK(143){OK}                             [房間 WAIT→LOAD]
S:   EGS_STATE_CHANGE_GAME_START_NOT(144){RoomState 5, GameType, Spirit, WorldID, vecSlot, vecInventorySlotInfo}
S:   EGS_UPDATE_BUFF_INFO_IN_ROOM_NOT(928){UnitUID, buffs, GameStat}         [StartGame 的 ERM_UPDATE_BUFF_INFO_NOT → GS 回報]
C: XS_DUNGEON_GAME → EGS_GAME_LOADING_REQ(148){10} / {30} / {80}
S:   每次：EGS_GAME_LOADING_ACK(149){OK} + EGS_GAME_LOADING_NOT(150){UnitUID, progress}
C: UDP 連線測試成功（1 人房 = 自我測試，§4）→ EGS_GAME_LOADING_REQ{100}
S:   928（GS 的 SendUpdateBuffInfo 先到 Center）+ ACK + LOADING_NOT{100} + EGS_GAME_LOADING_ALL_UNIT_OK_NOT(151)
S:   EGS_HENIR_REWARD_COUNT_NOT(858) + EGS_PLAY_START_NOT(154){RoomState 6, vecSlot, iDungeonID}   [房間 LOAD→PLAY]
C: EGS_CHECK_MACHINE_ID_REQ（09 §11.2）；host → EGS_DUNGEON_STAGE_LOAD_REQ(183){stage 0}
S:   EGS_DUNGEON_STAGE_LOAD_ACK(184){OK} + EGS_DUNGEON_STAGE_LOAD_NOT(185){stage 0, NumMember 1, mapNPCData, …}
C: （約 20 個 render frame 後）EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ(186){bIsSecretStage false}
S:   ACK(187) + EGS_DUNGEON_STAGE_LOAD_COMPLETE_NOT(188){SlotID 0, UnitUID} + EGS_DUNGEON_STAGE_START_NOT(189){stage 0}
C: StageStart → host EGS_DUNGEON_SUB_STAGE_OPEN_REQ(190){0}
S:   ACK(191) + EGS_DUNGEON_SUB_STAGE_OPEN_NOT(192){0}
C: SubStageOpen；START_LINE_SET = -1 → 立刻 EGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ(193){before, next 0}
S:   ACK(194) + EGS_DUNGEON_SUB_STAGE_GO_NEXT_ALL_NOT(195){before, next}
C: SubStageLoading → EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ(196){0}
S:   ACK(197) + EGS_DUNGEON_SUB_STAGE_START_NOT(198){0}
   ……遊玩（劇情、操作教學；每 5 s EGS_REMAINING_PLAY_TIME_NOT(160){float}）……
C: 走到傳送點（或 ESC → 離開）→ EGS_LEAVE_ROOM_REQ(103){reason 0, …}
S:   EGS_LEAVE_ROOM_ACK(104){OK, reason 0, …}                             [GS: ROOM→FIELD_MAP；房間 → CLOSE]
C: EGS_STATE_CHANGE_FIELD_REQ（09 §7.3）→ 村莊
```

### 3.1 開房：`EGS_CREATE_TUTORIAL_ROOM_REQ(93)` → `ACK(94)`

REQ = `KEGS_CREATE_TUTORIAL_ROOM_REQ{ KRoomInfo m_RoomInfo }`（client 填的值見 09 §13.7）。

GS（GSUserRoomCommon.cpp L210）：
1. `VERIFY_STATE_REPEAT_FILTER(S_SERVER_SELECT | S_FIELD_MAP)`。
2. 體驗帳號超過等級上限 → `ERR_GUEST_USER_02`；`!IsSinglePlayDungeon(id)` → `ERR_ROOM_30`；`RoomType != RT_DUNGEON` → `ERR_ROOM_00`（都回 ACK 錯誤）。
3. `SetDungeonGameInfo(id, 難度, mode)`；組 `KERM_OPEN_ROOM_REQ{ bQuickJoin false, kRoomInfo, kRoomUserInfo = GetRoomUserInfo(…, RT_DUNGEON), vecStudentUnitUID, wstrChannelIP, iCurEXP, iCurED }`；在 `S_SERVER_SELECT` 時先 `I_TO_FIELD_MAP`，再送 `ERM_OPEN_DUNGEON_ROOM_REQ`。

Center（DungeonRoom.cpp L2312）：
1. 房間必須是 `S_INIT`；`IsDefenceDungeon` → `ERR_ROOM_30`。
2. `SetRoomInfo`：RoomType、RoomListID、bPublic、bTeamBalance = false、密碼、GameType = `PGT_TEAM`、WinKillNum 0、WorldID、難度、DungeonID、DungeonMode、PartyUID、bStartedByAutoParty；`cGetItemType` 不在 `(DGIT_NONE 0, DGIT_END 3)` 之間 → `DGIT_RANDOM(1)`；名稱；`SetPlayTimeLimit(fPlayTime)`（教學 = 19999）。
3. `EnterRoom(kRoomUserInfo)` 失敗 → `ERR_ROOM_30`。成功 → `I_TO_WAIT`。
4. `m_wstrCNIP` **只有 GM（`CheckAuthLevel`）才填** Center 的本機 IP，一般玩家是空字串（client 的 `SetCenterServerIP("")` 沒有影響）。
5. 回 `ERM_OPEN_ROOM_ACK{ OK, RoomInfo = GetRoomInfo(), vecSlot, vecObserverSlot }`。

GS 收到 `ERM_OPEN_ROOM_ACK`（`S_FIELD_MAP`）：成功 → `SetRoomUID`、`I_TO_ROOM`、`SendLeaveField`（從選角畫面來時不在 field，不用處理）、單人地城 `SendLeaveParty`、`SendUpdateGuildMemberInfo`；送 **`EGS_CREATE_TUTORIAL_ROOM_ACK{ int m_iOK, KRoomInfo m_RoomInfo, vector<KRoomSlotInfo> m_vecSlot, wstring m_wstrCNIP }`**。

`GetRoomInfo` 回傳的欄位（Room.cpp L225 + DungeonRoom L237）：

| 欄位 | 值 |
|---|---|
| m_RoomType | 1（RT_DUNGEON） |
| m_RoomUID | 房間 UID：`pure = 房間索引`、`ServerID = Center proxyID`、`ServerGroupID`、**`ReservedID`（bits 40–47）= 房間類型**。GS 用 `CXSLRoom::GetRoomType(RoomUID) = (uid >> 40) & 0xff` 判斷房型，重寫版也要照這個格式發 UID |
| m_uiRoomListID | GS 的 `GetRoomListID()` |
| m_RoomName / m_wstrPassword / m_bPublic | client 送的值（"tutorial" / "a*h97lk2"） |
| m_RoomState | 3（S_WAIT） |
| m_bTeamBalance | false |
| m_MaxSlot / m_JoinSlot | 4 / 1 |
| m_wstrUDPRelayIP / m_usUDPRelayPort | relay 位址（10 §6：填 client 連得到的公開 IP 與 UDP port） |
| m_bStartedByAutoParty | false |
| m_PVPGameType / m_WinKillNum | `PGT_TEAM` / 0 |
| m_fPlayTime | 19999 |
| m_WorldID / m_ShowPvpMapWorldID | client 送的值 / 0 |
| m_DifficultyLevel / m_iDungeonID / m_cGetItemType / m_cDungeonMode | 0 / 3960x / 修正後的值 / client 送的值 |
| m_bCanIntrude / m_bIsItemMode | false |
| m_mapAllPlayersSelectedMap | 空 |
| 其他（iPVPChannelClass、iPartyUID、iBattleFieldID、bDefenceDungeonOpen） | 預設值（GetRoomInfo 不設定） |

`KRoomUserInfo`（slot 0 的內容）由 GS `GetRoomUserInfo` 產生：帳號／角色基本資料（GSUID、UserUID、AuthLevel、性別、年齡、UnitUID、職業、暱稱、等級）、**UDP 位址** `m_wstrIP/m_usPort`（port check 記下的外部位址）與 `m_wstrInternalIP/m_usInternalPort`（10 §3、§4.1）、`m_kGameStat`（`CalculateDungeonUnitStat`，與選角時的伺服器端重算同一套，09 §13.3）、裝備／特殊道具 map、技能資料、buff 清單、公會、寵物、坐騎、獎勵加成率等。第一版只要欄位齊全、數值和 `EGS_SELECT_UNIT_ACK` 中的角色資料一致即可。

### 3.2 開始遊戲：`EGS_STATE_CHANGE_GAME_START_REQ(142)`

Client（X2StateDungeonRoom.cpp）：教學或 field 地城時不建立房間 UI，L1804–1827 直接呼叫 `Handler_EGS_STATE_CHANGE_GAME_START_REQ`（L1199）。送出條件：自己的 slot 存在、`m_bHost`、不在交易中、`IsActiveDungeon(ID, 難度)`（client 本地檢查）、1.5 s 防連點。REQ = `{ short m_sWorldID = 0, int m_iDungeonID = DungeonID + 難度 }`。

GS（L939）：`VERIFY_STATE_REPEAT_FILTER(S_ROOM)`；地城房的 `m_sWorldID` 強制 0；轉 `ERM_GAME_START_REQ`。

Center（L2601）：
1. 房間必須 `S_WAIT`；非 observer 要是 host（`VERIFY_HOST`）；`!IsAllPlayerReady()` → `ERR_ROOM_10`。
2. `StartGame()`：`KRoom::StartGame`（剩餘時間 −1、每個使用者 `StartGame` → 使用者狀態 LOAD 並啟動 60 s 載入計時、`ERM_UPDATE_BUFF_INFO_NOT` 給 GS、**房間 `I_TO_LOAD`**、`TM_PLAY` 重新計時）＋ 地城初始化：`NPC UID 從 1 開始`、`DropItemUID = 1`、stage／sub stage = 0、`m_bFirstStage = m_bFirstSubStage = true`、清空掉落／NPC 統計等。教學地城跳過活動怪物（`IsTutorialDungeon`）。
3. 回 `ERM_GAME_START_ACK{OK}` → GS 送 **`EGS_STATE_CHANGE_GAME_START_ACK(143){m_iOK}`**。
4. 廣播 `ERM_GAME_START_NOT{ RoomState = 5, GameType, vecSlot, iDungeonID = ID + 難度, WorldID }` → GS 補上 `m_iSpirit`（目前精力）送 **`EGS_STATE_CHANGE_GAME_START_NOT(144){ char m_cRoomState, int m_iGameType, int m_iSpirit, short m_sWorldID, vector<KRoomSlotInfo> m_vecSlot, vector<KInventoryItemInfo> m_vecInventorySlotInfo }`**（地城入場道具扣除在 HK 被註解掉，`m_vecInventorySlotInfo` 為空）。

Client 收到 NOT：`ConnectRelayTestResult() == true` **或房間人數 == 1** → 設定房間狀態、slot、精力 → host／ready 者切換到 `XS_DUNGEON_GAME`。人數 > 1 而 relay 未連上 → 自己送 `EGS_LEAVE_ROOM_REQ`。

### 3.3 載入進度：`EGS_GAME_LOADING_REQ(148)`

Client（X2StateDungeonGame 建構子）：依序送 `{m_iLoadingProgress = 10}`、`{30}`、`{80}`（`m_iUnitLevel` client 不填）；之後在 OnFrameMove 中，當 **`GetGameUDP()->ConnectTestResult() == true` 而且 `m_bLoadingOK`** 時送 `{100}`（§4）。每個 REQ 都等 `EGS_GAME_LOADING_ACK`（60 s）。

GS：`VERIFY_STATE(S_ROOM)`；progress ≥ 100 時填 `m_iUnitLevel = GetLevel()` 並 `SendUpdateBuffInfo()`；轉 `ERM_GAME_LOADING_REQ`。

Center（Room.cpp L1289）：
1. 房間必須 `S_LOAD | S_PLAY`；已經是 `S_PLAY` → 只回 OK（不廣播、不重送 PLAY_START）。
2. 記錄 progress（找不到使用者 → `ERR_ROOM_13`）；progress ≥ 100 時記錄等級是否在地城建議範圍 ±2 內（統計用）。
3. 回 `EGS_GAME_LOADING_ACK{OK}`，廣播 **`EGS_GAME_LOADING_NOT(150){ UidType m_iUnitUID, int m_iLoadingProgress }`**（包含自己）。
4. `CheckAllPlayerFinishLoading`：所有遊戲中的使用者 progress 都不在 `[0, 100)` →
   * 廣播 **`EGS_GAME_LOADING_ALL_UNIT_OK_NOT(151)`**（無 payload）；
   * `StartPlay()`：剩餘時間 = PlayTimeLimit（19999）、使用者 `StartPlay`（progress = −1、狀態 PLAY）、啟動 5 s 剩餘時間通知計時、**房間 `I_TO_PLAY`**；
   * 廣播 **`EGS_PLAY_START_NOT(154){ char m_RoomState = 6, vector<KRoomSlotInfo> m_vecSlot, int m_iDungeonID = ID + 難度 }`**。GS 轉送前（地城）先送 `EGS_HENIR_REWARD_COUNT_NOT(858){ bool m_bUnLimited, int m_iNormal, m_iPremium, m_iEvent, m_iPremiumMAX, m_iEventMAX }`，轉送後處理任務事件（進入地城的 epic 任務）。

載入逾時：使用者在 LOAD 狀態超過 **60 s**（`LOADING_TIME_OUT`，AuthLevel ≥ 1 不逾時）→ Center 處理逾時使用者 → GS 收到 `ERM_GAME_LOADING_TIME_OUT_NOT` → `SetRoomUID(0)`、`I_TO_FIELD_MAP`、送 **`EGS_GAME_LOADING_TIME_OUT_NOT(270)`**（無 payload）→ client `StateChangeFieldReq()` 回村莊。

### 3.4 Stage 載入：`EGS_DUNGEON_STAGE_LOAD_REQ(183)`

Client：收到 `EGS_PLAY_START_NOT` → `EGS_CHECK_MACHINE_ID_REQ`（不限狀態，09 §11.2）→ `GameStart()` → host 送 `{ int m_iStageID = 0, short m_sPartyFever }`。

GS（GSUserDungeon L52）：`VERIFY_STATE_REPEAT_FILTER(S_ROOM)`；填 `m_sPartyFever`（沒有派對 = 0）；轉送。

Center（L2655）：
1. 房間必須 `S_PLAY`。
2. 非 GM：第一次（`m_bFirstStage`）強制 `stage = 0`；之後必須有 `CT_STAGE*` 類型的下一 stage 資料（否則 `ERR_ROOM_51`），並強制用該資料的 stage。
3. 同一 stage 重複要求 → `ERR_ROOM_22`（累計 5 次另送防外掛檢查 `HCT_DUNGEON_STAGE_LOADING(7)`；GS 對 GM 不處理，對一般使用者轉成 `EGS_SERVER_CHECK_HACK_USER_REQ(913)`。**重寫版只回報、不踢人**）。計數在 ACK 之前判斷；GM（`CheckAuthLevel`）用 client 要求的 stage／sub stage，不受「第一次強制 0／下一 stage 資料」限制，所以 GM 重載同一 stage 也會累計。
4. `GetNPCData(ID + 難度, stage, 相對等級)` 失敗 → `ERR_ROOM_22`；成功 → 回 **`EGS_DUNGEON_STAGE_LOAD_ACK(184){OK}`**。
5. 非教學地城才會加入活動怪物／限時掉落怪物／屬性怪物；教學全部跳過。
6. 每個 NPC 用 `CreateMonster` 發 **NPC UID（房間內從 1 遞增）**，寫回 `m_UID`，記錄到存活清單與 sub stage NPC 清單。
7. **防外掛 checker NPC**（L3010）：每個有 NPC 的 sub stage 末尾加一隻 `NUI_DUNGEON_CHECKER1(638) + rand() % 5`，`KeyCode −1`、不聚焦、`START_POS` 從該 sub stage 隨機（−1 → 用第一隻 NPC 的位置）、不 active、不顯示血條、`Level = LimitsLevel`、NO_DROP；同樣發 UID。玩家殺死它時 GS 收到 `HCT_CANT_KILL_NPC(3)`，HK 的 GS 對 3 不做任何事。
8. `m_Level`：地城有 `m_bRelativeMonsterLevel` 時加上 `StartGame` 時的平均等級（只算和最高等級差 ≤ 5 的人；0 → `LimitsLevel`）。
9. 廣播 **`EGS_DUNGEON_STAGE_LOAD_NOT(185){ int m_iStageID, int m_iNumMember, map<int,KNPCList> m_mapNPCData, map<int,KAttribEnchantNpcInfo> m_mapAttribNpcInfo, float m_fItemDropEventProbRate, bool m_bWithPlayPcBangEvent }`**。

`m_mapNPCData` 的 key = sub stage 索引；`KNPCList{ vector<KNPCUnitReq> m_NPCList }`。`GetNPCData`（XSLDungeon.cpp L227）對每個 sub stage：
* 從 `NPC_GROUP`（或 `NPC_GROUP_RATE` 隨機選群組）取 NPC；一般 NPC 以 `RATE`（預設 100）% 機率出現；`SUB_NPC` 依 `SUB_NPC_RATE` 互斥抽選。
* `KNPCUnitReq.Init()` 後填：`m_NPCID ← NPC_ID`、`m_KeyCode ← KEY_CODE(0)`、`m_bFocusCamera ← FOCUS_CAMERA(false)`、`m_nStartPos ← START_POS` 清單中隨機一個（空 → 0）、`m_bActive ← ACTIVE(true)`、`m_bShowGage ← GAGE_BAR(true)`、`m_AddPos ← ADD_POS_X/Y/Z(0)`、`m_Level ← LEVEL(0)`（地城設定 `m_bRelativeMonsterLevel` 時加上開始時的平均等級）、`m_bHasBossGage ← HAVE_BOSS_GAGE`、`m_bShowBossName`、`m_bShowSubBossName`、`m_bSiegeMode`、`m_bIsRight ← IS_RIGHT`、`m_bNoDrop ← NO_DROP(false)`、`m_fUnitScale ← UNIT_SCALE(-1)`、`m_cMonsterGrade ← MONSTER_GRADE(MG_NORMAL_NPC)`、`m_usBossGaugeHPLines ← BOSS_GAUGE_HP_LINES(1)`、`m_bAllyNpc ← ALLY_NPC`、`m_fShowBossNameDelayTime ← SHOW_BOSS_NAME_DELAY_TIME(-1)`、`m_bStopAtStartState ← STOP_AT_START_STATE`。其餘欄位用 `Init()` 的預設值（重寫時要對照 `KncWX2Server/Common/CommonPacket.h` 的 `KNPCUnitReq::Init`）。
* 教學 Elsword 的結果：`{0: [ {UID 1, NUI_TUTO_LOW_ACTOR, StartPos 4, Active, NoDrop}, {UID 2, NUI_TUTO_BENDERS_ACTOR, StartPos 7, Active, NoDrop} ]}`。

Client 收到 NOT：記錄 NPC 資料、人數；約 20 個 render frame 後 `StageLoading(stage)` 並送 §3.5。

### 3.5 Stage 載入完成：`EGS_DUNGEON_STAGE_LOAD_COMPLETE_REQ(186)`

REQ = `{ bool m_bIsSecretStage }`。GS 轉送（`_VERIFY_STATE_REPEAT_FILTER(S_ROOM)`）。

Center（L3401）：房間 `S_PLAY`；`SetStageLoaded(uid, true)`（失敗 `ERR_ROOM_13`，找不到使用者 `ERR_ROOM_02`）；通過 stage 數 +1；回 **`ACK(187){OK}`**；廣播 **`EGS_DUNGEON_STAGE_LOAD_COMPLETE_NOT(188){ int m_iSlotID, UidType m_iUnitUID }`**（client 用來重設對該 peer 的 UDP 測試）；全員 loaded → 清除 loaded 旗標、廣播 **`EGS_DUNGEON_STAGE_START_NOT(189){ int m_iStageID }`**。

### 3.6 Sub stage：OPEN → GO_NEXT → LOAD_COMPLETE → START

1. Client `StageStart()`（收到 STAGE_START_NOT）→ host 送 **`EGS_DUNGEON_SUB_STAGE_OPEN_REQ(190){ char m_iSubStageID = 0 }`**。
   Center（L3576）：非 GM 第一次強制 0，之後必須有 `CT_SUB_STAGE` 的下一 sub stage 資料（否則 `ERR_ROOM_51`）；清除下一 stage 資料；回 **`ACK(191)`**；`SetSubStageID`；廣播 **`EGS_DUNGEON_SUB_STAGE_OPEN_NOT(192){ char m_iSubStageID }`**。
2. Client `SubStageOpen(n)`：建立 sub stage；`START_LINE_SET == -1`（教學就是）→ **立刻**送 **`EGS_DUNGEON_SUB_STAGE_GO_NEXT_REQ(193){ char m_iBeforeStageID, char m_iNextStageID }`**；否則等玩家踩到起始 line set 才送（X2DungeonGame L186–205）。
   Center（L3626）：記錄該玩家的 `StageID = next`；回 **`ACK(194)`**；當所有「遊戲中且沒死」的玩家都記錄了 → 重設紀錄、廣播 **`EGS_DUNGEON_SUB_STAGE_GO_NEXT_ALL_NOT(195){ char m_iBeforeStageID, char m_iNextStageID }`**。
3. Client 收到 ALL_NOT → `SubStageLoading(next)` → **`EGS_DUNGEON_SUB_STAGE_LOAD_COMPLETE_REQ(196){ char m_iSubStageID }`**。
   Center（L3650）：`SetStageLoaded`（失敗 `ERR_ROOM_13`）、`SetSubStageID`；回 **`ACK(197)`**；全員 loaded → `DungeonSubStageStartProcess`：清除 loaded、廣播 **`EGS_DUNGEON_SUB_STAGE_START_NOT(198){ char m_iSubStageID }`**，重設 sub stage 的擊殺統計與載入時間統計（防外掛用，第一版可省略）；另外依 sub stage NPC 清單檢查「找到 NPC」類任務（`ERM_UPDATE_QUEST_INFO_NOT`，任務系統完成前可省略）。
4. Client 收到 START_NOT → `SubStageStart()`、淡入、可以使用 ESC。

一般地城在 sub stage 清除時，client 送 `EGS_DUNGEON_SUB_STAGE_CLEAR_REQ(1136){ int m_iClearConditionIndex }` → Center `GetNextStage` 決定下一步並回 `EGS_DUNGEON_SUB_STAGE_CLEAR_ACK(1137){ int m_iOK, int m_iClearType, int m_iStageIndex, int m_iSubStageIndex }`（找不到 → `ERR_ROOM_51`、類型 `CT_GAME`）。**教學不會送這個封包**（沒有 CLEAR_CONDITION），第一版可以只實作「回 ERR_ROOM_51」。重寫版直接用 `DungeonManager.getNextStage` 實作完整邏輯；失敗的 ACK 只有 `m_iOK`（其餘欄位 0）。

### 3.7 遊玩中

| 封包 | 方向 | 第一版處理 |
|---|---|---|
| `EGS_REMAINING_PLAY_TIME_NOT(160)`，payload = `float` 剩餘秒數 | S→C | PLAY 狀態每 **5 s**（`ms_fPlayTimeNotifyGap`）送一次；剩餘 ≤ 0 → `EGS_PLAY_TIME_OUT_NOT(161)`（無 payload）。教學 19999 s 實際上不會到 |
| `EGS_NPC_UNIT_CREATE_REQ(177){ vector<KNPCUnitReq> }` | C→S | Center（L3804）：房間 `S_PLAY`（`S_RESULT` 只警告）；先回 `EGS_NPC_UNIT_CREATE_ACK(178)`（`KPacketOK`，OK）；每個 NPC 發 UID（`m_bNoDrop` 先設成 true，只有地城設定的 `NPC_DROP_TIMES` 次數內才保留原值）、`m_iAllyUID > 0` 時登記友軍；廣播 `EGS_NPC_UNIT_CREATE_NOT(179){ vector<KNPCUnitNot{KNPCUnitReq}> m_vecNPCUnitAck, map m_mapAttribNpcInfo, int m_iBattleFieldID }`。教學腳本若生成 NPC 會用到，**第一版要實作** |
| `EGS_NPC_UNIT_DIE_REQ(180){ m_nDieNPCUID, m_cAttUnitType, m_uiAttUnit, m_uiMDAttUnit, m_DiePos, m_cNpcDieState, m_iNpcMaxHP, m_mapDamageByUser, m_iFinisherUID }` | C→S | GS：`m_nDieNPCUID == -1` 或不在房間 → 忽略。Center（L3951）：房間 `S_PLAY`；`IsMonsterAlive == false`（不存在或已死）→ `ERR_ROOM_21`、取不到 NPC 資料 → `ERR_ROOM_20`；否則回 `EGS_NPC_UNIT_DIE_ACK(181){OK}`，標記死亡，計算 EXP／掉落後送 `EGS_NPC_UNIT_DIE_NOT(182){ int m_nDieNPCUID, int m_iNPCID, char m_cAttUnitType, UidType m_uiAttUnit, map<UidType,KEXPData> m_EXPList }`。**第一版：ACK + NOT（`m_EXPList` 空），NO_DROP 的 NPC 不掉落**；EXP／掉落的完整計算等一般地城再做 |
| `EGS_USER_UNIT_DIE_REQ(171)`、`EGS_GET_ITEM_REQ(217)`、`EGS_RESURRECT_TO_CONTINUE_DUNGEON_REQ`、`EGS_SKILL_USE_REQ`、`EGS_UPDATE_USER_UNIT_BUFF_INFO_NOT`、`EGS_UDP_PING_SCORE_NOT`、`EGS_FRAME_AVERAGE_REQ`、`EGS_FORCE_RELAY_NOT`、`EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ`、`EGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT`、`EGS_END_GAME_REQ(199)` | C→S | 教學正常流程不需要（死亡、撿道具、通關結算）。第一版：NOT 類只記 log；REQ 類回對應 ACK（`m_iOK = ERR_ROOM_*` 或 OK，依 client 是否會卡住決定，留到一般地城實作時處理） |

### 3.8 離開：`EGS_LEAVE_ROOM_REQ(103)` → `ACK(104)`

Client 送出的時機（教學）：
* 走到傳送點附近：`MoveToRubenVillage`（X2StateDungeonGame L4682）在 `IsNearPortalLineMap()` 持續一段時間（`m_TimerWaitingPortal`）後：`SetIsPlayingTutorial(false)`、`m_bLeaveRoomAtTutorial = true`、`SetIsExitingTutorial(true)`、送 `EGS_LEAVE_ROOM_REQ`。
* ESC → 離開確認（`DGUCM_GAME_EXIT_OK`）：同上。
* REQ = `KEGS_LEAVE_ROOM_REQ{ int m_iReason = NOT_LEAVE_ROOM_REASON_00(0), KDungeonPlayResultInfo m_kResultInfo, int m_iBattleFieldID, KGamePlayNetworkInfoPackage m_kGamePlayNetworkInfo }`。

GS（L706）：`VERIFY_STATE_REPEAT_FILTER(S_ROOM)`；地城房 → `ERM_LEAVE_ROOM_REQ{ reason, resultInfo, networkInfo }`。

Center（`KRoom::OnLeaveRoom` L860 → `KDungeonRoom::OnLeaveRoom` L5867）：
1. 房間是 `S_INIT | S_CLOSE` → `ERR_ROOM_09`。
2. `S_LOAD | S_PLAY` 中離開：**教學地城不送** `ERM_UPDATE_DUNGEON_UNIT_INFO_NOT`（中途離開的 EXP／ED 結算）與耐久度扣除；仍會寫地城 log、送 `ERM_DUNGEON_USER_STATISTICS_NOT`（統計，可省略）。
3. ACK = **`KEGS_LEAVE_ROOM_ACK{ int m_iOK = OK, int m_iReason, int m_iItemID, bool m_bNotLeaveParty, KBattleFieldJoinInfo m_kBattleFieldJoinInfo }`**：`m_iReason` 只保留 22／27／34，其他一律 0；`S_WAIT | S_RETURN_TO_FIELD` 時 `m_bNotLeaveParty = true`；`LeaveRoom` 失敗 → `ERR_SLOT_04`。
4. 房間還有人 → 廣播 `EGS_LEAVE_ROOM_NOT(105){ m_cRoomState, m_iUnitUID, m_iReason, m_vecSlot, m_vecObserverSlot }`（1 人房不會發生）。最後一人離開 → 關閉房間（`S_CLOSE`，回收 UID）。

GS 收到 `ERM_LEAVE_ROOM_ACK`（L756）：處理離開地城的 buff（`OnLeaveDungeonRoom`）；成功 → `SetRoomUID(0)`、`SetDungeonGameInfo(0,0,0)`、**`I_TO_FIELD_MAP`**、有交易就中斷；`SendLeaveParty`；送 **`EGS_LEAVE_ROOM_ACK`**。

Client 收到 ACK（X2Game L5831）：成功 → 下一個 frame 因為 `m_bLeaveRoomAtTutorial`：取角色的 `m_nMapID`，不是有效村莊時強制 `VMI_RUBEN` 起始點 1，否則用該村莊的登入位置 → `StateChangeFieldReq()` → `EGS_STATE_CHANGE_FIELD_REQ`（09 §7.3，`S_FIELD_MAP` 允許）→ 村莊。

**重複觸發**：client 判斷教學的條件是「選到的角色 Lv1 而且 EXP 0」（09 §13.7）。教學地城本身不給 EXP（NPC 都是 NO_DROP，離開時也不結算），所以角色在拿到第一筆 EXP 前，每次選角都會再進一次教學。這是原版行為，第一版照做。

## 4. UDP 在 1 人房的最小需求

* `EGS_STATE_CHANGE_GAME_START_NOT` 的檢查是「relay 已連上 **或** 房間只有 1 人」，1 人房不需要 relay 就能進入遊戲。
* `EGS_GAME_LOADING_REQ{100}` 需要 `ConnectTestResult() == true`。client 進房時把每個 slot（**包含自己**）加為 peer（X2Room L257）；對自己的 peer，`ConnectTestToPeer` 送 `SP_CONNECT_TEST_REQ` 到**自己的本機位址**（`m_MyIPAddress`／`m_MyPort`，KTDNUDP L1566–1578），自己回 ACK 後標記 `P2PCONNECT_INTERNAL`、關閉 relay，`ConnectTestResult` 就成立。**整個過程不經過 server**。
* 自我測試成功之前，預設模式下自己的 peer 暫時走 relay，此時 `ConnectTestResult` 需要 relay `CONNECTED`；自我測試通常在第一輪（0.5 s 內）就成功，所以 relay 不是必要條件。
* 但 client 進房時一定會呼叫 `ConnectRelayServer(m_wstrUDPRelayIP, m_usUDPRelayPort)` 並每 0.5 s 送 `SP_CONNECT_RELAY_REQ`。建議第一版就實作 10 §4.3 的 relay 最小功能（`SP_CONNECT_RELAY_REQ` → `ACK`、名單同步，U2 的來源位址綁定），一方面讓 client 的 relay 狀態正常，另一方面多人地城時直接沿用。若 `m_wstrUDPRelayIP` 是空字串，relay 永遠連不上，但依上面的分析 1 人房仍可遊玩（未實機驗證）。
* GS 端 UDP port check（09 §5.4）必須先完成：`KRoomUserInfo.m_wstrIP/m_usPort` 來自那裡。沒有 port check 結果時 client 對自己 peer 的「外部位址」是 0，但自我測試走本機位址，不受影響。

## 5. Server 端計時器（第一版需要的部分）

| 計時器 | 狀態 | 內容 |
|---|---|---|
| 載入逾時 | 使用者 LOAD | 60 s（AuthLevel ≥ 1 無限）→ §3.3 的 `EGS_GAME_LOADING_TIME_OUT_NOT` |
| 剩餘時間通知 | 房間 PLAY | 每 5 s `EGS_REMAINING_PLAY_TIME_NOT(float)`；≤ 0 → `EGS_PLAY_TIME_OUT_NOT` |
| 房主檢查（ping score） | 房間 PLAY | `GameSysVal` 的 `CheckChangeHostTime`；1 人房沒有意義，第一版省略 |
| 斷線 | 任何 | GS 斷線時要對房間做一次 `NOT_LEAVE_ROOM_REASON_*` 的離開處理（原版 `OnDestroy` → `ERM_LEAVE_ROOM_REQ`），1 人房直接關閉房間 |

## 6. TS 重寫的實作要點

> 實作狀態見 §7（U8 第一版已完成）。以下是原始的設計要點。

1. **房間物件**：`{ uid（ReservedID = 1）, state, roomInfo 欄位, slots[4], playTimeLimit, remaining, stageId, subStageId, firstStage, firstSubStage, nextStageData, npcUidSeq, aliveNpc:Map<uid, KNPCUnitReq>, deadNpc:Set }`；使用者 `{ state(WAIT/LOAD/PLAY), loadingProgress, loadingStartedAt, stageLoaded, goNextStageId, subStageId }`。
2. **事件對照**：本文件 §3 的每個 REQ 都是「GS 驗證 GSFSM 狀態 → 房間驗證房間狀態 → 回 ACK → 視情況廣播 NOT」。`VERIFY_STATE_REPEAT_FILTER` 的語意與 09 相同。
3. **地城資料**：啟動時用 wasmoon 讀 `DungeonData.lua` 與所有地城腳本（`STAGE_LIST` → stage／sub stage／NPC_GROUP），提供 `getNpcData(dungeonId, stage)` 與 `getNextStage(…)`。教學只需要 stage 0 / sub stage 0，但讀取器要能處理一般地城（`NPC_GROUP_RATE`、`SUB_NPC`、`CLEAR_CONDITION`），之後擴充用。
4. **亂數**：NPC 出現率、START_POS 選擇用一般 PRNG（C3）。
5. **錯誤碼**：`ERR_ROOM_00/02/09/10/13/20/21/22/30/51`、`ERR_SLOT_04`、`ERR_GUEST_USER_02` 的數值以 `neterror_hk.tsv` 為準；client 對所有 ACK 都走 `IsValidPacket`（失敗會跳訊息框）。
6. **順序**：`GAME_LOADING{100}` 的回應順序必須是 ACK → LOADING_NOT → ALL_UNIT_OK_NOT → （HENIR_REWARD_COUNT_NOT）→ PLAY_START_NOT；STAGE／SUB_STAGE 都是「先 ACK 再 NOT」。
7. **第一版不做**：END_GAME／結果畫面、EXP 與掉落、復活石、秘密 stage、Henir、防外掛計數、統計 log（`DBE_DUNGEON_*_LOG`）、師徒系統（`ERM_TUTORIAL_DUNGEON_ROOM_UPDATE_NOT` 是師徒名單，與教學地城無關）。

## 7. TS 實作（U8 第一版）與修正決定

### 7.1 程式位置

| 檔案 | 內容 |
|---|---|
| `tools/extract_gamedata.ts` → `data/gamedata/DungeonData.json`、`DungeonScripts.json` | `DungeonData.lua` 的 `AddDungeonData` 呼叫、每個地城腳本的 `STAGE_LIST` 表（06 §2.4） |
| `server/src/data/dungeon.ts` | `DungeonManager`：`data`（所有 DungeonData）、`dungeons`（腳本讀得到的地城）、`getNPCData`（NPC_GROUP／NPC_GROUP_RATE／RATE／SUB_NPC／START_POS／相對等級）、`getStartPosByRandom`、`getNextStage`（CLEAR_COND／NEXT_STAGE）、`npcDropTime`、`stageType`；`DungeonRng`（MSVC `rand()` 與 `KLottery` 的 0–100 亂數，可注入） |
| `server/src/game/room.ts` | Center 端：`DungeonRoom`（§3 的所有 ERM 處理、計時器）、`RoomManager`（UID 配發、1 s tick、關閉的房間回收） |
| `server/src/game/gameserver.ts` | GS 端：`EGS_*` 處理、`GetRoomUserInfo`、`RoomLink`（Center → GS 的 ERM ACK／NOT 處理）、離房 |
| `server/src/net/relay.ts`、`udp.ts` | UDP relay（10 §4.3、§7），與 port check 共用 NCUDP socket |
| `server/src/testkit/client.ts` | `tutorialRoomInfo`、`enterTutorial`、`leaveRoom` |
| `server/test/room.test.ts`、`dungeon.e2e.test.ts` | 單元測試（假 link、假時鐘、固定亂數）與端對端測試 |

### 7.2 修正決定（99 U1／U2／U8）

1. **教學 REQ**：`!IsSinglePlayDungeon` → `ERR_ROOM_30`；RoomType ≠ DUNGEON → `ERR_ROOM_00`；**沒有地城腳本資料（39608）→ `ERR_ROOM_30`**；沒有選角（UnitUID 0）→ `ERR_ROOM_30`（原版會用 UnitUID 0 開房）。失敗的 ACK 帶 `KRoomInfo::Initialize` 的預設值（RoomType −1、PVPGameType −1、iPVPChannelClass −1、bPublic true）與空 slot。重寫版沒有 guest 帳號，`ERR_GUEST_USER_02` 不會發生。
2. **ACK(94)** 沒有 observer slot 欄位（Center 的 `ERM_OPEN_ROOM_ACK` 有 3 個，GS 不轉）；slot 一律 4 個，空 slot 的 `m_kRoomUserInfo` 是 `KRoomUserInfo()` 預設值（PcBangType −1 等）。`m_wstrCNIP` 只有 GM（`UAL_GM ≤ auth ≤ UAL_DEVELOPER`）才填。
3. **GAME_START**：非 host → `ERR_ROOM_08`；ACK → 144（GS 補 `m_iSpirit`）→ 928。`m_kGameStat` 第一版 = 選角時的 `m_kStat`（裝備／技能／稱號加成表尚未抽出，09 §13.3）；buff 清單空。
4. **GAME_LOADING** 在 `S_PLAY` 只回 ACK；`ALL_UNIT_OK`／`PLAY_START` 各送一次。
5. **NPC**：`NPC_UNIT_CREATE` 在 `S_RESULT` 只回 ACK；`NPC_DROP_TIMES` 用完 → `m_bNoDrop = true`；`NPC_UNIT_DIE` 不存在或已死 → `ERR_ROOM_21`，`m_EXPList` 空。NO_DROP 的 NPC（教學全部都是）原版也只廣播空 EXP 清單（L4768–L4789），所以教學的行為與原版完全相同。`ERR_ROOM_20`（NPC 資料取不到）在重寫版不會發生（存活清單就是 NPC 資料）；原版另外在 ACK 之後查 NPC 樣板，樣板不存在時**不送 NOT**——重寫版還沒有 NPC 樣板表，一律送 NOT。
6. **離房**：`m_iReason` 只保留 22／27／34，GS 再把 34 轉成 OK；`S_WAIT`／`S_RETURN_TO_FIELD` → `m_bNotLeaveParty`；房間已是 INIT／CLOSE → 只回一次 `ERR_ROOM_09`（原版會回兩次）；LEAVE_ROOM_NOT 的 reason 一律 0。成功後 GS `roomUid = 0`、`I_TO_FIELD_MAP`、解除 relay 綁定。
7. **不經 LEAVE_ROOM_REQ 的離房**（不送 104）：回伺服器選擇（`EGS_STATE_CHANGE_SERVER_SELECT_REQ`）、在 `S_ROOM` 送 `EGS_STATE_CHANGE_FIELD_REQ`、取消選角 → reason 01；斷線 → reason 23。1 人房直接關閉。
8. **載入逾時**（`HandleTimeOutUser`）：每個逾時使用者一次 `EGS_GAME_LOADING_TIME_OUT_NOT(270)`，其他成員各收一次 105（原版有重複送的問題）。
9. **剩餘時間**：`EGS_PLAY_TIME_OUT_NOT(161)` 只送一次。
10. **field 同步**：`S_ROOM` 的 field 同步封包忽略（地城走 UDP）。
11. **第一版不做**（同 §6 第 7 點）：EXP、掉落、END_GAME、任務、統計、活動／屬性怪物、防禦地城、秘密 stage。

