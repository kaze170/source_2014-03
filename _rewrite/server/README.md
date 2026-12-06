# Elsword HK 2014-03 server — TS rewrite (Phase 3)

Runs on **Bun ≥ 1.1** as one process: Channel + one GameServer + in-process Login (decision U3). Works with the original HK `x2.exe` (cp949 SPI-0 key).

```sh
bun install
cp config.example.toml config.toml        # optional; every key has a default (src/config.ts)
bun run start                             # channel 9400, GS 9300, NCUDP 9310, TR 9301
bun test                                  # unit + end-to-end tests (random ports, temp SQLite)
bun run typecheck
bun run testclient 127.0.0.1 9400 myid mypw   # headless x2.exe login sequence
```

To point the real client at it, repack `Config_HK_SERVICE.lua` with the channel IP (decision U6, doc 05 §7.3, `tools/kom_pack.py`) and set `server.publicIP`.

## Layout

| Path | Contents | Docs |
|---|---|---|
| `src/net/des.ts` | DES-CBC (Bun native, pure-TS fallback) | 02 §2 |
| `src/net/security.ts` | SA, SPI-0 keys, KSecureBuffer seal/open | 02 §2–§4 |
| `src/net/session.ts` | TCP framing, ACCEPT_CONNECTION, heartbeat, auth-fail limit | 02 §5–§6 |
| `src/net/udp.ts` | NCUDP socket: XPT_PORT_CHECK echo + relay dispatch | 09 §5.4, 10 §7 |
| `src/net/relay.ts` | UDP relay (CONNECT_RELAY / SET_UID_LIST / PRECONFIG / RELAY) with the U2 / U10 rules | 10 §4.3, §7 |
| `src/net/tr.ts` | TCP relay :9301 (REG_UID auth, framing limits, broadcast delivery) | 09 §13.6, §13.9 |
| `src/proto/codec.ts`, `kevent.ts` | KSerializer, KSerBuffer (zlib), KEvent | 03 |
| `src/proto/gen/*` | **generated** by `../tools/gen_ts_proto.py` (structs, event ids/payloads, NetError) — do not edit | 04 |
| `src/db/account.ts`, `game.ts` | SQLite AccountDB / GameDB, SPs as functions | 07, 13 |
| `src/channel/channel.ts` | Channel server (GENERAL/KOGOTP verify, server-group/channel lists) | 09 §2–§4 |
| `src/login/userlist.ts` | Login user list (duplicate login kick) | 09 §11.1 |
| `src/game/gameserver.ts` | GS: connect, verify, machine ID, server select, character list, create/delete/nickname, select unit, inventory, village field, deselect | 09 §5–§7, §11–§13 |
| `src/game/selectunit.ts` | `Query_SelectUnit` + `OnAccountSelectUnitAck` recompute → 1..5_NOT | 09 §13.2–§13.3 |
| `src/game/inventory.ts` | slot sizes, item placement, inventory NOTs | 09 §7.2 |
| `src/game/field.ts` | village fields, sector grid, visibility lists, sync broadcast | 09 §13.4–§13.5 |
| `src/game/room.ts` | in-process Center dungeon room (open, start, loading, stage / sub stage, NPCs, leave, timers) | 11 |
| `src/game/pvp.ts` | PvP rank (ComputeNewPVPRank, rank for client), PvpMatchResultTable formulas, UpdatePvpResult | 13 §4.5, 18 §5 |
| `src/game/pvproom.ts` | PvP rooms (KPvPRoom / KRoom / room users / slots / ResultProcess) and the PvP room list | 18 |
| `src/data/gamedata.ts` | loads `../data/gamedata/*.json` (ExpTable, StatTable, skills, maps, fields, filters, GameSysVal, dungeons) | 06 §2.5 |
| `src/data/dungeon.ts` | DungeonData + STAGE_LIST reader: NPC lists, start positions, next stage, drop times | 06 §2.5, 11 §7 |
| `src/util/cp950.ts` | nickname byte length under CP_ACP 950 | 09 §12.1 |
| `src/testkit/client.ts` | Headless client (x2.exe side of the protocol), TR client, `createUnit`, `selectAndEnterVillage`, `enterTutorial`, `leaveRoom` | 09, 11 |

Tests (`test/`): `crypto`, `codec`, `login.e2e` (1a), `unit.e2e` (1b end to end: create/delete/nickname, select, inventory, village with two players, TR rules and framing, CLIENT_QUIT, trade-block notice), `modules` (gamedata, cp950, PvP rank, sectors/field, inventory, SPs, select rules), `room` (dungeon data, DungeonRoom with a fake clock, relay rules), `dungeon.e2e` (tutorial end to end, errors, GM, disconnect / server select / field change from the room, UDP relay on the real socket), `m2` (result ranks, drop formulas, inventory insert / endurance, normal-dungeon room flows), `m2.e2e` (quick start → drops → pickup → result → return to field with DB checks, entry checks, leave penalty, disconnect during the count), `m3` (quest manager on synthetic templets with a fake host, skill tree rules; `m2` also has the room quest-item drop), `m3.e2e` (talk / select-reward / job-change quests, progress after a reselect, skill learn / slot / reset / pages, with DB checks). `m4` (party FSM with a fake GS and clock, party bonus, result party EXP / MVP, field SetParty), `m4.e2e` (two clients: invite by nickname → join → ready → party start → one room → party EXP → two-member result; invite errors, decline, leave / close, disconnect). `m5` (item templet fields and tables, equip rules, MoveItem / PrepareBuy / ProcessSell / DiscardItem / quick slot / sort / expand / repair, equipped stat, `SQT_ITEM_USE`), `m5.e2e` (buy → equip with the field NOT and game stat → sell → repair, discard / sort / expand with DB checks, quick slot and equip change in a dungeon). `m6` (PvpMatchResultTable formulas, `UpdatePvpResult` limits and rank changes, PvP channels / room list pages / quick join, `PvpRoom` with a fake clock: slots and teams, host options, start checks, kills / rebirth / the 3 s end, team / team-death / survival results, leave penalties, time outs), `m6.e2e` (two clients: lobby → create / join → play → result → WAIT → leave / quick join / ban → village; a rated room list with GUnitPVP and `EGS_UPDATE_UNIT_INFO_NOT` checks and the leave penalty). `startTestServer` uses random ports and turns on strict encoding (an unknown field name throws).

