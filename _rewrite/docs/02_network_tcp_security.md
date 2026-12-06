# 02 · TCP 傳輸層與加密（KncSecurity）

來源：`KncWX2Server/Common/Socket/{Session,Overlapped,SocketObject}.*`（伺服器）、`X2ServerProtocol/Socket/*`（客戶端）、
`KNCSDK/Include_2010/KncSecurity/*`（`KSecureBuffer`、`KSecurityAssociation`、`KSADatabase`、`KByteStream`）。
全部逐行閱讀，client/server 兩份實作已交叉比對。

## 1. Frame

```
+---------------------+-----------------------------------------------+
| u16 LE  totalLen    | KSecureBuffer (totalLen - 2 bytes)             |
+---------------------+-----------------------------------------------+
```

* `totalLen` **包含自己這 2 bytes**，little-endian（直接 `memcpy` 到 `unsigned short`）。
* 接收緩衝：伺服器 `MAX_PACKET_SIZE = 32768`（`Common/Socket/Overlapped.h`），客戶端 `65536`（`X2ServerProtocol/Socket/Overlapped.h`）。伺服器端整包超過緩衝大小會斷線。**TS server 要拒絕 > 32768 的 frame；送給 client 的 frame 也不可超過 32768**（加密後的長度）。
* 同一個 recv buffer 可以有多個 frame；不足一個 frame 時等待更多資料。

## 2. KSecureBuffer

```
offset  size  field
0       2     SPI            u16 LE  (SpiType = unsigned short)
2       4     SequenceNum    u32 LE  (SeqType = unsigned long)
6       8     IV             8 bytes，全部相同：'A' + rand()%40  (0x41..0x68)
14      N     DES-CBC( payload ‖ pad ‖ padLen )        N % 8 == 0
14+N    10    ICV = HMAC-MD5(authKey, bytes[0 .. 14+N) ) 取前 10 bytes
```

* **Padding**：`padLen = 8 - ((payload.length + 1) % 8)`（1..8；若剛好整除則為 8）。pad bytes 內容為 `01 02 03 … padLen`，接著 1 byte `padLen`。
  （程式有「額外隨機 pad block」機制但 `nRand` 固定為 0，所以不會多加。）
* 加密：Crypto++ `CBC_Mode<DES>`，key = SA 的 `cryptoKey`（8 bytes），IV = 上面的 8 bytes。無 PKCS padding（上面已手動補齊）。
* 驗證（接收端）：
  1. **封包上的 SPI 欄位完全不看**（兩端都一樣）：`IsValidSPIndex` 只檢查「本 session 自己的 `m_nSPIndex`」在 SA DB 裡（`return GetSADB().Find( m_nSPIndex )`，舊的 `Find( nSPIndex )` 被註解掉，註解「060302 florist：server 與 client 登記的 SPIndex 不同也要能處理」），之後的 ICV／解密／序號也都用本 session 的 SA。見 §5 第 4 步。
  2. 長度 ≥ 2+4+8+1+10。
  3. ICV 比對（HMAC-MD5 over SPI..密文結尾，截 10 bytes）。
  4. 序號檢查（見 §4）。
  5. 解密後檢查 pad：最後 1 byte = padLen，前面 padLen bytes 必須是 `1..padLen`。
* 驗證失敗次數（失敗的封包直接丟棄，連線不中斷）：
  * **伺服器**：每個 session 累計失敗次數，**> 上限**時 `OnSocketError()` 斷線（原因 `eSIColDR_Traffic_Attack`）。上限來自 config 的 `NetLayer:SetPacketAuthFailLimit`：HK **GS = 100**（第 101 次斷線）、**Channel = 10**（第 11 次）；Login／Center／Global 沒有設定（內部連線）。序號檢查 `NetLayer:SetCheckSequenceNum` 在 HK 的 GS、Channel 為 `true`，其他為 `false`（預設 `false`）。
  * **客戶端**：所有連線共用一個 static 計數器，**每累計 10 次**呼叫 `OnAuthenticFailed()` 並歸零（x2.exe 0x333B54E7：`inc [0x33651020]; cmp eax, 0Ah`）。`KSession` 版本什麼都不做；`KUserProxy` 版本在連線對象是 GS 時送出 `E_CHECK_SEQUENCE_COUNT_NOT`（payload = 1 byte 0）。GS 收到後（每個 user 只處理第一次）回 `EGS_SERVER_CHECK_HACK_USER_REQ{ m_cHackingCheckType = HCT_CHECK_SEQUENCE_COUNT }` 並記錄為疑似外掛。**client 不會因此斷線**。

## 3. Security Association (SA)

`KSecurityAssociation`：`authKey`（8B）、`cryptoKey`（8B）、`m_nSequenceNum`（下一個要送出的序號，初始 1）、`m_nLastSequenceNum`（初始 0）、`m_nReplayWindowMask`（u32，初始 0）。
IV 8、ICV 10、block 8、MaxExtraPadBlocks 1。

