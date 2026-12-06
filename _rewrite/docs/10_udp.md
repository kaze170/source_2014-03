# 10 · UDP：port check、P2P、relay（A3）

來源（HK 樹）：client `KTDXLIB/KTDNUDP.{h,cpp}`、`X2Lib/X2UDPPacket.h`、`X2Lib/X2FrameUDPPack.cpp`、`X2Lib/X2Room.cpp` L66；server `KncWX2Server/Common/Socket/KTDNUDP.{h,cpp}`（與 client 同名但實作不同）、`Common/Socket/LBSUdpEcho.cpp`、`Common/NetLayer.cpp`、`Common/BaseServer.cpp` L599、`CenterServer/InteriorUdpSession.*`。

## 1. 誰開 UDP、用哪個 port

| 端 | socket | port |
|---|---|---|
| Client | 一個 `CKTDNUDP`（`X2StateStartUp` L64 `ResetGameUDP(GetGameP2PPort())`） | `rand() % 1000 + 8000`（8000–8999，X2Main L800），綁在本機 IP 清單的第 `m_MyIPIndex` 個 |
| 每個 server 程序（Channel／Login／Game／Center…） | `KNetLayer::m_kLBSUdpEcho`（`InitNCUDP(m_usNCUDPPort)`，BaseServer L599） | `m_usNCUDPPort`：來自 LogDB 伺服器清單（`P_LServerList_*` 的 `m_usNCUDPPort` 欄位），0 = 不開 |
| （未使用） | `KNetLayer::m_kUdpEcho` | `SetUdpEcho(port)`；HK 的所有 config 都沒有呼叫 → 不開 |

實際上被 client 用到的只有兩種：
* **GS 的 NCUDP port**：`EGS_CONNECT_ACK.m_UDPPort`（GSUserFunction L2654）→ port check（09 §5.4）。
* **CenterServer 的 NCUDP port**：房間／battle field／派對資訊中的 `m_wstrUDPRelayIP`（= Center 的 `NetCommon::GetLocalIPW()`）+ `m_usUDPRelayPort`（= Center 的 NCUDP port）→ relay。

client 收到 `KRoomInfo.m_wstrUDPRelayIP/m_usUDPRelayPort` 後（X2Room L1783；battle field X2State L7765、L9502）呼叫 `CX2Room::ConnectRelayServer` → `SetMyUIDAndRelayIPAddressAndPort(UnitUID, ip, port)` → `DisconnectToRelay()` → `ConnectTestToRelay()`。

## 2. Datagram 格式

```
u8   ID            // CKTDNUDP::SYSTEM_PACKET（1..15）或 X2_PACKET_TYPE（16..）
...  payload       // #pragma pack(1) 的 raw struct，x86 原生順序 = little-endian
```

* **沒有加密、沒有 checksum 欄位、沒有序號**（只有 OS 的 UDP checksum；server 設 `UDP_CHECKSUM_COVERAGE`）。
* 與 TCP 的 KSerializer（big-endian）不同，**UDP 的整數全部是 little-endian**；`u_long` 型別的 IP 欄位是 `sin_addr.S_un.S_addr` 原值（= 網路順序，記憶體中依序就是 a.b.c.d 四個 byte）。port 欄位是主機順序（LE）。
* Client 收包上限 **508 bytes**（`CKTDNUDP_MTU_MAX`）；超過、或長度為 0 → 丟棄。server 收包上限 2048 bytes（`RECV_BUFFER_SIZE`）。
* `ID` 是 `char`，收到後直接 switch；長度不足 `sizeof(struct)` 的封包被丟棄（`< sizeof` 檢查）。

### 2.1 系統封包（`CKTDNUDP::SYSTEM_PACKET`）

