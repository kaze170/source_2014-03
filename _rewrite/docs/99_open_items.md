# 99 — 待辦、待驗證、待決事項

> 這份文件集中列出 01–08 中所有標記「→ 99」、「待驗證」或「尚未完成」的項目，以及實作時需要使用者決定的行為選項。
> 狀態：⬜ 未開始、🟡 進行中／部分完成、✅ 已完成（保留以便追蹤）、❓ 需要使用者決定。
> 每項後面的括號指出來源文件與章節。

## 重建步驟

所有 `_rewrite/data/*` 與自動產生的 `ref_*.md` 都可以在 Linux 上重建。需要 gcc/g++、python3、git，可選的有 Node 22 + npm（Lua VM 全量測試）。

```bash
# 0. 原始碼（本 repo）
cd /home/user/source_2014-03

# 1. HK 資產（約 1.9 GB 的 KOM；blob:none + sparse 只抓 data/*.kom 與 x2.exe*）
git clone --filter=blob:none --no-checkout https://github.com/kaze170/Els_HK_2014-03-13 /tmp/assets
cd /tmp/assets && git sparse-checkout init --no-cone \
  && git sparse-checkout set '/data/*.kom' '/data/x2.exe' '/data/x2.exe.h' '/data/x2.exe.c' \
  && git checkout && cd -
#    注意：在 blob:none 的 clone 上用 `git ls-tree -r -l` 會逾時，改用 `git ls-tree -r --name-only HEAD data/`

# 2. 一鍵重建（步驟 1–8：巨集、event id、封包 schema、國家前處理樹、event usage、
#    DB 呼叫點／SP 簽章、KOM 索引 + 抽取 + LuaJIT 反編譯 + Lua 語法檢查 + 綁定統計、ref 文件）
_rewrite/tools/regen_all.sh /tmp/assets

# 3. 可選：Lua VM 全量測試（wasmoon-lua5.1，06 §5）
mkdir -p /tmp/luavm && (cd /tmp/luavm && npm i wasmoon-lua5.1@1.18.13 bun)
LUAVM=/tmp/luavm _rewrite/tools/regen_all.sh /tmp/assets      # 步驟 7 會自動跑 lua_vm_fulltest.ts

# 4. regen_all.sh 未包含、需要手動執行的部分
python3 _rewrite/tools/kom.py /tmp/assets/data/data001.kom      # 單一 KOM 檢查（解密 + 解壓 + 校驗）
python3 _rewrite/tools/kom_pack.py selftest /tmp/assets/data/data001.kom   # 重建必須 byte-identical（05 §2.4）
python3 _rewrite/tools/kim.py /tmp/hk/misc/item.kim             # 57106 個道具、3811 個套裝（05）
python3 _rewrite/tools/exe_wire_check.py                        # x2.exe 逐 byte wire 比對（08 §4）
python3 _rewrite/tools/exe_crosscheck.py                        # PDB 型別／enum 比對（08 §5，雜訊較多）
```

重建時的已知陷阱（詳見各工具開頭的註解）：

* 原始碼是 CP949 + CRLF，`cat.py` 會依序嘗試 utf-8-sig → cp949 → big5 → cp1252。
* repo 的 `luajitLib` 不能在 Linux 上編譯。`ljdec/build.sh` 改用上游 LuaJIT `v2.0` 分支（2.0.2 = `21af151`）。
* 有些 KOM 成員的副檔名是大寫的 `*.LUA`，所有 glob 都要不分大小寫。
* `/tmp` 不會被保存。若被清掉，就重跑步驟 1–2；`/tmp/hksrc` 可以單獨用 `python3 _rewrite/tools/mk_country_tree.py . /tmp/hksrc hk` 產生。
* regen_all.sh 第 7 步的 TS 工具要複製到 `$LUAVM` 再執行，因為 Bun 會以腳本所在位置解析 import。

---

## 使用者決定紀錄（2026-12-05，第 3 批）

