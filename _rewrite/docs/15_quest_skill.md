# 15 · 任務與技能（milestone 3）

> 狀態：**已實作**（2026-12-05）。範圍依使用者決定：U15 = 任務核心 + 轉職、U16 = 技能學習 + 技能欄 + 技能頁、U17 = 任務進度每次變動立即寫 DB。
>
> 行號基準：`/tmp/hksrc/KncWX2Server`（HK 版 unifdef 後的原始碼，見 00「原始碼行號的基準」）。client 腳本 `FieldQuest.lua`、`FieldSubQuest.lua`、`NewSkillTempletVer2.lua` 取自 data036.kom，用 `tools/extract_gamedata.ts` 轉成 `_rewrite/data/gamedata/*.json`。

## 1. 資料

### 1.1 任務樣板（`src/data/quest.ts`）

`AddQuestTemplet_LUA` 1468 筆、`AddSubQuestTemplet_LUA` 3259 筆（FieldQuest.json／FieldSubQuest.json）。載入規則照 `CXSLQuestManager`：

- ID 清單（地城、擊殺 NPC、村莊、`m_iEnable*`）只留 > 0 的值；`m_vecAcceptRewardItem` 只留 ID、數量都 ≠ 0 的項目。
- `m_vecSubQuest_Group`：第 i 個陣列 = 群組 i（1 起算）。**不在任何群組裡的子任務永遠不會前進**（原版規則，照做）。
- 沒有子任務的任務不登錄（決策 M3-2）；重複 ID 保留第一筆。
- EPIC 清單依 ID 排序；「有前置任務的 EPIC」另成一份清單（`GetExistBeforeEpicQuestTempletList`）。

### 1.2 技能樹（`src/data/gamedata.ts`）

`NewSkillTempletVer2.json`：544 個技能樣板 + 1393 筆技能樹呼叫。節點 = `{ skillId, master, tier, column, preceding, following[] }`，依 unitClass 分組。只收 `master > 0` 且有技能樣板的節點（M3-3）。預設技能列（`GetUnitClassDefaultSkill`）6 格：[0, 1] 基本、[2, 3] 一轉、[4, 5] 二轉。

## 2. 任務（`src/game/quest.ts` = KUserQuestManager）

### 2.1 GS 介面

`UserQuestManager` 不直接碰 GS；`QuestHost`（`gameserver.ts` 的 `questHost()`）提供角色值、背包、送封包、DB，以及完成時的獎勵／轉職處理（§2.4）。每次進度變動 → `gup_update_quest`（U17，M3-1）+ `EGS_UPDATE_QUEST_NOT` + 通知房間更新任務道具數量（§2.5）。

### 2.2 讀取與選角

選角時 `gup_get_quest_list` → 任務實例（樣板不存在的任務、子任務略過；`m_bIsSuccess` 依樣板與 clear data 重算），`gup_get_quest_complete_list` → 完成清單，放進 `EGS_SELECT_UNIT_2_NOT` 的 `m_vecQuest`／`m_vecCompletQuest`。之後 `CheckEpicQuest_NewQuestByBeforeQuest( bSendAck = false )`。建角時 `gup_create_unit` 已插入教學任務 13（子任務已完成）。

### 2.3 接受、放棄與進度

`EGS_NEW_QUEST_REQ`（GSUserGameCommon.cpp L1069 → UserQuestManager.cpp L346），S_FIELD_MAP | S_ROOM。檢查順序：

1. 樣板不存在 → `ERR_QUEST_03`；PC 房任務 → `ERR_QUEST_16`；時間活動任務 → `ERR_QUEST_21`（v1 都沒有）。
2. 一般任務（非 EPIC／EVENT）已有 30 個 → `ERR_QUEST_28`；進行中 → `ERR_QUEST_01`；已有轉職任務時再接轉職任務 → `ERR_QUEST_17`。
3. NORMAL 已完成、DAY 今天（06:00 HK 時間為界）已完成 → `ERR_QUEST_04`。
4. unitType／unitClass 不符 → `ERR_QUEST_05`；前置任務未完成、或「不可先完成」的任務已完成 → `ERR_QUEST_06`。
5. 非 EPIC：對話 NPC ≠ 起始 NPC 且不是告示板（10025）→ `ERR_QUEST_07`。
6. 等級不足 → `ERR_QUEST_12`；超過上限 → `ERR_QUEST_27`；隨機任務 → `ERR_QUEST_26`（v1 不做）。
7. 接受道具：已持有 → `ERR_QUEST_24`；背包放不下 → `ERR_QUEST_25`。

