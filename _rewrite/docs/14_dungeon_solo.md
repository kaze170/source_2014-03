# 14 · 一般地城單人遊玩與結算（milestone 2 研究稿）

> 狀態：**研究完成，實作中**（2026-12-05）。本文件記錄原版 HK 伺服器在「不在隊伍中、從村莊直接開始一般地城」時的完整流程，以及結算（EXP、ED、END_GAME、結果畫面、升級）的規則，作為 TS 重寫 milestone 2 的規格。教學地城（11）的房間流程在此沿用，只寫差異。
>
> 行號基準：`/tmp/hksrc/KncWX2Server`（HK 版 unifdef 後的原始碼，見 00「原始碼行號的基準」）；client 為 repo 中的 `X2Lib/`。

## 1. 進入地城：`EGS_QUICK_START_DUNGEON_GAME_REQ(892)`

### 1.1 Client 觸發

`X2PartyUI.cpp` `GameStartCurrentMember()`（L5041）：**不在隊伍中，或自己是隊長**時，取 `PartyData` 的地城 ID／難度／模式，`GetDungeonData(ID + 難度)` 存在 → `CX2PartyManager::Handler_EGS_QUICK_START_DUNGEON_GAME_REQ`（X2PartyManager.cpp L1238）送
`KEGS_QUICK_START_DUNGEON_GAME_REQ{ int m_iDungeonID, char m_DifficultyLevel, char m_cGetItemType = 0, char m_cDungeonMode }`（ClientPacket.h L6420 的欄位順序），等 `EGS_QUICK_START_DUNGEON_GAME_ACK`。（隊伍中的隊長同樣送這個 REQ，GS 依 `GetPartyUID()` 分流；隊伍不在本 milestone 範圍。）

### 1.2 GS：`IMPL_ON_FUNC( EGS_QUICK_START_DUNGEON_GAME_REQ )`（GSUserNewParty.cpp L930）

`VERIFY_STATE_REPEAT_FILTER( S_FIELD_MAP | S_ROOM )`。失敗時一律回 `EGS_QUICK_START_DUNGEON_GAME_ACK{ m_iOK, m_iFailUnitUID, m_wstrFailUserNickName }`：

1. 自動配對中（`AutoPartyWaitNumber`／`AutoPartyUID` ≠ 0）→ `ERR_MATCH_MAKING_23`；公式 PvP 配對中 → `ERR_AUTO_PARTY_07`；正在看房間清單（`RoomListID` ≠ 0）→ `ERR_AUTO_PARTY_08`。（重寫版都沒有這些系統，不會發生。）
2. `SetReserveKickUser(false)`、`SetDungeonRequiredItemID(0)`、快捷欄冷卻重設。
3. **不在隊伍中**：`CheckForDungeonGameStart( mode, id, 難度, bCheckForAutoParty = false, bSendErrorPopUp = true )`（§1.3）失敗 → ACK `{ GetLastError(), FailUnitUID = 自己, FailUserNickName = 自己 }`。
4. 通過：`RoomUID == 0`（在村莊）→ `DungeonGameStart_SingleOpenDungeonRoom( mode, id, 難度, false )`（§1.4）；在 battle field 房 → 先離開 battle field 再開（重寫版沒有 battle field，U8）；其他房型 → `ERR_BATTLEFIELD_08`。**成功時 GS 這裡不回 ACK**，等 Center 的 `ERM_SINGLE_OPEN_DUNGEON_ROOM_ACK`。
5. 在隊伍中：`KPartyListManager::E_GameStart`（不在範圍）。

### 1.3 `CheckForDungeonGameStart`（GSUserFunction.cpp L6219）

依序：
1. guest：等級 > `GuestUserLimitLevel` → `ERR_GUEST_USER_02`；Henir → `ERR_GUEST_USER_00`（重寫版沒有 guest）。
2. `CheckingSpirit( id )` 失敗 → `ERR_ROOM_27`（精力不足；見 §3）。
3. `IsFixedMembers( id )`：單人時人數 = 1，必須等於 `GetFixedMembers( id )`，否則 `ERR_PARTY_46`。
4. `IsEnableDungeon( id, IsSwitchingWithEventInfo )`（活動開關的地城）失敗 → `ERR_PARTY_22`。
5. `CheckRequiredItemToEnterDungeonRoom( id + 難度, mode )`：缺入場道具 → 先送 `EGS_ERROR_POPUP_NOT{ ERR_DUNGEON_REQUIRE_ITEM_00, 道具 ID, 數量 }`（bSendErrorPopUp），再回 `ERR_DUNGEON_REQUIRE_ITEM_00`。
6. `CheckLimitedPlayTimes( id + 難度 )` 失敗 → `ERR_DUNGEON_ENTER_LIMIT_00`。
7. `bCheckForAutoParty` 才檢查最低等級（`ERR_DUNGEON_GAME_START_00`）與裝備平均等級（`ERR_DUNGEON_GAME_START_01`）——**快速開始不檢查**。
8. 先行地城檢查已整段註解（不檢查）。
9. 防禦地城：世界任務未開 → `ERR_WORLD_MISSION_02`；水晶數不在難度範圍 → `ERR_PARTY_22`。

### 1.4 `DungeonGameStart_SingleOpenDungeonRoom`（GSUserFunction.cpp L1256）

組 `KERM_OPEN_ROOM_REQ`：`m_bQuickJoin = false`、`m_iCurED`／`m_iCurEXP` = 目前 ED／EXP（結算的「遊戲前」值）、`m_wstrChannelIP`；`m_kRoomInfo`：`RT_DUNGEON`、`RoomListID`、名稱 `L"혼자 하는 던전"`、`bPublic = false`、模式、ID、難度、`m_fPlayTime = DUNGEON_DEFAULT_LIMIT_PLAY_TIME`（`GetPlayTimeLimit(ID + 難度) > 0` 時用地城資料的值）、`m_bDefenceDungeonOpen = 世界任務啟動中`、`m_bStartedByAutoParty = false`。`SetDungeonGameInfo`；`GetRoomUserInfo( RT_DUNGEON )`；`SendToCnRoom( ERM_SINGLE_OPEN_DUNGEON_ROOM_REQ )`。

### 1.5 Center：`ERM_SINGLE_OPEN_DUNGEON_ROOM_REQ`（DungeonRoom.cpp L2469）

1. 房間必須 `S_INIT`；防禦地城 → `ERR_ROOM_30`。
2. `SetRoomInfo`；slot 重設；`EnterRoom` 失敗 → `ERR_ROOM_30`。
3. 記錄遊戲前 EXP／ED（`UpdateetOldExpED`）、頻道 IP；`I_TO_WAIT`；`SetAllReady(true)`。
4. **`TimeCountForStartGame( ERM_SINGLE_OPEN_DUNGEON_ROOM_REQ )`**（Room.cpp L255）：倒數 = `RE_TIME_COUNT_LIMIT`（= 3，Room.h L24）、`I_TO_TIME_COUNT`、廣播 `ERM_GAME_START_TIME_COUNT_NOT{ UidType m_iRoomUID, char m_cSecondCount = 3, bool m_bIsDungeonRoom = true }`——**這第一個 NOT 沒有設定 m_iRoomUID（保持建構子的 0）**。
5. 回 `ERM_SINGLE_OPEN_DUNGEON_ROOM_ACK{ OK }`。

