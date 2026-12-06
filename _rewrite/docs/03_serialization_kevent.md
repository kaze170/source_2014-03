# 03 · 序列化（KSerializer）與 KEvent

來源：`KNCSDK/Include_2010/Serializer/*`（`Serializer.cpp`、`SerBuffer.cpp`、`SerSTL.h`、`SerVector/List/Set/Map/Pair/Deque.h`、`Byteorder.h`）、
`KncWX2Server/Common/Event.{h,cpp}`（server）、`X2ServerProtocol/Event.{h,cpp}`（client：內容相同）、`Common/Socket/Session.{h,cpp}`、`X2ServerProtocol/Socket/Session.*`。

## 1. 基本型別（無 tag；`m_tagsEnabled` 在整個專案中從未被設為 true）

> **已用 x2.exe 驗證**：Hex-Rays 輸出裡 1222 個 `KSerializer::BeginWriting/BeginReading` 呼叫（A9 重新計數），第三個參數**全都是 `false`**。`WriteTag`/`ReadAndCheckTag` 在 `m_tagsEnabled == false` 時什麼都不寫、不讀，所以反編譯程式碼裡看得到的 `eTAG_*` 呼叫**不會在 wire 上產生任何 byte**。

| C++ 型別 | wire |
|---|---|
| `bool` | 1 byte。寫入 0/1；**讀取時只有 `== 1` 才是 true**（`x = (val == 1)`，2..255 都當 false；x2.exe 的 `KSerializer::Get(bool*)` 相同） |
| `char`, `UCHAR`/`BYTE`/`byte`/`u_char`/`unsigned char` | 1 byte（`char` 有號） |
| `short`, `USHORT`/`u_short`/`unsigned short` | 2 bytes **big-endian**（`HTON_I16`） |
| `int`, `DWORD`/`unsigned long`, `UINT`/`u_int`/`unsigned int`/`UINT32` | 4 bytes **big-endian**（`UINT` 的 overload 直接轉呼叫 `Put((DWORD)x)`） |
| 有號 `long` | **沒有對應的 overload**（`long` 轉 `int`/`DWORD` 會有歧義而無法編譯）。已核對 schema：封包欄位中沒有任何有號 `long`，177 個 `long` 全是 `unsigned long` = `DWORD` |
| `__int64`, `INT64`, `UINT64`, `UidType`, `__time64_t` | 8 bytes **big-endian** |
| `float` | 4 bytes **big-endian**（IEEE754，位元組反轉） |
| `double` | 8 bytes big-endian（`HTON_F64` 整個 8 byte 反轉）。HK 只有 2 個欄位用到：`KUserConnectTimeEventInfo::m_fBackUpTime`、`KDBE_QUIT_USER_PVP_RESULT_UPDATE_NOT::m_fKFactor`（後者只在 server 內部） |
| `wchar_t`（單一字元） | 2 bytes，**不轉換位元組順序**（`WriteNumber` 直接寫，x86 = little-endian）。實際上沒有任何封包欄位是單一 `wchar_t`（schema 0 個），x2.exe 也沒有連結 `Put/Get(wchar_t)` |
| `std::string` | `u32 BE 長度(bytes)` + bytes（長度 0 時沒有資料） |
| `std::wstring` | `u32 BE 長度(**bytes** = 字元數×2)` + UTF-16LE。讀取時長度必須為偶數，且 ≤ 剩餘長度 |
| `std::vector/list/deque/set/multiset<T>` | `u32 BE count` + 依序每個元素（set 依 key 排序後的順序） |
| `std::map/multimap<K,V>` | `u32 BE count` + 每個 `(K, V)`（依 K 排序） |
| `std::pair<A,B>` | A 然後 B（無長度） |
| 自訂結構 | 依 `SERIALIZE_DEFINE_PUT` 中 `KTDXPUT/PUT(x)` 的順序（見 [ref_packets.md](ref_packets.md)） |
| `enum` 欄位 | 依原始宣告型別；大多數 enum 欄位宣告成 `char`/`int`/`short`，看 ref_packets 的 C++ type |