通過 → `gup_create_quest` → `EGS_NEW_QUEST_ACK{OK}`（EPIC 不回 ACK）→ 放入接受道具 → `EGS_NEW_QUEST_NOT{ m_QuestInst, m_vecUpdatedInventorySlot }` → 立刻檢查「造訪村莊／地城」子任務。

`EGS_GIVE_UP_QUEST_REQ` → `gup_delete_quest` → `EGS_GIVE_UP_QUEST_ACK`（`KQuestAck`）；不在進行中 → `ERR_QUEST_02`。

進度（每個處理都只看未完成的子任務；EPIC 的 `m_iPlayLevel` 高於角色等級時略過；都要通過 `CheckCompleteSubQuest_BeforGroup`（L4977）：較低群組的子任務都已完成，收集類只要背包數量足夠）：

| 子任務類型 | 觸發 | 規則 |
|---|---|---|
| NPC_TALK | `EGS_TALK_WITH_NPC_REQ{ m_iNPCID }` | NPC 相同、有指定村莊時要在該村莊；完成後回 `EGS_TALK_WITH_NPC_ACK{OK}` |
| NPC_HUNT | Center 的 NPC 死亡通知（GS 的 `ERM_NPC_UNIT_DIE_NOT`） | NPC 在清單中、地城模式相符、有指定地城時 `IsExistDungeonInSubQuest`（upper difficulty = 同地城且難度 ≥ 腳本）；每隻 +1 |
| ITEM／QUEST_ITEM_COLLECTION | — | 完成時才看背包數量 |
| DUNGEON_TIME／RANK／DAMAGE／CLEAR_COUNT | 勝利的地城結算（`Handler_OnDungeonClear`，L1022） | 時間 ≤、受傷 ≤、rank ≥ 條件；RANK 與 CLEAR_COUNT 依次數累計；沒指定地城時教學地城不算 |
| VISIT_VILLAGE | 進入村莊（`ERM_JOIN_FIELD_ACK` 後） | 村莊在清單中 |
| VISIT_DUNGEON | `EGS_PLAY_START_NOT` 後 | 目前房間的地城符合 |
| LEARN_NEW_SKILL／USE_SKILL_POINT | `EGS_GET_SKILL_REQ` 成功後 | 新學技能數／購買的等級數 |

EPIC 自動接受：進入地圖時 `CheckEpicQuest_SuccessStateChange`（可接受村莊包含該地圖的 EPIC）；完成任務後依序 `NewQuestByAfterQuest`、`NewQuestByBeforeQuest`。

### 2.4 完成：`EGS_QUEST_COMPLETE_REQ`（UserQuestManager.cpp L2545 → GSGameDBThread.cpp L6003 → L3066）

檢查：不在進行中 → `ERR_QUEST_03`；PC 房／時間活動 → `ERR_QUEST_20`／`ERR_QUEST_21`；EPIC 等級不足 → `ERR_QUEST_12`（M3-7）；後續任務的接受道具已持有 → `ERR_QUEST_22`、放不下 → `ERR_QUEST_23`；子任務未完成（收集類看背包）→ `ERR_QUEST_09`；選擇獎勵數量超過 → `ERR_QUEST_14`、選的都不在清單 → `ERR_QUEST_15`。