## Status

* ✅ Milestone 1a: client start → character list (all of doc 09 §2–§6), tested end to end.
* ✅ Milestone 1b: create / check nickname / change nickname / delete unit, select unit (mission NOTs, 1–5 NOT + ACK), inventory, village entry, sector lists and sync over the TR server 9301, deselect paths. Behaviour notes: doc 09 §12.9, §13.9; decisions: doc 99 M1–M20.
* ✅ U8 tutorial dungeon: CREATE_TUTORIAL_ROOM → game start → loading → stage / sub stage → NPC create / die → leave → village, the in-process Center room (`src/game/room.ts`), dungeon script data (`src/data/dungeon.ts`) and the UDP relay with the U2 / U10 rules (`src/net/relay.ts`). Behaviour notes: doc 11 §7, doc 10 §7; decisions: doc 99 T1–T7.
* ✅ Milestone 2 (U12) normal dungeon solo: quick start with the start count (U14), entry checks (spirit, required items), NPC EXP / level up, ED bags and item drops (`src/data/drop.ts`, injectable RNG U13), pickup into the inventory or the temp inventory, spirit, endurance, player death, END_GAME → Result_DUNGEON ranks (`src/game/result.ts`) → UPDATE_UNIT_INFO → RESULT_SUCCESS → return to field, leave penalty, DB writes. Behaviour notes: doc 14; decisions: doc 14 §9 M2-1..M2-13, doc 99 "Milestone 2" M1–M7.
* ✅ Milestone 3 (U15–U17) quests and skills: accept / give up / complete with ED, EXP, AP, fixed / selected / accept items; NPC talk, hunt, item and quest-item collection (room drops), dungeon time / rank / damage / clear count, village / dungeon visits, skill sub quests; epic auto-accept, after quests, daily / repeat, complete-all; job change (class, stats, default skills, `EGS_CHANGE_MY_UNIT_INFO_NOT`); skill learning (SP, preceding, tier exclusivity, level), slots A/B, single reset, skill pages with ED. Quest progress is written on every change (U17). `src/data/quest.ts`, `src/game/quest.ts`, `src/game/skill.ts`. Behaviour notes and decisions: doc 15 (M3-1..M3-11), doc 99 "Milestone 3" Q1–Q7.
* ✅ Milestone 4 (U18) party + multiplayer dungeon: invite (by UID or nickname) / reply / leave / close / ban, candidate and making-party timeouts, host settings (dungeon, member limit, item type, min-level check, host change), ready, the party start through `EGS_QUICK_START_DUNGEON_GAME_REQ` (play-condition check → opinion check → room with the start count), several members in one room, party EXP / ED bonus by live members × difficulty, MVP (≥ 3 members), the multi-member result, field `SetParty` / `EGS_UPDATE_PARTY_UID_NOT`. `src/game/party.ts` (Center), party section of `src/game/gameserver.ts` (GS). Behaviour notes and decisions: doc 16 (M4-1..M4-13), doc 99 "Milestone 4" R1–R8.
* ✅ Milestone 5 (U19) items + NPC shop: equip / unequip (`MoveItem`, slot and class rules) with `EGS_CHANGE_EQUIPPED_ITEM_IN_FIELD_NOT` / `_IN_ROOM_NOT`, equipped stat in `m_kGameStat` (templet stat, common-item formula, enchant rate), NPC buy / sell, discard, quick slot use in a dungeon (cool time, `EGS_USE_QUICK_SLOT_NOT`, `SQT_ITEM_USE`), sort, inventory expansion for ED, repair. `src/game/inventory.ts`, the item section of `src/game/gameserver.ts`, new tables in `src/data/gamedata.ts`. Behaviour notes and decisions: doc 17 (M5-1..M5-14), doc 99 "Milestone 5" S1–S9.
* ✅ Milestone 6 (U20) PvP: the lobby (`EGS_OPEN_PVP_ROOM_LIST_REQ`, channels from TW RoomListData.lua, room list pages, quick join), PvP rooms (create / join / leave / ban, slots and teams, ready / pit-in, map / win kill / play time / public / name / slot open with team balance), game start, loading and intrusion, kills / deaths / rebirth time, the 3 s end, `Result_TEAM` / `Result_TEAM_DEATH` / `Result_SURVIVAL` with the PvpMatchResultTable formulas (rating, RP, AP, EXP, leave penalties), `UpdatePvpResult` + GUnitPVP + `EGS_UPDATE_UNIT_INFO_NOT`, back to S_WAIT. The FREE / PLAY channels a client can reach give no rewards (as in the original); match making / official matches and observers are not in v1. `src/game/pvproom.ts`, `src/game/pvp.ts`, the PvP section of `src/game/gameserver.ts`. Behaviour notes and decisions: doc 18 (M6-1..M6-14), doc 99 "Milestone 6" P1–P7.
* ⏳ Next: not decided (see doc 99).