**位元組順序規則（`ByteOrder.h`）**：`BYTEORDER_HOST = LITTLE`、`BYTEORDER_NET = BIG`，所以 `HTON_I16/I32/I64/F32/F64` 都是整個位元組反轉。所有 2 byte 以上的數值都走這些巨集（包括 string/wstring 的長度與 container 的 count，都是 `Put(DWORD)`），**例外只有三個**：單一 `wchar_t`、wstring 的字元資料（`WriteBytes` 原樣 UTF-16LE）、KSerBuffer 壓縮資料前的原始長度（§2，`Write` 原樣 LE）。另外 frame 外層的 `u16` 長度與 SA 相關欄位不經過 KSerializer（見 02）。

注意：
* `set`/`map` 由 `std::less` 排序，**TS 端送出時必須先排序**（整數 key 用數值排序；`std::wstring` key 用 UTF-16 code unit 字典序）。
* 讀取 container 時原版**不檢查 count 上限**（只在讀元素失敗時中止）。TS server 應自行加上限防 DoS。
* `GetRange` 對 vector 使用 `back_inserter`，set/map 使用 `inserter`（重複 key 會被丟掉）。

## 2. KSerBuffer（KEvent 的 payload 容器）

```
u32 BE  len
if len > 0:
    bool  compressed          （讀取規則同 §1：只有 1 才算壓縮）
    len bytes data
```

* **len == 0 時沒有 `compressed` 這個 byte**（`SendID` 這類無 payload 的事件就是這樣）。
* `compressed = 1` 時 data = `u32 LE 原始長度`（`Write(&dwOriginSize, 4)` 直接 memcpy，**little-endian**）+ `zlib compress2(level 1)` 的輸出（含 zlib header `78 01`）。
  解壓失敗或長度不符 → 事件仍會派送但 payload 不正確。
* 讀取時 `len > 剩餘長度` → 失敗。

### 壓縮預設值

| 送出端 | 預設 `bCompress` |
|---|---|
| Client `CX2ServerProtocol::SendPacket` | false |
| Server `KGSUser/KChannelUser/KLoginUser/KCnUser/KGlobalUser::SendPacket` | false |
| 底層 `KSession::SendPacket(dwPI, nTo, trace, id, data, bLogging=true, bCompress=true)` | **true**（伺服器間轉送/其他直接呼叫此 template 的地方預設壓縮） |

接收端（兩邊）一律在反序列化 KEvent 後呼叫 `UnCompress()`（只有 `compressed == 1` 時才動作），所以 **TS 實作接收時必須支援壓縮，送出時可以永遠不壓縮**（原版 client 可以接受未壓縮資料）。

## 3. KEvent

```
KPerformerInfo  m_kDestPerformer:
    u32 BE   m_dwPerformerID
    u32 BE   count (≤ 2000，AddUID 超過即拒絕)
    i64 BE × count   m_setUID（排序）
i64 BE  m_anTrace[0]      （預設 -1）
i64 BE  m_anTrace[1]      （預設 -1）
u16 BE  m_usEventID
KSerBuffer m_kbuff        （§2）
```

* `SERV_KEVENT_FROM`（HK 有定義）只新增記憶體欄位 `m_usFromType`，**不序列化**。
* 最小 KEvent（無 payload、無 UID）長度 = 4+4+8+8+2+4 = **30 bytes**。

### 3.1 Client → Server 實際內容

* `CX2ServerProtocol::SendPacket/SendID` → `KUserProxy::SendPacket(PI_GS_USER, 0, NULL, id, data)`：
  * `m_dwPerformerID = PI_GS_USER = 0x202`（`SC_GAME 0x200 | PC_USER 0x2`）
  * `m_setUID = { 0 }`（`AddUID(0)`，count = 1）
  * trace = `-1, -1`
* 同一個 client 對 Channel/Login/Game 伺服器都送 `PI_GS_USER`。
* Server 端收到後**不檢查** performer ID 與 UID（只依 event id 派送），但 TS 實作送給原版 client 的封包請照下面格式。

### 3.2 Server → Client 實際內容

* `KGSUser::SendPacket` → `KSession::SendPacket(PI_GS_PROXY, GetUID(), NULL, ...)`：
  * `m_dwPerformerID = PI_GS_PROXY = 0x101`（`SC_CLIENT | PC_PROXY`）
  * `m_setUID = { 該 session 的 UID }`（登入前 UID 為暫時 UID）
  * trace = `-1, -1`