| ID | 名稱 | payload（LE） | 方向 |
|---|---|---|---|
| 1 | `SP_CONNECT_TEST_REQ` | `i64 m_UID, bool m_bInternalIP`（9 B） | peer ↔ peer |
| 2 | `SP_CONNECT_TEST_ACK` | `i64 m_UID, bool m_bInternalIP`（9 B） | peer ↔ peer |
| 3 | `SP_DEFENCE_PORT` | `bool bDummy`（1 B） | client → 自己的外部位址（NAT 保活，每 30 s） |
| 4 / 5 | `SP_RETRY_INTERNAL_CONNECT_REQ/ACK` | — | 兩端都忽略 |
| 6 | `SP_CONNECT_RELAY_REQ` | `i64 m_UID, u32 m_dwStamp, u32 m_dwTimestamp`（16 B）+ 可選的內層封包 | client → relay |
| 7 | `SP_CONNECT_RELAY_ACK` | `i64 m_UID, u32 m_dwStamp, u32 m_dwTimestamp`（16 B） | relay → client |
| 8 | `SP_RELAY_SET_UID_LIST_REQ` | `i64 m_UID, u32 m_dwStamp, u32 m_dwTimestamp, u8 n, i64 uids[n]`（17 + 8n B）+ 可選的內層封包 | client → relay |
| 9 | `SP_RELAY_SET_UID_LIST_ACK` | `i64 m_UID, u32 m_dwStamp, u32 m_dwTimestamp`（16 B） | relay → client |
| 10 | `SP_RELAY_PRECONFIG` | `i64 m_UID`（8 B）+ 內層封包 | client → relay（送給預先設定好的名單） |
| 11 | `SP_RELAY` | `i64 m_UID, u8 n, i64 uids[n]`（9 + 8n B）+ 內層封包 | client → relay（指定名單） |
| 12 | `SP_CONNECT_CHECK_REQ` | `i32 m_iHeartBeatUID` | relay → client（防拔線，§5） |
| 13 | `SP_CONNECT_CHECK_ACK` | `i64 m_iUnitUID, i32 m_iHeartBeatUID` | client → relay |
| 14 | `SP_HEART_BEAT_REQ` | `i32 m_iHeartBeatUID` | relay → client（防拔線，§5） |
| 15 | `SP_HEART_BEAT_ACK` | `i64 m_iUnitUID, i32 m_iHeartBeatUID` | client → relay |

**內層封包** = 另一個完整的 `[u8 ID][payload]`（通常是 §2.2 的 XPT 封包）。relay 把它**原封不動**送給名單上每個 UID 的登記位址，所以收件端看到的就像是直接從 peer 收到的封包（來源位址是 relay）。

### 2.2 遊戲封包（`X2_PACKET_TYPE`，`XPT_BASIC = SP_END = 16`）

| ID | 名稱 | 誰處理 |
|---|---|---|
| 16 | `XPT_BASIC` | — |
| 17 | `XPT_PORT_CHECK_REQ` `{i64 m_UserUID, u_long m_InternalIPAddress, u16 m_usInternalPort}`（14 B） | **GS**（09 §5.4） |
| 18 | `XPT_PORT_CHECK_ACK` `{u_long m_IPAddress, i32 m_Port}`（8 B） | client |
| 19 / 20 | `XPT_PING_TEST_REQ {i64 UnitUID, u32 SendTime}`／`_ACK {i64 UnitUID, u32 SendTime, bool bIgnoreAck}` | peer ↔ peer |
| 21 | `XPT_UDP_PACKET_PACK`：`{i64 m_iUnitUID, u32 m_dwFrameMoveCount}` + 多個 `u16 size（bit15 = zlib 壓縮）+ data` 區塊 | peer ↔ peer（每幀的同步資料打包） |
| 22 | `XPT_UNIT_NPC_SYNC_PACK` | peer ↔ peer |
| 23 | `XPT_UNIT_NPC_MINISYNC_PACK` | peer ↔ peer |
| 24 | `XPT_UNIT_PET_SYNC_PACK` | peer ↔ peer |
| 25 | `XPT_UNIT_USER_SYNC_PACK` | peer ↔ peer |
| 26 | `XPT_UNIT_USER_SYNC_PACK_FOR_WEDDING_HALL` | peer ↔ peer |

（`SERV_KTDX_OPTIMIZE_UDP_PACKET_PACK` 在 HK 有定義，所以有 21、23，沒有 `*_FIRST_SYNC_PACK_BY_BATTLE_FIELD`。）

**Server 只解析 17**；其餘 XPT 封包只會經過 relay 原樣轉送。21～26 的打包格式見 §2.3（A3-b）。

### 2.3 同步封包格式（XPT 21–26，A3-b）