| # | 項目 | 決定 | 實作方式 |
|---|---|---|---|
| U1 | 原版伺服器缺陷（A12 四點、換頻道 Login 註冊失敗不回應、MessengerSN 寫入失敗仍回成功、`S_WAIT_QUEUE` 送兩次 `ECH_GET_CHANNEL_LIST_ACK`、暱稱「只檢查」也寫 `ELOG_CHANGE_NICK_NAME`、刪角排行榜查詢用錯 `GetCharUID`） | **全部修正**（不保留相容旗標） | A12 (1) 建角 `ERR_CREATE_UNIT_03`、檢查暱稱 `ERR_RESTORE_NICK_NAME_04`、刪角 `ERR_DELETE_UNIT_05`、改名 `ERR_RESTORE_NICK_NAME_04`；(2) templet NULL 只送一次 ACK；(3) 送正確的 `EGS_DELETE_SECOND_SECURITY_VERIFY_ACK`；(4) `OnAccountSelectUnitAck` 失敗 → 退回 `S_SERVER_SELECT`、只送 ACK。換頻道註冊失敗 → `ACK{iOK}` + 斷線（09 §11）；MessengerSN 失敗 → `ERR_CREATE_UNIT_07`；`S_WAIT_QUEUE` 只送一次；只有真正改名才寫 log；排行榜用被刪角色的 UnitUID |
| U2 | 安全修正（TR：REG_UID 驗證、新註冊取代舊的、client 只能送心跳／REG_UID／DISCONNECT、`m_sLimitOption` ∈ {10,25,35}；UDP relay：UID 綁定來源位址、只轉送同房成員） | **全部採用**（不提供關閉選項） | 09 §13.6、10 §4.4 |
| U3 | A14 程序配置 | **單一 Bun 程序、一個頻道**（第一版） | Channel／Login／Game／Center 的角色都在同一個程序；TR 9301、GS 主 port、Channel 9400、UDP 各一個 listener |
| U4 | A17 CheckKom | **兩者都做**：預設 reason 03 只記 log、不回 ACK、不斷線，1147 只記 log、不回 ACK；另外提供**可選的** HTTP 伺服器（`PatchPath.dat` + 列出 `data036.kom`／`data037.kom` 的 `checkkom.xml`，需要使用者自行改 hosts） | 05 §5.1 |
| U5 | A16 密碼錯誤的錯誤碼 | **`ERR_GASH_03`（600）「帳號不正確」**（取代 A1-a 原本的 `ERR_GASH_12`） | 09 §9.1 |
| U6 | 其他細節（全部採用預設） | (1) KOGOTP 路徑的 `m_wstrCurrentTime` 照原版送空字串；(2) 暱稱長度以 cp950 計算 1..12 bytes；(3) 二次密碼維持關閉；(4) MachineID 封鎖照做（SQLite `machine_block` + 管理 CLI）；(5) TR 心跳逾時 600 s；(6) client 的 Channel IP 以重新打包 `Config_HK_SERVICE.lua` 更改 | 09 §3、§12.1、§12.7、§11.2、§13.6；05 §1 |
| U7 | A2 假時間 | **不提供假時間**，一律用真實時間；client 固定選用最新的 KOM 組合 | 時間全部來自系統時鐘（09 §2.2） |
| U8 | A13 教學與 battle field | **第一版就實作 1 人地城房間流程**（教學可正常遊玩，→ A18）；battle field 選角時換成回城村莊 | 09 §13.7、A18 |
| U9 | B2 原版 `m_byDefMagicRelLV` 鍵名 bug | 依 U1 直接修正（使用 kim 值，與 client 一致） | 05 §9.1 |
| U10 | A3-b relay 轉送 XPT 21 時檢查前綴 UnitUID | **採用**（不提供關閉選項）：內層第 1 byte = 21 時，接著的 i64 必須等於送出者綁定的 UID，否則丟棄 | 10 §2.3.8、§4.4 |
| U11 | 新角色的 PvP 初值（原版在 MSSQL 端，原始碼與資產都沒有） | **rating 1000、K 200**：設定 `pvp.initial = { rating: 1000, kfactor: 200 }`；`max_rating = rating`，`rank` 由 E 開始依 `ComputeNewPVPRank` 推算（1000 → B），其餘 0／false | 13 §4.5 |
| U12 | Milestone 2 範圍（一般地城單人遊玩） | **完整做**：快速開始進入、NPC EXP 與升級、精力、ED 袋、**道具掉落與拾取（從 item.kim 建立道具樣板、放入背包並寫入 DB）、耐久度**、END_GAME 結算、回村莊。隊伍不在範圍內 | 14 |
| U13 | 掉落用的亂數 | **保留原版的機率公式與值域**（`rand()%N`、`rand()/RAND_MAX` 等）；亂數來源改成可注入的 RNG：正式執行用 `Math.random`，測試時注入固定序列。不模擬 MSVC 的 LCG | 14 |
| U14 | 快速開始後的倒數時間窗（原版 GS 在 `ERM_PARTY_OPEN_DUNGEON_ROOM_NOT` 才設定 RoomUID，倒數期間斷線時 Center 不會收到離房通知） | **修正**：開房成功時就記住房間，倒數期間斷線照常離房。client 收到的封包不變 | 14 §1.6 |
| U15 | Milestone 3 任務範圍 | **任務核心 + 轉職**：接受／放棄／完成與獎勵（ED、EXP、SP、固定／選擇／接受道具）、對話／狩獵／收集／地城通關／造訪進度、EPIC 自動接受與後續任務、每日／重複任務、全部完成、轉職任務 | 15 §2 |
| U16 | Milestone 3 技能範圍 | **學習 + 技能欄 + 技能頁**：SP、前置技能、同 tier 互斥、等級需求；技能欄 A/B；單一技能重設；以 ED 擴充技能頁與切換 | 15 §3 |
| U17 | 任務進度存檔時機 | **每次變動立刻寫 DB**（`gup_update_quest`） | 15 §4 M3-1 |
| U18 | Milestone 4 範圍 | **隊伍 + 多人地城（完整）**：建立／邀請／回覆／離開／關閉隊伍、隊長設定（地城、人數、道具分配、等級限制、換隊長、踢人）、準備、隊長開始地城（檢查 → 同意 → 開房倒數）、多人同房、EXP／ED 隊伍加成、MVP、多人結算 | 16 |
| U19 | Milestone 5 範圍 | **道具與商店（完整）**：換裝／脫裝（裝備能力值套用）、使用消耗品、NPC 商店買賣、丟棄、背包整理／擴充、修理耐久度 | 17 |
| U20 | Milestone 6 範圍 | **PvP 對戰（完整）**：PvP 大廳與房間（建立／加入／離開／隊伍與準備／房主設定）、對戰開始與載入、擊殺與死亡、勝負判定、結算（rating／rank、VP、EXP） | 18 |

## Milestone 1b 實作決策（2026-12-05，依 U1／U2／U8 與原版行為推定，需要時可以再調整）

原版資料或系統不存在、或原版行為有缺陷時，TS 第一版的做法。行為細節見 09 §12.9、§13.9。