順序：TIME_COUNT_NOT(3, RoomUID 0) 先於 ACK；之後約 1 s、2 s 送 count 2、1；約 3 s 時送開始的 NOT。

`CheckTimeCount`（Room.cpp L284，S_TIME_COUNT 的 tick）：每過 1 s（`elapsed() > 1.0`）倒數減 1；還大於 0 → 廣播 TIME_COUNT_NOT（這次有 `m_iRoomUID = GetUID()`，count = 2、1）；到 0 → **不送 count 0 的 NOT**， `I_TO_WAIT` → `KDungeonRoom::TimeCountFinishProcess`（DungeonRoom.cpp L2146）：`StartGame()`（與教學的 GAME_START 相同：房間 → `S_LOAD`）→ 廣播 **`ERM_PARTY_OPEN_DUNGEON_ROOM_NOT{ RoomInfo, vecSlot, vecObserverSlot, mapActivateBuff（自動配對才有）}`**。

### 1.6 GS 收到 Center 的回應（GSUserNewParty.cpp）

| Center → GS | GS 處理 | 送給 client |
|---|---|---|
| `ERM_GAME_START_TIME_COUNT_NOT`（L2479） | `VERIFY_STATE(FIELD_MAP\|ROOM)` | `EGS_GAME_START_TIME_COUNT_NOT{ m_cSecondCount, m_bIsDungeonRoom }` |
| `ERM_SINGLE_OPEN_DUNGEON_ROOM_ACK`（L1110） | `VERIFY_STATE_ACK(FIELD_MAP\|ROOM)`；**不設 RoomUID、不改狀態** | `EGS_QUICK_START_DUNGEON_GAME_ACK{ m_iOK }` |
| `ERM_PARTY_OPEN_DUNGEON_ROOM_NOT`（L1193） | 在 battle field 房 → 不回 ACK 地離開；非 GM 清掉 CNIP；**`SetRoomUID`**、`SetDungeonGameInfo`、不使用復活石、`SetStartedNumMember(JoinSlot)`、清除復活石使用次數；**`I_TO_ROOM`**；`SendLeaveField(01)`；公會成員資訊更新；地城：Henir 獎勵次數、**`m_mapDungeonPlay[id].m_iPlayTimes += 1`（新紀錄 PlayTimes 1／ClearTimes 0）**、`DeleteRequiredItemToEnterDungeonRoom`（失敗 → 預約踢出） | `EGS_PARTY_GAME_START_NOT{ m_RoomInfo, m_sWorldID, m_vecSlot, m_vecObserverSlot, m_wstrCNIP, m_vecInventorySlotInfo }`；之後清空暫存背包、套用自動配對 buff |

之後 client 進入地城遊戲狀態，`EGS_GAME_LOADING_REQ` 起與教學相同（11 §3.3–§3.7）。

**原版的時間窗問題**：ACK 到 NOT 之間（約 `RE_TIME_COUNT_LIMIT` 秒）GS 的 RoomUID 還是 0、狀態仍是 FIELD_MAP，這段時間斷線時 GS 不會通知 Center 離房，房間會在 LOAD 狀態等到載入逾時才關閉。重寫版要在開房時就記住房間 UID（待決定，§9）。

## 2. NPC 死亡的 EXP 與 ED／道具掉落（Center，DungeonRoom.cpp L3951–4790）

完整步驟見 11 §7.2 第 5 點與 session 研究筆記；這裡只寫**一般地城、單人**會走到的計算。教學 NPC 都是 NO_DROP，走 else 分支（空 EXPList）。

### 2.1 係數

| 名稱 | 來源 | 值 |
|---|---|---|
| `cMonsterTypeFactor` = `fDungeonFactor` | `CXSLUnitManager::GetMonsterTypeFactor( bIsAttribNpc, 難度, grade )`（XSLUnitManager.cpp L238） | 屬性怪：NORMAL/HARD → 2（LOW_ELITE）、EXPERT → 3（HIGH_ELITE）；`MG_MIDDLE_BOSS_NPC` → 4；`MG_BOSS_NPC` → 12；其他 → 1 |
| `fPartyFactor` | `GetDungeonPartyBonusRate() + 1`（DungeonRoom.cpp L6334） | 只傳給 NpcDropItem 但被註解掉不用（KDropTable.cpp `//kDropInfoCopy.AddMultiProbRate( fPartyDropBonus )`） |
| `fContribution` | L4238–4262 | `clamp( Σ m_mapDamageByUser / m_iNpcMaxHP, 1, 1.5 ) / GetLiveMember()`；**下限 1 → 單人時至少 1.0**；`GetLiveMember()` 最少回傳 1（RoomUserManager.cpp L455） |
| `fLevelFactor` | `CXSLDungeon::GetMonsterLevelBalanceRate( 玩家等級, NPC 等級 )`（XSLDungeon.cpp L1087） | `d = |npcLv − lv|`；`d ≤ 3` → 1.0；否則 `(10 − d) / 10`，小於 0 → 0（d ≥ 10 → 0） |
| `fNpcExpRate` | `CXSLDungeonManager::GetNPCExpRate( ID+難度, stage, subStage, npcID )` → `SubStageData::GetNpcExpRate`（XSLDungeonSubStage.cpp L82：`NPC_EXP_RATE` 清單中第一個 NPC_ID 相符的值） | 找不到地城、index 越界或清單沒有 → 1.0 |

### 2.2 `KDropTable::NormalNpcDropItem`（KDropTable.cpp L1286）→ `NpcDropItem`（L1117）

1. 查 `m_mapMonsterDrop[( ID+難度, npcID )]`，沒有就查 `( 0, npcID )`；**都沒有 → 回 true、DROP_DATA 全空（EXP 0、無 ED、無道具）**。
2. 表中 `Exp > 0` → `Exp = GetNpcExp( NPC 等級 )`（`NpcExpTable.lua` 的 `AddNpcExpTable`，查不到 → 0），並設 `bDecreaseEndurance = true`。
3. 表中 `ED > 0` → `ED = 10 + ED × NPC 等級`。
4. 活動地城（`IsEventDungeon`）→ fLevelFactor 固定 1.0。
5. `NpcDropItem`：
   - `m_iExp = (int)( Exp × fContribution × fDungeonFactor × fLevelFactor )`。
   - `iGetTotalED = (int)( ED × fContribution × fDungeonFactor × fLevelFactor × fDropRate )`（fDropRate = `m_fItemDropEventProbRate`，活動倍率）。
   - `rand()/RAND_MAX < EDProperty` 時掉 ED：Boss → `m_nGPNum = rand()%11 + 10`（10–20 袋），否則 `rand()%2 + 2`（2–3 袋）；每袋 `m_iED = iGetTotalED / m_nGPNum`；`m_iGPItemID = GetEDItemID( 每袋 ED )`（L1102：> 0 → 127000 銅、> 50 → 127010 銀、> 150 → 127020 金、> 1999 → 127041 金條）；ManyEDDropNpc 活動再乘倍率（TW `SetManyEDDropNpcEvent(false)`，沒有清單 → 不會發生）。**`rand()/RAND_MAX` 不成立時 `m_iED`／`m_nGPNum` 保持 −1，Center 以 `m_iED != -1` 判斷是否產生 ED 袋**。
   - `fContribution ≤ 0` → 不掉道具。否則複製 lottery，`AddMultiProbRate( fContribution × iPartyUserCount )`，依 fDropRate 抽 ⌈fDropRate⌉ 次（每滿 1 抽一次，小數部分再乘機率抽一次）：`DCP_UNARY_ITEM` → 直接加入道具；`DCP_ITEM_GROUP` → 再從 `m_mapDropGroup[群組]` 抽一個。