GS 端（`completeQuest`）：
1. 轉職任務（CHANGE_JOB 且新 class ≠ 目前）先取新 class 的預設技能（一轉 [2, 3]、二轉 [4, 5]），取不到 → `ERR_QUEST_18`。
2. 條件道具不足或獎勵放不下 → `ERR_QUEST_13`。
3. `gup_complete_quest`；轉職時每一頁 `P_GUnit_UPD_UnitClass_20131212`（class + 兩個預設技能）。
4. 刪除收集道具；轉職 → 換 class 與能力值（DB 加成保留、換成新 class 的表值）；ED、EXP、AP（`m_iSP` 獎勵是 AP）；升級檢查；放入獎勵道具；`WriteUnitInfoToDB`。
5. `EGS_QUEST_COMPLETE_ACK{ OK, m_kCompleteQuestInfo, m_kUpdateUnitInfo }`；轉職時接著在每一頁加入預設技能、送 `EGS_CHANGE_MY_UNIT_INFO_NOT{ m_cUnitClass, m_iNewDefaultSkill_1, _2 }`，在房間內時更新房間的使用者資訊。

`EGS_ALL_COMPLETED_QUEST_COMPLETE_REQ`：逐一完成，結果收集到一個 `EGS_ALL_COMPLETED_QUEST_COMPLETE_ACK`；第一個失敗就用該錯誤回覆並結束（原版行為）。空清單 → `ERR_QUEST_03`。

### 2.5 任務道具掉落（Center，RoomUser.cpp L579）

GS 每次進度變動時把 `GetOngoingQuestForRoom`（L3444）的結果交給房間（`KRoomUserInfo.m_mapOngoingQuest`）。NPC 死亡時，對每個 QUEST_ITEM_COLLECTION 子任務：地城／擊殺 NPC 符合（空清單 = 任何）、數量未滿、較低群組完成 → `(rand() % 10000 + 1) / 100 ≤ 掉落率` 就直接放進背包（不經過地上的掉落物），房間內的計數 +1。M2 的「任務掉落」（14 §9 M2-5）因此已實作。

## 3. 技能（`src/game/skill.ts` = KUserSkillTree）

每頁 SP = `GetCalcInitSkillPoint(等級)` − 已用 SP（不存 DB，選角時算出）；升級時每一頁都加 SP。CSP 在 v1 永遠不用。

### 3.1 學習：`EGS_GET_SKILL_REQ`（GSUserGameCommon.cpp L3153 → UserSkillTree.cpp L1671）

頁碼不是目前頁 → `ERR_SKILL_PAGE_01`；空清單 → `ERR_SKILL_09`。每個技能：沒有樣板或不在該 class 的樹 → `ERR_SKILL_01`；已滿級或要求超過 master → `ERR_SKILL_00`；等級需求 → `ERR_SKILL_03`；封印 → `ERR_SKILL_15`；前置技能未學（同一次請求一起學也可以）→ `ERR_SKILL_07`；同一 tier 沒有預設技能時，另一欄已學 → `ERR_SKILL_29`（同 tier 互斥）；要求低於目前 → `ERR_SKILL_17`。SP 0 → `ERR_SKILL_17`、不足 → `ERR_SKILL_18`。費用：新學 = 學習 SP + 升級 SP ×（等級 − 1），升級 = 升級 SP × 差。`P_GSkill_New_UPD` 成功才扣 SP（失敗 → `ERR_SKILL_24`，不扣）。成功後通知任務（§2.3），在房間內送 `EGS_CHANGE_SKILL_INFO_IN_ROOM_NOT`。

### 3.2 技能欄：`EGS_CHANGE_SKILL_SLOT_REQ`（L2012 → UserSkillTree.cpp L213）

slot 0–3 = A、4–7 = B（B 有期限）。技能 0 = 清空；未學 → 錯誤。目標格已有技能且來源格在另一格時互換（M3-8）。地城 `EGS_PLAY_START_NOT` 後 3 秒內 → `ERR_SKILL_28`。寫 `P_GSkillSlot_New_INS`；在房間內送 `EGS_CHANGE_SKILL_SLOT_NOT`（加上 `m_iUnitUID`）。

### 3.3 重設單一技能：`EGS_RESET_SKILL_REQ`（L3399 → UserSkillTree.cpp L1825）