| # | 項目 | 決定 | 來源 |
|---|---|---|---|
| M1 | 任務 templet（server 端 `QuestTemplet` 不在第一版） | 2_NOT／3_NOT 的任務、完成任務、隨機任務、任務／稱號一律送空的 | 09 §13.9 |
| M2 | `ERR_SELECT_UNIT_07`（選別人的角色）、ED < 0 的 abuser 記錄 | 只記 log（沒有 abuser 系統）；`_07` 照常回 ACK | 09 §13.1 |
| M3 | 第一版沒有的系統的副作用 | 略過：`STATE_CHANGE_FIELD` 的 buff NOT／離開 PvP 大廳／交易／個人商店／房間／epic quest；`ERM_JOIN_FIELD_ACK` 的「造訪村莊」任務與 `BTI_BUFF_WARM_ENERGE_OF_EL`；PC 房稱號與 buff；field boss 傳送門（永遠關閉）。M6 起離開 PvP 大廳（`SendLeavePVPLobby`）與離開房間已實作 | 09 §13.9、18 §2 |
| M4 | 新角色的 A 組技能欄（原版在 MSSQL 端，原始碼不在 repo） | `[AddDefaultSkill 第 1 個（type 7 特殊主動）, 第 2 個（type 6 主動）, 0, 0]`；愛德（9）在 HK 沒有預設技能 → 不插入 | 13 §8.3、09 §12.2 |
| M5 | `m_vecPassiveSkill` | 目前技能頁的全部已學技能，依 ID 排序 | 09 §13.9 |
| M6 | 4_NOT `m_kGamePlayStatus` | MaxHP = 能力值 BaseHP（沒有裝備／被動加成，裝備系統之後再算），MP 300 | 09 §13.9 |
| M7 | 5_NOT `m_bCashShopOpen` | `true`（`ContentData.lua` `SetEnableCashShop(True)`） | 09 §13.9 |
| M8 | 銀行共用 | 關閉：`P_GBankShare_CHK` 回 -1；`EGS_GET_MY_INVENTORY_ACK.m_bSharingBank` 一律 false（原版 L747 也從來沒有設定） | 09 §13.9 |
| M9 | 伺服器群組路由（U1） | 封包群組必須等於 `server.serverGroupID` 而且是 0／1，否則回錯誤 ACK（建角 `ERR_CREATE_UNIT_03`、刪角 `ERR_DELETE_UNIT_05`、改名／暱稱檢查 `ERR_RESTORE_NICK_NAME_04`；GS 群組不是 0／1 時暱稱檢查照原版回 `ERR_HERO_PVP_USER_LIST_01`） | 09 §12.0、§12.9 |
| M10 | 刪角／改名的擁有者檢查 | 別人的角色 → 刪角 `ERR_DELETE_UNIT_00`（ACK 不帶對方資料）、改名 `ERR_RESTORE_NICK_NAME_00`（原版改名沒有檢查） | 09 §12.9 |
| M11 | 加入 field 失敗 | `fieldUid` 歸 0，client 可以重試 | 09 §13.9 |
| M12 | Server 腳本 | 執行時不跑 Lua：`tools/extract_gamedata.ts` 離線產生 `data/gamedata/*.json`，server 載入時套用 06 §3 的讀值規則；同一目錄只載入一次（快取） | 06 §2.5 |
| M13 | 每個 field 的人數上限 | 3000（原版 `FIELD_MAX_USER`） | 09 §13.4 |
| M14 | 角色清單的最後位置修正 | 與選角相同規則，但 dungeon 通關紀錄以空集合計算（清單不讀通關紀錄），boss field → 可進入的村莊 | 09 §12.9 |
| M15 | 刪角的 `ERR_VERIFY_21` 分支 | 拿掉（二次密碼關閉，U6；使用中時狀態是 `CHECK_SECOND_PW`，已被狀態過濾擋下） | 09 §12.9 |
| M16 | 離開角色的路徑 | 回到伺服器選擇、`EGS_CLIENT_QUIT_REQ`（reason 03 除外，U4）、`EGS_DISCONNECT_FOR_SERVER_SELECT_REQ`、斷線，一律：離開 field → 寫入最後位置 → 關閉 TR → 清除角色 | 09 §11.3、§13.9 |
| M17 | 新角色交易封鎖解除通知（原版每個 Tick 檢查） | 一次性計時器；只在 state > SERVER_SELECT 時送 `EGS_NEW_CHARACTER_TRADE_BLOCK_MSG_NOT`，離開角色時取消 | 09 §13.9 |
| M18 | 能力值與暱稱的儲存 | DB 的能力值欄位只存加成（新角色寫 0，StatTable 每次讀取時加上）；暱稱比對不分大小寫（ASCII） | 13 §8.3 |
| M19 | 角色統計 `CGCT_SELECT_CHAR` | 選角成功時立即寫入 DB（原版在記憶體累加、離開角色時才寫） | 09 §13.9 |
| M20 | 測試環境 | 測試一律開啟嚴格編碼（未知欄位 → 例外）；TR 使用隨機 port，需要 `tr.enforceClientPort = false` | `server/test/helpers.ts` |

## U8 教學地城實作決策（2026-12-05，依 U1／U2／U8）

細節見 11 §7.2、10 §7。

| # | 項目 | 決定 | 文件 |
|---|---|---|---|
| T1 | 沒有腳本資料的教學 ID（39608）、未選角 | `ERR_ROOM_30`（原版會開出無法遊玩的房間／UnitUID 0 的房間） | 11 §7.2 (1) |
| T2 | Stage 重複載入 5 次 | `ERR_ROOM_22` + `HCT_DUNGEON_STAGE_LOADING` 回報（`EGS_SERVER_CHECK_HACK_USER_REQ`），**不踢人**；GM 不回報 | 11 §3.4 |
| T3 | `HandleTimeOutUser`、INIT／CLOSE 房間的離房 | 每個逾時使用者只送一次 270／105；INIT／CLOSE 只回一次 `ERR_ROOM_09` | 11 §7.2 (6)(8) |
| T4 | `m_kGameStat` | 第一版 = 選角時的 `m_kStat`（加成表尚未抽出）；buff 清單空 | 11 §7.2 (3) |
| T5 | NPC 樣板檢查（`ERR_ROOM_20`） | 不實作（沒有 NPC 樣板表）；只做 `ERR_ROOM_21` | 11 §7.2 (5) |
| T6 | 不經 LEAVE_ROOM_REQ 的離房 | 回伺服器選擇／`S_ROOM` 換 field／取消選角 → reason 01；斷線 → 23；都不送 104 | 11 §7.2 (7) |
| T7 | Relay 綁定與轉送 | U2／U10 規則實作在 `server/src/net/relay.ts`；離房時解除綁定 | 10 §7 |
| T8 | ✅ 教學後仍是 Lv1／EXP 0 | **已查證與原版相同**：教學 NPC 全是 NO_DROP，原版 Center 對 NO_DROP 的 NPC 只廣播空 EXP 清單（DungeonRoom.cpp L4768）；client 的 X2State.cpp L6678 有處理「離開教學且 EXP ≤ 0」的情況。重寫版不需要修改 | 09 §13.7 |


## Milestone 2 實作決策（2026-12-05，依 U1／U12–U14）

細節見 14 §9。

| # | 項目 | 決定 | 文件 |
|---|---|---|---|
| M1 | `fContribution` = NaN（NPC MaxHP 0 且沒有傷害） | 當成 1（原版 NaN 會傳到 `(int)` 轉換，結果未定義） | 14 §9 M2-9 |
| M2 | 中途離開的 ED 懲罰 | 扣到 0 為止（原版可以變負數） | 14 §9 M2-7 |
| M3 | `MY_USER_UNIT_INFO` 失敗 | 只回一次錯誤 ACK（原版 2 次） | 14 §9 M2-3 |
| M4 | 快速開始的倒數時間窗 | 開房成功就記住 RoomUID（U14）；client 封包不變 | 14 §1.6 |
| M5 | NPC 樣板檢查 | 有 `NPCTemplet.lua`（client）後實作：找不到 → 只回 ACK、不送 NOT（取代 T5） | 14 §5.2 |
| M6 | 快速開始的位置 | 只能從村莊開始；在房間內或倒數中 → `ERR_BATTLEFIELD_08` | 14 §9 M2-12 |
| M7 | 斷線時存檔 | 先離開房間再 `WriteUnitInfoToDB`（只寫變動） | 14 §9 M2-13 |

## Milestone 3 實作決策（2026-12-05，依 U1／U15–U17）

細節見 15 §4。

| # | 項目 | 決定 | 文件 |
|---|---|---|---|
| Q1 | 任務進度存檔 | 每次變動立刻寫 `gup_update_quest`（U17） | 15 §4 M3-1 |
| Q2 | 地城結算子任務的群組檢查 | 套用（原版永遠做不到） | 15 §4 M3-5 |
| Q3 | 房間的任務道具數量 | 每個子任務用自己的道具 | 15 §4 M3-6 |
| Q4 | EPIC 等級不足時完成 | `ERR_QUEST_12`（原版回 NET_OK） | 15 §4 M3-7 |
| Q5 | 技能欄互換 | 只有目標格有技能時才互換 | 15 §4 M3-8 |
| Q6 | 重設後等級不變 | `ERR_SKILL_20`，不消耗道具 | 15 §4 M3-9 |
| Q7 | 不做的系統 | PC 房、時間活動、隨機任務、CSP、公會技能、銀行、battle field、PvP 子任務 | 15 §4 M3-10 |

