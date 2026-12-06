# 17 · 道具與商店（milestone 5）

> 狀態：**已實作**（2026-12-05）。範圍依使用者決定 U19 = 道具與商店（完整）：換裝／脫裝（裝備能力值套用到戰鬥）、使用消耗品（快捷欄）、NPC 商店買賣、丟棄、背包整理／擴充、修理耐久度。
>
> 行號基準：`/tmp/hksrc/KncWX2Server`（HK 版 unifdef 後的原始碼，見 00「原始碼行號的基準」）。GS 端的處理在 `GSUserInventory.cpp`，背包規則在 `Inventory.cpp`（`KInventory`）。原版 GS ↔ GameDB 的往返（DBE_*）改成同步寫 SQLite（M5-2）。

## 1. 資料

| 原版 | 來源 | TS |
|---|---|---|
| `CXSLItem::ItemTemplet`（XSLItemManager.cpp `AddItemTemplet`） | client `data036.kom` 的 `item.kim` → `tools/slim_items.py` → `data/gamedata/Items.json`（42 欄） | `GameData.items`（`ItemTemplet`） |
| `CXSLItemManager::m_setNpcSellEDItemList`（`AddShopItemList_LUA`，XSLItemManager.cpp L961） | client `ShopItem.lua` | `GameData.npcSellItems` |
| `CXSLEnchantItemManager::m_mapEnchantRate`（`SetEnchantRate_LUA` L300） | TW `EnchantTable.lua` | `GameData.enchantRate` |
| `CXSLCharacterStatTable`（XSLCharacterStatTable.cpp L40） | client `CharacterStatTable.lua`（全域表，不是 recorder 呼叫） | `GameData.charStat` |
| `CXSLEDInventoryExpand::m_mapInventoryGradeED`（L70） | TW `EDInventoryExpand.lua`（HK 沒有這個檔） | `GameData.inventoryGradeED` |

`tools/extract_gamedata.ts` 的 spec 多了 `globals`：在 Lua 執行完後把指定的全域變數 JSON 化，存成 `[名稱, 值]` 的呼叫（CharacterStatTable 用）。

### 1.1 新增的 templet 欄位

`price`、`pricePvPPoint`、`shopPriceType`（SPT：NONE 0／CASH 1／GP 2）、`buyPvpRankCondition`、`setId`、`repairED`（float32）、`repairVP`、`useType`、`useCondition`（NONE 0／ANYONE 1／ONE_UNIT 2／ONE_CLASS 3）、`coolTime`（秒）、`buffId`、`itemLevel`、`canUseInventory`、`noEquip`、`stat`（m_Stat 五項）、`relLv`（`m_kStatRelationLevel`）、`isCommon`。

### 1.2 `m_byDefMagicRelLV` 的 key

原版 XSLItemManager.cpp L273 讀的 key 是 `"m_byDefMagicRelLV "`（尾端多一個空白），所以原版伺服器上這一項永遠是 0，client 則讀到正確的值（05 §9.1）。依 U9／U1 修正：TS 用 kim 的值（399 個道具 ≠ 0），`isCommon` = 五項任一 ≠ 0（沒有道具只有這一項非 0，判定結果與原版相同）。影響：這些通用道具的魔防在 `m_kGameStat` 裡不再是 0，與 client 的計算一致。

### 1.3 ITEM_GRADE

`CXSLItem::ITEM_GRADE` 是 `IG_NONE 0, UNIQUE 1, ELITE 2, RARE 3, NORMAL 4, LOW 5`。M2 的 `IG` 少了 NONE、整個錯一位（M5-14），已修正；用到它的只有 M2 的掉落封印檢查（ELITE／UNIQUE）。

## 2. 處理

GSUser 新增 `lastSort`（`TM_SORT_INVENTORY`）；`Inventory` 新增 `coolTime`（`m_mapItemCoolTime`：道具 ID → 最後使用時間）。v1 沒有交易、個人商店、背包鎖、共用銀行、寵物，所以原版那些檢查（`ERR_ITEM_14`、`ERR_INVENTORY_LOCK_00`、share bank UID……）都不會發生。

### 2.1 換裝：`EGS_CHANGE_INVENTORY_SLOT_ITEM_REQ`（L589）→ `KInventory::MoveItem`（L4436）