6. 之後 `NpcSpecialDropItem( npcID, grade, NpcDieState, 道具清單 )`（L1469，§5.1）。

載入規則（KDropTable.cpp L400–845）：`AddToGroup` 用 `AddCaseIntegerCast`；`AddMonsterDropInfo` 的 ED 預設 −1、EDProperty 預設 0，`(DungeonID, MonsterID)` = (0, 0) 也接受，同 key 後登錄的覆蓋；道具樣板或群組不存在**只記 log，仍然加入**；`AddStaticDropInfo` 的 `Enable = false` 或 DungeonID −1 → 略過，同 ID 先登錄的有效；`AddNpcExpTable` 的值 ≤ 0 拒絕、同等級先登錄的有效。TW 資料筆數：MonsterDrop 2128、Group 1594、NpcExp 80、Static 144、NPCTemplet 1850。

資料：`AddMonsterDropInfo{ DungeonID, MonsterID, Exp, ED, EDProperty, DropItemList{ {ItemID, 機率} }, DropGroupList{ {GroupID, 機率} } }`（`DropTable.lua`）、`AddToGroup( GroupID, ItemID, 機率 )`（同在 `DropTable.lua`；`AddCaseIntegerCast`：`(int)(累計 + p) > 100` 拒絕）、`AddNpcExpTable`（`NpcExpTable.lua`），全部在 **`KncWX2Server/ServerResource/TW/`**（Center 的 CnSimLayer.cpp L219–232 載入；HK = TW，06 §2.4）。

### 2.3 EXP 寫入：`KRoomUserManager::AddDungeonRewardEXP`（RoomUserManager.cpp L4027）

在 `NpcDropItem` 之後，`m_iExp = (int)( m_iExp × fNpcExpRate )`，然後：
1. `m_iExp ≤ 0 && fLevelFactor ≤ 0` → EXPList 放入 `{ 0, 0, 0 }`（讓 client 顯示 0），回 true。
2. `m_iExp ≤ 0`（等級差足夠但這隻怪沒有 EXP）→ **不放入 EXPList**。
3. 使用者不在、或已死亡 → 不放入。
4. `iBonusEXP = (int)( EXP × GetPartyBonusRate( 存活人數 ) × GetDungeonPartyDifficultyBonusRate( 難度 ) )`；`GetPartyBonusRate`：1 人 0、2 人 0.5、3 人 1.0、4 人 1.5 → **單人 = 0**。
5. Socket 選項 EXP 加成（`BT_SOCKET_OPT_EXP_RATE`）與公會加成（2 人以上）→ `m_iSocketOptEXP`；有加成但結果為 0 且 fLevelFactor > 0 → 最少 1。（重寫版沒有 socket 選項資料 → 0。）
6. 房間端累計 `AddRewardEXP( EXP + socket )`、`AddRewardPartyEXP( party + socketParty )`（結算畫面用）；EXPList[unitUID] = `{ m_iEXP, m_iPartyEXP, m_iSocketOptEXP }`。

### 2.4 GS：`IMPL_ON_FUNC( ERM_NPC_UNIT_DIE_NOT )`（GSUserRoomCommon.cpp L1568）

1. `VERIFY_STATE(S_ROOM)`；組 `KEGS_NPC_UNIT_DIE_NOT{ m_cAttUnitType, m_EXPList, m_iNPCID, m_nDieNPCUID, m_uiAttUnit }`。
2. 任務（`Handler_ERM_NPC_UNIT_DIE_NOT`）與稱號（`OnNpcUnitDie`）。（重寫版沒有任務／稱號 → 略過。）
3. `m_bNoDrop` → 直接送 client，**結束（後面的耐久度與精力都不做）**。
4. EXPList 沒有自己 → 直接送 client。有 → 隊伍 fever 加成（單人沒有隊伍 → 0）→ **先送 client，再 `m_kEXP.AddExp( SumEXP() )`**（`m_iEXP + m_iPartyEXP + m_iSocketOptEXP`；`AddExp`（GSUserFunction.cpp L7977）：負數拒絕；不可超過 `GetRequireTotalExpbyLevel( LimitsLevel )`）→ **`CheckCharLevelUp()`**（L4202–4680）。`m_ucLevel = ExpTable.CheckLevelUp( 目前等級, EXP )`；有升級時：
   - 附帶處理（重寫版沒有的系統略過）：隊伍資訊、推薦人獎勵、師徒、技能筆記頁數、滿等郵件／全服公告、升級活動獎勵、快速升級外掛檢查、稱號、公會、等級限制任務。
   - **基礎能力值**：`StatTable.GetUnitStat( 職業, 新等級 )` → `m_kStat` 的 BaseHP／AtkPhysic／AtkMagic／DefPhysic／DefMagic（取不到 → log、回 false，**後面的封包與 DB 寫入都不做**）。
   - **技能點**：對每個升上的等級 `GetCalcLevelUpIncreaseSkillPoint( lv )` = `(int)(lv / 10 + 4)` → `AddSPointEveryPage`（每一頁的 SP 都加這個值）。
   - log DB（`DBE_CHARACTER_LEVELUP_NOT`、角色 log），重寫版只寫 log。
   - **封包**：先送 `EGS_UPDATE_UNIT_INFO_NOT{ m_kUnitInfo = GetUnitInfo() }`；在地城或 battle field 房 → `ERM_CHAR_LEVEL_UP_NOT{ m_kBaseStat, m_kRoomUserInfo }` 給 Center（Room.cpp：房間在 WAIT／LOAD／PLAY／RESULT 時 `SetRoomUserInfo`，廣播 `EGS_CHAR_LEVEL_UP_NOT{ m_iUnitUID, m_ucLevel, m_kBaseStat, m_kGameStat }`）；其他情況 → `EGS_CHAR_LEVEL_UP_NOT{ m_iUnitUID, m_ucLevel, m_kBaseStat }` 直接送 client。
   - **`WriteUnitInfoToDB( false )`**：EXP／等級／ED 的變化量立即寫入 DB（`P_GUnit_UPD_UI`）。
5. 耐久度：`m_sSubStageExpNpcNum > 0 && m_bDecreaseEndurance` → `DecreaseEquippedItemEnduranceInDungeon` → `EGS_DECREASE_ENDURANCE_NOT`（§5.4）。
6. 精力：`m_bDecreaseEndurance` → `DecreaseSpirit` → 一律送 `EGS_DECREASE_SPIRIT_NOT`（§3）。
7. 二轉職業的擊殺計數等（略）。