## Milestone 4 實作決策（2026-12-05，依 U1／U18）

細節見 16 §4。

| # | 項目 | 決定 | 文件 |
|---|---|---|---|
| R1 | 隊伍種類 | 只有地城隊伍 | 16 §4 M4-1 |
| R2 | 人數上限 1..4 以外 | `ERR_PARTY_28` | 16 §4 M4-2 |
| R3 | client 送離開原因 05 | 改成 01 | 16 §4 M4-3 |
| R4 | 開房失敗 | 解除遊戲中 + `FAILED_NOT{ERR_PARTY_23}` | 16 §4 M4-5 |
| R5 | 不可回覆狀態時接受 | `ERR_PARTY_18` | 16 §4 M4-6 |
| R6 | GS 的離開原因 | 選角取消／斷線 01、地城遊戲中離房 02 | 16 §4 M4-7 |
| R7 | 獎勵 | 隊伍 EXP／ED 加成依存活人數 × 難度（TW ResultData 值）；MVP ≥ 3 人、死亡者除外 | 16 §3、§4 M4-12 |
| R8 | 不做的系統 | 公開隊伍列表、fever、回歸加成、自動組隊、PvP 隊伍、聊天、battle field、跨伺服器 | 16 §4 M4-13 |

## Milestone 5 實作決策（2026-12-05，依 U1／U19）

細節見 17 §4。

| # | 項目 | 決定 | 文件 |
|---|---|---|---|
| S1 | 資料來源 | item templet 用 client `item.kim`；販賣清單／能力值表用 client lua；強化倍率、背包擴充費用用 TW lua | 17 §1、§4 M5-1 |
| S2 | DB 往返 | 同步寫 SQLite，送 ACK 前完成 | 17 §4 M5-2 |
| S3 | 能力值 | m_kStat + 裝備（templet／通用公式 × 強化倍率）；被動技能、稱號、寵物、套裝、插槽不算 | 17 §3、§4 M5-6 |
| S4 | 修理 | 沒有折扣；`EGS_REPAIR_ITEM_NOT` 填實際 game stat | 17 §2.7、§4 M5-5／M5-8 |
| S5 | 地城房內販賣 | 直接檢查 S_WAIT；HackUserRegRejectedUser 只記 log | 17 §2.3、§4 M5-9 |
| S6 | 共用銀行、交易、個人商店、背包鎖、寵物 | 不在 v1，相關檢查省略 | 17 §4 M5-7／M5-10 |
| S7 | 消耗品 | 只有快捷欄（ROOM）；付費旗標 false；`SQT_ITEM_USE` 進度只送有變化的任務 | 17 §2.6、§4 M5-11／M5-12 |
| S8 | 不做的功能 | 背包內直接使用、henir／battle field 限制、防禦快捷欄、強化／分解／插槽／封印操作、現金商店 | 17 §4 M5-13 |
| S9 | ITEM_GRADE | 修正 M2 起的錯位（NONE 0 … LOW 5） | 17 §1.3、§4 M5-14 |

## Milestone 6 實作決策（2026-12-05，依 U1／U20）

細節見 18 §7。

| # | 項目 | 決定 | 文件 |
|---|---|---|---|
| P1 | 資料來源 | 房間清單、PvpMatchResultTable 公式、復活時間、RP／AP 上限用 TW lua；等級 → PvP EXP 抽成 JSON | 18 §1、§7 M6-1 |
| P2 | 配對／公式戰 | 不在 v1（MatchType 一律 MT_NONE、沒有 PvP NPC）。client 能進的 FREE／PLAY 頻道原版就沒有獎勵；有獎勵的路徑已實作，但只能直接設定 RoomListID 測試 | 18 §2、§7 M6-2 |
| P3 | GS ↔ Center | 同一個行程內的 `PvpRoomManager`，ERM 往返同步呼叫 | 18 §7 M6-3 |
| P4 | DB | 結算同步寫 GUnitPVP 與 WriteUnitInfoToDB | 18 §5.4、§7 M6-4 |
| P5 | 照原版保留的行為 | 一般房間的隊伍 rating 是 0（期望值 0.5）、`END_GAME_NOT.m_iWinTeam` 一律 −1、房內 KRoomInfo 不填 channel class、結算後回 S_WAIT、離房不清 RoomListID | 18 §2、§7 M6-6／M6-7／M6-9／M6-10 |
| P6 | 修正的原版錯誤 | PUBLIC／NAME 的房主檢查用各自的 ACK id | 18 §7 M6-8 |
| P7 | 不做的功能 | 觀戰、重賽、道具模式掉落、復仇 buff、加成、耐久度、任務／稱號／公會／寵物／社群掛勾、統計、tournament 活動 | 18 §7 M6-11–M6-13 |

---

## A. 協定與網路

