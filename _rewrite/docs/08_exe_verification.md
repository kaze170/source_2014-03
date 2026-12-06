# 08 — 原始碼與發行版 x2.exe 的交叉驗證

> 目的：「完全 wire-compatible」的對象是 **HK 資產 repo 裡實際發行的 `data/x2.exe`**，不是原始碼本身。
> 這份文件記錄如何用 exe（加上 repo 附帶的 PDB 型別 `x2.exe.h` 與 Hex-Rays 反編譯 `x2.exe.c`）逐 byte 驗證 01–04 與 `ref_packets.md`，
> 並列出**原始碼與 exe 不一致、TS 實作必須以 exe 為準**的地方。

## 1. 驗證對象

| 項目 | 值 |
|---|---|
| 檔案 | `kaze170/Els_HK_2014-03-13` → `data/x2.exe`（另有 `data/x2.exe.h` PDB 型別 37.9 MB、`data/x2.exe.c` Hex-Rays 輸出 99.9 MB / 2.61M 行） |
| 大小 / SHA-256 | 14,793,728 bytes / `ebb0d5c00e125f8ae3653e11e206d83be189aacd9a2cf178cb053d7673e372ad` |
| PE | i386（0x14C），ImageBase 0x32830000，**TimeDateStamp 2026-11-04 00:58:19 UTC** |
| 建置來源 | 字串中的 log 路徑 `C:\Users\Administrator\Desktop\Game\els_source\Trunk\...`，以及 `KNCSDK\Include_2010\Serializer\Serializer.cpp`（assert 字串） |

**結論：這不是 2014 年的原版 exe，而是有人在 2026-11 用這份原始碼（HK 設定）重新編譯的版本。** 大部分行為與原始碼一致（見 §3），但編譯環境把原始碼轉成了 UTF-8，造成 §2 的差異。

## 2. ⚠️ 與原始碼不同、必須以 exe 為準的項目

### 2.1 SPI 0 預設金鑰（UTF-8 重編造成）

`KncSecurity/SecurityAssociation.cpp` L38-39 用 `Assign("임시로만드는키", 8)` 與 `Assign("해커들절대모를키", 8)` 這兩個韓文字串字面值當金鑰，取前 8 bytes。
原始檔是 cp949 編碼；重編時原始碼已轉成 UTF-8，所以 exe 內的 8 bytes 不一樣：

| | authKey（HMAC-MD5） | cryptoKey（DES） |
|---|---|---|
| 原始碼 cp949（原版 2014 client） | `c0 d3 bd c3 b7 ce b8 b8` | `c7 d8 c4 bf b5 e9 c0 fd` |
| **發行 x2.exe（UTF-8）** | **`ec 9e 84 ec 8b 9c eb a1`** | **`ed 95 b4 ec bb a4 eb 93`** |

驗證位置：`x2.exe.c` 的 `KSecurityAssociation::KSecurityAssociation()` 直接寫入 dword `0xEC849EEC, 0xA1EB9C8B` / `0xECB495ED, 0x93EBA4BB`；`.rdata` VA 0x33581F5C / 0x33581F74 也是同樣的 8 bytes。
在網路/加密相關程式碼（`KncSecurity`、`Socket`、`Serializer`）中，**只有這兩個字面值**含非 ASCII 字元（其餘都在註解或 log 字串裡），所以其他部分不受影響。
→ 已寫入 02 §2。**使用者決定以 2014 原版 client 為相容目標 → 預設 cp949 那組**；UTF-8 那組保留為非預設設定，供用這個 exe 實機測試。

### 2.2 Event ID

exe 的 `ENUM_EVENT_ID` 有 1326 個值，client 端原始碼有 1325 個，**所有同名項目的數值都相同（0 個不一致）**。
exe 多出的唯一名稱是 `EVENT_X2_STARTUP = 0x14`，它是客戶端內部用的列舉值，不會出現在 wire 上。

## 3. 已用 exe 確認與文件一致的項目