狀態 FIELD_MAP／ROOM（只記 log）。任一邊是 `ST_SHARE_BANK` → 空的 ACK（M5-10）。失敗一律回 `{m_vecInventorySlotInfo: []}`（ACK 沒有 m_iOK）。

1. 目的地要 `VerifyCategorySlotID`；`ST_PET` 失敗（沒有召喚的寵物）；來源要有道具；同一格 → 成功、沒有變化。
2. `IsSuitableSlot`（L761）：EQUIP = 武器／防具且非時裝；ACCESSORY = 飾品非時裝；MATERIAL／QUEST／QUICK_SLOT = 依道具種類；SPECIAL 也收 SKILL_MEMO；AVARTA = 時裝；BANK／SHARE／PET 任何；`E_EQUIP` 依格子（`NESI_*`：0 髮型時裝、1/2 上衣、3/4 下衣、5/6 手套、7/8 鞋子、9/10 武器（一般／時裝）、11–19 飾品、20 一件式時裝）；`E_QUICK_SLOT` = EP_QUICK_SLOT；`E_SKILL` 永遠 false。PC 房道具只能放 E_EQUIP／PC_BANG。
3. 目的地是 `E_EQUIP`：`IsAbleToEquip`（L1108：等級 ≥ UseLevel、`CompareUnitClass` L7555、!NoEquip）、沒有損壞（強化 < 0）、沒有封印（SealData ≥ 100）。`CompareUnitClass`：NONE／ANYONE／ONE_UNIT → templet UnitType NONE 時 UnitClass NONE 都可、否則職業要相同；有 UnitType 時 UnitType 相同；ONE_CLASS → templet 職業 ∈ {自己、前一階（`GetUnitClassDownGrade`）、基本職業}。目的地是 `E_QUICK_SLOT` 且在地城遊戲中（`CUS_DUNGEON_PLAY`，TS：房間 S_PLAY）→ 開始該道具的冷卻。
4. 目的地空的 → 移過去，結果 [來源格, 目的格]。
5. 兩邊都是同 ID 的 PT_QUANTITY → 合併（`IncreaseQuantity`），來源剩 0 就刪除。
6. 目的地的道具放不進來源格：目的地是 BANK／PET／E_EQUIP 時把它移到自己分類的第一個空格 → [來源, 目的, 新位置]；否則失敗。
7. 來源是 E_EQUIP 時，換過來的道具也要能裝備；然後交換。

成功後寫 DB（位置、數量、刪除），送 ACK，再 `SendUpdateChangeEquippedItem`（GSUserFunction L5373）：只取 `ST_E_EQUIP` 的項目，空的就不送：

- FIELD：`Field.changeEquipped`（Field.cpp L442）更新 field user 的裝備清單與稱號，`EGS_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT{m_iUnitUID, vec, m_iEquippedTitleID}` 送給廣播對象 + 自己。
- ROOM：`DungeonRoom.changeEquipped`（Room.cpp L1564，S_WAIT／LOAD／PLAY／RESULT）換掉成員的 `KRoomUserInfo`；地城房 S_WAIT → 廣播 FIELD 版；否則廣播 `EGS_CHANGE_EQUIPPED_ITEM_IN_ROOM_NOT{m_cChangeEquippedPacketType = CEPT_CHANGE_EQUIP(1), m_UnitUID, vec, m_kGameStat, m_iEquippedTitleID}`，`m_kGameStat` 是 §3 的新值。

### 2.2 購買：`EGS_BUY_ED_ITEM_REQ`（L51）→ `KInventory::PrepareBuy`（L4836）

repeat filter，FIELD_MAP／ROOM。