| # | 狀態 | 項目 | 來源 |
|---|---|---|---|
| A1 | ✅ | **逐封包的 HK 登入流程**：主線（argv → Channel ×3 → GS 連線／驗證 → UDP port check → 伺服器選擇 → 角色清單 → 選角 → 背包 → `EGS_STATE_CHANGE_FIELD` → `XS_VILLAGE_MAP`）已完成，見 **09**。分支 A1-a～A1-d 也都已完成（battle field／教學房另列 A13） | 09 |
| A1-a | ✅ | **取代 GASH 的本地驗證（使用者決定：本地帳號 + 自動建立）**：SQLite `account` 表存 ID + 密碼雜湊；首次登入（`!m_bIDVerified`）找不到 ID → 以 argv 密碼建立帳號（對應 `mup_create_global_user`），然後走 GENERAL_LOGIN（發 OTP）；密碼錯誤 → `EPUBLISHER_AUTHENTICATION_ACK{ERR_GASH_03}`（原本是 `ERR_GASH_12`，U5 改為 `ERR_GASH_03`） | 09 §9.1 |
| A1-b | ✅ | 跨 GS 重複登入（`RegUser` 回 `ERR_USER_REGISTRATION_00` + 舊連線 `E_KICK_USER_NOT(ERR_VERIFY_01)` → 雙方都下線）、`EGS_CHECK_MACHINE_ID`（base64 16 bytes + u16 hash 驗證 → Login 封鎖名單 `mup_get_add`）、`OnDeselectUnit` / `DBE_UPDATE_UNIT_INFO_ACK` 的 EventID 分派、回到伺服器選擇（`EGS_STATE_CHANGE_SERVER_SELECT` → `EGS_DISCONNECT_FOR_SERVER_SELECT` → `ELG_USER_DISCONNECT_*`）、換頻道 14 步（預約 15 s、容量保留 5%、OTP 換新、`DBE_CHANNEL_CHANGE_*`）。原版的 3 個缺陷與 TS 修正方式也一併記錄 | 09 §11 |
| A1-c | ✅ | 建角（`EGS_CREATE_NEW_UNIT_REQ` → `gup_create_unit` 等 4 個 SP → `mup_insert_MessengerSN` → `EGS_CREATE_UNIT_ACK`）、暱稱規則（cp950 1..12 bytes、`StringFilter.lua` 來自 client KOM、`IsInvalidMarkIn`）、暱稱檢查、今日建角數（上限 4，server -23 + client 都檢查）、刪角（公會會長不可刪、情侶不可刪、14 天名稱保留）、`__DELETED__` 改名、二次密碼（**HK 以 `SERV_DISABLE_SECOND_SECURITY` 關閉**，CREATE 直接回 OK）。預設技能表取自 `SkillData.lua`（愛德沒有資料）。原版缺陷見 A12 | 09 §12 |
| A1-d | ✅ | 選角封包組成（`EGS_SELECT_UNIT_1..5_NOT` 每個欄位 ← SP／GS 來源對照、`Query_GetInventory` 6 個 SP）、`OnAccountSelectUnitAck` 20 步伺服器端重算（等級／能力／SP 重算、最後位置修正、6→7 轉移在 1_NOT 之前）、錯誤路徑的 ACK 形式；進入村莊（沒有 `EGS_JOIN_FIELD_REQ`，由 `EGS_OPTION_UPDATE_REQ` + `EGS_FIELD_LOADING_COMPLETE_REQ` → `ERM_JOIN_FIELD_REQ` 觸發）、field sector 可見範圍（3×3×3、recv 上限 10/25/35、派對與好友不受限）。battle field／教學房另列 A13 | 09 §13 |
| A2 | ✅ | **使用者決定（U7）：不提供假時間**，一律用真實時間（UTC 儲存、UTC+8 輸出，D2）。只有 Channel 連線 #1 的 `ECH_VERIFY_ACCOUNT_ACK.m_wstrCurrentTime` 與 GS 的 `EGS_CURRENT_TIME_ACK` 會送時間給 client。影響：client 依真實日期選擇 KOM（`*_HK` 自 2013-07-20 生效 → 使用；`*_HK_1` 只在 2014-03-12～2014-03-20 09:59 生效 → 不會使用），即固定是「最新」的資產組合 | 05 §4.6、09 §2.2、§3 |
| A3 | ✅ | **UDP**：datagram 格式、系統封包 1–15、XPT 16–26、port check、P2P 連線測試、relay（CenterServer）協定與其安全問題、防拔線監控 → [10_udp.md](10_udp.md) | 10 |
| A3-b | ✅ | XPT 21–26 同步封包格式已整理（10 §2.3）：XPT 21 = `{i64 UnitUID, u32 FrameMoveCount}` + `u16 size(bit15 zlib)` block → `[ID][count][records]` 群組；使用者同步 = `u16 flags` 差分編碼（16 個欄位，每群組從全 0 開始）；NPC 同步 32 B + 選用 2 B；mini 9 B；寵物 26 B；婚禮 24 B 獨立 datagram；位置是相對 line 起點的截斷 half。附 `tools/udp_sync.py`（decode／selftest）。**Server 不需要解析**；relay 前綴 UID 檢查已決定採用（U10） | 10 §2.3 |
| A4 | ✅ | 02 的數值已對照原始碼與 x2.exe：金鑰等待 5000 ms、client 心跳 15 s、client 驗證失敗每 10 次的處理（`E_CHECK_SEQUENCE_COUNT_NOT`）都在 exe 中確認；server 驗證失敗上限依 config（GS 100、Channel 10）；key byte 1..255、SPI 1..65535（未設 seed 的 mt19937）。**新發現：client 收到 `E_ACCEPT_CONNECTION_NOT` 後會把 SPI 換成自己的隨機值，接收端兩邊都不看封包上的 SPI → TS server 必須忽略收到的 SPI** | 02 §2、§5、§6 |
| A5 | ✅ | 錯誤碼表 → [ref_errors.md](ref_errors.md)、`data/neterror_hk.tsv`（`tools/neterror.py`）。**HK 用的是 `Common/Neterror/NetError_def_TW.h`（1407 個，`SERV_SEPARATE_NET_ERROR`）**，不是根目錄的 `NetError_def.h`（舊版、少 40 個，`ERR_ACCOUNT_BLOCK_01..04` 的編號差 40）。檔案內沒有 `#ifdef`。client 顯示的繁中字串已與 x2.exe 的 `szErrorStrF` 表逐一比對（1407/1407 相同） | ref_errors |
| A6 | ✅ | Global 事件檔是無條件 include、內部只有註解掉的 `//#ifdef` → 所有國家編號相同；來源標記與 HK 使用狀況 → [ref_events_global.md](ref_events_global.md)（`tools/event_global.py`）。同時修正 `event_usage.py` 漏掉 client 的 `SendChPacket`／`SendChID`／`SendTRPacket`／`SendTRID`（7 個事件的 `sent_by` 補上 `X2Lib`：`ECH_VERIFY_ACCOUNT_REQ`、`ECH_GET_SERVERGROUP_LIST_REQ`、`ECH_GET_CHANNEL_LIST_REQ`、`ECH_DISCONNECT_REQ`、`ECH_SECURITY_AUTH_REQ`（HK 中是死碼：只在 ID/PW 登入畫面 `XS_LOGIN`）、`ETR_REG_UID`、`ETR_UNIT_DISCONNECT`） | 04 §1、ref_events_global |
| A7 | ✅ | CheckKom 完整流程（05 §5.1）：發行版 exe 沒有這段；2014 原版 client 啟動時 HTTP 取 `PatchPath.dat`→`checkkom.xml`（URL 是 Hudson 的 `PATCH_PATH`，未知），失敗 → 選角時送 `EGS_CLIENT_QUIT_REQ(ERR_CLIENT_QUIT_03)`，原版 server 會因此斷線。SHA 不符在 service build 不算錯；只有檔案打不開才送 1147；1147 不回 ACK 沒有任何影響 | 05 §5.1 |
| A8 | ✅ | 04 校對完成：§1 enum 名稱已對照 `Event.h`（`*_BEGIN` 是別名、不佔編號，SRV 第一個是 1325）；§3 補上與 08 §4 的對應（schema 可直接當 codegen 來源）與 2 個空序列化器；§5 以 schema 自動比對確認 HK/TW 只有 3 個結構欄位不同、TW 多 7 個結構，`m_iItemUID` 來自 `SERV_GOLD_TICKET`；§6 記錄 U6；§7 依 09 重寫（Channel 三次連線、只有 #1 帶時間 = A2） | 04 |
| A9 | ✅ | 03 校對完成：對照 `Serializer.cpp`/`ByteOrder.{h,cpp}` 與 x2.exe。更正：bool 讀取是 `== 1`（不是非 0）；有號 `long` 沒有 overload（schema 中 177 個都是 `unsigned long`）；單一 `wchar_t` 欄位 0 個；`double` 只有 2 個欄位；補上 HTON 規則與 3 個例外；巨集檔案改指 `server/client_defines_{hk,tw}.h`（741/743、1813/1814）；BeginReading/Writing 1222 個 | 03 |
| A10 | ✅ | **GS 版本字串**：client 送 `V4.0313.7`（`Config_HK_SERVICE.lua`），repo 的 `config_gs.ini` 是 `V4.0313.3`（比資產舊）。TS server 必須用 `V4.0313.7`，否則回 `ERR_CONNECT_00` | 09 §1 |
| A11 | ✅ | **TCP relay（TR）**：GS IP、port 9301 寫死；**沒有加密**，framing = `u16 LE len（含自身）` + KEvent；heartbeat = 3 bytes `03 00 00`（每 30 s）；`ETR_REG_UID{i64 UnitUID}`（15 s 內必須註冊、600 s 無封包斷線、同 UID 先到先贏）、`ETR_UNIT_DISCONNECT`；server 送出的都是 `EGS_*` event id（field 同步、聊天、裝備、寵物等 12 種），field 同步的上行走 GS 主連線。原版 3 個安全問題（REG_UID 無驗證、client 可注入內部 `ETR_*`、`m_sLimitOption` 未驗證）與 TS 修正建議見 09 §13.6 | 09 §13.6 |
| A12 | ✅ | **原版「不回 ACK」與「雙重 ACK」缺陷是否修正**（需要使用者決定）：(1) 建角／暱稱檢查／刪角／改名在伺服器群組路由對不到時完全不回 ACK，client 卡住到逾時（09 §12.0）——建議回明確錯誤碼；(2) `DBE_ACCOUNT_CREATE_UNIT_ACK` templet NULL 時送兩次 `EGS_CREATE_UNIT_ACK`——建議加 return；(3) `EGS_DELETE_SECOND_SECURITY_VERIFY_REQ` 比對失敗時送錯成 `EGS_DELETE_SECOND_SECURITY_ACK`（HK 關閉二次密碼，影響小）。(4) 選角時 `OnAccountSelectUnitAck` 失敗（例如體驗帳號超過等級 `ERR_GUEST_USER_02`）時已經轉到 FIELD_MAP，而且仍然送出半成品的 1..5_NOT——建議失敗時退回 SERVER_SELECT 並只送 ACK（09 §13.1）。這些都不影響正常路徑的 client 相容性 **→ 已決定：全部修正（U1）。** | 09 §12.0、§12.2、§12.7、§13.1 |
| A13 | ✅ | 研究完成（09 §13.7）。**使用者決定（U8）：第一版就實作 1 人地城房間的完整流程**，讓新角色（Lv1/EXP 0 → 自動進教學）可以正常玩教學地城。Battle field 採預設：選角時若 MapID 在 40000–40027，server 換成 `BattleFieldData.lua` 的 `RETURN_VILLAGE_ID`，不實作 battle field 封包。地城流程的協定研究另列 A18 | 09 §13.7 |
| A14 | ✅ | **TS 伺服器的程序配置**（需要使用者決定）：原版是 Channel／Login／Game／Center／Global 多個程序；GS 的 TR port 9301 寫死在 client，所以**同一個 IP 只能有一個 GS**（多頻道時每個頻道要不同 IP）。選項：單一 Node 程序內含所有角色（一個頻道，最簡單）／每個頻道一個程序並綁不同 IP **→ 已決定：單一程序、一個頻道（U3）。** | 09 §13.6 |
| A15 | ✅ | **UDP relay 安全修正**（需要使用者決定）：原版 relay 不驗證來源位址與 UnitUID 的對應（可冒用別人的 UID 攔截同步封包），`SP_RELAY` 可對任意 UID 注入封包。建議：只接受「UID 目前在本 server 的房間內且來源 IP = 其 TCP 連線 IP」的 `CONNECT_RELAY_REQ`，轉送對象限制在同房成員；正常 client 不受影響 **→ 已決定：採用（U2）。** | 10 §4.4 |
| A16 | ✅ | **密碼錯誤時的錯誤碼**（A1-a 已決定用 `ERR_GASH_12`，這裡只是確認）：HK client 對 `ECH_VERIFY_ACCOUNT_ACK` 的錯誤只顯示 `szErrorStrF` 的字串（`ERR_VERIFY_20` 例外：直接結束程式）。`ERR_GASH_12`（660）的字串是「請您關閉遊戲登入畫面，並進行GASH帳號升級，由Beanfun!專用程式登入遊戲…」，對本地帳號來說容易誤會。可選：維持 `ERR_GASH_12`（原版 Wrong_OTP 的對應）／`ERR_GASH_03`（600）「帳號不正確」／`ERR_GASH_02`（599）「帳號不存在」 **→ 已決定：`ERR_GASH_03`（U5）。** | ref_errors、09 §9.1 |
| A17 | ✅ | **CheckKom 回報的處理**（需要使用者決定）：2014 原版 client 連不到 patch HTTP 伺服器時，每次選角都會先送 `EGS_CLIENT_QUIT_REQ(ERR_CLIENT_QUIT_03)`，原版 server 會斷線 → 無法遊戲。建議：reason 03 只記 log，不回 ACK、不斷線；`EGS_KOM_FILE_CHECK_LOG_REQ` 只記 log、不回 ACK。替代方案：另架 HTTP 伺服器提供 `PatchPath.dat`／`checkkom.xml`（URL 未知，需要改 hosts；回應不是 XML 時 client 會當掉） **→ 已決定：兩者都做，預設忽略 reason 03，HTTP 伺服器為可選（U4）。** | 05 §5.1 |
| A18 | ✅ | **1 人地城流程（教學）**（U8）：已整理成 11_dungeon_flow.md——開房（`EGS_CREATE_TUTORIAL_ROOM_*`）、房間 FSM（INIT 1 … PLAY 6）、GAME_START、載入進度（10/30/80/100，100 需 UDP 自我連線測試成功）、STAGE／SUB_STAGE 封包順序、`GetNPCData`、NPC 生成／死亡、LEAVE_ROOM 回村莊、計時器（載入 60 s、剩餘時間每 5 s）。結論：1 人房**不依賴 relay**（client 檢查「relay 已連上或人數 1」，自我測試走本機位址），但建議照 10 §4.3 實作 relay 最小功能。剩下：END_GAME／結算／EXP／掉落屬於一般地城，日後另列；尚未實機驗證 | 11 |