* `E_ACCEPT_CONNECTION_NOT`：直接構造 KEvent，`m_dwPerformerID = 0`、`m_setUID = {}`（count 0）、trace -1/-1、未壓縮，payload = `u16 BE spi` + SA（見 02 §3）。
* Client 收到後同樣不檢查 performer。

### 3.3 Session 層的特殊事件（不進入一般佇列）

| id | 名稱 | 行為 |
|---|---|---|
| 0 | `E_HEART_BEAT` | 只更新心跳時間 |
| 1 | `E_ACCEPT_CONNECTION_NOT` | Client 端設定 SA |
| 其他 | | 進入 `QueueingEvent` → 由 `KGSUser::ProcessEvent` 以 `switch(id)` 派送到 `ON_<EVENT>` |

（`E_CHECK_DDOS_GUARD_REQ` 處理只在 `SERV_RECONNECT_LOGIC_FOR_DDOS_SOLUTION`，HK/TW **未定義**。）

## 4. UidType（`KncUidType.h`）

`typedef __int64 UidType`：

| bits | 意義 |
|---|---|
| 0–39 | 純 UID（DB identity） |
| 40–47 | reserved（與 server id 合稱 CodeID，GS 用來表示村莊/field id） |
| 48–55 | 伺服器（頻道）id |
| 56–61 | 伺服器群組 id（`0x3f`） |
| 62 | 本機暫時發行的 UID（`GetTempUID`） |
| 63 | 符號位，保留 |

## 5. 有效巨集清單

`_rewrite/data/server_defines_{hk,tw}.h` = `gcc -E -dM` 展開 `ServerDefine.h` 後的所有巨集（`tools/regen_all.sh` 第 2 步；已去掉 `__` 開頭的編譯器內建巨集）：**HK 741 / TW 743 個 `#define`**。
client 端是 `client_defines_{hk,tw}.h`（`KTDX.h` 前段 + `ServerDefine.h`，加 `_SERVICE_`、`BUILD_BY_HUDSON`）：**HK 1813 / TW 1814 個**。（舊版本節寫的「`serverdefine_*_macros.txt`，1117/1119」檔案不存在，A9 更正。）

server 端 HK 與 TW 只差（除了 `SERV_COUNTRY_*` 本身）：TW 多 `SERV_BILLING_ADD_GASH_POINT`、`SERV_GOLD_TICKET`、`SERV_GOLD_TICKET_SEAL_COUNT`；HK 多 `SERV_DISABLE_SECOND_SECURITY`（停用第二組密碼）。
client 端除了上面 4 個之外，HK 另多 `REFORM_ENTRY_POINT_FOR_ONE_SERVER_GROUP`、`REMOVE_INVITE_PARTY_SERVER_BUTTON`，TW 另多 `SERVER_INTEGRATION_CHANNEL_NAME_FIX`。

## 6. TS 參考實作骨架

```ts
class Writer {
  private parts: number[] = [];
  u8(v: number) { this.parts.push(v & 0xff); }
  bool(v: boolean) { this.u8(v ? 1 : 0); }
  i16(v: number) { this.u8(v >> 8); this.u8(v); }
  i32(v: number) { this.u8(v >>> 24); this.u8(v >>> 16); this.u8(v >>> 8); this.u8(v); }
  i64(v: bigint) { const x = BigInt.asUintN(64, v); this.i32(Number(x >> 32n)); this.i32(Number(x & 0xffffffffn)); }
  f64(v: number) { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, v, false); for (let i = 0; i < 8; i++) this.u8(b.getUint8(i)); }
  f32(v: number) { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, false); for (let i = 0; i < 4; i++) this.u8(b.getUint8(i)); }
  wchar(c: number) { this.u8(c); this.u8(c >> 8); }                  // LE!
  wstr(s: string) { this.i32(s.length * 2); for (let i = 0; i < s.length; i++) this.wchar(s.charCodeAt(i)); }
  vec<T>(a: T[], f: (x: T) => void) { this.i32(a.length); a.forEach(f); }
}
// Reader 端注意：bool 用 `b === 1`，不是 `b !== 0`
// KSerBuffer
function putBuffer(w: Writer, data: Uint8Array) {
  w.i32(data.length);
  if (data.length) { w.bool(false); data.forEach(b => w.u8(b)); }
}
```