1. `m_bDebug` 且權限 < GM → `ERR_VERIFY_12`。
2. HK 封鎖的 7 個 ID（141000894、67006451、141000906、141000895、141000897、141000802、141000898）→ `ERR_BUY_ED_ITEM_06`。
3. PrepareBuy（map 依 ID 排序）：ID／數量 ≤ 0、沒有 templet → `_05`；非 debug：不在 NPC 販賣清單 → `_06`、`BuyPvpRankCondition` 高於自己的 PvP 等級 → `_07`；價格 < 0 → `_05`；總 ED／APoint 不夠 → `_05`；`IsEnoughSpaceExist` → `_05`。debug 購買免費。
4. 先補滿背包裡同 ID 的堆疊，剩下的依 templet 數量（PT_QUANTITY 為 `Quantity`，否則 1）分成新道具；PT_ENDURANCE 的耐久 = templet 值；debug 的 PT_INFINITY 才帶 `m_sPeriod`。
5. 扣 ED／APoint，新道具寫 DB 後放進該分類的第一個空格。ACK `{m_iOK, m_iED, m_iAPoint, m_vecInventorySlotInfo = 堆疊的 + 新的}`。

### 2.3 販賣：`EGS_SELL_ED_ITEM_REQ`（L304）→ `KInventory::ProcessSell`（L5121）

repeat filter，FIELD_MAP／ROOM。數量 < 0 → `ERR_SELL_ED_ITEM_05`；SPT_NONE → `_05` + `EGS_SERVER_CHECK_HACK_USER_REQ{HCT_IMPOSSIBLE_SELL_ITEM = 39}`（`HackUserRegRejectedUser` 只記 log）；GP 飾品有期限 → `_05`；在地城房裡時房間要在 S_WAIT，否則 `ERR_ROOM_09`（原版經 Center 的 `ERM_CHECK_SELL_ED_ITEM_REQ`，DungeonRoom.cpp L5671，M5-9 改成直接判斷）。

ProcessSell：PT_QUANTITY 要 0 < q ≤ templet 數量且 ≤ 持有數；`ED + 售價 ≤ 2,000,000,000`（`CheckMaxED`）。售價 `GetSellPrice`（L11593，float 運算後 floorf）：PT_INFINITY `0.2·price + 0.01`；PT_ENDURANCE `price·0.2·(耐久/最大耐久) + 0.01`；PT_QUANTITY `0.2·price·q + 0.01`。PT_QUANTITY 扣數量，其他刪除。失敗都是 `_05`。ACK `{m_iOK, m_iED, m_kInventorySlotInfo}`（刪除時是那一格的空資料，ItemUID 0）。

### 2.4 丟棄：`EGS_DELETE_ITEM_REQ`（L884）→ `KInventory::DiscardItem`（L4151）

沒有道具 → `ERR_ITEM_04`；非 GM 且 SPT_NONE 的任務道具 → `ERR_ITEM_17`；PT_QUANTITY：q ≤ 0 → `ERR_ITEM_15`、q > 持有 → `ERR_ITEM_04`；其他 q ≠ 1 → `ERR_ITEM_04`。ACK `{m_iOK, m_kInventoryItemInfo}`，之後更新房間的任務道具資訊（`SendUpdateDropQuestItemByIngQuest`）。技能欄 B 的到期道具（`EI_EXPAND_SKILL_SLOT_EVENT`）不在 v1。

### 2.5 整理與擴充

**整理** `EGS_SORT_CATEGORY_ITEM_REQ`（L4760，`VERIFY_STATE_ACK`）：距上次 < 3 秒 → `ERR_SORT_CATEGORY_01`（ACK 的分類是 0）。`KInventory::SortCategory`（L13296）只接受 EQUIP..AVARTA（與 PC_BANG），否則 `ERR_UNKNOWN`。原版是一連串 multimap，TS 用同順序的穩定排序：

- EQUIP／ACCESSORY／AVARTA：(1) 自己能用：等級夠 → `UseCondition ≠ ANYONE ? 0 : 1`，等級不夠 → `3 : 4`；別人的 → `UnitType × 10`；(2) 等級 NONE 當作 6 由小到大；(3) SetID 大到小；(4) 裝備位置小到大；(5) UseLevel 大到小；(6) ID 大到小；(7) UID 小到大。
- MATERIAL／SPECIAL／QUEST：等級小到大、ID 大到小、UID 小到大（原版中間還有一次 UseLevel 大到小，但 UseLevel 由 ID 決定，不影響結果）。
- QUICK_SLOT：ID 小到大、UID。

ACK `{m_iCategoryType, m_vecUpdatedInventorySlot = 整個分類的 UID（空格 0）, m_iOK}`；位置寫 DB。