## B. 資產與 client

| # | 狀態 | 項目 | 來源 |
|---|---|---|---|
| B1 | ✅ | 資產格式：**完成**。依 magic 分派（`.x`／`.y` 實際是 KSM／KME 或 DirectX `.X` bzip/txt/bin）；KME／KSM／KAC／XET／TET 位元組配置、`.X` token 串流與 D3DX MSZIP 怪癖、碰撞／攻擊 frame、貼圖選擇、線地圖（client 語意＋server 只用 `AddStartPos`）、粒子／XMeshPlayer 文法與執行期、`.fx` technique／pass 表。5 個解析工具對 HK 全部資產 errors 0。XET/TET 只有二進位版（Lua 版已移除） | 12 |
| B2 | ✅ | 逐鍵對照完成（05 §9.1）：server 讀取的鍵除 `m_bInventoryOnly`（B3）外都能從 kim 取得，數值原樣複製；套裝的合併規則（先登錄者勝出）兩邊相同，`MaxLevel` 重算 3,811/3,811 相同。發現原版 server bug：`"m_byDefMagicRelLV "` 鍵名多一個空白 → server 魔防關聯等級永遠為 0（399 個道具受影響），依 U1 修正 | 05 §9.1 |
| B3 | ✅ | 資料來源不存在：repo 與 HK 資產中沒有任何設定 `m_bInventoryOnly` 的資料，client 也沒有這個欄位，原始值只在正式機 `Item.lua`。TS 預設全部 `false`，另提供可選的 ItemID 覆寫清單（預設空）。被擋時原版只回空的 `EGS_CHANGE_INVENTORY_SLOT_ITEM_ACK` | 06 §2.4 |
| B4 | ✅ | 已查（不需實測）：三個鬆檔呼叫者都經過 `KLuaManagerProxy::DoMemoryNotEncrypt`（KOG 自製的文字表格解析器，不經 LuaJIT），所以本來就是文字檔；05 原本寫「必須是 bytecode」是錯的，已更正。失敗時都有預設值後備，只影響 client 本機設定，與 server 無關 | 05 §4.5 |
| B5 | ✅ | `SocketOptionForm.lua` 只有 client 使用，暫存器差異語意相同，不影響 server。孤立 SetID：162 個道具（18 個 SetID）不在套裝表，server 只記錄錯誤後略過；844 個套裝無道具引用，無影響 | 05 §9.1 |
| B6 | ✅ | `bdcap32.dll` 會在啟動時被刪除（`DeleteOtherFile`）；`item.kim` 的磁碟鬆檔也會被刪除 | 05 §4.1 |
| B7 | ✅ | 發行版 x2.exe 的 SPI 0 金鑰是 UTF-8 重編版；使用者已決定**只支援 cp949 那組（2014 原版 client）** | 02、08 §2.1 |
| B8 | ✅ | 完整清單見 06 §2.4（5 種 server、37 份共用 client 腳本，缺 `Item.lua`/`SetItem.lua` → B2）；搜尋順序見 06 §2.2（`cwd` 遞迴 → 依 `AddPath` 順序，先找到先用；根目錄與 `TW/` 同時部署時根目錄會優先 → 正式機只部署 `TW/`，C2 已驗證）。每個 server 都先載入 `Enum.lua`、`DungeonEnum.lua`，所以 `True`/`False` 在 ServerResource 腳本執行前就已定義 | 06 §2.2、§2.4 |