**DB 寫入時機**（GSUserFunction.cpp）：`AddExp` 只改記憶體。`WriteUnitInfoToDB`（L767）送 `DBE_UPDATE_UNIT_INFO_REQ`，內容是 EXP 變化量（`GetChangeExp`）、等級、ED 變化量（`m_iED.GetChangeValue`）、精力等，由 `P_GUnit_UPD_UI` 執行（GSGameDBThread.cpp L3224）。呼叫時機有四種：
- 選角狀態每 20 分鐘一次（`TM_DB_UPDATE`，L321）；
- 升級時（上面）；
- 取消選角或離線時，`bFinal = true`（L4036）；
- 交易、個人商店、商城等會動到 ED 的流程。

**沒有升級時，NPC 給的 EXP 只存在記憶體裡**，要等到上述時機之一才會寫入 DB。

## 3. 精力（근성도）

- 進入檢查：`KUserSpiritManager::CheckingSpirit`（UserSpiritManager.cpp L55）。地城 ID 為 0 → false；教學、活動地城、Henir、PC 房、精力活動 → true；否則 `精力 > 0`。
- 扣除：在 GS 的 `ERM_NPC_UNIT_DIE_NOT` 結尾（GSUserRoomCommon.cpp L1795–1822），條件是 `m_bDecreaseEndurance`（= 這隻 NPC 在掉落表中有 EXP）。呼叫 `DecreaseSpirit( ID+難度, m_cUserCount, m_sSubStageExpNpcNum, 師徒同隊, false )`，回 true 時送 `EGS_DECREASE_SPIRIT_NOT{ m_iSpirit, m_iHonorPoint }`。
- `KUserSpiritManager::DecreaseSpirit`（L148）：
  - 以下情況不扣：教學、活動地城、Henir、`sStageNpcCount ≤ 0`、精力活動、PC 房。
  - 扣除量 `CalculateDecreaseSpirit`（L102）：`(42 − (2 × 人數 + 師徒 ? 46 : 0)) / sStageNpcCount`；結果在 (0, 1) 之間時取 1，在 (−1, 0) 之間時取 −1，最後截斷成 int。單人時是 `40 / 子 stage 的 EXP NPC 數`。
  - 不會扣到負數；扣到 0 時設定 `IsSpiritUpdated`；超過 `SpiritTable` 上限時截到上限。DecreaseSpirit 一律回 true（不扣的情況也是），所以 GS 每次都送 `EGS_DECREASE_SPIRIT_NOT`。
- `m_sSubStageExpNpcNum` = `GetSubStageExpNpcNum( 子 stage )`（DungeonRoom.cpp L2020）：STAGE_LOAD 時（L3120–3146）對每個子 stage 的 NPC 清單（含 NO_DROP，不含 checker）計算 `IsExpDropNpc( ID+難度, npcID )`（掉落表 `(ID+難度, npc)` 否則 `(0, npc)` 的 `Exp > 0`）的數量；沒有記錄 → 0。

## 4. END_GAME 與結果

### 4.1 流程

1. Client（房主）送 `EGS_END_GAME_REQ{ m_iWinTeam }`（最後一個子 stage 的 `CT_GAME` 清除條件成立，或全員死亡後的倒數結束）。
   - GS（GSUserRoomCommon.cpp L1197）：`_VERIFY_STATE_REPEAT_FILTER(S_ROOM)` 後轉給 Center 的 `ERM_END_GAME_REQ`。
   - Center（DungeonRoom.cpp L5224）：房間必須是 `S_PLAY`，`VERIFY_HOST`。ACK OK 經 GS 轉成 `EGS_END_GAME_ACK`。若 `m_iWinTeam == TN_RED`，`m_bIsWin = true`（Henir 另外會讓已死的人復活）。接著 `EndPlay()`。
   - 所有玩家都死亡時，`CheckIfPlayEnd()` 為 true，也會走 `EndPlay()`（輸）。
2. `KDungeonRoom::EndPlay` → `KRoom::EndPlay`（Room.cpp L588）：
   - 送 `ERM_END_GAME_NOT{ m_cRoomState, m_iWinTeam = m_bIsWin ? TN_RED : TN_MONSTER, m_vecSlot }`，只送給還在遊戲中的人（UL_PLAY）。GS 轉成 `EGS_END_GAME_NOT`。
   - 房間 → `S_RESULT`；計算總遊玩時間。
3. Client 送 `EGS_MY_USER_UNIT_INFO_TO_SERVER_REQ{ m_kMyPlayResult }`。
   - GS（L1457）：`_VERIFY_STATE_REPEAT_FILTER(S_ROOM)`，附上 `GetRoomUserInfo` 後轉給 Center 的 `ERM_MY_USER_UNIT_INFO_TO_SERVER_REQ`。
   - Center（DungeonRoom.cpp ~L5175）：房間必須是 `S_RESULT`。執行 `SetRoomUserInfo`（失敗 → ACK ERR_ROOM_17）並廣播 `ERM_CHANGE_ROOM_USER_INFO_NOT`；執行 `SetDungeonUnitInfo`（失敗 → ACK ERR_ROOM_01）。最後一定再送一次 ACK OK。**原版在失敗時會送出 2 次 ACK**，依 U1/A12 修正。之後執行 `CheckDungeonUnitInfoSuccess()`。
4. `CheckDungeonUnitInfoSuccess`（L1149）：等所有人都送了 unit info 後執行 `KResultProcess::Result_DUNGEON`（ResultProcess.cpp L724，§4.2），接著：
   - 廣播 `ERM_END_GAME_DUNGEON_RESULT_DATA_NOT`。GS（GSUserDungeon.cpp L294）處理任務／稱號後轉成 `EGS_END_GAME_DUNGEON_RESULT_DATA_NOT`；已經通關過的教學地城，ED／EXP 歸零。
   - 每個人各收一份 `ERM_UPDATE_DUNGEON_UNIT_INFO_NOT`（§4.3）。
5. Client 送 `EGS_RESULT_SUCCESS_REQ`，GS 轉給 Center 的 `ERM_RESULT_SUCCESS_REQ`（§7.3）。
   - GS 收到 ACK 時（L2739），若是地城且精力不足，`m_iOK` 改成 `NOT_LEAVE_ROOM_REASON_14`，然後送 `EGS_RESULT_SUCCESS_ACK`。
   - 所有人都完成後 → `KRoom::CheckResultSuccess` → `EndGame()`（房間 → `S_WAIT`），廣播 `ERM_RESULT_ALL_UNIT_SUCCESS_NOT{ m_RoomInfo, m_vecSlot, m_kReturnToFieldInfo }`。
   - GS（L2771）：回歸點是 battle field 時保留回歸資訊；否則送 `ERM_NEXT_RETURN_TO_FIELD_NOT` 給 Center。之後送 `EGS_RESULT_ALL_UNIT_SUCCESS_NOT`。
   - 回村莊的後續流程見 §7.3。

### 4.2 `Result_DUNGEON`（單人時用到的部分）