來源：`X2Lib/X2UDPPacket.{h,cpp}`、`X2FrameUDPPack.{h,cpp}`、`X2Game.cpp` `Handler_P2P_*`（L808–990）與 XPT 21 解包（L1200–1340）、`X2GUUser.cpp` `SendFrameData`（L21452）、`X2GUNPC.cpp` `SendPacketImmediateForce`／`SendMiniSyncPacket`（L25490–25605）、`X2Pet.cpp` L3790、`KTDXLIB/KTDXCommonFunc.h` `floatToHalf`。HK client 會影響格式的 define：`SERV_9TH_NEW_CHARACTER`、`X2OPTIMIZE_NPC_NONHOST_SIMULATION`、`SERV_PET_SYSTEM`、`SERV_OPTIMIZE_CHOOSE_FASTEST_HOST_ENHANCE` 有定義；`ACTIVE_KOG_GAME_PERFORMANCE_CHECK` 沒有定義。`SERV_KTDX_OPTIMIZE_UDP_PACKET_PACK`、`X2OPTIMIZE_USER_USER_PUSH_PASS_SYNC` 在原始碼中是「註解掉的 #ifdef」，等於一律生效。全部是 `#pragma pack(1)`、little-endian。

**Server 不需要解析這些封包**：relay 只看 relay 標頭（§4.2–4.3），payload 原樣轉送。這一節的用途是 (1) 讓 TS 版測試 client／機器人能和原版 client 同房；(2) 抓包除錯；(3) 下面「安全」一段的選用檢查。

#### 2.3.1 XPT 21 `XPT_UDP_PACKET_PACK`（每個 client 每幀 1 個）

```
i64  m_iUnitUID          // 送出者自己的 UnitUID（GetMySlotUID）
u32  m_dwFrameMoveCount  // 送出者的幀計數，每次 CX2Game::OnFrameMove +1
重複到 datagram 結尾：
  u16  size              // bit15 = 1 → 後面的 (size & 0x7FFF) bytes 是 zlib compress() 的結果；size 0 → 跳過
  u8[] block             // 解壓縮後（上限 508 bytes）是一串「群組」
群組：
  u8   ID                // 22 / 23 / 24 / 25；ID ≤ 21 → 停止解析這個 block；未知 ID → 丟棄 block 剩餘部分
  u8   count             // 1..255
  record × count         // 格式依 ID，見下
```

* 送出端（`CX2FrameUDPPack`）：同一幀內連續加入同 ID 的記錄時合併到同一個群組（count +1）；一個 block 放不下時先嘗試把這個 block 壓縮（壓縮後沒有變小就不壓），再開新 block；整個 datagram 放不下時先送出（flush）再開新的 datagram。每幀結束時 `FlushFrameUDPPack` 把最後一個 block 壓縮（有變小才用）後 `BroadCast(21, …)`。payload 上限是 `EstimateEffectiveMTUSize()`（KTDNUDP L2981）：沒有走 relay 的 peer → 508 − 1；relay 名單已同步 → 508 − 10；未同步 → 508 − (3 + 8 × 名單人數)，預留 relay 標頭的空間。
* 只有前綴（12 bytes）而沒有任何 block 時不送。
* 接收端：NPC 類（22、23）只有在 `m_iUnitUID == 房主 slot UID` 時才套用（仍會解析以跳過）；使用者類（25）套用到 `m_iUnitUID` 那個角色。

#### 2.3.2 ID 25 `XPT_UNIT_USER_SYNC_PACK`：`KDYNAMIC_UNIT_USER_SYNC`（差分編碼）

每筆記錄 = `u16 flags` + 依 bit 順序出現的欄位：

| bit | 欄位 | 型別 | 內容 |
|---|---|---|---|
| 0 | m_ucNowState | u8 | 狀態 ID |
| 1 | m_ucNowAction | u8 | 動作 |
| 2 | m_cStateChangeNum | i8 | 狀態切換計數 |
| 3 | m_usPosX | half | `x − LineData[lastTouch].startPos.x`（line 不存在時是絕對值） |
| 4 | m_fPosY | f32 | 絕對 y |
| 5 | m_usPosZ | half | `z − startPos.z` |
| 6 | m_ucLastTouchLineIndex | u8 | 最後接觸的 line map 索引 |
| 7 | m_fNowHp | f32 | 目前 HP（不是百分比，名稱沿用舊版） |
| 8 | m_fNowMp | f32 | 目前 MP |
| 9 | m_cEncodedData | u8 | `0x80` 面向右、`0x40` frame stop、`0x20` direct change、`0x03` 覺醒（hyper mode）次數；bit 2–4 不用 |
| 10 | m_sEncodedDataFromCannonBallCountAndEtc | i16 | 整個值 = 砲彈數（Chung）／DP（Add）。HK 有 `SERV_9TH_NEW_CHARACTER`，所以是 2 bytes、不做位移 |
| 11 | m_usRandomTableIndex | u16 | 亂數表索引 |
| 12 | m_ucHitCount | u8 | 打中次數 |
| 13 | m_ucHittedCount | u8 | 被打次數 |
| 14 | m_ucNumOfDeBuff | u8 | debuff 數 |
| 15 | m_dwRelativePos | u32 | 每個房間 slot 2 bits（`(v >> slot*2) & 3`，1／2 = 對方在左／右，用於推擠判定） |