## C. Lua 執行環境

| # | 狀態 | 項目 | 來源 |
|---|---|---|---|
| C1 | ✅ | **已解**：`KNCSDK/Src/lua5.1.4/lstate.c` L157 讓 `lua_newstate` 預設 `LUA_ENCODING_UTF8`，server 從不改，所以 `luaL_loadfile` 一律要求並吃掉 BOM（沒有 BOM → `non-utf8 encoding`）。唯一沒有 BOM 的 `KFLOAT_FUNC.lua` 在 HK 不會載入（`SERV_CLIENT_SCRIPT` 未定義）。TS 先去 BOM 再載入，結果相同 | 06 §1.3 |
| C2 | ✅ | 以 HK `item.kim` 驗證：`TW/CashItemPrice.lua` 的 6,813 個 ItemID 全部存在於 HK client（根目錄版有 2,709 個不存在）；`DropTable` 1 vs 192、`RandomItemData` 53 vs 101 個不吻合。確認 HK = `ServerResource/TW/`。商城價格數值無法從 client 驗證（kim 中現金道具 `Price` = 0），沿用 TW 值 | 06 §2.4 |
| C3 | ✅ | `math.random` 要不要逐值相容 MSVC 的 `rand()`（LCG：`seed = seed*214013 + 2531011; return (seed>>16) & 0x7FFF`）。只影響 server 端 `PvPDropTable.lua` 一處；client 的隨機值不需要和 server 同步。**使用者決定：不需要**（用一般 PRNG） | 06 §4.3 |
| C4 | ✅ | `string.format('%d', 2^31)` 的差異：掃描結果 ServerResource 沒有任何 `format(` 呼叫；client 語料 18 個檔案的 `string.format` 都是 UI 元件名稱或 PvP 說明文字（參數都是小整數），而且都在 server 不會執行的地方。**不需要相容處理** | 06 §4.3 |
| C5 | ✅ | 06 抽查完成：config 第 1 行原文確認（`-- lua header. UTF-8 인코딩 인식을 위해 이 줄은 지우지 마세요.`）；`ipairs 16`、`print 8` 及其他函式計數重算一致；MSVC `rand` 與 Lua 5.1 `math.random` 公式對照 `lmathlib.c` L184 正確；`GSUserInventory.cpp` L793 正確。**更正**：L667/L696/L988 是 client 的 `LuaCommon/KLuaManager.cpp`，server 是 `Common/Lua/KLuaManager.cpp` L200/L224（bool）與 `.h` L309/L327（wstring，511 WCHAR 緩衝區）；巨集位置也分開標示 | 06 |

## D. 資料庫（07）