- **MVP**：只有 3 人以上才選。
- **平均等級、擊殺數、隊伍總傷害**：從所有成員計算。
- **死亡者**：各項 rank 都是 F，`m_bDungeonClear = false`。EXP 只有基本 + 隊伍 + PC 房／活動／頻道／premium（不包含通關與 rank 加成），**沒有 ED 加成**。
- **Rank**：呼叫 `ResultData_new.lua` 的 5 個函式（TW 版，CnSimLayer.cpp L276）：
  - `DUNGEON_COMBO_RESULT`、`DUNGEON_TECHNICAL_RESULT`、`DUNGEON_DAMAGE_RESULT`、`DUNGEON_TIME_RESULT`：每個都透過 `pUnitInfo:SetResultData( 加成比例, rank )` 設定結果。
  - `DUNGEON_TOTAL_RANK_RESULT`：結果夾在 [F, SS] 之間。
  - 這些函式內容都是純計算，用到的輸入有：怪物擊殺數（依類型係數）、`WEIGHT_BY_DUNGEONID`、玩家的 combo／technical 分數、受到的傷害、HP 回復量、BaseHP、使用的技能種類數、遊玩秒數。
- **Rank 加成**：`fRankBonusRate = min( 四項加成總和, 0.15 )`。
- **EXP**（存活者）：
  - `m_nEXP = 累計的 NPC EXP`；`m_nPartyBonusEXP = 累計的隊伍 EXP`；
  - `m_nClearBonusEXP = (int)( (EXP + 隊伍) × 0.3 )`，**不論輸贏都有**（原版沒有檢查 bIsWin）；
  - `m_nRankBonusEXP = (int)( (EXP + 隊伍) × fRankBonusRate )`；
  - 還有 MVP、PC 房、活動、頻道、premium 加成；滿等時 `ResetEXP`。
- **ED**：`m_nED = 累計撿到的 ED`，再加上 PC 房與活動加成。
- **DB 用的值**：`kUpdateUnitInfo.m_iEXP = SumEXP − (EXP + 隊伍)`（只算加成部分，因為 NPC EXP 已經即時加過了）；`m_iED = m_nED − 累計 ED`（只算加成部分）。
- 獲得的道具：`GetItemList` → `m_mapGetItem`（只用來顯示；道具早已在拾取時放入背包）。
- 通關時：`CheckDungeonClearPaymentItem`（`PaymentItemTable.lua`）→ `m_mapResultItem`。TW 版實際有效的只有 3 筆「持有任務 10146／10156／10165 才給」與 1 筆防禦地城的，v1 沒有任務也沒有防禦地城 → **永遠是空的**，所以 §4.3 第 5 步不會發生、`vecInv` 為空。
- 其他細節（ResultProcess.cpp L724）：每人 Damaged = DamageCount、`Kill = max(1, 擊殺數)`；`MaxScore = TotalScore`；rank 輸入 `TotalGivenDamage`、`TotalAttackedDamage`、`TotalRecoveryHP`、`UsingKindOfSkill`、`BaseHP = m_kGameStat.m_iBaseHP`；`WEIGHT_BY_DUNGEONID` 依 §7.1 的清單（不在清單內為 1）；rankBonus = min(Σ, 0.15)；滿等（`level ≥ LimitsLevel`）的 `ResetEXP` 清掉 EXP、Clear、Rank、Party、MVP、GB、Premium、Event、Channel 各項。

### 4.3 GS：`ERM_UPDATE_DUNGEON_UNIT_INFO_NOT`（GSUserDungeon.cpp L466）

1. 已經通關過的教學地城：ED／EXP 歸零。
2. `m_iED += m_iED`（加成部分）；`AddExp( m_iEXP )`；`CheckCharLevelUp()`；buff 處理。
3. `m_mapDungeonPlay[ID+難度].m_iClearTimes += 通關`。
4. 通關時更新 `m_mapDungeonClear`：
   - 一般地城：若有先行地城（`GetRequireDungeonID`）且還沒通關，不登錄。
   - 否則依難度往下登錄：EXPERT 通關會一併登錄 HARD 和 NORMAL（switch 刻意 fall-through），已登錄的不覆蓋。
   - 已登錄的地城：MaxScore／MaxTotalRank 只會往上更新。
5. 有 `m_mapResultItem`：處理消耗、`PrepareInsert`、`DBE_INSERT_ITEM_REQ`（放不下的進暫存背包），完成後才送下面的 NOT（由 DB ACK 送出）。
6. 不在房間外時，送 `ERM_SET_UNIT_INFO_NOT` 給 Center。最後送 `EGS_UPDATE_UNIT_INFO_NOT{ m_kUnitInfo, m_bGameEnd = true, m_mapItemObtained = m_mapGetItem }`。

## 5. 掉落細節、拾取與背包

### 5.1 特殊、固定與活動掉落

- `NpcSpecialDropItem`（KDropTable.cpp L1469），只在 `NDS_BONUS_DROP` 時：MANA_EATER（NPC 425／671／820／5059）→ 70055；BLOOD_EATER（474／821／5058）→ 70056；`MG_MIDDLE_BOSS_NPC` 且 `rand()%100 < 50` → 70057；`MG_BOSS_NPC` → 70058；grade 3（`MG_DEF_DROP_HP_BALL`）→ 70057。
- `StaticDropItem( ID+難度, fContribution )`（L1564）：`StaticDropTable.lua` 的 `AddStaticDropInfo{ DungeonID, Enable = true, DropItemList }`（同 ID 先登錄的有效；Enable 未設定 → true），複製 lottery 乘以 fContribution，抽**一次**。
- `EventDropItem`：= `StaticDrop( 0 )`，只在 NPC `m_bActive` 且地城不是 30040／教學／TC（39000 ≤ id < 41311）時。
- `IsItemDropDungeon( item, dungeon )`：91620／91630 不在 30040、教學、TC 掉落；其他都可以。Center 對 NPC／固定／活動掉落的每個道具都檢查。
- 不做：屬性怪、任務道具（GIT_QUEST_ITEM）、Henir、回歸者 buff（127260）、時間掉落（DB 決定）、`EnchantItemDropEvent`（有期間的活動）。

### 5.2 Center 的 NPC_DIE（DungeonRoom.cpp L3951，單人一般地城）

1. 防禦小水晶略。`IsMonsterAlive` 否 → ACK ERR_ROOM_21；`SetMonsterDie`；ACK `{ OK, m_iNPCID }`；NPC 樣板（client `NPCTemplet.lua`，只看 `IS_NPC`）找不到 → return（不送 NOT）。
2. checker NPC（單人）→ `HCT_DUNGEON_CANT_KILL_NPC_FIND`（GS 端只記錄）；`SubStageNpcDieCheck`（TW 未設定 → false）。
3. `bDropDieState` = `NDS_KILL_BY_USER／KILL_SELF／BONUS_DROP`。`IS_NPC && bDropDieState && 非 KILL_SELF && AttUnit != -1` → `AddKillNPC( AttUnit )`（失敗時的 hack 計數略）。
4. **`!m_bNoDrop && bDropDieState`**：
   - `IS_NPC && m_bActive` → `IncreaseMonsterDieCount( MTF )`（結算的 W 用）。
   - `KERM_NPC_UNIT_DIE_NOT{ DungeonID, 難度, DieNPCUID, NPCID, AttUnitType, AttUnit, m_cUserCount = 人數, m_bNoDrop, m_sSubStageExpNpcNum, m_bDecreaseEndurance, DungeonMode, EXPList, QuestComplete }`。
   - 對 `GetLiveMemberList()`（所有在遊戲中的人，含死亡者）每人：LevelFactor → `NormalNpcDropItem` → `NpcSpecialDropItem` → EXP × NpcExpRate → `AddDungeonRewardEXP` → 送 NOT（每人一份，EXPList 累積）。NoDrop 已排除，再看 Static／Event 掉落 → `KEGS_DROP_ITEM_NOT{ m_CreatePos = DiePos, m_DropItemDataList }`：ED 袋 ×GPNum（`m_iED != -1`）、NPC 道具、固定、活動，**清單非空才送**，只送給這個人。