完整記錄最多 2 + 32 = 34 bytes。`half` = IEEE 754 binary16，`floatToHalf` 是**截斷**（不四捨五入），太小的值直接變 0、溢位變 ±Inf。

差分規則：
* 送出端每次 `SendFrameData` 從一個**全 0** 的 `kLastSync` 開始，每筆記錄只寫出和前一筆不同的欄位（第一筆和全 0 比較，所以值為 0 的欄位也會省略）。
* 接收端每個群組從全 0 開始（`Reset()`），逐筆把出現的欄位覆寫進同一個結構，省略的欄位沿用前一筆的值。
* 如果加入記錄時 datagram 已滿（`AddFrameUDPPack_IDPack(..., true)` 回 false），送出端用「全欄位」重新序列化這筆記錄，放進新的 datagram。
* 原版的小缺陷：如果在同一幀中途只是「壓縮目前 block、開新 block」，下一筆仍是相對 `kLastSync` 的差分，但接收端在新群組會從全 0 開始，省略的欄位會被當成 0。TS 實作若要和原版互通，送出端建議每個群組的第一筆都寫全欄位（接收端照原版規則即可）。

幀對應：群組有 N 筆時，第 u 筆（0 起算）屬於幀 `FrameMoveCount + u + 1 − N`（結果 < 0 時當 0），所以最後一筆就是 `m_dwFrameMoveCount` 這一幀。正式版 `m_bUdpPacketOverlap = true`（`X2Main.cpp` L662，只有非 `_SERVICE_` 能用 Lua 關掉），每幀會把上一幀的記錄再送一次，所以一般一個群組有 2 筆以上。

#### 2.3.3 ID 22 `XPT_UNIT_NPC_SYNC_PACK`：`KDYNAMIC_UNIT_NPC_SYNC`（只有房主送）

固定 32 bytes + 0～2 個選用 byte：

| offset | 欄位 | 型別 | 內容 |
|---|---|---|---|
| 0 | m_iUnitUID | i32 | NPC UID（Center 發的，11 §3.4） |
| 4 | m_stateChangeParts | u8 | 低 4 bits `stateChangeNum`、高 4 bits `stateModifyNum`（MSVC 位元欄位由低位開始） |
| 5 | m_usNowSpeedX | half | 速度 x |
| 7 | m_usNowSpeedY | half | 速度 y |
| 9 | m_fNowHP | f32 | 目前 HP |
| 13 | m_usNowMP | half | 目前 MP |
| 15 | m_cNowState | i8 | 狀態 ID |
| 16 / 18 / 20 | m_usPosX/Y/Z | half × 3 | 相對 `LineData[lastTouch].startPos` 的 x、y、z |
| 22 | m_ucLastTouchLineIndex | u8 | |
| 23 | m_cMindFlag | u8 | `0x80` 面向右、`0x40` 回到原位中（come back）、`0x20` 有反應狀態、`0x10` 腳在 line 上、`0x08` 有目標、`0x07` mind flag（送出端固定 0） |
| 24 | m_usRandomTableIndex | u16 | |
| 26 | m_usDefenceRandomTableIndex | u16 | |
| 28 | m_dwRelativePos | u32 | 每個 slot 2 bits |
| 32 | （`0x20` 時）反應 byte | u8 | 低 7 bits = 反應對象的 slot index，bit7 = relax check |
| +1 | （`0x08` 時）目標 byte | i8 | 目標玩家的 slot index |

結構體本身是 35 bytes（最後 3 個 char 是反應 index／flag／目標 index），序列化時只寫前 32 bytes 再依 flag 附加。