* **預設 SA（SPI = 0）**：key 來自 `SecurityAssociation.cpp` L38-39 的字串字面值 `"임시로만드는키"`（auth）與 `"해커들절대모를키"`（crypto），各取前 8 bytes，seq = 1。
  **原始碼與發行的 x2.exe 不同（重要）**：

  | 來源 | authKey | cryptoKey |
  |---|---|---|
  | repo 原始碼（cp949 編碼，原 2014 build） | `c0 d3 bd c3 b7 ce b8 b8` | `c7 d8 c4 bf b5 e9 c0 fd` |
  | **Els_HK_2014-03-13 的 x2.exe**（PE 時間戳 2026-11-04，以 UTF-8 原始碼重編） | **`ec 9e 84 ec 8b 9c eb a1`** | **`ed 95 b4 ec bb a4 eb 93`** |

  已在 exe 內驗證：Hex-Rays 的 `KSecurityAssociation::KSecurityAssociation()` 寫入 `0xEC849EEC, 0xA1EB9C8B` / `0xECB495ED, 0x93EBA4BB`（LE dword），而 `.rdata` 0x33581F5C / 0x33581F74 的 8 bytes 與上表一致。這兩組值剛好是同一組韓文字串的 **UTF-8** 編碼前 8 bytes（例如 임 = EC 9E 84）。
  **使用者決定（2026-12-05）：相容目標是 2014 原版 client → TS server／client 預設使用 cp949 那組。** 發行版 x2.exe 除了這 16 bytes 以外 wire 完全相同（08 §4），所以建議保留一個非預設的設定值（`spi0Key: 'cp949' | 'utf8'`，預設 `cp949`），需要用手上這個 exe 做實機測試時再切到 `utf8`。
  SPI 0 只用在 `E_ACCEPT_CONNECTION_NOT` 這一個封包；之後雙方都改用 server 隨機產生的 SA。
* SA 在網路上的序列化（KSerializer，big-endian）：`authKey: KByteStream`、`cryptoKey: KByteStream`、`seq: u32`、`lastSeq: u32`、`replayMask: u32`。`KByteStream` = `u32 BE length + bytes`。

## 4. 序號規則（兩端不對稱！）

| | 送出 | 接收 |
|---|---|---|
| **Server**（`Common/Socket/Session.cpp`） | `Create_notRWM`：SPI ≠ 0 才遞增 seq（SPI 0 時 seq 一直是 1） | `IsAuthentic_notRWM(IsCheckSequenceNum())`：SPI ≠ 0 且啟用檢查時，seq 必須 **> lastSeq**（嚴格遞增；等於 → 失敗；只有 lastSeq == 0xFFFFFFFF 時允許回繞）。`IncrSequenceNum_notRWM` 回繞到 0 時跳成 1 |
| **Client**（`X2ServerProtocol/Socket/Session.cpp`） | `Create`：**每次都遞增 seq（包含 SPI 0）** | `IsAuthentic_notRWM(true)` 之後再 `GetPayload()`（內部再呼叫 `IsAuthentic()`：seq ≠ 0 且 (seq > lastSeq 或在 32 位元 replay window 內且 mask 該 bit 未設)；客戶端從未呼叫 `SetAccepted`，mask 不會更新） |

TS 實作建議：server 端完全照「Server」列實作；為了能接原版 client，**SPI 0 階段不要檢查 client 的 seq**（原版也不檢查）。

## 5. 連線交握

1. Client TCP 連線（目標 IP/port 由 Channel 伺服器清單取得，見 04）。
2. Server 在 accept 時建立新 SA（`KSADatabase::CreateNewSA`）：`authKey`/`cryptoKey` 各 8 bytes，每 byte 為 1..255 的亂數（`ResetRandomizeKey`）；SPI 為 1..65535 中 SA DB 尚未使用的亂數（`KSADatabase::Insert` 迴圈）。
   ⚠ 亂數產生器是 function-static 的 `boost::mt19937`，**從未設定 seed**（預設 seed 5489），所以每次伺服器重啟後產生的金鑰序列都一樣（第一個連線的金鑰永遠相同）。TS 改用 `crypto.getRandomValues`；為保險起見 key byte 維持 1..255（client 其實不檢查）。
3. Server 以 **SPI 0（預設 SA）** 送出 `E_ACCEPT_CONNECTION_NOT`（event id 1），payload = `SpiType(u16 BE)` + 新 SA 序列化（§3）。
4. 之後 server 這個 session 的送出與接收都改用新 SA。
   Client（`X2ServerProtocol/Socket/Session.cpp` `OnAcceptConnection` L469，Insert 在 L531）：`ks.Get( m_nSPIndex ); ks.Get( kSA ); GetSADB().Insert( m_nSPIndex, kSA );`——但 `Insert` 的第一個參數是 **OUT**，會被改成 client 自己 SA DB 裡隨機選出的另一個 SPI（client 同樣是未設 seed 的 mt19937）。
   **結果：client 之後送出的封包，SPI 欄位是 client 自己的隨機值，不等於 server 指定的 SPI。** 原版 server 能運作是因為接收端完全不看封包上的 SPI（§2）。
   已在 x2.exe 確認：handler 0x333B4ED6 `lea esi, [edi+8Ah]`（= `m_nSPIndex`）→ `push esi` → `call 0x333CE810`（`KSADatabase::Insert`：迴圈呼叫亂數產生器並寫回 `word ptr [ecx]`，直到 map 中找不到為止）。
   → **TS server 必須忽略收到封包的 SPI 欄位，一律用該連線自己的 SA 驗證與解密**；TS client 送出時填 server 給的 SPI 即可（原版 server 也不看）。