5. 否則（NoDrop 或非掉落狀態）：廣播 EXPList 空的 NOT。
- `CreateItemProcess( id, bGP, ED )`（L1049）：`m_DropItemUID = m_nDropItemUID++`（StartGame 重設為 1）；`m_bLeft = rand()%2 == 1`；`m_fSpeed = rand()%800 + 1`；ED 袋記錄每袋 ED；道具（非 ED）→ `EnchantItemDropEventProcess`（`SetEnchantItemDropEvent` 設定的**有期間的活動**；TW 版沒有進行中的活動 → 強化值 0、`m_bNotify` false）——**Center 端不抽 EnchantTable**，`DROP_ITEM_NOT`／`GET_ITEM_NOT` 的 `m_cEnchantLevel` 都是 0；記錄在 `m_mapDropItem`（StartGame／EndGame 清空）。

### 5.3 隨機強化（`EnchantTable.lua` 的 `AddDropRandomEnchantInfo`）

機率：0 → 60.505、1 → 15、2 → 8、3 → 6、4 → 4.3、5 → 1.2、6 → 3.1、7 → 1.87、8 → 0.02、9 → 0.00499（`KLottery::AddCase`）。只對**非時裝**的武器／防具，且 EqipPosition 為 WEAPON_HAND(2)／BODY(8)／LEG(9)／HAND(10)／FOOT(11)；CASE_BLANK → 0。**只在 GS 放入背包時抽**：`ERM_GET_ITEM_INSERT_TO_INVENTORY_NOT`（GSUserRoomCommon.cpp L2134）存入 AfterWorkStorage；`CheckRandomEnchant( id, RET_DROP ) && PopFirstTimeEnchantEvent()`（全服限時強化活動，v1 沒有）才走 global server，否則本地排入 `EGB_TIME_ENCHANT_EVENT_DROP_NOT`（L3573）：`RandomEnchant` 覆蓋強化值 → `ItemSealProcess` → `PrepareInsert`。強化上限 `CXSLEnchantItemManager::MAX_ENCHANT_LEVEL = 20`。

### 5.4 耐久度（GS `ERM_NPC_UNIT_DIE_NOT` 結尾）

`m_sSubStageExpNpcNum > 0 && m_bDecreaseEndurance` → `DecreaseEquippedItemEnduranceInDungeon`：ST_E_EQUIP 中 PeriodType = PT_ENDURANCE 且耐久 > 0 的道具，樣板存在、`Max ≥ 0`、`Min ≥ 0`、`Max ≥ Min`（否則略過這件），`dmg = rand() % (Max − Min + 1) + Min`（樣板的 EnduranceDamageMin／Max），`/ expNpcNum`（> 0 時），`/ 人數`（> 0 時），至少 1；`KInventoryItem::DecreaseEndurance` 扣到 0 為止 → 清單 `{ ItemUID, 目前耐久 }` → `EGS_DECREASE_ENDURANCE_NOT{ 清單 }`；耐久變化經 `WriteUnitInfoToDB` 寫入 DB；有道具降到 0 → `ERM_ZERO_ENDURANCE_ITEM_IN_ROOM_NOT` → Center 廣播 `EGS_ZERO_ENDURANCE_ITEM_IN_ROOM_NOT{ UnitUID, 欄位, GameStat }`。

### 5.5 拾取：`EGS_GET_ITEM_REQ{ m_iDropItemUID, m_iItemID, … }`

- GS：`VERIFY_STATE(S_ROOM)`（**沒有** repeat filter）→ Center `ERM_GET_ITEM_REQ`（PLAY／RESULT）。
- Center：`m_mapDropItem` 找不到 → ITEM_00；ID 不符 → ITEM_05；已被撿 → ITEM_01。
  - ED 袋：`AddDungeonRewardED`（ED ≤ 0、不在遊戲中、**已死亡** → 失敗 → ITEM_04；單人加成 0；`m_mapGetED[cid] = { ED, bonus }`，房間端累計）。
  - 道具：樣板 NULL → ITEM_04（標記已撿）；OUTLAY → 不建立道具。
  - 標記已撿；ACK OK；要建立道具 → 給撿的人 `ERM_GET_ITEM_INSERT_TO_INVENTORY_NOT` 並廣播 `EGS_GET_ITEM_NOT{ DropItemUID, ItemID, Enchant, GetUnitUID, TotalED, mapGetED }`；否則只廣播 NOT。
- GS 收到 `ERM_GET_ITEM_NOT`：轉送 client；`mapGetED` 有自己 → `m_iED += SumED`（只在記憶體）。
- GS 收到 INSERT_TO_INVENTORY：`KItemInfo{ ItemID, Usage = PeriodType, Quantity 1, Endurance = PT_ENDURANCE ? 樣板 Endurance : 0, Enchant }` + 隨機強化 + `ItemSealProcess`（Period 0、MaxSealCount > 0、ELITE／UNIQUE、W／D／ACC → SealData 100）→ `PrepareInsert`：放不下 → 暫存背包（`EGS_GET_ITEM_TEMP_INVENTORY_NOT`）；否則 DB 寫入 → `InsertItem` → `ERM_GET_ITEM_COMPLETE_NOT`（Center `AddItem`，結算的獲得道具）→ `EGS_GET_ITEM_REALTIME_NOT{ 更新的欄位 }`。
- 背包分類：PC 房道具 → 12；時裝 → AVARTA；W／D → EQUIP；ACC；MAT；SPECIAL；QUEST；QICK → QUICK_SLOT；MEMO／PET／RIDING → SPECIAL。`PrepareInsert`：PT_QUANTITY 先疊到既有的同 ID 道具（上限 Quantity），再找空欄。
- `PrepareInsert` 細節（Inventory.cpp）：依道具 ID 由小到大、數量 > 0、分類 1–7 才處理；先疊到同 ID 的 PT_QUANTITY 欄位（上限 Quantity），再放空欄：數量 = `min(剩餘, PT_QUANTITY ? Quantity : 1)`、耐久 = `min(給定, PT_ENDURANCE ? 樣板 Endurance : 0)`、強化 = `min(給定, MAX)`；沒有空欄 → 停止。`InsertItem` 檢查 Usage = PeriodType、PT_QUANTITY 0 < q ≤ Quantity、PT_ENDURANCE 0 ≤ e ≤ Endurance、W／D 的 |強化| ≤ MAX，放第一個空欄。全部放不下 → `EGS_GET_ITEM_TEMP_INVENTORY_NOT`(221)；有新道具 → DB → `InsertItem` → `ERM_GET_ITEM_COMPLETE_NOT` → `EGS_GET_ITEM_REALTIME_NOT{ 更新 + 新增的欄位 }`；只有疊加 → COMPLETE + REALTIME{ 更新的欄位 }。Center 的 `ERM_GET_ITEM_COMPLETE_NOT`（PLAY／RESULT）對每個 ID 執行 `AddItem( cid, id )`（**數量固定 1**，樣板不存在則不記）。
- 暫存背包：序號從 0；`EGS_GET_TEMP_ITEM_REQ`（FIELD／ROOM）：交易鎖 → INVENTORY_LOCK_00、找不到 → ITEM_11、沒有空間 → ITEM_12。