#### 2.3.4 ID 23 `XPT_UNIT_NPC_MINISYNC_PACK`：`KDYNAMIC_UNIT_NPC_MINISYNC`（9 bytes，只有房主送）

`i32 m_iUnitUID, u32 m_dwRelativePos, i8 m_cTargetUnitIndex`。目標或相對位置有變化、但不需要完整同步時送出。

#### 2.3.5 ID 24 `XPT_UNIT_PET_SYNC_PACK`：`KXPT_UNIT_PET_SYNC`（26 bytes，寵物主人送）

`i64 unitUID`（**主人**的 UnitUID）、`i8 nextState`、`half usNowSpeedX`、`half usNowSpeedY`、`half fNowMP`（固定 `floatToHalf(100) = 0x5640`）、`i8 nowState`、`half ucPosX/Y/Z`（相對 line 起點）、`u8 lastTouchLineIndex`、`bool bIsRight`、`u16 m_usRandomTableIndex`（送出端 `rand() % RANDOM_NUMBER_COUNT`）。接收端要求剩餘長度 ≥ `26 × count`。

#### 2.3.6 ID 26 `XPT_UNIT_USER_SYNC_PACK_FOR_WEDDING_HALL`（獨立 datagram，24 bytes）

不經過 XPT 21，直接 `BroadCast(26, …)`：`i64 m_iUnitUID, i8 m_StateID, i8 m_StateChangeNum, f32 m_fPosX, f32 m_fPosY, f32 m_fPosZ, u8 m_LastTouchLineIndex, bool m_bIsRight`。接收端要求長度剛好 24。只在婚禮會場使用，第一版不會出現。

#### 2.3.7 XPT 19／20（ping）在 HK 的大小

`ACTIVE_KOG_GAME_PERFORMANCE_CHECK` 未定義：REQ = `i64 m_UnitUID, u32 m_SendTime`（12 bytes）；ACK 多一個 `bool m_bIgnoreAck`（`SERV_OPTIMIZE_CHOOSE_FASTEST_HOST_ENHANCE`，13 bytes）。client 用來量 peer 間 ping，結果用 `EGS_UDP_PING_SCORE_NOT` 回報給 server（換房主用）。

#### 2.3.8 安全（relay 前綴檢查，U10）

接收端完全信任 XPT 21 前綴的 `m_iUnitUID`，所以同房的玩家可以在 payload 中冒充別人（使用者同步）或冒充房主（NPC 同步）。U2 的 relay 規則只綁定 relay 標頭的 UID 與來源位址。relay 可以多做一個很便宜的檢查：被轉送的內層封包（§4.3「送出內層原始 bytes」）第 1 byte 若是 21，接著的 8 bytes（i64 `m_iUnitUID`）必須等於送出者綁定的 UID，否則丟棄；直接 P2P（不經 relay）的封包 server 管不到。**已決定（99 U10）採用，不提供關閉選項。**

## 3. Port check（GS）

見 09 §5.4。補充：server 端的 `KLBSUdpEcho::_ProcessRecvData` 只處理 ID 17；長度必須**剛好** 14 bytes。ACK 送回 UDP 來源位址。

## 4. P2P 與 relay（CenterServer）

### 4.1 Client 的 peer 管理

* 進房後（X2Room L257／L303）對每個成員 `AddPeer(UnitUID, 外部 IP/port, 內部 IP/port)`，資料來自各成員 `KUnitInfo` 的 `m_wstrIP/m_usPort`（client 端存成 `UnitData.m_IP/m_Port`）（= GS 在 port check 記下的 UDP 來源位址）與 `m_wstrInternalIP/m_usInternalPort`（port check REQ 內 client 自報的位址）；自己也是一個 peer（UID = 自己）。然後 `ConnectTestToPeer()`。
* `ConnectTestToPeer`（每 0.5 s 重跑，直到全部成功）：對每個 peer 送 `SP_CONNECT_TEST_REQ{myUID, bInternal}`；有內部位址且與外部不同時，偶數次改送內部位址。外部最多 40 次（`KTDX_MAX_P2P_CONNECT_TEST_COUNT`），內部最多 5 次。
* 收到 `SP_CONNECT_TEST_REQ` → 回 `ACK{myUID, 同樣的 bInternal}`，並把該 peer 的位址更新成來源位址；收到 `ACK` → 該 peer 標記 `P2PCONNECT_EXTERNAL`／`INTERNAL`，**關掉 relay**。
* 預設模式下，還沒連上的 peer 一開始就走 relay（`_SetUseRelay(true)`）；`SetUDPMode`（client Lua config，HK 沒設定）可以強制全 P2P 或全 relay。
* 350 s 沒有任何封包的 peer 會被移除（兩端都一樣）。