| # | 狀態 | 項目 | 來源 |
|---|---|---|---|
| D1 | ✅ | **`P_GSkill_New_UPD` 少逗號的 bug**（hksrc `GSGameDBThread.cpp` L6489、L9232；repo L11658、L16226）：原版的現金技能點到期時，技能不會被更新。**使用者決定：預設修正**，設定 `compat.skillExpireBug`（預設 `false`）設成 `true` 時重現原始行為 | 07 §6 |
| D2 | ✅ | 日期字串一律輸出 `YYYY-MM-DD HH:MM:SS`（style 120）。server／client 都只用 `KncUtil::ConvertStringToCTime` 解析（長度 ≥ 19、可接受毫秒），快照中的 SP 也全部是 120；無日期回 NULL；哨兵值 `2000-01-01 00:00:00`／`2050-01-01 00:00:00` 沿用（07 §2.2） | 07 §2.2 |
| D3 | ✅ | 本地計費的給點方式（**使用者決定：新帳號起始點數 + GM 補點**）：設定 `billing.initialCashPoint`（帳號建立時寫入餘額），另外提供 GM 指令／管理 CLI 為指定帳號加點 | 07 §4.4 |
| D4 | 🟡 | 421 個沒有原始碼的 SP，語意要從 C++ handler 反推（使用者決策：實作到該功能時才做）。**第 1 批（登入→進村莊）✅ → 13**：新工具 `sp_flow.py` 直接在原檔上走訪 handler（json 的 sites 行號已過時，舊清單漏了 18 個，含必要列 `gup_get_resurrection_stone_autopay`），共 117 個 SP（99 個無 SQL）；整理出必要資料列總表、空列預設值、iOK→NetError、`Query_SelectUnit` 回傳值被忽略的後果（`P_GSkillSlot_New_INS` 失敗會「成功」選角 → TS 改 `_05`）、SQLite schema 與建角交易。`sp_context.py` 修正：以 `;` 結尾的 log 也會結束 log 區塊（之前誤判 `gup_get_notecnt` 為必要列）。**後續批次**：PvP 初值（`GUnitPVP` 預設 rating／rank）、地城結算、物品操作，依功能實作時用 `sp_flow.py` 加進入點再做 **第 2 批前置**：新角色 PvP 初值查無來源 → 13 §4.5 整理限制，使用者決定 U11（rating 1000、K 200）。另補 Channel／Login 的 OTP SP 空列與失敗語意（13 §2.2、§9 #10–#13：原版 OTP 驗證 fail-open，依 U1 修正）。 | 07 §3.2、§4.2、09、13 |
| D5 | ✅ | 新工具 `tools/dbthread_reach.py` → `data/dbthread_reach_hk.json`：363 個 DB thread 事件全部有派送，其中 14 個沒有任何送出者（送出碼被註解或不存在），只有 4 個 SP 因此可以排除（07 §7.1）。送出者位於 GM 指令／停用功能內的情況不做靜態判斷，依 D4 原則實作時再看 | 07 §7.1 |
| D6 | ✅ | 4 個 SP 已比對（07 §3.2）：`mup_auth_user` 舊版（SQL 10 欄 vs C++ 12 欄，前 9 欄相同）；`mup_create_user` 相容但只被 `EGS_NEW_USER_JOIN_REQ` 使用，TS 版不開放；`mup_create_nx_user` 不相容但 HK 永遠不呼叫；`gup_get_tool_login_history` 沒有呼叫者。順帶更正 09 §5.2 的欄數（11 → 12） | 07 §3.2 |
| D7 | ✅ | 原版的 listen port 與 UDP port 都由 `P_LServerList_By_PublicIP_SEL` 從 DB 取得（不在 config）。HK 能確認的只有 Channel `202.80.109.178:9400`、ServerGroup 0、DB 名稱與 TR 9301；其餘 IP/port 只存在正式機 DB。TS 設定檔格式（TOML，單一程序一個頻道）已定義於 07 §4.3.1 | 07 §4.3.1 |
| D8 | ✅ | 2 個全形字元是 U+3000（IDEOGRAPHIC SPACE，cp949 `A1 A1`）與 U+266A（♪，cp949 `A2 DC`）。四張禁字表已逐字轉寫成 TS 常數（07 §5），並更正 ForCheat／ForMachineID 的描述 | 07 §5 |

## E. 文件校對（交叉驗證）

| # | 狀態 | 項目 |
|---|---|---|
| E1 | ✅ | 01 的計數已重算：檔案總數 14,602、副檔名計數相符；元件表改為 `.h`+`.cpp` 統一口徑（client 端 5 列數字更正）；每個伺服器專案 24 個設定（不是 39）；define 數改為「未註解／被註解」兩欄（537+124、163+21、49+25），並補上展開後 HK 741／TW 743 |
| E2 | ✅ | 02（A4）、03（A9）、04（A8）、06（C5）：四份文件都已包含各自的校對結果（02 §5 忽略 SPI、03 bool `== 1`／HTON／1222、04 SRV 1325／`SERV_GOLD_TICKET`／U6／三次連線、06 KLuaManager client／server 行號）；E3 再用 `doccheck.py` 把行號全部重驗一次 |
| E3 | ✅ | 新增 `tools/doccheck.py`（00「原始碼行號的基準」），對 00–13、99 檢查：連結、§ 交叉引用、99 項目、`ERR_*`／事件／SP 名稱、約 200 個原始碼引用的檔名與行號 → **全部通過**；`--ctx` 剩 17 個啟發式提示，已逐一人工確認是誤報。**更正**：09 `Odbc.cpp` L1129 → L1168（hksrc）、09 `TRUser.h` L46／`SendID` L224 是原檔行號 → 改成 hksrc L40／L217；02 `Session.cpp` L471 → 函式 L469、Insert L531；05／06／07／99 共 8 處沒寫明的 hksrc 行號補上基準或原檔行號；06 `lstate.h` L94 → L95；12 §8.4 同名規則更正（GameMajorXMeshPlayer 與 `_INT` 有 2 個同名樣板，以 `_INT` 為準；另有 2 個沒有被載入的 TrapingArrow 腳本）；13 §8 epoch 算式更正為 `946684800 − 8×3600 = 946656000`。`regen_all.sh` 全部重跑（8.5 分鐘，exit 0）：除了 `*_defines_*.h` 裡 3 個 cp949 字串常值恢復成原始位元組（舊檔被存成 U+FFFD）以外，所有 data／ref 輸出都與提交版相同；00 的數量（3386 事件、1950 結構、484／475 SP、117 SP、265／2265／232、477、1407）都與 ref 檔一致 |

## F. 已確認的事實（給使用者的備忘）

* **Bun 1.4.5** 可以用 `npm i bun` 安裝並執行（沙盒中已驗證）。
* **Lua VM**：wasmoon-lua5.1 1.18.13（使用者決策）能執行 HK 全部 4498 個反編譯腳本；載入器必須先去掉 BOM。
* **HK 伺服器**用 VS2003（`*_2003.vcproj` 的 `Release_HK`）建置，`time_t` 為 32 位元；client 用 VS2010 並定義 `_USE_32BIT_TIME_T`。
* **HK DB**：475 個 live SP；repo 只有 54 個的舊版 SQL 原始碼（07）。
* **HK 伺服器腳本** = `ServerResource/TW`（推論，見 C2）。