### 5.6 道具樣板資料（重寫版）

HK 版 server 的 `Item.lua` 不在 repo 中；client 的 `item.kim`（`data036.kom`，`tools/kim.py` 解碼，05）有相同的樣板欄位。`tools/slim_items.py` 只保留 server 讀的欄位寫成 `data/gamedata/Items.json`：`{ source: "client/item.kim", sha256, fields, rows }`，`fields` = `ItemID ItemType ItemGrade PeriodType EqipPosition Fashion IsPcBang Quantity Endurance EnduranceDamageMin EnduranceDamageMax MaxSealCount CanEnchant UseLevel UnitType UnitClass Name`，依 ItemID 排序、boolean 存成 0／1，共 57,106 筆；index.json 的 `Items.calls` 是筆數，server 載入時核對。

### 5.7 暫存背包（`KTempInventory`，TempInventory.cpp）

- `AddTempInventoryItem`（GSUserFunction.cpp L10748）：樣板不存在 → 失敗（不送封包）。`PT_QUANTITY`：疊到第一個同 ID、數量 < 樣板 Quantity 的項目（+1），沒有就新增一筆（數量 1、SealData 0）；其他：新增一筆（數量 1、給定的 SealData）；強化值照存。序號 `GetNextTempItemUID` 從 0 開始遞增。成功 → `EGS_GET_ITEM_TEMP_INVENTORY_NOT{ m_kTempInvenItem }`。
- `EGS_GET_TEMP_ITEM_REQ`（GSUserRoomCommon.cpp L2256）：repeat filter（FIELD_MAP／ROOM）；交易鎖 → `ERR_INVENTORY_LOCK_00`；`PrepareGetTempItem` 找不到 → `ERR_ITEM_11`（取出的 `KItemInfo`：Usage = PeriodType、數量 = 暫存數量、耐久 = PT_ENDURANCE ? 樣板 : 0、SealData 只有非 PT_QUANTITY 才帶、強化值）；`PrepareInsert` 一個都放不下 → `ERR_ITEM_12`；`DeleteTempItem` 失敗 → `ERR_ITEM_11`。有新道具 → DB 寫入 → `InsertItem`，ACK `{ iOK, ItemID, TempItemUID, 更新 + 新增的欄位 }`（在房間中另送 `ERM_GET_ITEM_COMPLETE_NOT`）；只有疊加 → COMPLETE + ACK。
- 清空（`ClearTempInventory`：有東西才清，並送 `EGS_CLEAR_TEMP_INVENTORY_NOT`）：開始地城（`ERM_PARTY_OPEN_DUNGEON_ROOM_NOT`）時，以及每次 `DUNGEON_STAGE_START_NOT` 之後（一般地城的 `CheckTempInventoryClear`，DungeonRoom.cpp L1998，Center 廣播 `ERM_CLEAR_TEMP_INVENTORY_NOT`，GS 只在 S_ROOM 處理）。

## 6. 玩家死亡與遊玩資訊

- Center 的 `ERM_USER_UNIT_DIE_ACK{ OK, ReBirthTime, VP, EXP, DieReason }` → GS 轉成 `EGS_USER_UNIT_DIE_ACK{ ReBirthTime, OK, VP, EXP }`（buff／稱號略）；`ERM_USER_UNIT_DIE_NOT{ GameType, KillerNPCUID, KilledUserUnitUID … }` → `EGS_USER_UNIT_DIE_NOT{ KillerNPCUID, KillerUserUnitUID = −1, MaxDamageKillerUserUnitUID = −1, KilledUserUnitUID }`（廣播，含自己）。

- `EGS_USER_UNIT_DIE_REQ`：Center 必須 PLAY；`SetDie` 失敗 → ERR_SLOT_07；ACK；廣播 NOT{ 擊殺者 …}；`ReserveEndPlay`（15 秒）；若有人在等 GO_NEXT → `SendDSSGoNextAllNot`。
- PLAY 的 tick：`CheckEndPlay`（全員結束且過了 15 秒）→ `EndPlay`（輸）；`IsAllPlayerDie` → 結束遊玩。
- `EGS_USER_UNIT_DIE_COMPLETE_REQ`（PLAY／RESULT）：ACK + NOT{ UnitUID }。
- `EGS_DUNGEON_PLAY_INFO_TO_SERVER_NOT`（PLAY）：記錄 damage、combo、tech、被擊數、HP 回復量、技能種類數（結算的輸入）。

## 7. 結算與回村

### 7.1 `Result_DUNGEON` 的 Lua（`ResultData_new.lua`，TW）

`W = N + 2·LE + 3·HE + 4·MB + 12·B`（各 MTF 的擊殺數 × 係數）；`fConst = WEIGHT_BY_DUNGEONID( ID+難度 )`：Henir 時空（DI_*_HENIR_SPACE；TW 資料只有 38100）→ 9.0；秘密地城一般 33030／33040／33050 → 1.5；秘密地城地獄 33031／33041／33051 → 3.0；其他 → 1.0。DAMAGE 不用 fConst。

| 項目 | 指標 | SS／S／A／B／C 門檻 | 加成 SS／S／A |
|---|---|---|---|
| TIME | `t = 秒 / (fConst · W)` | ≤ 3.5／4.2／5／6／10，其他 F | .03／.02／.01 |
| DAMAGE | `(被擊傷害 − 回復 × 0.5) / BaseHP × 100` | ≤ 20／50／90／150／900 | .03／.02／.01 |
| COMBO | `combo / (W · fConst) × √n` | > 65／≥ 45／30／15／2 | .05／.03／.01 |
| TECH | `tech × sb / (W · fConst) × √n`（sb 依技能種類：> 7 → 1.21、7 → 1.18、6 → 1.15、5 → 1.12、4 → 1.07、3 → 1.04、2 → 1.02、其他 1） | > 750／≥ 500／350／250／50 | .05／.03／.01 |
| TOTAL | 四項分數合計 | ≥ 29 SS、27 S、20 A、14 B、10 C、4 D，其他 F | — |

W = 0 時 Lua 會除以 0（inf → F 或 SS、NaN → F），重寫版照 IEEE 754 的結果計算。

### 7.2 結果資料