### 4.2 Relay 協定（client 端）

狀態：`DISCONNECTED → TRYING_TO_CONNECT → CONNECTED`。
1. `ConnectTestToRelay()`：送 `SP_CONNECT_RELAY_REQ{myUID, stamp 0, timeGetTime()}`；之後每 0.5 s 重送，直到收到 `SP_CONNECT_RELAY_ACK` → `CONNECTED`。
2. relay 名單（`m_vecRelayUIDs` = 走 relay 的 peer）每次變動 → `m_dwRelayUIDStamp++`（跳過 0）。
3. CONNECTED 時每 1 s：名單未同步（server 回的 stamp ≠ 自己的 stamp）且名單不空 → `SP_RELAY_SET_UID_LIST_REQ{stamp, uids}`。每 5 s → `SP_CONNECT_RELAY_REQ`（保活 + 量 ping）。
4. 廣播（`BroadCast(ID, data)`）：P2P 的 peer 直接送；relay 名單：
   * 名單已同步 → `SP_RELAY_PRECONFIG{myUID}` + 內層（距上次保活 ≥ 1 s 且不超過 508 B 時改用 `SP_CONNECT_RELAY_REQ` + 內層，順便保活）。
   * 名單未同步 → `SP_RELAY{myUID, n, uids}` + 內層（≥ 1 s 時改用 `SP_RELAY_SET_UID_LIST_REQ` + 內層）。
5. 指定對象（`BroadCast(uids, …)`）：走 relay 的對象一律用 `SP_RELAY`。
6. 收到 `SP_CONNECT_RELAY_ACK`／`SP_RELAY_SET_UID_LIST_ACK`：`m_dwStamp` 與自己的相同 → 名單已同步。

### 4.3 Relay 協定（server 端，`Common/Socket/KTDNUDP.cpp` `ProcessRecvData` L1406）

每個 server 程序的 NCUDP socket 都有這段邏輯；實際被 client 當 relay 用的是 CenterServer。

| 收到 | 處理 |
|---|---|
| `SP_CONNECT_RELAY_REQ`（≥ 16 B） | 找 `m_UID` 的 peer：有 → 位址改成來源位址；`REQ.m_dwStamp` 與 peer 記錄的不同 → 清空 peer 的名單與 stamp。沒有 → 新增 peer（來源位址）。回 `SP_CONNECT_RELAY_ACK{UID, peer 的 stamp, REQ.m_dwTimestamp}`。有附內層封包、且 peer 有 stamp ≠ 0 的名單 → 轉送內層 |
| `SP_RELAY_SET_UID_LIST_REQ`（≥ 17 + 8n B） | peer 必須已存在。記錄 stamp；stamp = 0 → 清空名單，否則名單 = uids。回 `SP_RELAY_SET_UID_LIST_ACK{UID, stamp, timestamp}`。有內層且名單不空 → 轉送 |
| `SP_RELAY_PRECONFIG`（> 8 B） | peer 存在、stamp ≠ 0、名單不空 → 轉送內層給名單 |
| `SP_RELAY`（n > 0、> 9 + 8n B） | peer（`m_UID`）存在 → 轉送內層給 uids（**不檢查 uids 是否在同一個房間**） |
| `SP_CONNECT_CHECK_ACK`／`SP_HEART_BEAT_ACK` | 防拔線（§5） |
| 其他 SP | 忽略；非 SP 的 ID 留給上層（GS 的 port check） |

轉送（`Relay`）：對每個 UID 查 peer（找不到就跳過），送出內層原始 bytes（不加任何標頭）。查詢 peer 會重設它的閒置計時，所以「有人在送給你」也算活著。

### 4.4 原版 relay 的安全問題

與 TR（09 §13.6）相同性質：
1. `SP_CONNECT_RELAY_REQ` 不驗證來源，任何人都能用別人的 UnitUID 註冊，把該 UID 的位址改成自己的（攔截別人的同步封包）。
2. `SP_RELAY` 可以指定任意 UID 名單，對任何已註冊的玩家注入遊戲封包。