5. Client 等待 `E_ACCEPT_CONNECTION_NOT` 最多 **5000 ms**（`SECURE_KEY_WAITING_TIME`；每 20 ms `Sleep` 檢查 `m_bAuthKeyRecved`），逾時 → `ReserveDestroy()`，`Connect()` 回傳 false。已在 x2.exe 0x333B3C11／0x333B3C39 確認（`cmp eax, 1388h`，`[edi+88h]` = `m_bAuthKeyRecved`）。

## 6. 心跳與逾時

* Client 每 15 秒送 `E_HEART_BEAT`（event 0，無 payload）；條件是已連線而且**已收到 `E_ACCEPT_CONNECTION_NOT`**（x2.exe 0x333B6E90：`cmp eax, 3A98h` 之後檢查 `[esi+88h]`）。
* Server 60 秒（`> 60000 ms`）沒收到任何封包 → `ReserveDestroy()` 斷線（原因 `eSIColDR_Heart_Beat`）。Server 自己**不送**心跳給 client（`m_bIsProxy == false` 的分支只做檢查）；server 收到 `E_HEART_BEAT` 只更新時間，不排入事件佇列。`E_DISABLE_HB_CHECK_REQ`（4）可關閉該 session 的檢查（工具用）。

## 7. Payload

`KSecureBuffer` 解出的 payload 就是一個用 KSerializer 序列化的 `KEvent`（見 [03](03_serialization_kevent.md)）。
UDP（port check／P2P／relay）使用另一套格式（無加密、little-endian raw struct），見 [10_udp.md](10_udp.md)。

## 8. TS 參考實作骨架

```ts
// DES-CBC: Bun 內建 node:crypto 支援 'des-cbc'（OpenSSL legacy provider 可能需要啟用）；
// 若不可用，可自行實作 DES（演算法很小）。HMAC-MD5 用 node:crypto createHmac('md5', key)。
function seal(sa: SA, spi: number, payload: Uint8Array, incr: boolean): Uint8Array {
  const padLen = 8 - ((payload.length + 1) % 8);
  const plain = new Uint8Array(payload.length + padLen + 1);
  plain.set(payload);
  for (let i = 1; i <= padLen; i++) plain[payload.length + i - 1] = i;
  plain[plain.length - 1] = padLen;
  const ivByte = 0x41 + Math.floor(Math.random() * 40);
  const iv = new Uint8Array(8).fill(ivByte);
  const crypt = desCbcEncryptNoPad(sa.cryptoKey, iv, plain);
  const head = new Uint8Array(14);
  const dv = new DataView(head.buffer);
  dv.setUint16(0, spi, true); dv.setUint32(2, sa.seq >>> 0, true); head.set(iv, 6);
  const body = concat(head, crypt);
  const icv = hmacMd5(sa.authKey, body).subarray(0, 10);
  if (incr) sa.seq = (sa.seq + 1) >>> 0 || 1;
  const sec = concat(body, icv);
  const frame = new Uint8Array(sec.length + 2);
  new DataView(frame.buffer).setUint16(0, frame.length, true);
  frame.set(sec, 2);
  return frame;
}
```

```ts
// 接收端：bytes[0..2) 的 SPI 不使用（原版 client 會填自己的隨機 SPI，見 §5 第 4 步）。
// sa = 這條連線目前的 SA（E_ACCEPT_CONNECTION_NOT 送出前是 SPI 0 的預設 SA，之後是新 SA）。
function open(sa: SA, sec: Uint8Array, checkSeq: boolean): Uint8Array | null {
  if (sec.length < 2 + 4 + 8 + 8 + 10) return null;
  const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
  const body = sec.subarray(0, sec.length - 10);
  if (!eq(hmacMd5(sa.authKey, body).subarray(0, 10), sec.subarray(sec.length - 10))) return null;
  if (checkSeq && !sa.isDefault) {
    const seq = dv.getUint32(2, true);
    if (seq === 0 || !(seq > sa.lastSeq || sa.lastSeq === 0xffffffff)) return null;
    sa.lastSeq = seq;
  }
  const plain = desCbcDecryptNoPad(sa.cryptoKey, sec.subarray(6, 14), sec.subarray(14, sec.length - 10));
  const padLen = plain[plain.length - 1];
  if (padLen < 1 || padLen > 8 || padLen + 1 > plain.length) return null;
  for (let i = 1; i <= padLen; i++) if (plain[plain.length - 1 - padLen + i - 1] !== i) return null;
  return plain.subarray(0, plain.length - padLen - 1);
}
// 失敗：丟棄並 failCount++；failCount > limit（GS 100、Channel 10）→ 斷線。成功的封包才更新 60 s 心跳計時。
```