| 主題 | exe 中的證據 | 文件 |
|---|---|---|
| Serializer 不寫 tag | 1221 個 `BeginWriting/BeginReading` 呼叫的 `tagging` 參數**全部是 `false`**；`WriteTag` 只有在 `m_tagsEnabled` 時才寫 1 byte | 03 §1 |
| KEvent 序列化 | `SerializeHelper::PutInto(KSerializer*, const KEvent*)`：performer u32 → set 大小 u32 + i64 UID… → trace[0] i64 → trace[1] i64 → event id u16 → KSerBuffer | 03 |
| 壓縮 | `KSerBuffer::Compress` → `compress2(..., level 1)`；client 的 `SendPacket` 只有在 `bCompress_` 為真時才壓縮 | 03 |
| IV | `GenerateIV_Local`：8 個相同 byte，值為 `rand()%40 + 65` | 02 |
| ICV | `GenerateICV`：HMAC-MD5，`TruncatedFinal(..., 10)` | 02 |
| 序號視窗 | `IsValidSequenceNum`：seq ≠ 0，並且 seq > last；否則 `last - seq < 32`，且 replay mask 中對應的 bit 尚未設定 | 02 |
| GetPayload 最小長度 | `m_bsBuf.size() < 0x19`（25）→ 失敗；這只是粗略的下限，真正合法的最小 frame 是 SPI 2 + seq 4 + IV 8 + 一個 DES block 8 + ICV 10 = 32 bytes（不含長度前綴） | 02 |
| 心跳 | `KSession::Tick`：`now - m_dwHBTick > 0x3A98`（15000 ms），而且要先 `m_bAuthKeyRecved` 才送 | 02 |
| 接收緩衝 | `KOVERLAPPED::m_pBuffer[65536]` | 02 |
| `datai%03d.kom` 會先於 `data%03d.kom` 載入；exe 裡沒有 `dataINT` | 字串掃描 | 05 |
| HK 版本專屬欄位 | 例：`KItemInfo` 沒有 TW 才有的 `m_iGoldTicketKeyUID`；`KEGS_VERIFY_ACCOUNT_ACK` 的欄位依序為 `m_iOK, m_kAccountInfo, m_cHackingUserType, m_wstrAdURL, m_bSex, m_uiAge, m_uiNexonSN, m_wstrClientIP, m_uChannelCode, m_wstrChannelUserID` | 04 / ref_packets |

## 4. 封包 wire 格式逐 byte 驗證（`tools/exe_wire_check.py`）

### 4.1 方法

* 把每個結構**完全攤平**成 wire 原語序列：`1/2/4/8`（定長數字）、`W`（wstring）、`A`（std::string）、`C`（容器：u32 count + 元素）。巢狀結構會遞迴展開，容器視為一個單位。
* **原始碼端**：`data/packet_schema_hk.json` 的 `order` 加上欄位型別（typedef 會先解開）。
* **exe 端**：`x2.exe.c` 中的 `SerializeHelper::GetFrom(KSerializer*, T*)`（client 讀取＝S→C 封包）與 `PutInto(KSerializer*, const T*)`（client 寫出＝C→S 封包）。
  * **大小的權威是 Hex-Rays 印出的引數型別**。Hex-Rays 只有在運算式型別與被呼叫 overload 的參數型別不同時才會印 cast，所以「cast 型別，否則運算式的宣告型別」就是編譯器實際選用的 overload。這比 PDB 成員名稱更可靠，因為 PDB 版面已經過時：`KUnitInfo`、`KRoomUserInfo` 等結構在 PDB 中會比實際短，尾端欄位以 `obj[1].xxx` 或指標運算存取。
  * `Put(short/ushort/int/uint/float)` 被 ICF 合併成同一個函式，在反編譯結果中一律顯示為 `(ByteOrder *)`，此時改用成員型別判斷大小；`Put(ByteOrder **)` 是 `std::string` 版本。
  * 內嵌的容器迴圈（`ReadAndCheckTag(eTAG_VECTOR/MAP/...)` 後面接 count 讀取）記為 `C`。迴圈內的元素讀取不是以 `obj` 為根，所以會略過；Hex-Rays 可能把迴圈後的程式碼（`LABEL_n`）印在迴圈本體之前，工具對此也能處理。
  * 遇到 `GetRange<...>` 與容器樣板時，以括號配對解析，沒有巢狀深度限制。
* 執行：`python3 _rewrite/tools/exe_wire_check.py /tmp/assets/data/x2.exe.c /tmp/assets/data/x2.exe.h _rewrite _rewrite/data/exe_wire_check_hk.json`（約 2 秒）。

### 4.2 結果（HK，排除 `side == server` 的結構）

| 檢查 | 數量 | 結果 |
|---|---|---|
| **client 會讀取的結構（GetFrom）** | 953 | **953 個逐 byte 完全相同**，0 個不同，0 個無法解析 |
| **client 只寫出的結構（只有 PutInto）** | 64 | **64 個完全相同** |
| 全部 PutInto（第二次獨立檢查） | 1014 | 994 個相同；20 個有差異，見下方 |
| 原始碼中有、exe 中完全沒有序列化函式 | 17 | 見 §4.3 |
| 原始碼 PUT 與 GET 順序不一致 | 0 | HK、TW 都是 0（`packet_schema_*.json` 的 `problems`） |

PutInto 的 20 個差異全部來自內含 `KUnitInfo`、`KRoomUserInfo` 或 `KUserPShopAgencyInfo` 的結構。這三個結構的 PutInto 尾端在 PDB 版面之外，以 `Put(ks, obj[1].m_iOwnerUserUID)`（Hex-Rays 省略了窄化 cast）、`BYTE5(...)`、`*(ByteOrder **)&...` 等形式存取，無法從文字判斷大小。**這 20 個結構的 GetFrom 都已逐 byte 驗證相同**，而且原始碼的 PUT 與 GET 順序一致，因此屬於反編譯假象，不是實際差異。

**結論：`ref_packets.md` 與 `packet_schema_hk.json` 對 HK x2.exe 是 wire-exact 的，可以直接拿來產生 TS codec。**