**擴充** `EGS_GET_NEXT_INVENTORY_ED_REQ`（L6128）／`EGS_EXPAND_INVENTORY_ED_REQ`（L6162）：EQUIP、ACCESSORY、MATERIAL、SPECIAL、QUEST、QUICK_SLOT 都要還能加 8 格（上限 56，`GetMaxSlotSize` L505）否則 `ERR_EXPAND_INVENTORY_ED_02`；次數 = EQUIP 已擴充格數 / 8，費用 = `inventoryGradeED[次數 + 1]`（5,000,000／10,000,000／24,000,000／75,000,000），沒有 → `_03`；ED 不夠 → `_01`。成功：`GInventorySize` 存每個分類的擴充總數（`gup_insert_inventory_size`），六個分類各 +8，ACK `{m_iOK, m_iED, m_mapExpandedCategorySlot = 分類 → 8}`（`KEGS_EXPAND_BANK_SLOT_ED_ACK`）。

### 2.6 消耗品：`EGS_USE_QUICK_SLOT_REQ`（L961）→ `KInventory::UseQuickSlotItem`（L4309）

只在 ROOM。快捷欄那一格要有道具；同 ID 道具上次使用（或移入快捷欄）未滿 `CoolTime` 秒 → 失敗；PT_QUANTITY 減 1，0 就刪除。失敗 `ERR_ITEM_08`。ACK `{m_iOK, m_InventorySlotInfo, m_ItemID}`；在房間裡時：

- `KUserQuestManager::CountUseItem`（UserQuestManager.cpp L4175）：`SQT_ITEM_USE`（22）的子任務，道具在 `m_listUseItemID` 裡且清除資料 < `m_iUseItemCnt` → +1，達到就成功；有地城清單時要 `IsExistDungeonInSubQuest`（玩家的地城 ID + 難度），否則有 battle field 清單時要地圖相同。只送有變化的任務（M5-12）。
- `ERM_USE_QUICK_SLOT_NOT`（DungeonRoom.cpp L5304，只在 S_PLAY）→ 全房 `EGS_USE_QUICK_SLOT_NOT{m_UnitUID, m_ItemID, m_bUseItemNeedPayment = false}`（`CheckPaymentUseItem` 不在 v1，M5-11）。

道具的實際效果（補血、補 MP）由 client 處理，伺服器不參與。

### 2.7 修理：`EGS_REPAIR_ITEM_REQ`（L1183）→ `KInventory::RepairItem`（L6539）

每個 UID 都要存在且是 PT_ENDURANCE；費用 = Σ `(int)(RepairED × (最大耐久 − 目前耐久))`（float32）；ED 不夠或任一失敗 → `ERR_ITEM_07`。各種折扣（活動、稱號、buff）不在 v1。耐久回到 templet 值，ACK `{m_iOK, m_iED, m_iAPoint, m_vecInventorySlotInfo}`。在地城房裡時（L1271）：`ERM_SET_UNIT_INFO_NOT` 更新房間的 `KRoomUserInfo`；修理前耐久 ≤ 0 的已裝備道具 → 全房 `EGS_REPAIR_ITEM_NOT`（`KEGS_CHANGE_EQUIPPED_ITEM_IN_ROOM_NOT` 的 typedef），`m_kGameStat` 填實際值（M5-8）。

## 3. 裝備能力值

`gameStat()`（`CalculateDungeonUnitStat`）= `m_kStat` + `KInventory::GetEquippedStat`（Inventory.cpp L1847）的 v1 部分。跳過：PT_ENDURANCE 且耐久 ≤ 0、強化 < 0、等級 < UseLevel。每件：

- 一般道具：`(int)m_Stat` 各項。
- `isCommon` 道具：`CXSLCharacterStatTable::CalcCommonItemStat`（L245）。A = 二轉（100–122）用 SECOND_CLASS 表的職業列，否則 CHARACTER 表的 UnitType 列；B = CHARACTER 表；C = EQIP_POSITION 表（武器、上衣、下衣、手套、鞋子）；D = UseLevel；E = 該項的 RelLv。
  - 攻防（L328）：`round(C·(A + A·(D+E−1)·0.15 − 0.8·B − B·(D+E−1)·0.0225))`
  - HP（L347）：`round(C·(E/10)·(A + A·(D−1)·0.15 − B − B·(D−1)·0.15))`
  - 表格缺列時那件是 0（原版 LIF 只記 log）。