技能等級 < 1、或重設後的等級（預設技能、或有已學後續技能 → 1，否則 0）≥ 目前等級 → `ERR_SKILL_20`（M3-9）；要變成 0 但在技能欄 → `ERR_RESET_SKILL_05`；沒有重設道具 → `ERR_RESET_SKILL_01`。退還 SP：變成 0 時含學習 SP，加上升級 SP ×（等級 − 1）。道具 60008069（無限）不消耗，其他扣 1 個。ACK = `EGS_RESET_SKILL_ACK{ OK, page, m_iDelSkillID, m_iSPoint, m_iCSPoint, m_vecInventorySlotInfo }`。

### 3.4 技能頁（L6085–L6273）

- `EGS_GET_NEXT_SKILL_PAGE_ED_REQ` → `{ OK, 50,000,000 }`；已有 3 頁 → `ERR_SKILL_PAGE_02`。
- `EGS_EXPAND_SKILL_PAGE_REQ`（只在 S_FIELD_MAP）：ED 不足 → `ERR_EXPAND_INVENTORY_ED_01`；`P_GSkill_Expand_INS` 新增一頁（預設技能 1 級、空技能欄、SP = 該等級的初始 SP），ED 經 `WriteUnitInfoToDB` 扣除。
- `EGS_DECIDE_TO_USE_THIS_SKILL_PAGE_REQ`（只在 S_FIELD_MAP）：頁碼不在範圍 → `ERR_SKILL_PAGE_03`；成功回該頁內容與 SP。

## 4. 決策

| # | 項目 | 做法 |
|---|---|---|
| M3-1 | 任務進度的存檔時機 | U17：每次變動立刻 `gup_update_quest`（原版只在 `WriteUnitInfoToDB` 時寫） |
| M3-2 | 沒有子任務的任務 | 不登錄（接受會變成立刻可完成的空任務） |
| M3-3 | 技能樹節點 | 只收 master > 0 且有技能樣板的節點 |
| M3-4 | 轉職的能力值 | DB 加成保留，表值換成新 class（v1 的 DB 加成永遠是 0，與原版覆蓋的結果相同） |
| M3-5 | 地城結算的群組檢查 | 套用 BeforGroup（原版的 `Handler_OnDungeonClear` 在檢查前就 `continue`，永遠不會做到；不套用會讓第 2 群組的通關條件先完成） |
| M3-6 | `GetOngoingQuestForRoom` 的道具數量 | 每個子任務用自己的道具 ID（原版所有子任務都用外層子任務的道具） |
| M3-7 | EPIC 等級不足時完成 | 回 `ERR_QUEST_12`（原版跳到錯誤處理卻帶 NET_OK，client 收到成功但什麼都沒發生） |
| M3-8 | 技能欄互換 | 只有目標格有技能時才互換，寫入的是被換掉的技能（原版寫入固定值） |
| M3-9 | 重設後等級 ≥ 目前等級 | `ERR_SKILL_20`（原版會「重設」成同樣的等級並消耗道具） |
| M3-10 | 不做的系統 | PC 房、時間活動、隨機任務、付費 CSP、公會技能、技能筆記的變更、銀行（`IsExistInventoryItemWithBank` 只看背包）、battle field 任務、PvP 子任務 |
| M3-11 | `ITEM_EQUIP` 判斷的 `end()` 解參考 | 修正（原版找不到時解參考 `end()`） |

## 5. 測試

- `test/m3.test.ts`：合成樣板 + 假 `QuestHost`：對話、狩獵、群組、時間／rank、收集與每日重複、EPIC 連鎖、技能類子任務、一次全部完成、接受道具、放棄、讀取；技能學習／互斥／重設／轉職預設技能。
- `test/m2.test.ts`「quest item drop」：房間的任務道具掉落。
- `test/m3.e2e.test.ts`：實際資料的任務 2700（對話）、13（選擇獎勵）、5200（轉職）、重新選角後進度保留、技能學習／技能欄／重設／技能頁，含 DB 檢查。