每人：score、combo、tech、`Damaged = DamageCount`、`Kill = max(1, 擊殺數)`、遊戲前 EXP／ED、`clear = 勝利`、`DungeonID = ID+難度`、`DropItemUID = 下一個 UID`。死亡者 rank 全 F、不算通關、EXP 只有基本，`iEXP = Sum − (exp + party)`，ED 0。存活者依 §4.2。

GS 收到 `ERM_END_GAME_DUNGEON_RESULT_DATA_NOT`：輸了 → crystal 0；已通關的教學 → ED 0 + ResetEXP。之後 §4.3。

### 7.3 RESULT_SUCCESS 與回村

- `EGS_STATE_CHANGE_RESULT_REQ`（RESULT、房主）：ACK；NOT 給 UL_RESULT。
- `EGS_RESULT_SUCCESS_REQ`：GS 只在 S_ROOM（沒有 repeat filter）；Center 必須 RESULT，失敗 → ROOM_17；ACK `{ OK, DungeonID }`；GS 端精力不足 → `NOT_LEAVE_ROOM_REASON_14`。
- 全員完成 → `EndGame`（→ WAIT）→ 房間狀態 8（RETURN_TO_FIELD）並開始計時；遊戲與觀戰者依 UID 排序；第一個人收到 `ERM_RESULT_ALL_UNIT_SUCCESS_NOT{ RoomInfo, 欄位, { 送出的 unit, RoomUID, 剩下的 } }`。
- GS → `ERM_NEXT_RETURN_TO_FIELD_NOT` + `EGS_RESULT_ALL_UNIT_SUCCESS_NOT`。Center 收到 NEXT（INIT → return；狀態 8）：移除已送的 unit；清單空 → WAIT，否則送給下一個。
- 狀態 8 的 tick：3 秒 → 讓已送的 unit 離房，換下一個或回 WAIT。Client 之後送 `EGS_STATE_CHANGE_FIELD_REQ` 回村莊（既有流程）。

### 7.4 地城中途離開（KDungeonRoom::OnLeaveRoom，DungeonRoom.cpp L5867）

非教學地城、房間在 LOAD／PLAY 時：
- 送 `ERM_UPDATE_DUNGEON_UNIT_INFO_NOT{ bOutRoom = true, DungeonID, PlayTime, EXP 0, … }` 給離開的人；已死亡的人帶 `m_mapGetItem`。
- 存活者 `m_iED = −(等級 × 100)`（GS 直接 `m_iED += m_iED`，**沒有下限**，見 M2-7）。
- 離開原因 ≠ `NOT_LEAVE_ROOM_REASON_23`（斷線）→ 裝備中的耐久道具各扣 2000（`DecreaseEquippedItemEndurance`），有變化 → `EGS_DECREASE_ENDURANCE_NOT`；**不送** ZERO_ENDURANCE。
- ACK 的 `m_iReason`：22／27（以及 34）照抄，其他為 OK。

### 7.5 入場道具

`CheckRequiredItemToEnterDungeonRoom`：DungeonData 的 `requireItemID > 0` 才檢查，數量 ≤ 0 視為 1。TW 有設定的地城（共 28 筆，數量都是 1）：30230–30232（109991）、30290–30292（109992）、32900–32902（109994）、32800（130258）、32910–32940（130598）、39500–39550（131856），以及秘密地城 33030（109991）、33031（132048）、33040（109992）、33041（132049）、33050（109994）、33051（132050）、33190（78330）、33191（78331）。檢查時 `mode` 必須是 DM_INVALID／HENIR_PRACTICE／HENIR_CHALLENGE／SECRET_NORMAL／SECRET_HELL 之一，失敗 → `EGS_ERROR_POPUP_NOT{ ERR_DUNGEON_REQUIRE_ITEM_00, 道具 ID, 數量 }` + ACK 錯誤。開始時 `DeleteRequiredItemToEnterDungeonRoom` 扣除（數量 ≤ 0 只檢查是否持有）。`IsEnableDungeon`：`m_bSwitchingWithEventInfo` 的地城需要進行中的活動（v1 沒有 → `ERR_PARTY_22`），其他一律可進。

## 9. 決定與重寫版的做法

使用者已決定 U12（完整範圍）、U13（可注入的 RNG）、U14（倒數期間記住房間）。其他依 U1 的原則與「沒有的系統就略過」：

| # | 項目 | 做法 |
|---|---|---|
| M2-1 | 輸了也拿 ClearBonus（原版沒有檢查勝負） | **保留原版**（這是遊戲平衡，不是協定缺陷） |
| M2-2 | 升級時的能力值 | 原版用 StatTable 的值**覆蓋** `m_kStat`；重寫版選角時是「DB 加成 + 表值」，升級時同樣用「DB 加成 + 新等級表值」（DB 加成在 v1 永遠是 0，結果相同） |
| M2-3 | `MY_USER_UNIT_INFO` 失敗時送 2 次 ACK | 依 U1 修正：只送 1 次錯誤 ACK |
| M2-4 | 結算 Lua 的除以 0 | 照 IEEE 754 的結果（與原版 Lua 相同） |
| M2-5 | 不做的系統 | 公告／時間強化廣播、PvP 道具檢查、寵物、世界任務、公會、付費道具（`PaymentItemTable`）、hack 計數與踢出（checker 只回報）、防禦地城、屬性怪、任務掉落、統計、回歸者道具、自動配對、Henir、fever、重玩、CHECK_POWER、`mapHaveExpInDungeon`／`mapSuitableLevelInfo` |
| M2-6 | 先行地城（`GetRequireDungeonID`） | 用 DungeonData 的 `requireDungeonID`：有設定且未通關 → 不登錄通關 |
| M2-7 | 中途離開的 ED 懲罰（等級 × 100）可以讓 ED 變成負數 | **修正**：扣到 0 為止（ED 是無號概念，負數會讓之後的交易／商店判斷出錯） |
| M2-8 | 結算付費道具（`PaymentItemTable`） | TW 有效的項目都需要任務或防禦地城，v1 結果永遠為空 → 不實作 |
| M2-9 | `fContribution` 的 NaN（`m_iNpcMaxHP` = 0 且沒有傷害：0/0） | 原版 clamp 的比較對 NaN 都不成立，NaN 會一路傳到 EXP（`(int)NaN` 未定義）；重寫版把 NaN 當成 1 |
| M2-10 | `m_bSpecChar1`／`m_bSpecChar2`（結果 NOT） | SpecChar1 = true；SpecChar2 = 有成員的 unitClass == 31（照原版） |
| M2-11 | 中途離開的 UPDATE NOT 一律 `EXP 0` | 照原版：中途離開不給結算加成，已即時加過的 NPC EXP 保留 |
| M2-12 | 快速開始的所在位置 | v1 沒有 battle field，只能從村莊（RoomUID 0）快速開始；在房間內或倒數中 → `ERR_BATTLEFIELD_08` |
| M2-13 | 斷線／取消選角時的存檔 | `DeselectUnit` 先離開房間（含倒數中的房間，U14）再呼叫 `WriteUnitInfoToDB`，只寫有變動的值（EXP／ED／等級／氣力與 dirty 道具） |