- 再乘 `enchantRate[強化等級]`（+0 = 1、+3 = 1.09、+10 = 2.15、+20 = 8.75），各項取整後相加。

`m_kGameStat` 用在 `KRoomUserInfo`（開房、進房、升級、技能、換裝、耐久歸零的 NOT）。被動技能、稱號、寵物、套裝、插槽選項的能力值不在 v1（M5-6）。`KUnitInfo.m_kStat` 仍是基本值（原版也是）。

## 4. 決策

| # | 項目 | 做法 |
|---|---|---|
| M5-1 | 資料來源 | Item templet 用 client `item.kim`（42 欄）；販賣清單／能力值表用 client lua；強化倍率、背包擴充費用用 TW lua（HK 沒有 EDInventoryExpand.lua） |
| M5-2 | DB 往返 | DBE_* 改成同步 SQLite：位置、數量、刪除、新道具、擴充格數都在送 ACK 前寫入；失敗只記 log（擴充寫入失敗回 `ERR_ODBC_01`） |
| M5-3 | `m_byDefMagicRelLV` | 依 U9 修正，用 kim 的值（§1.2） |
| M5-4 | IsInventoryOnly | item.kim 沒有這個欄位，視為 false |
| M5-5 | 修理折扣 | 0（活動、稱號、buff 折扣不在 v1） |
| M5-6 | 能力值 | 只有 m_kStat + 裝備（templet／通用公式 × 強化倍率）；被動技能、稱號、寵物、套裝、插槽不算 |
| M5-7 | 交易／個人商店／背包鎖 | 不在 v1，對應的檢查省略 |
| M5-8 | `EGS_REPAIR_ITEM_NOT` 的 `m_kGameStat` | 填實際的 game stat（原版是預設 0） |
| M5-9 | 地城房內販賣 | 直接檢查房間 S_WAIT（原版經 Center 往返）；`HackUserRegRejectedUser` 只記 log |
| M5-10 | 共用銀行 | 不在 v1：移入／移出 `ST_SHARE_BANK` 回空 ACK |
| M5-11 | 付費消耗品（`CheckPaymentUseItem`） | 永遠 false |
| M5-12 | `CountUseItem` 的 NOT | 只送有變化的任務（原版每個 ITEM_USE 子任務都送）；進度依 U17 立即存檔 |
| M5-13 | 不做的功能 | `EGS_USE_ITEM_IN_INVENTORY_REQ`（背包內直接使用）、henir／battle field 的限制、地城防禦快捷欄、強化／分解／插槽／封印操作、現金商店 |
| M5-14 | ITEM_GRADE | 修正 M2 起 `IG` 錯一位（NONE 0 … LOW 5） |

## 5. 測試

- `test/m5.test.ts`：新 templet 欄位與四個表（販賣清單、強化倍率、能力值表、擴充費用）、`IG`；職業降階／基本職業、`CompareUnitClass`／`IsAbleToEquip`、`IsSuitableSlot`；`MoveItem`（等級不足、裝備、脫下、同格、E_SKILL、損壞、堆疊合併、快捷欄冷卻）；`PrepareBuy`（_05／_06、失敗不改背包、堆疊與分割、debug）；售價與 `ProcessSell`；`DiscardItem` 各錯誤；快捷欄冷卻；整理順序；擴充；修理費用；`CalcAtkDefStat` 與 `GetEquippedStat`（一般、通用、強化、等級不足、耐久 0）；`SQT_ITEM_USE`。
- `test/m5.e2e.test.ts`：買（錯誤：非販賣、debug 非 GM）→ 等級不足不能裝 → 裝備（ACK、TR 收到 field NOT、DB 位置、game stat +262）→ 賣藥水（部分、全部刪除）→ 修理（費用、DB）與 ED 不足；丟棄、整理（3 秒限制）、擴充（費用、ED 不足、DB、下一次費用）；地城內快捷欄（ACK、`USE_QUICK_SLOT_NOT`、冷卻）、遊戲中換裝的 `IN_ROOM_NOT` 與 game stat。