**已決定（99 U2）採用**：只接受「該 UnitUID 目前在本 server 的房間／派對中，且來源 IP 與它的 TCP 連線 IP 相同」的 `CONNECT_RELAY_REQ`；轉送對象限制在同一個房間的成員；內層超過 508 B 直接丟棄（client 也收不了）。**U10**：內層是 XPT 21 時，前綴 i64 `m_iUnitUID` 必須等於送出者綁定的 UID（§2.3.8）。

## 5. 防拔線（LAN bug）監控

CenterServer 的房間在遊戲中把 `LB_INFO_STRUCT{LB_EVENT_ID, RoomUID, UnitUID}` 經 `KInteriorUdpSession` 交給本機 NCUDP 的 `CKTDNUDP`（`LEI_CHECK_NOT`、`LEI_VERIFY_NOT` 等）。server 透過 relay 位址對該玩家送 `SP_HEART_BEAT_REQ`／`SP_CONNECT_CHECK_REQ{HeartBeatUID}`；client 只在 relay 已連上時回 `*_ACK{UnitUID, HeartBeatUID}`。在 `GameSysVal` 的 `LanBugOutCheckTime`／`VerifyTime` 內沒有回應 → `LEI_CONFIRM_NOT` 等通知回房間處理。

這是反作弊功能，不影響協定相容性；TS 第一版可以不實作（client 不會主動要求）。

## 6. TS 重寫的實作要點

* 每個 GS 開一個 UDP socket，port = 該頻道設定的 `ncudpPort`，填進 `EGS_CONNECT_ACK.m_UDPPort` 與頻道清單；只需要處理 ID 17（port check）。
* Relay 可以放在同一個 socket（原版每個程序的 NCUDP 都有 relay 邏輯），房間資訊的 `m_wstrUDPRelayIP/m_usUDPRelayPort` 填 client 可以連到的公開 IP 與這個 port（原版填 `GetLocalIP`，在 NAT 後面會錯）。
* 整數一律 little-endian、`pack(1)`；IP 欄位是網路順序的 4 bytes。
* Relay 狀態只需要：`UnitUID → { 位址, stamp, uids[] }`，閒置 350 s 清除；依 §4.3 的規則回 ACK 與轉送。
* 沒有 UDP 時 client 仍能登入、進村莊（09 §5.4、§13）；房間內的 P2P／relay 是 A13（房間）的前提。

## 7. TS 實作（U8 第一版）

* `server/src/net/udp.ts` `startNCUDP(host, port, onPortCheck, relayPolicy?)` → `{ sock, relay? }`：同一個 NCUDP socket 先交給 relay（ID 1–15），再處理 port check（ID 17）；每 60 s 清除閒置 peer。房間資訊的 relay 位址 = `server.publicIP` + 該 GS 的 `udpPort`。
* `server/src/net/relay.ts` `Relay`：§4.3 的規則，加上 99 U2／U10（**永遠開啟、沒有設定可以關**）：
  * `CONNECT_RELAY_REQ`：`policy.canBind(uid, ip)` = 該 UnitUID 是本 GS 上已選角、`roomUid ≠ 0`、房間內確實有它，而且 TCP 連線的 IP = datagram 來源 IP。不符合 → 丟棄（不回 ACK）。同一 UID 重新連線會更新位址（stamp 不同 → 清空名單）。
  * `SET_UID_LIST`／`PRECONFIG`／`RELAY` 必須來自該 UID 綁定的**完整位址（IP + port）**，否則丟棄。
  * 轉送只給 `policy.sameRoom(送出者, 目標)` 的已綁定 peer；內層 0 B 或 > 508 B 丟棄；內層是 XPT 21 時前綴 i64 必須 = 送出者 UID（不足 9 B 也丟棄）。
  * 離房（LEAVE_ROOM、載入逾時、斷線、取消選角）時 GS 呼叫 `relay.unbind(uid)`。
  * `stats{ forwarded, dropped }` 供測試與診斷。
* `SP_CONNECT_CHECK_ACK`／`SP_HEART_BEAT_ACK`（§5 防拔線）第一版不處理。
* 測試：`test/room.test.ts`（假 send：同房限制、位址綁定、MTU、U10、SET_UID_LIST／PRECONFIG、stamp、閒置清除）、`test/dungeon.e2e.test.ts`（實際 UDP socket：不在房間不回 ACK、不同房不轉送、冒用 UID 丟棄、離房解除綁定）。