### 4.3 exe 中沒有獨立序列化函式的 17 個結構

| 結構 | 狀況 |
|---|---|
| `KEGS_ENTRY_POINT_GET_CHANNEL_LIST_ACK` | Handler 存在（`CX2StateServerSelect`）。它的 GetFrom 在 0x32A425C0，但 PDB 名稱被 ICF 換成 `GetFrom(ks, std::allocator<..KChannelInfo..>*)`。內容是 map<int,KChannelInfo> ×2 加上 map<int,KChannelBonusInfo> ×2，即 `CCCC`，**與原始碼相同** |
| `KEGS_GET_WISH_LIST_ACK` | Handler 存在（`CX2CashShop`）。單一 `map<int,int>`，結構的 GetFrom 與容器 helper 被合併，wire 等同 `C` ✓ |
| `KEGS_GET_MY_BANK_INFO_ACK` | Handler 存在（`CX2UIPrivateBank`）。單一 `map<UidType,KInventoryItemInfo>`，同上 ✓ |
| `KECH_GET_SERVERGROUP_LIST_NOT`（`CX2StateServerSelect`）、`KEGS_CHANGE_RANDOM_QUEST_NOT`、`KEGS_UPDATE_CODE_EVENT_NOT`（`CX2State`）、`KEGS_CUBE_IN_ITEM_MAPPING_NOT`、`KEGS_EXPAND_BANK_SLOT_NOT`（`CX2UIInventory`）、`KEGS_FRIEND_POSITION_UPDATE_NOT`（`CX2Community`）、`KEGS_UPDATE_AUTO_PARTY_BONUS_INFO_NOT`、`KEGS_UPDATE_DUNGEON_STATUS_NOT`（`CX2PartyManager`） | **（A8 更正）Handler 存在**。舊版本表說「exe 中沒有引用 event 名稱」是錯的：event 名稱是 enum，不會以字串出現。這 8 個結構的 GetFrom 都被 ICF 合併，PDB 名稱被換成其他容器型別（例如 `GetFrom(ks, std::set<int>*)`），所以名稱比對找不到。已看過函式本體：`EXPAND_BANK_SLOT_NOT` 讀 `map<int,int>` + `int` + `int`，`UPDATE_CODE_EVENT_NOT`／`UPDATE_DUNGEON_STATUS_NOT` 讀 `map<int,bool>`，`CHANGE_RANDOM_QUEST_NOT` 讀 `map<int,int>`，都**與原始碼相同**；其餘 4 個是單一 map 欄位，wire 等同 `C`。server 送這些事件時要照 schema |
| `KEGS_BOSS_FIELD_LOG_NOT`、`KEGS_BUFF_SKILL_INFO_CONVEY_NOT` | exe 中沒有 handler、也沒有 dispatch 的 case，HK client 不處理這 2 個事件。server 可以不送 |
| `KDungeonNextStageData`、`KEGS_JOIN_PARTY_INVITE_DENY_NOT`、`KItemQuantityUpdate`、`KKeyboardMappingInfo` | 沒有 event 使用，或只在 server 內部使用 |

## 5. PDB 型別比對（`tools/exe_crosscheck.py`，參考用）

* 1029 個結構中，907 個欄位完全相同，15 個名稱或順序不同，107 個型別寫法不同（typedef 雜訊），5 個在 exe 中不存在。
* 有 10 個 `KEGS_*` 結構多出 `gapXXX[16]`，因為 PDB 版面過時，例如 `KEGS_CREATE_UNIT_ACK`、`KEGS_JOIN_ROOM_NOT`。
* **PDB 版面不可信，wire 格式請以 §4 為準。** 例如 PDB 中的 `KUnitInfo` 結束於 `m_iExchangeCount`，但序列化程式碼之後還有 `u8, u32, u8, i64, bool, u8`，與原始碼的 `SERV_NEW_YEAR_EVENT_2014` 加上 `SERV_EVENT_CHECK_POWER` 欄位一致。
* 以名稱比對序列化順序：1902 個相同，64 個不同（都是內嵌容器、PDB 名稱漂移造成的假象）。這是舊方法，已被 §4 取代。

## 6. 重跑

```bash
# 只需要 exe 三個檔案（不必取全部資產）
git clone --filter=blob:none --no-checkout --depth 1 https://github.com/kaze170/Els_HK_2014-03-13 /tmp/assets
cd /tmp/assets && git sparse-checkout init --no-cone && git sparse-checkout set /data/x2.exe /data/x2.exe.c /data/x2.exe.h && git checkout
cd /home/user/source_2014-03
python3 _rewrite/tools/exe_wire_check.py  /tmp/assets/data/x2.exe.c /tmp/assets/data/x2.exe.h _rewrite _rewrite/data/exe_wire_check_hk.json
python3 _rewrite/tools/exe_crosscheck.py  /tmp/assets/data/x2.exe.h _rewrite _rewrite/data/exe_crosscheck_hk.json /tmp/assets/data/x2.exe.c
```
