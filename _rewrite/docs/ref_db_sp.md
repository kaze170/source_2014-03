# ref — HK 使用的 Stored Procedures（自動產生）

> 產生方式：`tools/db_callsites.py`（HK 前處理後的伺服器原始碼，排除註解）→ `data/db_sp_signatures_hk.json` → `tools/gen_db_ref.py`。
> 欄位說明見 07 §3。`參數` = exec 字串中依序的引數 SQL 型別（反引號 = 格式字串中的常值）；`結果` = `1`（單列，`BeginFetch`）或 `N`（多列，`while Fetch`）+ 依序讀取的欄位 `C++成員名:型別`。
> `int?` = `%d` 但 C++ 型別無法靜態判定（整數，寬度未知）；`src` = repo 的 `Database2` 有 SQL 原始碼。

共 **484** 個 SP，其中 HK 實際會執行（`HK`=✔，所屬 DB thread 由 HK config `AddDB` 建立）**475** 個；另有 1 個非 SP 的查詢：`INSERT INTO SC_TRAN ( TR_SENDDATE, TR_SENDSTAT, TR_RSLTSTAT,`。

`DSN` 欄：HK 執行時連線的 file DSN（✘ 列則顯示原始碼歸類的 DB 種類）。

| SP | HK | DSN | src | 參數 | 結果 | 呼叫點 |
|---|---|---|---|---|---|---|
| `EBP_BillEvent_SEL` | ✔ | Billing |  | — | N: _wsStartEvent:nvarchar, _wsEndEvent:nvarchar | GameServer/GSBillingDBThread.cpp:240 |
| `EBP_BillOrder_GameServer_SET` | ✘ | billing |  | nvarchar, bigint, nvarchar, int, bigint, int, int, nvarchar, int | 1: iOK:int | LoginServer/LoginBillingDBThread.cpp:319 |
| `EBP_BillOrder_Result` | ✘ | billing |  | nvarchar, int | 1: iOK:int, iTotalCash:int, iChargeCash:int, iChargeBonus:int, iBonusItem:int, iUnitUID:bigint, m_ulCash[KGlobalCashInfo::GCT_KOG_ELSWORD_CASH]:int, m_ulCash[KGlobalCashInfo::GCT_KOG_ELSWORD_BONUS_POINT]:int | LoginServer/LoginBillingDBThread.cpp:383 |
| `EBP_BuyCashItemLocker_Package_SEL` | ✔ | Billing |  | bigint, int | N: iTranNum:int, iProductNo:int | GameServer/GSBillingDBThread.cpp:709 |
| `EBP_BuyCashItemLocker_SEL` | ✔ | Billing |  | bigint, int | N: m_iTransNo:bigint, m_iProductNo:int, m_cQuantity:tinyint, m_iFromUnitUID:bigint, m_wstrSenderPresentMessage:nvarchar, m_byteProductKind:tinyint | GameServer/GSBillingDBThread.cpp:305 |
| `EBP_BuyCashItemLockerCount_CHK` | ✔ | Billing |  | bigint, int, int, int | 1: m_iOK:int | GameServer/GSBillingDBThread.cpp:1134（+1） |
| `EBP_BuyCashItemTake_SET` | ✔ | Billing |  | bigint, bigint, int, bigint, int | 1: iOK:int | GameServer/GSBillingDBThread.cpp:613（+1） ⚠️2 種呼叫形式 |
| `EBP_BuyItem` | ✔ | Billing |  | nvarchar, nvarchar, bigint, nvarchar, int, bigint, int, int, int, int, bit, bigint, bigint, nvarchar, int, int | 1: iOK:int, iTotalCash:int, iTransNo:bigint, m_ulCash[KGlobalCashInfo::GCT_KOG_ELSWORD_CASH]:int, m_ulCash[KGlobalCashInfo::GCT_KOG_ELSWORD_BONUS_POINT]:int | GameServer/GSBillingDBThread.cpp:545 |
| `EBP_BuyItemLog_INS` | ✔ | Billing |  | nvarchar, nvarchar, bigint, nvarchar, int, bigint, int, int, int, int, bit, bigint, bigint, nvarchar, int, int | 1: iRet:int | GameServer/GSBillingDBThread.cpp:491 |
| `EBP_Cash_Total_USERUID_SEL` | ✔ | Billing |  | bigint | 1: iRet:int, ulTotalCash:int, m_ulCash[KGlobalCashInfo::GCT_PUBLISHER_CASH]:int, m_ulCash[KGlobalCashInfo::GCT_PUBLISHER_ELSWORD_CASH]:int | GameServer/GSBillingDBThread.cpp:271 |
| `EBP_CouponOrder_Result` | ✔ | Billing |  | nvarchar, int, int, int, int | 1: iOK:int, iTotalCash:int | GameServer/GSBillingDBThread.cpp:934（+1） |
| `EBP_CouponOrder_SET` | ✔ | Billing |  | nvarchar, nvarchar, bigint, nvarchar, int, bigint, int, nvarchar, int | 1: iOK:int | GameServer/GSBillingDBThread.cpp:878（+1） |
| `EBP_CouponOrder_USE` | ✔ | Billing |  | nvarchar, bigint, nvarchar, int, bigint, tinyint, int, int | 1: iReturnValue:int, iTotalCash:int, iChargeItem:int, iChargeBonus:int, iChargeCash:int, iTransNum:bigint, iRemainCash:int, iRemainBonus:int | GameServer/GSBillingDBThread.cpp:739 |
| `EBP_Prepare_Buy_Product_CHK` | ✔ | Billing |  | nvarchar, nvarchar, bigint, nvarchar, int, bigint, int, int, int, int, bit, bigint, bigint, nvarchar, int, int | 1: iRet:int | GameServer/GSBillingDBThread.cpp:352 |
| `EBP_Prepare_Gift_Product_CHK` | ✔ | Billing |  | nvarchar, nvarchar, bigint, nvarchar, int, bigint, int, int, int, int, bit, bigint, bigint, nvarchar, int, int | 1: iRet:int | GameServer/GSBillingDBThread.cpp:421 |
| `EBP_Product_SEL` | ✔ | Billing |  | — | N: m_iProductNo:int, m_iProductID:int, m_bSale:bit, m_bEvent:bit, m_bShow:bit, m_bIsCashInvenSkip:bit, m_wstrProductName:nvarchar, m_cCategoryNo:tinyint, m_iSalePrice:int, m_iRealPrice:int, m_cPeriod:tinyint, m_cQuantity:tinyint, m_bEnableGift:bit, m_cLimitLevel:tinyint, m_wstrEndDate:nvarchar | GameServer/GSBillingDBThread.cpp:120 |
| `EBP_ProductAttribute_SEL` | ✔ | Billing |  | — | N: m_iProductNo:int, iAttr[0]:int, iAttr[1]:int, iAttr[2]:int, iAttr[3]:int, iAttr[4]:int | GameServer/GSBillingDBThread.cpp:164 |
| `EBP_ProductPackage_SEL` | ✔ | Billing |  | — | N: iPackageNo:int, iProductNo:int | GameServer/GSBillingDBThread.cpp:202 |
| `EBP_ReleaseTick_SEL` | ✔ | Billing |  | — | N: releaseTick:int, relaseTickType:int | GameServer/GSBillingDBThread.cpp:85 |
| `EBP_TranNumberServer_INT` | ✔ | Billing |  | — | 1: iOK:int, iTranNo:bigint, _time:bigint | GameServer/GSBillingDBThread.cpp:818（+1） |
| `ELSLessGPoint` | ✔ | GashBilling |  | nvarchar, nvarchar, int, nvarchar, nvarchar, int, int, int, nvarchar | 1: iGamePoint:int, iReturnValue:int | Common/OnlyGlobal/AuthAndBilling/TW/GSGASHBillingThread.cpp:219 |
| `get_useruid_by_userid` | ✘ | other |  | nvarchar | 1: nUserUID:bigint | Common/ODBC/StoredProcedure.cpp:221 |
| `GetGamePoint` | ✔ | GashBilling |  | nvarchar | 1: iCashPoint:int, iReturnValue:int | Common/OnlyGlobal/AuthAndBilling/TW/GSGASHBillingThread.cpp:67 |
| `gup_admin_update_unit_gamepoint` | ✔ | Game01_SOLES | ✔ | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:5788（+1） ⚠️2 種呼叫形式 |
| `gup_admin_update_unit_info` | ✔ | Game01_SOLES | ✔ | bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:5756 |
| `gup_change_nickname` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9045 |
| `gup_check_insert_post_item` | ✔ | Game01_SOLES | ✔ | bigint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:7625 |
| `gup_check_nickname` | ✔ | Game01_SOLES |  | nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:7064（+3） |
| `gup_complete_quest` | ✔ | Game01_SOLES | ✔ | bigint, int, bit | 1: m_iOK:int, wstrCompleteDate:nvarchar | GameServer/GSGameDBThread.cpp:6024 |
| `gup_create_guild` | ✔ | Game01_SOLES |  | bigint, nvarchar, int, nvarchar | 1: m_iOK:int, m_iGuildUID:int, m_wstrFoundingDay:nvarchar | LoginServer/LoginGameDBThread.cpp:1921 |
| `gup_create_guild_check` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:1892 |
| `gup_create_guild_member` | ✔ | Game01_SOLES |  | bigint, int, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9946（+1） |
| `gup_create_pet` | ✔ | Game01_SOLES |  | bigint, int, nvarchar, int, smallint, int, smallint, smallint, smallint | 1: m_iOK:int, m_iPetUID:bigint, m_wstrDestroyDate:nvarchar | GameServer/GSGameDBThread.cpp:11295 |
| `gup_create_quest` | ✔ | Game01_SOLES | ✔ | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:5953 |
| `gup_create_unit` | ✔ | Game01_SOLES | ✔ | int(enum const), nvarchar, int | 1: m_iOK:int, m_nUnitUID:bigint, m_wstrEnableDate:nvarchar | GameServer/GSGameDBThread.cpp:5303（+1） |
| `gup_create_unit_set_promotion` | ✔ | Game01_SOLES |  | bigint | 1: iOK:int | GameServer/GSGameDBThread.cpp:5414（+1） |
| `gup_delete_all_guild_skill` | ✔ | Game01_SOLES |  | int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10937 |
| `gup_delete_blacklist` | ✔ | Game01_SOLES | ✔ | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:7201 |
| `gup_delete_guild` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10463 |
| `gup_delete_guild_bbs` | ✔ | Game01_SOLES |  | int | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:893（+2） ⚠️2 種呼叫形式 |
| `gup_delete_guild_bbs_join` | ✔ | Game01_SOLES |  | int, bigint | 1: iOK:int | LoginServer/LoginGameDBThread.cpp:150 |
| `gup_delete_guild_member` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:5611（+2） |
| `gup_delete_item` | ✔ | Game01_SOLES | ✔ | bigint, int | 1: iOK:int | CenterServer/CnGameDBThread.cpp:344（+2） |
| `gup_delete_post_blacklist` | ✔ | Game01_SOLES | ✔ | bigint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8823 |
| `gup_delete_post_item_by_PostNo` | ✔ | Game01_SOLES | ✔ | bigint, int? | 1: iOK:int | GameServer/GSGameDBThread.cpp:8120 |
| `gup_delete_quest` | ✔ | Game01_SOLES | ✔ | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3550（+1） |
| `gup_delete_Tutor` | ✔ | Game01_SOLES | ✔ | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8146 |
| `gup_delete_unit` | ✔ | Game01_SOLES | ✔ | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:5646（+1） |
| `gup_friend_accept` | ✔ | Game01_SOLES |  | bigint, bigint, int(enum const), int(enum const), int(enum const) | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9489 |
| `gup_friend_block_unblock` | ✔ | Game01_SOLES |  | bigint, bigint, int(enum const), int(enum const) | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9551（+1） |
| `gup_friend_delete` | ✔ | Game01_SOLES |  | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9523（+1） |
| `gup_friend_get_group_list` | ✔ | Game01_SOLES |  | bigint | N: cGroup:tinyint, wstrGroupName:nvarchar | GameServer/GSGameDBThread.cpp:1586 |
| `gup_friend_get_list` | ✔ | Game01_SOLES |  | bigint | N: m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cGroupID:tinyint, m_cStatus:tinyint | GameServer/GSGameDBThread.cpp:1571 |
| `gup_friend_get_message` | ✔ | Game01_SOLES |  | bigint | N: m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cMessageType:tinyint, m_wstrMessage:nvarchar, m_wstrRegDate:nvarchar | GameServer/GSGameDBThread.cpp:1599 |
| `gup_friend_group_delete` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9735 |
| `gup_friend_group_make` | ✔ | Game01_SOLES |  | bigint, int, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9676 |
| `gup_friend_group_rename` | ✔ | Game01_SOLES |  | bigint, int, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9706 |
| `gup_friend_move` | ✔ | Game01_SOLES |  | bigint, bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9646 |
| `gup_friend_request` | ✔ | Game01_SOLES |  | int(enum const), bigint, nvarchar, int(enum const), int(enum const) | 1: m_iOK:int, m_iUnitUID:bigint | GameServer/GSGameDBThread.cpp:9431 |
| `gup_friend_send_message` | ✔ | Game01_SOLES |  | bigint, nvarchar, int, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:9761 |
| `gup_get_attribute` | ✔ | Game01_SOLES | ✔ | bigint | N: iItemUID:bigint, iAttribEnchantSlotNo:int, iAttribEnchantID:int | Common/ODBC/StoredProcedure.cpp:143（+2） |
| `gup_get_cash_skill_point_info` | ✔ | Game01_SOLES |  | bigint | 1: iCSPoint:smallint, iMaxCSPoint:smallint, m_wstrCSPointEndDate:nvarchar | GameServer/GSGameDBThread.cpp:1178 |
| `gup_get_Character_Count` | ✔ | Game01_SOLES |  | bigint | N: iLogType:int, iCountValue:int | GameServer/GSGameDBThread.cpp:1738 |
| `gup_get_dungeon_clear` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iDungeonID:int, m_iMaxScore:int, m_cMaxTotalRank:tinyint, m_wstrClearTime:nvarchar | GameServer/GSGameDBThread.cpp:783 |
| `gup_get_guild_bbs_join_list` | ✔ | Game01_SOLES |  | — | N: m_iApplyJoinGuildUID:int, m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cUnitClass:tinyint, m_ucLevel:tinyint, m_wstrMessage:nvarchar, m_wstrRegDate:nvarchar | LoginServer/LoginGameDBThread.cpp:804 |
| `gup_get_guild_bbs_list` | ✔ | Game01_SOLES |  | — | N: m_iGuildUID:int, m_wstrGuildName:nvarchar, m_ucGuildLevel:tinyint, m_wstrMasterNickName:nvarchar, m_usCurNumMember:smallint, m_wstrAdMessage:nvarchar, m_wstrFoundingDay:nvarchar, m_wstrAdRegDate:nvarchar, m_wstrAdEndDate:nvarchar | LoginServer/LoginGameDBThread.cpp:783 |
| `gup_get_guild_info` | ✔ | Game01_SOLES |  | int | 1: m_iOK:int, m_wstrGuildName:nvarchar, m_usMaxNumMember:smallint, m_ucGuildLevel:tinyint, m_iGuildEXP:int, m_wstrGuildMessage:nvarchar, m_wstrFoundingDay:nvarchar | GameServer/GSGameDBThread.cpp:10538（+3） |
| `gup_get_guild_member_grade` | ✔ | Game01_SOLES |  | bigint | 1: ucGuildMemberGrade:tinyint, iHonorPointDummy:int | Common/ODBC/StoredProcedure.cpp:247（+2） |
| `gup_get_guild_member_info` | ✔ | Game01_SOLES |  | int | N: m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cUnitClass:tinyint, m_ucLevel:tinyint, m_ucMemberShipGrade:tinyint, wstrLogOutTime:nvarchar, m_wstrMessage:nvarchar | LoginServer/LoginGameDBThread.cpp:289 |
| `gup_get_guild_skill_list_new` | ✔ | Game01_SOLES |  | int | N: m_iSkillID:smallint, m_cSkillLevel:tinyint, m_cSkillCSPoint:tinyint | LoginServer/LoginGameDBThread.cpp:339（+1） |
| `gup_get_guild_skill_point_info` | ✔ | Game01_SOLES |  | int | 1: m_iGuildSPoint:int, m_iGuildCSPoint:int, m_iMaxGuildCSPoint:int, m_wstrGuildCSPointEndDate:nvarchar | LoginServer/LoginGameDBThread.cpp:316（+1） |
| `gup_get_henir_reward_cnt` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: iOK:int, m_iNormal:int, m_iPremium:int, m_iEvent:int | GameServer/GSGameDBThread.cpp:1857 |
| `gup_get_inventory_size` | ✔ | Game01_SOLES | ✔ | bigint | N: iCategoty:int, iNumSlot:int | GameServer/GSGameDBThread.cpp:2073 |
| `gup_get_item_list_pet` | ✔ | Game01_SOLES |  | bigint | N: iItemUID:bigint, iPetUID:bigint | GameServer/GSGameDBThread.cpp:2089 |
| `gup_get_item_list_seal` | ✔ | Game01_SOLES |  | bigint | N: iItemUID:bigint, ucSealData:tinyint | GameServer/GSGameDBThread.cpp:2146 |
| `gup_get_MessengerSN` | ✔ | Game01_SOLES | ✔ | bigint | 1: iTemp:int | GameServer/GSGameDBThread.cpp:6636 |
| `gup_get_my_guild_info` | ✔ | Game01_SOLES |  | bigint | 1: m_iGuildUID:int, m_wstrGuildName:nvarchar | GameServer/GSGameDBThread.cpp:1643（+3） |
| `gup_get_nickname` | ✔ | Game01_SOLES |  | bigint | 1: wstrNickName:nvarchar | GameServer/GSGameDBThread.cpp:11147 |
| `gup_get_note` | ✔ | Game01_SOLES |  | bigint | N: cPageNum:tinyint, iMemoID:int | GameServer/GSGameDBThread.cpp:1427 |
| `gup_get_notecnt` | ✔ | Game01_SOLES |  | bigint | 1: m_cSkillNoteMaxPageNum:tinyint | GameServer/GSGameDBThread.cpp:1411 |
| `gup_get_pet_list` | ✔ | Game01_SOLES |  | bigint | N: m_iPetUID:bigint, m_iPetID:int, m_wstrPetName:nvarchar, m_cEvolutionStep:tinyint, m_sSatiety:smallint, m_iIntimacy:int, m_sExtroversion:smallint, m_sEmotion:smallint, m_wstrRegDate:nvarchar, bIsSummoned:bit, m_bAutoFeed:bit, m_wstrLastFeedDate:nvarchar, m_wstrLastSummonDate:nvarchar, m_bAutoLooting:bit, m_wstrDestroyDate:nvarchar | GameServer/GSGameDBThread.cpp:1685 |
| `gup_get_post_blacklist` | ✔ | Game01_SOLES | ✔ | bigint | N: wstrNickName:nvarchar | GameServer/GSGameDBThread.cpp:7915 |
| `gup_get_PShop_info` | ✔ | Game01_SOLES |  | — | N: m_iUserUID:bigint, m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cPersonalShopType:tinyint, m_wstrPersonalShopName:nvarchar, m_wstrAgencyOpenDate:nvarchar, m_wstrAgencyExpirationDate:nvarchar, m_bOnSale:bit | LoginServer/LoginGameDBThread.cpp:1250 |
| `gup_get_quest_complete_list` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iQuestID:int, wstrCompleteDate:nvarchar | GameServer/GSGameDBThread.cpp:1013 |
| `gup_get_quest_list` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iID:int, m_ucClearData:tinyint, m_ucClearData:tinyint, m_ucClearData:tinyint, m_ucClearData:tinyint, m_ucClearData:tinyint | GameServer/GSGameDBThread.cpp:987 |
| `gup_get_quest_Repeat_complete_list` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iQuestID:int, wstrCompleteDate:nvarchar | GameServer/GSGameDBThread.cpp:1030 |
| `gup_get_rank_exp` | ✔ | Game01_SOLES |  | — | N: m_iUnitUID:bigint, m_iRank:int, m_wstrNickName:nvarchar, m_cUnitClass:tinyint, m_ucLevel:tinyint, m_iEXP:int | LoginServer/LoginGameDBThread.cpp:202 |
| `gup_get_rank_myrecord` | ✔ | Game01_SOLES |  | bigint | N: m_iStageCount:int, m_ulPlayTime:int, m_ucLevel:tinyint, m_cUnitClass:tinyint, wstrRegDate:nvarchar | GameServer/GSGameDBThread.cpp:1615 |
| `gup_get_rank_vs` | ✔ | Game01_SOLES |  | — | N: m_iUnitUID:bigint, m_iRank:int, m_wstrNickName:nvarchar, m_cUnitClass:tinyint, m_ucLevel:tinyint, iPvpRank:int, m_iWin:int, m_iRPoint:int | LoginServer/LoginGameDBThread.cpp:220 |
| `gup_get_recommend_list_me` | ✔ | Game01_SOLES |  | bigint | N: m_iUnitUID:bigint, m_ucLevel:tinyint, cUnitClass:tinyint, m_wstrNickName:nvarchar, m_wstrRecommendDate:nvarchar | GameServer/GSGameDBThread.cpp:11175 |
| `gup_get_remaintime` | ✔ | Game01_SOLES |  | bigint | N: m_iEventUID:int, m_iCumulativeTime:int | GameServer/GSGameDBThread.cpp:1538 |
| `gup_get_resurrection_stone` | ✔ | Game01_SOLES | ✔ | bigint | 1: m_iNumResurrectionStone:int | GameServer/GSGameDBThread.cpp:880 |
| `gup_get_resurrection_stone_autopay` | ✔ | Game01_SOLES |  | bigint | 1: m_iNumAutoPaymentResStone:int, m_wstrAutoPayResStoneLastDate:nvarchar | GameServer/GSGameDBThread.cpp:900 |
| `gup_get_select_unit` | ✔ | Game01_SOLES |  | nvarchar(bigint) | 1: m_iOK:int, strUnitCreateDate:nvarchar | GameServer/GSGameDBThread.cpp:11855 |
| `gup_get_tc_clear` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iTCID:int, m_wstrClearTime:nvarchar | GameServer/GSGameDBThread.cpp:800 |
| `gup_get_title_list` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iTitleID:int, m_wstrEndDate:nvarchar, bIsEquippedTitle:bit | GameServer/GSGameDBThread.cpp:1055 |
| `gup_get_title_mission_list` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iID:int, m_sClearData:smallint, m_sClearData:smallint, m_sClearData:smallint, m_sClearData:smallint, m_sClearData:smallint | GameServer/GSGameDBThread.cpp:1131 |
| `gup_get_unit_info_by_unituid` | ✔ | Game01_SOLES | ✔ | bigint | 1: m_nUnitUID:bigint, m_cUnitClass:tinyint, m_iEXP:int, m_ucLevel:tinyint, m_iED:int, m_iBaseHP:int, m_iAtkPhysic:int, m_iAtkMagic:int, m_iDefPhysic:int, m_iDefMagic:int, m_iSPoint:int, m_wstrNickName:nvarchar, iMapIDDummy:int, m_iSpirit:int, m_bIsSpiritUpdated:bit, m_iRecommendUnitUID:bigint | GameServer/GSGameDBThread.cpp:517（+4） |
| `gup_get_unit_lastpoint` | ✔ | Game01_SOLES |  | bigint | 1: m_iRealDataED:int | GameServer/GSGameDBThread.cpp:762 |
| `gup_get_unit_name` | ✔ | Game01_SOLES |  | nvarchar | 1: m_iUnitUID:bigint | GameServer/GSGameDBThread.cpp:13826 |
| `gup_get_unit_uid` | ✔ | Game01_SOLES | ✔ | nvarchar | 1: unitUID:bigint | GameServer/GSGameDBThread.cpp:5726（+7） |
| `gup_get_unitclass_by_unituid` | ✔ | Game01_SOLES |  | bigint | 1: iClass:int | GameServer/GSGameDBThread.cpp:5742（+1） |
| `gup_get_unitclass_level` | ✔ | Game01_SOLES |  | nvarchar | 1: iOK:int, m_iReceiverUnitClass:int, m_cReceiverLevel:tinyint | GameServer/GSGameDBThread.cpp:8662 |
| `gup_get_unsealed_skill_info` | ✔ | Game01_SOLES |  | bigint | N: iSkillID:smallint | GameServer/GSGameDBThread.cpp:1205 |
| `gup_get_user_info` | ✔ | Game01_SOLES | ✔ | bigint, nvarchar | 1: nUnitSlot:int | Common/ODBC/StoredProcedure.cpp:197（+1） ⚠️2 種呼叫形式 |
| `gup_get_userid_by_nickname` | ✔ | Game01_SOLES | ✔ | nvarchar | 1: m_iOK:int, m_wstrUserID:nvarchar, m_iReceiverUserUID:bigint, m_iReceiverUnitUID:bigint | GameServer/GSGameDBThread.cpp:8641 |
| `gup_get_WishList` | ✔ | Game01_SOLES | ✔ | bigint | N: iSlotID:int, iItemID:int | GameServer/GSGameDBThread.cpp:8458 |
| `gup_insert_blacklist` | ✔ | Game01_SOLES | ✔ | bigint, bigint | 1: m_iOK:int, m_wstrNickName:? | GameServer/GSGameDBThread.cpp:7174 |
| `gup_insert_cash_skill_point_info` | ✔ | Game01_SOLES |  | bigint, int, int | 1: m_iOK:int, m_wstrEndDate:nvarchar | GameServer/GSGameDBThread.cpp:9114 |
| `gup_insert_dungeon_clear` | ✔ | Game01_SOLES | ✔ | bigint, int, int, int, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:2806 |
| `gup_insert_guild_bbs` | ✔ | Game01_SOLES |  | int, nvarchar, smallint | 1: m_iOK:int, m_wstrAdRegDate:nvarchar, m_wstrAdEndDate:nvarchar | LoginServer/LoginGameDBThread.cpp:913（+1） |
| `gup_insert_guild_bbs_join` | ✔ | Game01_SOLES |  | int, bigint, nvarchar | 1: m_iOK:int, m_wstrRegDate:nvarchar | LoginServer/LoginGameDBThread.cpp:1025 |
| `gup_insert_guild_cash_skill_point_info` | ✔ | Game01_SOLES |  | int, int, int | 1: m_iOK:int, m_wstrEndDate:nvarchar | LoginServer/LoginGameDBThread.cpp:594 |
| `gup_insert_inventory_size` | ✔ | Game01_SOLES | ✔ | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:8351（+1） ⚠️2 種呼叫形式 |
| `gup_insert_item` | ✔ | Game01_SOLES | ✔ | bigint, int, int, int, smallint, smallint, int, int, int, int, int | 1: iOK:int, iItemUID:bigint, m_wstrExpirationDate:nvarchar | CenterServer/CnGameDBThread.cpp:112（+1） |
| `gup_insert_note` | ✔ | Game01_SOLES |  | bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:11240 |
| `gup_insert_notecnt` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:11209 |
| `gup_insert_patchitem` | ✔ | Game01_SOLES |  | nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:9788 |
| `gup_insert_post_blacklist` | ✔ | Game01_SOLES | ✔ | bigint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8794 |
| `gup_insert_post_item` | ✔ | Game01_SOLES | ✔ | bigint, bigint, smallint, int, int, nvarchar | 1: m_iOK:int, m_iPostNo:bigint, m_wstrRegDate:nvarchar | GameServer/GSGameDBThread.cpp:7565（+7） ⚠️7 種呼叫形式 |
| `gup_insert_querystats` | ✔ | Game01_SOLES |  | nvarchar, int?, int, int?, int?, int?, int? | — | CenterServer/CnGameDBThread.cpp:26（+4） |
| `gup_insert_rank_myrecord` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:3872 |
| `gup_insert_recommend` | ✔ | Game01_SOLES | ✔ | bigint, nvarchar | 1: m_iOK:int, m_iRecommendedUnitUID:bigint | GameServer/GSGameDBThread.cpp:7516 |
| `gup_insert_tc_clear` | ✔ | Game01_SOLES | ✔ | bigint, int, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:2886 |
| `gup_insert_Title` | ✔ | Game01_SOLES | ✔ | bigint, int, smallint | 1: m_iOK:int, m_wstrEndDate:nvarchar | GameServer/GSGameDBThread.cpp:8869（+1） |
| `gup_insert_tutor` | ✔ | Game01_SOLES | ✔ | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8178 |
| `gup_insert_unsealed_skill` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:6449（+3） ⚠️2 種呼叫形式 |
| `gup_insert_xmas_event` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:11040 |
| `gup_restore_nickname` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:7105（+1） |
| `gup_select_30min` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iEventUID:int, m_wstrEventTime:nvarchar | GameServer/GSGameDBThread.cpp:1496 |
| `gup_select_blacklist` | ✔ | Game01_SOLES | ✔ | bigint | N: m_iUnitUID:bigint, m_wstrNickName:nvarchar | GameServer/GSGameDBThread.cpp:1474 |
| `gup_select_event_account_acc` | ✔ | Game01_SOLES |  | bigint | N: m_iEventUID:int, m_iCumulativeTime:int | GameServer/GSGameDBThread.cpp:1552 |
| `gup_select_event_account_nor` | ✔ | Game01_SOLES |  | bigint | N: m_iEventUID:int, m_wstrEventTime:nvarchar | GameServer/GSGameDBThread.cpp:1523 |
| `gup_select_unit_new` | ✔ | Game01_SOLES |  | bigint, bigint | 1: iOK:int, m_wstrUnitCreateDate:nvarchar, m_wstrUnitLastLoginDate:nvarchar, m_iSupplyCnt:int, m_iQuantity:int | GameServer/GSGameDBThread.cpp:450 |
| `gup_update_30min` | ✔ | Game01_SOLES | ✔ | bigint, int, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8516（+2） |
| `gup_update_Attribute` | ✔ | Game01_SOLES | ✔ | bigint, bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8694（+3） ⚠️4 種呼叫形式 |
| `gup_update_cash_skill_period` | ✔ | Game01_SOLES |  | bigint, int | — | GameServer/GSGameDBThread.cpp:9107 |
| `gup_update_cash_skill_point_info` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:6161（+2） |
| `gup_update_Character_Count` | ✔ | Game01_SOLES |  | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:4093 |
| `gup_update_Enchant` | ✔ | Game01_SOLES | ✔ | bigint, bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:7318（+2） |
| `gup_update_event_account_nor` | ✔ | Game01_SOLES |  | int(enum const), int, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8489（+1） |
| `gup_update_get_post_item` | ✔ | Game01_SOLES | ✔ | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:7979 |
| `gup_update_guild_cash_skill_period` | ✔ | Game01_SOLES |  | int, int | 1: m_iOK:int, m_wstrEndDate:nvarchar | LoginServer/LoginGameDBThread.cpp:561 |
| `gup_update_guild_cash_skill_point_info` | ✔ | Game01_SOLES |  | int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10825（+2） |
| `gup_update_guild_exp` | ✔ | Game01_SOLES |  | bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10705 |
| `gup_update_guild_lastdate` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3921 |
| `gup_update_guild_level` | ✔ | Game01_SOLES |  | int, tinyint | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:371 |
| `gup_update_guild_master` | ✔ | Game01_SOLES |  | bigint, bigint, int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10005 |
| `gup_update_guild_maxno` | ✔ | Game01_SOLES |  | int, smallint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10585 |
| `gup_update_guild_member_exp` | ✔ | Game01_SOLES |  | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3945（+2） |
| `gup_update_guild_member_grade` | ✔ | Game01_SOLES |  | bigint, int, tinyint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10039 |
| `gup_update_guild_member_message` | ✔ | Game01_SOLES |  | bigint, int, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10389 |
| `gup_update_guild_message` | ✔ | Game01_SOLES |  | bigint, int, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10110 |
| `gup_update_guild_skill_info_new` | ✔ | Game01_SOLES |  | int, int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10789（+2） ⚠️2 種呼叫形式 |
| `gup_update_guild_skill_point` | ✔ | Game01_SOLES |  | int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:10859（+5） |
| `gup_update_henir_reward_cnt` | ✔ | Game01_SOLES |  | bigint, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:4123 |
| `gup_update_item` | ✔ | Game01_SOLES | ✔ | bigint, bigint, int(enum const), int | 1: iOK:int | CenterServer/CnGameDBThread.cpp:280（+4） ⚠️3 種呼叫形式 |
| `gup_update_item_period` | ✔ | Game01_SOLES |  | bigint, bigint, smallint | 1: m_iOK:int, m_wstrExpirationDate:nvarchar | GameServer/GSGameDBThread.cpp:11549 |
| `gup_update_item_position` | ✔ | Game01_SOLES | ✔ | bigint, int, int | — | GameServer/GSGameDBThread.cpp:3100（+1） ⚠️2 種呼叫形式 |
| `gup_update_item_position_pet` | ✔ | Game01_SOLES |  | bigint, bigint, bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3108 |
| `gup_update_item_seal` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | CenterServer/CnGameDBThread.cpp:164（+5） ⚠️4 種呼叫形式 |
| `gup_update_pet_call` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:11395（+1） |
| `gup_update_pet_info` | ✔ | Game01_SOLES |  | bigint, int, smallint, int, smallint, smallint, bit, nvarchar, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:4045 |
| `gup_update_PShop_info_IsPShopOpen` | ✔ | Game01_SOLES |  | bigint, int? | 1: iOK:int | LoginServer/LoginGameDBThread.cpp:1365（+1） |
| `gup_update_PShop_info_On_Off` | ✔ | Game01_SOLES |  | bigint, int? | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:1685 |
| `gup_update_PShop_info_PShopName` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:1466 |
| `gup_update_PShopinfo` | ✔ | Game01_SOLES |  | bigint, int?, nvarchar, int?, int | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:1395 |
| `gup_update_quest` | ✔ | Game01_SOLES | ✔ | bigint, int, int, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3514 |
| `gup_update_read_post_letter` | ✔ | Game01_SOLES | ✔ | bigint, bigint | 1: iOK:int | GameServer/GSGameDBThread.cpp:7938 |
| `gup_update_remaintime` | ✔ | Game01_SOLES |  | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:4009（+1） |
| `gup_update_remaintime_account` | ✔ | Game01_SOLES |  | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3988 |
| `gup_update_resurrection_stone` | ✔ | Game01_SOLES | ✔ | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3438 |
| `gup_update_resurrection_stone_autopay` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3464 |
| `gup_update_title` | ✔ | Game01_SOLES |  | bigint, int, smallint | — | GameServer/GSGameDBThread.cpp:8860（+1） |
| `gup_update_title_hang` | ✔ | Game01_SOLES | ✔ | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:1094（+2） |
| `gup_update_title_mission` | ✔ | Game01_SOLES | ✔ | bigint, int, smallint, smallint, smallint, smallint, smallint | 1: iOK:int | GameServer/GSGameDBThread.cpp:3592 |
| `gup_update_unit_lastpoint` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3410 |
| `gup_update_ussize` | ✔ | Game01_SOLES |  | int(enum const), int, int | 1: m_iOK:int, m_iCharSlotSize:int | GameServer/GSGameDBThread.cpp:8426 |
| `gup_update_WishList` | ✔ | Game01_SOLES | ✔ | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3841 |
| `lup_get_LGlobalProxy` | ✔ | Log_SOLES |  | int | 1: m_iProxyID:int | GlobalServer/GlobalLogDBThread.cpp:161 |
| `lup_insert_catch_hackuser_info` | ✔ | Log_SOLES |  | bigint, bigint, int | （只呼叫 Fetch） | GameServer/GSLogDBThread.cpp:3558 |
| `lup_insert_inventory_ED_log` | ✔ | Log_SOLES |  | bigint, bigint, int, int, int, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:3723 |
| `lup_insert_pirate_EventInfo` | ✔ | Log_SOLES |  | nvarchar, int, nvarchar, nvarchar, int | 1: iOK:int | GlobalServer/GlobalLogDBThread.cpp:816 |
| `lup_insert_store_log` | ✔ | Log_SOLES |  | bigint, bigint, int, bigint, int, int, bit, int | 1: iOK:int | LoginServer/LoginLogDBThread.cpp:909 |
| `lup_update_stone_cnt` | ✔ | Log_SOLES |  | int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:3531 |
| `mup_auth_global_user` | ✔ | Account |  | nvarchar | 1: m_iOK:int, m_iUserUID:bigint | ChannelServer/ChannelAccountDBThread.cpp:109（+1） |
| `mup_auth_user` | ✔ | Account |  | bit, nvarchar, nvarchar, int, int | 1: m_iOK:int, m_nUserUID:bigint, m_wstrName:nvarchar, m_iAuthLevel:int, m_bPlayGuide:bit, m_bInternalUser:bit, m_wstrEndTime:nvarchar, m_wstrBlockReason:nvarchar, m_bIsRecommend:bit, m_wstrRegDate:nvarchar, m_wstrLastLogin:nvarchar, m_uiNexonSN:int | LoginServer/LoginAccountDBThread.cpp:159（+1） |
| `mup_create_Comebackuser_info` | ✔ | Account |  | bigint, int, nvarchar, nvarchar | 1: iOK:int | GameServer/GSAccountDBThread.cpp:1392 |
| `mup_create_global_user` | ✔ | Account |  | nvarchar, nvarchar, int, int, int, nvarchar, int, int | 1: m_iOK:int, m_iUserUID:bigint, bPlayGuide:bit, bInternalUser:bit, bGuestUser:bit | ChannelServer/ChannelAccountDBThread.cpp:145 |
| `mup_create_nx_user` | ✔ | Account |  | nvarchar, nvarchar, int, bit, int, nvarchar, tinyint, int | 1: m_iOK:int, m_nUserUID:bigint, m_bPlayGuide:bit, m_bInternalUser:bit, m_bIsRecommend:bit, m_wstrRegDate:nvarchar | LoginServer/LoginAccountDBThread.cpp:230 |
| `mup_create_second_pw` | ✔ | Account |  | bigint, nvarchar | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:1187 |
| `mup_create_user` | ✔ | Account |  | nvarchar, nvarchar, nvarchar, tinyint | 1: m_iOK:int, m_iUserUID:bigint | LoginServer/LoginAccountDBThread.cpp:102 |
| `mup_delete_second_pw` | ✔ | Account |  | bigint, nvarchar | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:1212 |
| `mup_get_add` | ✔ | Account |  | — | N: strMachineID:varchar | ChannelServer/ChannelAccountDBThread.cpp:563（+1） |
| `mup_get_authority_list` | ✔ | Account |  | int | N: wstrUserID:nvarchar, wstrUserName:nvarchar | GameServer/GSAccountDBThread.cpp:344 |
| `mup_get_comeback_logout` | ✔ | Account |  | bigint | 1: m_wstrLastConnectDate:nvarchar | GameServer/GSAccountDBThread.cpp:966（+1） |
| `mup_get_Comebackuser_info` | ✔ | Account |  | bigint | 1: m_bIsComeBackUser:bit, m_wstrComeBackBuffEndDate:nvarchar | GameServer/GSAccountDBThread.cpp:930 |
| `mup_get_hackerlist` | ✔ | Account |  | bigint | 1: iOK:int | LoginServer/LoginAccountDBThread.cpp:347（+1） |
| `mup_get_MessengerSN` | ✔ | Account |  | int?, bigint | 1: iTemp:int | GameServer/GSAccountDBThread.cpp:181 |
| `mup_get_rejected_user` | ✔ | Account |  | — | N: iUserUID:bigint | LoginServer/LoginAccountDBThread.cpp:712 |
| `mup_get_release_tick` | ✔ | Account |  | — | N: iType:int, iReleaseTick:int | ChannelServer/ChannelAccountDBThread.cpp:525（+1） |
| `mup_get_second_pw_Info` | ✔ | Account |  | bigint | 1: m_bUseSecondPW:bit, m_wstrSecondPW:nvarchar, m_iFailedCount:int, m_wstrLastAuthDate:nvarchar | GameServer/GSAccountDBThread.cpp:861（+2） |
| `mup_get_TradeBlock_user` | ✔ | Account |  | — | N: iUserUID:bigint | LoginServer/LoginAccountDBThread.cpp:730 |
| `mup_get_UserUID_Count` | ✔ | Account |  | bigint | N: iLogType:int, iCountValue:int | LoginServer/LoginAccountDBThread.cpp:386（+1） |
| `mup_insert_comeback_logout` | ✔ | Account |  | bigint, nvarchar | 1: iOK:int | GameServer/GSAccountDBThread.cpp:1443 |
| `mup_insert_hackerlist` | ✔ | Account |  | bigint | 1: iOK:int | GameServer/GSAccountDBThread.cpp:773 |
| `mup_insert_hacking_user` | ✔ | Account |  | bigint, nvarchar | 1: iOK:int | GameServer/GSAccountDBThread.cpp:826 |
| `mup_insert_MessengerSN` | ✔ | Account |  | int(enum const), int, bigint | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:378（+2） |
| `mup_insert_querystats` | ✔ | Account |  | nvarchar, int?, int, int?, int?, int?, int? | — | ChannelServer/ChannelAccountDBThread.cpp:30（+3） |
| `mup_insert_rejected_user` | ✔ | Account |  | bigint, int | 1: iOK:int | LoginServer/LoginAccountDBThread.cpp:782 |
| `mup_insert_TradeBlock_user` | ✔ | Account |  | bigint, int | 1: iOK:int | LoginServer/LoginAccountDBThread.cpp:808 |
| `mup_insert_user_play_time_all` | ✔ | Account |  | bigint, nvarchar, nvarchar, nvarchar, bit, bit, int, int, int, int, int, int, int, int, nvarchar, int, bit | 1: iOK:int | GameServer/GSAccountDBThread.cpp:215 |
| `mup_login_mornitor_user` | ✔ | Account |  | nvarchar, nvarchar | 1: m_iAuthLevel:int | ChannelServer/ChannelAccountDBThread.cpp:502 |
| `mup_set_play_guide` | ✔ | Account |  | int(enum const), bit | 1: iOK:int | GameServer/GSAccountDBThread.cpp:277 |
| `mup_set_user_authority` | ✔ | Account |  | nvarchar, int | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:310 |
| `mup_update_Comebackuser_finish` | ✔ | Account |  | bigint | 1: _iOK:int | GameServer/GSAccountDBThread.cpp:1001（+1） |
| `mup_update_hackerlist` | ✔ | Account |  | bigint, int | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:747 |
| `mup_update_islogin` | ✔ | Account |  | bigint, bit | 1: iOK:int | LoginServer/LoginAccountDBThread.cpp:633 |
| `mup_update_isrecommend` | ✔ | Account |  | int(enum const) | 1: iOK:int | GameServer/GSAccountDBThread.cpp:724 |
| `mup_update_login_time` | ✔ | Account |  | int(enum const) | 1: iOK:int | GameServer/GSAccountDBThread.cpp:253 |
| `mup_update_second_pw` | ✔ | Account |  | bigint, nvarchar, nvarchar | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:1236 |
| `mup_update_second_pw_authfailed` | ✔ | Account |  | bigint | 1: iOK:int, iFailedCount:int | GameServer/GSAccountDBThread.cpp:1151 |
| `mup_update_second_pw_authsuccess` | ✔ | Account |  | bigint, nvarchar | 1: m_iOK:int, m_wstrCurrTime:nvarchar | GameServer/GSAccountDBThread.cpp:1127 |
| `mup_update_securitytype` | ✔ | Account |  | bigint, int | 1: iOK:int | GameServer/GSAccountDBThread.cpp:1262 |
| `mup_update_user_otp` | ✔ | Account |  | bigint, nvarchar | 1: m_iOK:int | ChannelServer/ChannelAccountDBThread.cpp:193（+3） |
| `mup_update_UserUID_Count` | ✔ | Account |  | bigint, int, int | 1: iOK:int | LoginServer/LoginAccountDBThread.cpp:647 |
| `mup_verify_user_otp` | ✔ | Account |  | bigint, nvarchar | 1: m_iOK:int | ChannelServer/ChannelAccountDBThread.cpp:289（+2） |
| `P_AbuserList_INS` | ✔ | Log_SOLES |  | int, int?, int? | 1: iOK:int | GameServer/GSLogDBThread.cpp:2167 |
| `P_AbuserList_SEL` | ✔ | Log_SOLES |  | int, int | N: iUnitUID:bigint | CenterServer/CnLogDBThread.cpp:663（+1） |
| `P_ChatLog_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, bigint, int, nvarchar | — | CenterServer/CnLogDBThread.cpp:167 |
| `P_CheatLog_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, nvarchar, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:1203 |
| `P_DropEvent_SEL` | ✔ | Log_SOLES |  | int | N: m_iTimeDropID:int, m_iDropItemID:int, m_wstrDropTime:nvarchar, m_wstrServerIP:nvarchar, bIsDrop:bit, m_bNoticeMsg:bit | CenterServer/CnLogDBThread.cpp:695 |
| `P_DropEvent_UPD` | ✔ | Log_SOLES |  | int, int, bigint | 1: m_iOK:int | CenterServer/CnLogDBThread.cpp:736 |
| `P_ESReward_SEL` | ✘ | relay |  | bigint | N: m_iRID:bigint, m_wstrUserID:nvarchar, m_iUserUID:bigint, m_iUnitUID:bigint, m_iRewardID:int | GameServer/GSRelayDBThread.cpp:122 |
| `P_ESRewardList_SET` | ✘ | relay |  | bigint | 1: iOK:int | GameServer/GSRelayDBThread.cpp:154 |
| `P_ESUnitInfo_SET` | ✘ | relay |  | nvarchar, bigint, bigint, nvarchar, int, int, bit, nvarchar, nvarchar, int | 1: iOK:int | GameServer/GSRelayDBThread.cpp:77 |
| `P_EventInfo_SEL` | ✔ | Log_SOLES |  | int | N: m_iEventUID:int, m_wstrEventName:nvarchar, m_iEventType:int, m_wstrBeginDate:nvarchar, m_wstrEndDate:nvarchar, m_iScriptID:int, m_bOn:bit | CenterServer/CnLogDBThread.cpp:539（+2） |
| `P_FrameRate_SET` | ✔ | Log_SOLES |  | int, int, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:489 |
| `P_GAdvertisementEvent_INT` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:12210 |
| `P_GAdvertisementEvent_SEL` | ✔ | Game01_SOLES |  | bigint | N: iEventUID:int | GameServer/GSGameDBThread.cpp:1511 |
| `P_GBankShare_CHK` | ✔ | Game01_SOLES |  | int(enum const) | N: m_iOK:int | GameServer/GSGameDBThread.cpp:5258 |
| `P_GBankShare_INS` | ✔ | Game01_SOLES |  | bigint, bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12180 |
| `P_GBuffeffect_UPD` | ✔ | Game01_SOLES |  | bigint, int, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:4476 |
| `P_GCoolTime_INS` | ✔ | Game01_SOLES |  | bigint, int(enum const), int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:4435 |
| `P_GCoolTime_INS_New` | ✔ | Game01_SOLES |  | bigint, int(enum const), int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:4265 |
| `P_GCoolTime_INS_Quick` | ✔ | Game01_SOLES |  | bigint, int(enum const), int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:4366 |
| `P_GCoolTime_SEL` | ✔ | Game01_SOLES |  | bigint | N: iCoolTimeType:int, iSlotID:int, iCoolTime:int | GameServer/GSGameDBThread.cpp:677 |
| `P_GCouple_Info_INT_UPD` | ✔ | Game01_SOLES |  | int, bigint, bigint, nvarchar, nvarchar, int | 1: m_iOK:int | CenterServer/CnGameDBThread.cpp:643（+4） |
| `P_GCouple_Info_SEL` | ✔ | Game01_SOLES |  | bigint | 1: m_iOtherUnitUID:bigint, m_wstrOtherNickName:nvarchar, m_cRelationshipType:tinyint, wstrWeddingDate:nvarchar, m_wstrLoveWord:nvarchar, wstrLastRewardDate:nvarchar, m_cRewardTitleType:tinyint | GameServer/GSGameDBThread.cpp:1976 |
| `P_GCouple_Info_SEL_Check` | ✔ | Game01_SOLES |  | nvarchar | 1: m_iOK:int, m_iOtherUserUID:bigint, m_iOtherUnitUID:bigint, m_cUnitClass:tinyint, m_cRelationshipType:tinyint | GameServer/GSGameDBThread.cpp:13289 |
| `P_GCouple_Info_SEL_PartnerInfo` | ✔ | Game01_SOLES |  | bigint | 1: m_iOK:int, m_ucLevel:tinyint, m_cUnitClass:tinyint, wstrLastLogOutTime:nvarchar | LoginServer/LoginGameDBThread.cpp:2231 |
| `P_GCouple_Info_UPD_LastLogOffDate` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:13740 |
| `P_GCouple_Info_UPD_RegDate` | ✔ | Game01_SOLES |  | bigint, bigint, real | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:13951 |
| `P_GCouple_WeddingInfo_INT` | ✔ | Game01_SOLES |  | bigint, bigint, int, int, nvarchar, nvarchar, nvarchar | 1: m_iOK:int, m_iWeddingUID:int | GameServer/GSGameDBThread.cpp:13413 |
| `P_GCouple_WeddingInfo_SEL` | ✔ | Game01_SOLES |  | — | N: m_iWeddingUID:int, m_iGroom:bigint, m_iBride:bigint, m_cWeddingHallType:tinyint, m_cOfficiantNPC:tinyint, m_wstrWeddingDate:nvarchar, m_wstrWeddingMsg:nvarchar | LoginServer/LoginGameDBThread.cpp:2146 |
| `P_GCouple_WeddingInfo_UPD` | ✔ | Game01_SOLES |  | int | 1: m_iOK:int | CenterServer/CnGameDBThread.cpp:660（+1） |
| `P_GCouple_WeddingInvitation_SEL` | ✔ | Game01_SOLES |  | bigint | 1: iWeddingUID:int | GameServer/GSGameDBThread.cpp:13856 |
| `P_GCouple_WeddingInvitation_Wedding_INT` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:8087 |
| `P_GDenyOption_SEL` | ✔ | Game01_SOLES |  | bigint | 1: m_cDenyFriendShip:tinyint, m_cDenyInviteGuild:tinyint, m_cDenyParty:tinyint, m_cDenyPersonalTrade:tinyint, m_cDenyRequestCouple:tinyint, m_cDenyInvitePracticePVP:tinyint | GameServer/GSGameDBThread.cpp:1444（+1） |
| `P_GDenyOption_UPD` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:3800 |
| `P_GEvent_GlobalMission_INS` | ✔ | Game01_SOLES |  | nvarchar, bigint | 1: iOK:int | GameServer/GSGameDBThread.cpp:14380 |
| `P_GEventDungeonData_GET` | ✔ | Game01_SOLES |  | bigint | N: m_iDungeonID:int, m_iPlayTimes:int, m_iClearTimes:int | GameServer/GSGameDBThread.cpp:814 |
| `P_GEventDungeonData_SET` | ✔ | Game01_SOLES |  | bigint, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:2849 |
| `P_GEventElesisClassChange_GET` | ✔ | Game01_SOLES |  | bigint | 1: m_ucCheckPowerScore:tinyint, m_ucCheckPowerCount:tinyint, wstrCheckPowerTime:nvarchar | GameServer/GSGameDBThread.cpp:953 |
| `P_GEventElesisClassChange_SET` | ✔ | Game01_SOLES |  | bigint, tinyint, tinyint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:14407（+1） |
| `P_GEventEndYear_GET` | ✔ | Game01_SOLES |  | bigint, tinyint | 1: m_ucOldYearMissionRewardedLevel:tinyint | GameServer/GSGameDBThread.cpp:928 |
| `P_GEventEndYear_UPD` | ✔ | Game01_SOLES |  | bigint, tinyint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:14343 |
| `P_GEventNewYear_GET` | ✔ | Game01_SOLES |  | bigint, bigint | 1: iNewYearEventUnitUID:bigint, m_iNewYearMissionStepID:int | GameServer/GSGameDBThread.cpp:938 |
| `P_GEventNewYear_SET` | ✔ | Game01_SOLES |  | bigint, bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:14361 |
| `P_GEventTradeCount_GET` | ✔ | Game01_SOLES |  | bigint | 1: m_iExchangeCount:int | GameServer/GSGameDBThread.cpp:2010 |
| `P_GEventTradeCount_UPD` | ✔ | Game01_SOLES |  | bigint | 1: m_iExchangeCount:int | GameServer/GSGameDBThread.cpp:9014 |
| `P_GGuild_Name_CHK` | ✔ | Game01_SOLES |  | nvarchar | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:2012 |
| `P_GGuild_Name_UPT` | ✔ | Game01_SOLES |  | int, nvarchar | 1: m_iOK:int | LoginServer/LoginGameDBThread.cpp:2043 |
| `P_GItem_Check` | ✔ | Game01_SOLES |  | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:7657 |
| `P_GItem_Equipped_Item_SEL` | ✔ | Game01_SOLES |  | bigint | N: m_iItemUID:bigint, m_iItemID:int, m_cUsageType:tinyint, m_iQuantity:int, m_sEndurance:smallint, m_sPeriod:smallint, m_wstrExpirationDate:nvarchar, iEnchantLevel:int, arrSocketOption[0]:int, arrSocketOption[1]:int, arrSocketOption[2]:int, arrSocketOption[3]:int, arrSocketOption[4]:int, m_byteExpandedSocketNum:tinyint, m_cSlotCategory:tinyint, m_sSlotID:smallint | Common/ODBC/StoredProcedure.cpp:74（+2） |
| `P_GItem_GET_BankItem_New` | ✔ | Game01_SOLES |  | bigint | N: m_iItemUID:bigint, m_iItemID:int, m_cUsageType:tinyint, m_iQuantity:int, m_sEndurance:smallint, m_sPeriod:smallint, m_wstrExpirationDate:nvarchar, iEnchantLevel:int, arrSocketOption[0]:int, arrSocketOption[1]:int, arrSocketOption[2]:int, arrSocketOption[3]:int, arrSocketOption[4]:int, m_byteExpandedSocketNum:tinyint, arrRandomSocketOption[0]:int, arrRandomSocketOption[1]:int, arrRandomSocketOption[2]:int, arrRandomSocketOption[3]:int, arrRandomSocketOption[4]:int, m_cSlotCategory:tinyint, m_sSlotID:smallint | GameServer/GSGameDBThread.cpp:11923 |
| `P_GItem_ItemList_SEL` | ✔ | Game01_SOLES |  | bigint | N: m_iItemUID:bigint, m_iItemID:int, m_cUsageType:tinyint, m_iQuantity:int, m_sEndurance:smallint, m_sPeriod:smallint, m_wstrExpirationDate:nvarchar, iEnchantLevel:int, arrSocketOption[0]:int, arrSocketOption[1]:int, arrSocketOption[2]:int, arrSocketOption[3]:int, arrSocketOption[4]:int, m_byteExpandedSocketNum:tinyint, m_cSlotCategory:tinyint, m_sSlotID:smallint | GameServer/GSGameDBThread.cpp:2197 |
| `P_GItem_Total_Pshop_New` | ✔ | Game01_SOLES |  | int, bigint, bigint, int, int, bigint, int, int, int, int, int, int, int, nvarchar（依元素重複） | 1: m_iOK:int, iItemUID[0]:bigint, iItemUID[1]:bigint, iItemUID[2]:bigint, iItemUID[3]:bigint, iItemUID[4]:bigint, iItemUID[5]:bigint, iItemUID[6]:bigint, iItemUID[7]:bigint, iItemUID[8]:bigint, iItemUID[9]:bigint, iItemUID[10]:bigint, iItemUID[11]:bigint, iItemUID[12]:bigint, iItemUID[13]:bigint, iItemUID[14]:bigint | LoginServer/LoginGameDBThread.cpp:1460（+2） ⚠️3 種呼叫形式 |
| `P_GItem_Total_Trade_New` | ✔ | Game01_SOLES |  | int, bigint, int, bigint, int, int, int, int, int（依元素重複） | 1: m_iOK:int, iItemUID[0]:bigint, iItemUID[1]:bigint, iItemUID[2]:bigint, iItemUID[3]:bigint, iItemUID[4]:bigint, iItemUID[5]:bigint, iItemUID[6]:bigint, iItemUID[7]:bigint, iItemUID[8]:bigint, iItemUID[9]:bigint, iItemUID[10]:bigint, iItemUID[11]:bigint, iItemUID[12]:bigint, iItemUID[13]:bigint, iItemUID[14]:bigint, iItemUID[15]:bigint, iItemUID[16]:bigint, iItemUID[17]:bigint, iItemUID[18]:bigint, iItemUID[19]:bigint | CenterServer/CnGameDBThread.cpp:385（+1） ⚠️2 種呼叫形式 |
| `P_GItem_Trade_BankItem_New` | ✔ | Game01_SOLES |  | bigint, bigint, bigint, int, int, int, int | 1: m_iOK:int, m_iNewItemUID:bigint, m_wstrRegDate:nvarchar | GameServer/GSGameDBThread.cpp:4669（+1） |
| `P_GItem_UPT_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12550 |
| `P_GItemAttribute_SEL_BankItem` | ✔ | Game01_SOLES |  | bigint | N: iItemUID:bigint, iAttribEnchantSlotNo:int, iAttribEnchantID:int | GameServer/GSGameDBThread.cpp:12001 |
| `P_GItemInventorySize_INS` | ✔ | Game01_SOLES |  | bigint, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:14553 |
| `P_GItemInventorySize_SEL_Bank` | ✔ | Game01_SOLES |  | bigint | 1: iBankSize:int | GameServer/GSGameDBThread.cpp:11905 |
| `P_GItemSeal_SEL_BankItem` | ✔ | Game01_SOLES |  | bigint | N: iItemUID:bigint, iSealCnt:int | GameServer/GSGameDBThread.cpp:12053 |
| `P_GItemSocket_Random_INT_UPD` | ✔ | Game01_SOLES |  | bigint, bigint, int, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:2556（+2） |
| `P_GItemSocket_Random_SEL` | ✔ | Game01_SOLES |  | bigint | N: iItemUID:bigint, arrRandomSocketOption[0]:int, arrRandomSocketOption[1]:int, arrRandomSocketOption[2]:int, arrRandomSocketOption[3]:int, arrRandomSocketOption[4]:int | GameServer/GSGameDBThread.cpp:2161（+1） |
| `P_GItemSocket_SET` | ✔ | Game01_SOLES |  | bigint, bigint, int, int, int, int, int, tinyint | 1: iOK:int | CenterServer/CnGameDBThread.cpp:221（+3） |
| `P_GNote_UPT_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12504 |
| `P_GPet_Info_DEL` | ✔ | Game01_SOLES |  | bigint | 1: m_iOK:bigint | GameServer/GSGameDBThread.cpp:14310 |
| `P_GPet_Info_PickUP_UPT` | ✔ | Game01_SOLES |  | bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:11337（+1） |
| `P_GPet_Info_UPD_ChangePet` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:13099 |
| `P_GPet_Info_UPT` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:11500 |
| `P_GPost_DEL_System` | ✔ | Game01_SOLES |  | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:8042 |
| `P_GPost_DEL_Wedding` | ✔ | Game01_SOLES |  | bigint, bigint, bit | 1: m_iOK:int, m_iWeddingUID:int, wstrWeddingDate:nvarchar | GameServer/GSGameDBThread.cpp:7991（+1） |
| `P_GPost_INS` | ✔ | Game01_SOLES |  | bigint, nvarchar, int, int, int, nvarchar, nvarchar, int, int, int, int, int, int, tinyint, int, int, int, int, int, int, int, int, int | 1: m_iOK:int, m_iPostNo:bigint, m_iToUnitUID:bigint, m_wstrRegDate:nvarchar | GameServer/GSGameDBThread.cpp:7739 |
| `P_Gpost_SEL` | ✔ | Game01_SOLES |  | bigint | N: m_iPostNo:bigint, m_wstrFromNickName:nvarchar, m_iToUnitUID:bigint, m_iQuantity:int, m_cScriptType:tinyint, m_iScriptIndex:int, m_wstrRegDate:nvarchar, bReceived:bit, m_bRead:bit, m_wstrTitle:nvarchar, m_wstrMessage:nvarchar, m_cEnchantLevel:tinyint, arrSocketOption[0]:int, arrSocketOption[1]:int, arrSocketOption[2]:int, arrSocketOption[3]:int, arrSocketOption[4]:int, m_byteExpandedSocketNum:tinyint, m_cAttribEnchant0:tinyint, m_cAttribEnchant1:tinyint, m_cAttribEnchant2:tinyint, arrRandomSocketOption[0]:int, arrRandomSocketOption[1]:int, arrRandomSocketOption[2]:int, arrRandomSocketOption[3]:int, arrRandomSocketOption[4]:int, m_ucSealData:tinyint, m_iFromUnitUID:bigint | GameServer/GSGameDBThread.cpp:7821 |
| `P_Gpost_Wedding_INT` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:13501（+2） |
| `P_GPshopInfo_INT` | ✔ | Game01_SOLES |  | int(enum const), bigint, smallint, int | 1: m_iOK:int, m_wstrAgencyExpirationDate:nvarchar | GameServer/GSGameDBThread.cpp:11714 |
| `P_GPShopInfo_SEL_ShopCheck` | ✔ | Game01_SOLES |  | bigint | 1: m_wstrAgencyExpirationDate:nvarchar, m_bIsPShopOpen:bit, m_cShopType:tinyint, m_wstrAgencyOpenDate:nvarchar, m_wstrPersonalShopName:nvarchar, m_bOnSale:bit | GameServer/GSGameDBThread.cpp:1754 |
| `P_GPShopItem_SEL` | ✔ | Game01_SOLES |  | bigint | N: m_iItemUID:bigint, m_iItemID:int, m_cUsageType:tinyint, m_iQuantity:int, m_sEndurance:smallint, m_ucSealData:tinyint, m_cEnchantLevel:tinyint, m_cAttribEnchant0:tinyint, m_cAttribEnchant1:tinyint, m_cAttribEnchant2:tinyint, arrSocketOption[0]:int, arrSocketOption[1]:int, arrSocketOption[2]:int, arrSocketOption[3]:int, arrSocketOption[4]:int, m_byteExpandedSocketNum:tinyint, arrRandomSocketOption[0]:int, arrRandomSocketOption[1]:int, arrRandomSocketOption[2]:int, arrRandomSocketOption[3]:int, arrRandomSocketOption[4]:int, m_iPricePerOne:int, m_iFeePerOne:int, m_iTotalSellEDIn:int, m_iTotalSoldItemQuantity:int, m_iTotalSellCommissionED:int, m_cSlotCategory:tinyint | GameServer/GSGameDBThread.cpp:1778（+2） |
| `P_GQuests_Complete_DEL_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12595 |
| `P_GQuests_Complete_UPT_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12681 |
| `P_GQuests_DEL_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12638 |
| `P_GQuests_UPT_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12725 |
| `P_GRiding_INT` | ✔ | Game01_SOLES |  | bigint, smallint, smallint | 1: m_iOK:int, m_iRidingPetUID:bigint, m_wstrDestroyDate:nvarchar | GameServer/GSGameDBThread.cpp:13217 |
| `P_GRiding_SEL` | ✔ | Game01_SOLES |  | bigint | N: m_iRidingPetUID:bigint, m_usRindingPetID:smallint, usStamina:smallint, m_wstrDestroyDate:nvarchar, wstrLastUnSummonDate:nvarchar | GameServer/GSGameDBThread.cpp:13161 |
| `P_GRiding_UPD` | ✔ | Game01_SOLES |  | bigint, bigint, smallint, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:4516 |
| `P_GRiding_UPD_Deleted` | ✔ | Game01_SOLES |  | bigint, bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:13255 |
| `P_GSkill_BeforeList_INS` | ✔ | Game01_SOLES |  | bigint | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:9166 |
| `P_GSkill_Cash_UPD_C` | ✔ | Game01_SOLES |  | bigint, nvarchar | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12902 |
| `P_GSkill_Expand_INS` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:14749 |
| `P_GSkill_Expand_SEL` | ✔ | Game01_SOLES |  | bigint | 1: m_nTheNumberOfSkillPagesAvailable:tinyint, m_nActiveSkillPagesNumber:tinyint | GameServer/GSGameDBThread.cpp:559 |
| `P_GSkill_Expand_UPD` | ✔ | Game01_SOLES |  | bigint, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:14839 |
| `P_GSkill_New_All_DEL_20131212` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int, int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:6250（+1） |
| `P_GSkill_New_All_DEL_UnitClassChange_20131212` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int, int, int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12350 |
| `P_GSkill_New_SEL` | ✔ | Game01_SOLES |  | bigint | N: iSkillID:smallint, cSkillLevel:tinyint, cSkillCSPoint:tinyint, cSkillPageNumber:tinyint | GameServer/GSGameDBThread.cpp:1216 |
| `P_GSkill_New_UPD` | ✔ | Game01_SOLES |  | bigint, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:6192（+6） ⚠️5 種呼叫形式 |
| `P_GSkill_Unsealed_UPT_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12459 |
| `P_GSkillSlot2_New_BUY` | ✔ | Game01_SOLES |  | bigint, int, smallint | 1: m_iOK:int, m_wstrSkillSlotBEndDate:nvarchar | GameServer/GSGameDBThread.cpp:8394 |
| `P_GSkillSlot2_New_INS` | ✔ | Game01_SOLES |  | bigint, int?, int?, int?, int?, int?, nvarchar | 1: iOK:int | GameServer/GSGameDBThread.cpp:3751 |
| `P_GSkillSlot2_New_SEL` | ✔ | Game01_SOLES |  | bigint | N: aEquippedSkillID[0]:int, aEquippedSkillID[1]:int, aEquippedSkillID[2]:int, aEquippedSkillID[3]:int, iSkillPageNumber:int, m_wstrSkillSlotBEndDate:nvarchar | GameServer/GSGameDBThread.cpp:1354 |
| `P_GSkillSlot_New_INS` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:1321（+1） ⚠️2 種呼叫形式 |
| `P_GSkillSlot_New_SEL` | ✔ | Game01_SOLES |  | bigint | N: aEquippedSkillID[0]:int, aEquippedSkillID[1]:int, aEquippedSkillID[2]:int, aEquippedSkillID[3]:int, iSkillPageNumber:int | GameServer/GSGameDBThread.cpp:1269 |
| `P_GUnit_CreateCNT_GET` | ✔ | Game01_SOLES |  | bigint | 1: nCreateUnitCountToday:int | GameServer/GSGameDBThread.cpp:14723（+1） |
| `P_GUnit_UPD_UI` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int, bit | 1: iOK:int | GameServer/GSGameDBThread.cpp:3232 |
| `P_GUnit_UPD_UnitClass_20131212` | ✔ | Game01_SOLES |  | bigint, int, int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:6098（+1） |
| `P_GUnit_UPD_UnitClass_Admin` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int, int, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:6343（+1） |
| `P_GUnit_UPT_POST_GP` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12936 |
| `P_GUnit_UPT_UnitClassChange` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int | GameServer/GSGameDBThread.cpp:12296 |
| `P_GUnit_Userinfo_GET` | ✔ | Game01_SOLES |  | int(enum const) | N: m_nUnitUID:bigint, m_cUnitClass:tinyint, m_iEXP:int, m_ucLevel:tinyint, m_iED:int, m_iOfficialMatchCnt:int, m_cRank:tinyint, m_iBaseHP:int, m_iAtkPhysic:int, m_iAtkMagic:int, m_iDefPhysic:int, m_iDefMagic:int, m_iSPoint:int, m_wstrNickName:nvarchar, iMapIDDummy:int | GameServer/GSGameDBThread.cpp:4974 |
| `P_GUnit_Userinfo_GET_20131212` | ✘ | other |  | bigint | N: m_nUnitUID:bigint, m_cUnitClass:tinyint, m_iEXP:int, m_ucLevel:tinyint, m_iED:int, m_iOfficialMatchCnt:int, m_cRank:tinyint, m_iBaseHP:int, m_iAtkPhysic:int, m_iAtkMagic:int, m_iDefPhysic:int, m_iDefMagic:int, m_iSPoint:int, m_wstrNickName:nvarchar, iMapIDDummy:int, m_wstrLastLoginTime:nvarchar | Common/ODBC/StoredProcedure.cpp:23 |
| `P_GUnitLastPosition_GET` | ✔ | Game01_SOLES |  | bigint | 1: m_iMapID:int, m_ucLastTouchLineIndex:tinyint, m_usLastPosValue:smallint | Common/ODBC/StoredProcedure.cpp:278（+1） |
| `P_GUnitLastPosition_UPT` | ✔ | Game01_SOLES |  | bigint, int, int, smallint | 1: iOK:int | GameServer/GSGameDBThread.cpp:4158 |
| `P_GUnitNickName_SEL_UnitUID` | ✔ | Game01_SOLES |  | bigint | 1: iOK:int, m_wstrGroom:nvarchar | LoginServer/LoginGameDBThread.cpp:2351（+1） |
| `P_GUnitPlayInfo_INS` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int, int | 1: iOK:int | GameServer/GSGameDBThread.cpp:4204 |
| `P_GUnitPlayInfo_SEL` | ✔ | Game01_SOLES |  | bigint | 1: m_iMaxHP:int, m_iCurHP:int, m_iMaxMP:int, m_iCurMP:int, m_iCurHyperGage:int, m_iCharAbilCount:int | GameServer/GSGameDBThread.cpp:623 |
| `P_GUnitPVP_Season2_GET` | ✔ | Game01_SOLES |  | bigint | 1: m_iOfficialMatchCnt:int, m_iRating:int, m_iMaxRating:int, m_iRPoint:int, m_iAPoint:int, m_bIsWinBeforeMatch:bit, m_cRank:tinyint, m_iWin:int, m_iLose:int, m_fKFactor:real, m_bIsRedistributionUser:bit, m_iPastSeasonWin:int | GameServer/GSGameDBThread.cpp:726（+2） |
| `P_GUnitPVP_Season2_UPT` | ✔ | Game01_SOLES |  | bigint, int, int, int, int, int, bit, int, int, int, real | 1: iOK:int | GameServer/GSGameDBThread.cpp:3288（+1） ⚠️2 種呼叫形式 |
| `P_GVIPTicket_SEL` | ✔ | Game01_SOLES |  | bigint | 1: wstrVipEndDate:nvarchar, wstrVipRegDate:nvarchar, iPeriod:int | GameServer/GSGameDBThread.cpp:1939 |
| `P_GVIPTicket_SET` | ✔ | Game01_SOLES |  | bigint, int | 1: m_iOK:int, m_wstrEndDate:nvarchar | GameServer/GSGameDBThread.cpp:13129 |
| `P_LAccusationLog_INT` | ✔ | Log_SOLES |  | bigint, int, int, bigint, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1416 |
| `P_LApointLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, int, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3239 |
| `P_LArenaUIDCreate_SEL` | ✔ | Log_SOLES |  | int | 1: iOK:int, iArenaLogUID:bigint | CenterServer/CnLogDBThread.cpp:1040 |
| `P_LBossFieldLog_INS` | ✔ | Log_SOLES |  | int, int, nvarchar, bit, int, tinyint | 1: iOK:int, iLogUID:int | CenterServer/CnLogDBThread.cpp:1563 |
| `P_LBossFieldLog_Unit_INS` | ✔ | Log_SOLES |  | int, bigint, nvarchar, tinyint, tinyint, tinyint, tinyint, int, int, bigint, bigint, smallint | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1599 |
| `P_LCashSalesLog_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, int, int, int, int, nvarchar, bit, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:2757 |
| `P_LCenterProxy_By_ServerSetID_SEL` | ✔ | Log_SOLES |  | int | N: iProxyID:int, m_wstrIP:nvarchar, m_usPort:smallint | GameServer/GSLogDBThread.cpp:579 |
| `P_LCenterProxy_By_ServerUID_SEL` | ✔ | Log_SOLES |  | int, int | 1: m_iProxyID:int | CenterServer/CnLogDBThread.cpp:220 |
| `P_LChangePetLog_INS` | ✔ | Log_SOLES |  | bigint, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:3788 |
| `P_LChannelList_By_ServerUID_SEL` | ✔ | Log_SOLES |  | int, int | 1: m_iChannelID:int | GameServer/GSLogDBThread.cpp:629 |
| `P_LChannelList_SEL` | ✔ | Log_SOLES |  | int | N: m_iServerUID:int, m_iChannelID:int, m_wstrChannelName:nvarchar, m_iServerGroupID:int, m_wstrIP:nvarchar, m_usMasterPort:smallint, m_usNCUDPPort:smallint, m_iMaxUser:int, m_iCurrentUser:int, m_iCurPartyCount:int, m_iPlayGamePartyCount:int | ChannelServer/ChannelLogDBThread.cpp:203（+3） |
| `P_LChannelReward_SEL` | ✔ | Log_SOLES |  | int, int | 1: iChannelID:int, m_iBeginLv:int, m_iEndLv:int, m_iPerExp:int, m_iPerED:int | ChannelServer/ChannelLogDBThread.cpp:232（+3） |
| `P_LCharacterLog_INS` | ✔ | Log_SOLES |  | int, nvarchar, bigint, nvarchar, bit, bigint, smallint, int, int, int, int, int, int, bigint, nvarchar, nvarchar, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2700 |
| `P_LCharLvUp_SET` | ✔ | Log_SOLES |  | int, bigint, int, int | — | GameServer/GSLogDBThread.cpp:854 |
| `P_LComebackUserLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, bigint, int, int, bit, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3153 |
| `P_LConnectLog_INS` | ✔ | Log_SOLES |  | int, bigint, nvarchar, nvarchar, nvarchar, bit, bit, int, int, int, int, int, int, int, int, bit | 1: iOK:int | GameServer/GSLogDBThread.cpp:361 |
| `P_LCoupleSystemLog_INT` | ✔ | Log_SOLES |  | bigint, bigint, int, int, int, nvarchar | 1: m_iOK:int | CenterServer/CnLogDBThread.cpp:1455（+1） |
| `P_LDefense_Crystal_SEL` | ✔ | Log_SOLES |  | int, nvarchar | N: m_iTargetCrystal:int, m_iProtectedCrystalCount:int | GlobalServer/GlobalLogDBThread.cpp:307 |
| `P_LDefense_Crystal_SET` | ✔ | Log_SOLES |  | int, int, nvarchar, int | 1: iOK:int | GlobalServer/GlobalLogDBThread.cpp:279 |
| `P_LDisconnectReason_INS` | ✔ | Log_SOLES |  | int, int, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:1576 |
| `P_LDisconnectReason_New_INS` | ✔ | Log_SOLES |  | int, int, nvarchar, int, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:1714 |
| `P_LDisconnectUserFSM_INS` | ✔ | Log_SOLES |  | int, int, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:1495 |
| `P_LDungeonLeaveLog_INS` | ✔ | Log_SOLES |  | int, bigint, nvarchar, nvarchar, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1286 |
| `P_LDungeonLog_INS` | ✔ | Log_SOLES |  | int, nvarchar, int, bigint, nvarchar, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, bit, nvarchar, smallint, bigint, bigint, smallint, int, int, int, int, int, int, int, int, int, int, int, nvarchar, bigint, int, int, int, int, bit, int | 1: iOK:int | CenterServer/CnLogDBThread.cpp:814 |
| `P_LDungeonTimeHackUser_INS` | ✔ | Log_SOLES |  | int, bigint, nvarchar | — | CenterServer/CnLogDBThread.cpp:1014 |
| `P_LEnchantLog_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, bit, int, int, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3196 |
| `P_LEvent_Christmas_SEL` | ✔ | Log_SOLES |  | int | N: m_iID:int, m_iItemID:int, m_wstrDropTime:nvarchar, wstrUpdateTime:nvarchar, iUserUID:bigint, iUnitUID:bigint, m_wstrDropEndTime:nvarchar, m_iOpenItemID:int | LoginServer/LoginLogDBThread.cpp:837 |
| `P_LEvent_Christmas_UPD` | ✔ | Log_SOLES |  | int, int, bigint, bigint, nvarchar | 1: iOK:int | LoginServer/LoginLogDBThread.cpp:878 |
| `P_LEvent_GlobalMission_SEL` | ✔ | Log_SOLES |  | — | N: wstrGlobalMissionBeginDate:nvarchar, wstrGlobalMissionEndDate:nvarchar, m_iMissionType:int, m_iClearCondition:int, m_iClearCount:int, m_iNowCount:int | GlobalServer/GlobalLogDBThread.cpp:762 |
| `P_LEvent_GlobalMission_UPD` | ✔ | Log_SOLES |  | nvarchar, int | 1: iOK:int | GlobalServer/GlobalLogDBThread.cpp:739 |
| `P_LEvent_RandomEnchant_SEL` | ✔ | Log_SOLES |  | — | N: m_iEventUID:int, wstrBeginDate:nvarchar, wstrEndDate:nvarchar, m_cEnchantLevel:tinyint | GlobalServer/GlobalLogDBThread.cpp:468 |
| `P_LEvent_RandomEnchant_UPD` | ✔ | Log_SOLES |  | int, bigint, nvarchar | 1: iOK:int | GlobalServer/GlobalLogDBThread.cpp:528 |
| `P_LExchangeLimitInfo_GET` | ✔ | Log_SOLES |  | — | N: m_iLimitUID:int, iTargetID:int, m_iLimitQuantity:int, wstrBeginDate:nvarchar, wstrEndDate:nvarchar | GlobalServer/GlobalLogDBThread.cpp:571 |
| `P_LExchangeLimitItem_GET` | ✔ | Log_SOLES |  | int | N: iDestItemID:int | GlobalServer/GlobalLogDBThread.cpp:616 |
| `P_LExchangeLimitLog_DEL` | ✔ | Log_SOLES |  | int | 1: iOK:int | GlobalServer/GlobalLogDBThread.cpp:717 |
| `P_LExchangeLimitLog_INT` | ✔ | Log_SOLES |  | int, bigint, int, nvarchar | 1: m_iOK:int, m_iRollBackUID:int | GlobalServer/GlobalLogDBThread.cpp:676 |
| `P_LExchangeLog_INS` | ✔ | Log_SOLES |  | bigint, bigint, int, smallint, int, smallint, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3582 |
| `P_LExitLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, smallint, smallint, smallint, smallint, smallint, smallint, nvarchar, bit | 1: iOK:int | GameServer/GSLogDBThread.cpp:3437 |
| `P_LExpo_Event_SEL` | ✔ | Log_SOLES |  | int, bigint | N: m_iEventUID:int, m_iNpcID:int, wstrDropDate:nvarchar | CenterServer/CnLogDBThread.cpp:948 |
| `P_LExpo_Event_UPD` | ✔ | Log_SOLES |  | int, int, bigint, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:984 |
| `P_LFieldLog_INS` | ✔ | Log_SOLES |  | int, nvarchar, int, bigint, int, bigint, nvarchar, int, int, int, int, int, nvarchar, int, smallint | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1227 |
| `P_LGlobalProxy_By_ServerSetID_SEL` | ✔ | Log_SOLES |  | int | N: iProxyID:int, m_wstrIP:nvarchar, m_usPort:smallint | GameServer/GSLogDBThread.cpp:699 |
| `P_LHackProcessList_SEL` | ✔ | Log_SOLES |  | int | N: m_wstrProcessName:nvarchar, m_wstrWindowClassName:nvarchar, m_cFlag:tinyint | ChannelServer/ChannelLogDBThread.cpp:392（+1） |
| `P_LHenirHackUserLog_INS` | ✔ | Log_SOLES |  | bigint, bigint, int, int, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1491 |
| `P_LItemLog_INS` | ✔ | Log_SOLES |  | int, int?, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, nvarchar, int?, bigint, bigint, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:2947 |
| `P_LItemTradeError_INT` | ✔ | Log_SOLES |  | bigint, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3120 |
| `P_LKomFileLog_INT` | ✔ | Log_SOLES |  | bigint, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3689 |
| `P_LLoginProxy_By_ServerSetID_SEL` | ✔ | Log_SOLES |  | int | N: iProxyID:int, m_wstrIP:nvarchar, m_usPort:smallint | GameServer/GSLogDBThread.cpp:599 |
| `P_LLoginProxy_By_ServerUID_SEL` | ✔ | Log_SOLES |  | int, int | 1: m_iProxyID:int | LoginServer/LoginLogDBThread.cpp:160 |
| `P_LModuleTable_INS` | ✔ | Log_SOLES |  | int, nvarchar, bigint, bit, int | 1: iOK:int, m_iModuleUID:int | LoginServer/LoginLogDBThread.cpp:766 |
| `P_LModuleTable_SEL` | ✔ | Log_SOLES |  | int | N: m_iModuleUID:int, m_wstrModuleName:nvarchar, m_iCount:bigint, m_bAllow:bit, m_iFlag:int | LoginServer/LoginLogDBThread.cpp:726 |
| `P_LModuleTable_UPD` | ✔ | Log_SOLES |  | int, int, bigint | 1: iOK:int | LoginServer/LoginLogDBThread.cpp:803 |
| `P_LP2P_RelayLog_INS` | ✔ | Log_SOLES |  | int, int, int, int, int, nvarchar, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1184 |
| `P_LPost_TradeMonitor_INS` | ✔ | Log_SOLES |  | int, bigint, nvarchar, int | 1: m_iOK:int | GameServer/GSLogDBThread.cpp:2858 |
| `P_LProductList_INS` | ✔ | Log_SOLES |  | int, int, smallint, smallint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2813 |
| `P_LSecurityTypeLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3046 |
| `P_LServer_CnProxy_Packet_Count_INS` | ✔ | Log_SOLES |  | int, int?, nvarchar, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:3350 |
| `P_LServer_ErrorLog_INS` | ✔ | Log_SOLES |  | int?, nvarchar, nvarchar, nvarchar, int, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1360（+4） |
| `P_LServer_GSUser_Packet_Latency_INS` | ✔ | Log_SOLES |  | int, int?, nvarchar, int, nvarchar, nvarchar, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:3282 |
| `P_LServerList_By_PublicIP_SEL` | ✔ | Log_SOLES |  | int, int(enum const), nvarchar | 1: m_iUID:int, m_wstrName:nvarchar, m_iServerGroupID:int, m_iServerClass:int, m_wstrPublicIP:nvarchar, m_wstrPrivateIP:nvarchar, m_usMasterPort:smallint, m_usNCUDPPort:smallint, m_nMaxUser:int, m_nCurrentUser:int, m_bOn:bit, m_cServerRollType:tinyint | CenterServer/CnLogDBThread.cpp:185（+4） ⚠️4 種呼叫形式 |
| `P_LServerList_By_ServerSetID_SEL` | ✔ | Log_SOLES |  | int | N: m_iOrder:int, m_iServerGroupUID:int, m_wstrServerGroupName:nvarchar, m_kServerIP:nvarchar, m_usMasterPort:smallint, m_usNCUDPPort:smallint, m_bEnable:bit | ChannelServer/ChannelLogDBThread.cpp:560 |
| `P_LServerList_CCU_SEL` | ✔ | Log_SOLES |  | int | 1: m_iCCU:int | GameServer/GSLogDBThread.cpp:739 |
| `P_LServerList_CCU_UPD` | ✔ | Log_SOLES |  | int, nvarchar, bigint, int, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:296（+1） ⚠️2 種呼叫形式 |
| `P_LServerList_SEL` | ✔ | Log_SOLES |  | int | N: m_iUID:int, m_wstrName:nvarchar, m_iServerGroupID:int, m_iServerClass:int, m_wstrPublicIP:nvarchar, m_wstrPrivateIP:nvarchar, m_usMasterPort:smallint, m_usNCUDPPort:smallint, m_nMaxUser:int, m_nCurrentUser:int, m_bOn:bit | GameServer/GSLogDBThread.cpp:313 |
| `P_LServerList_UPD` | ✔ | Log_SOLES |  | int, int, `1` | 1: m_iOK:int | CenterServer/CnLogDBThread.cpp:253（+10） ⚠️6 種呼叫形式 |
| `P_LServerList_Verify_Connect_SEL` | ✔ | Log_SOLES |  | int, int, nvarchar, smallint, int | 1: m_nUID:bigint, m_iDBRegServerGroupID:int, m_strName:nvarchar, m_sMaxNum:smallint | CenterServer/CnLogDBThread.cpp:293（+2） |
| `P_LServerSimLayerTickLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, nvarchar, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1320（+4） |
| `P_LSkillPageExpandLog_INT` | ✔ | Log_SOLES |  | bigint, nvarchar, tinyint, tinyint, tinyint, tinyint | 1: iOK:int | GameServer/GSLogDBThread.cpp:3761 |
| `P_LSquareTable_SEL` | ✔ | Log_SOLES |  | int, nvarchar | N: m_iSquareType:int, m_wstrSquareName:nvarchar | CenterServer/CnLogDBThread.cpp:238 |
| `P_LToolServerList_SEL` | ✔ | Log_SOLES |  | int | N: m_iServerUID:int, m_iServerSetID:int, m_iServerType:int, m_iChannelID:int, m_wstrChannelName:nvarchar, m_wstrIP:nvarchar, m_iPort:int | ChannelServer/ChannelLogDBThread.cpp:419 |
| `P_LTrade_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, bigint, bigint, bigint, int, int | 1: iOK:int | CenterServer/CnLogDBThread.cpp:406 |
| `P_LTradeBank_INT` | ✔ | Log_SOLES |  | int, bigint, bigint, bigint, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:3078 |
| `P_LUnitPVPLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, bigint, nvarchar, int, int, int, int, int, int, int, int, int, nvarchar(int), int, int, int, int, int, int, int, int, int, int, nvarchar | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1065 |
| `P_LUnitStatistics_SET` | ✔ | Log_SOLES |  | int, bigint, nvarchar, nvarchar, int, int, bigint, int, nvarchar, bigint, nvarchar, int, int, int, int, nvarchar, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:1026 |
| `P_LUnlimitUnitClassChangeLog_INS` | ✔ | Log_SOLES |  | int, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:3819 |
| `P_MChatOption_GET` | ✔ | Account |  | bigint | N: m_iOK:int, cIndex:tinyint, bValue:bit | GameServer/GSAccountDBThread.cpp:1600 |
| `P_MChatOption_INT` | ✔ | Account |  | bigint, tinyint, bit | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:1573 |
| `P_MEvent_ExchangeQuantity_UPT` | ✔ | Account |  | int, int, int | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:1820 |
| `P_MPenalty_GET` | ✔ | Account |  | — | N: m_iBlockUID:bigint, m_cBlockType:tinyint, m_wstrBlockTarget:nvarchar, m_wstrStartDate:nvarchar, m_wstrEndDate:nvarchar | GlobalServer/GlobalAccountDBThread.cpp:112 |
| `P_MQuests_Complete_GET` | ✔ | Account |  | int(enum const) | N: m_iQuestID:int, wstrCompleteDate:nvarchar | GameServer/GSAccountDBThread.cpp:481（+1） |
| `P_MQuests_Complete_INT` | ✔ | Account |  | int(enum const), bigint, int, nvarchar | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:1717 |
| `P_MQuests_GET` | ✔ | Account |  | int(enum const) | N: m_iID:int, m_ucClearData:tinyint, m_ucClearData:tinyint, m_ucClearData:tinyint, m_ucClearData:tinyint, m_ucClearData:tinyint | GameServer/GSAccountDBThread.cpp:516（+1） |
| `P_MQuests_INS_UPT` | ✔ | Account |  | bigint, int, int, int, int, int, int, nvarchar | 1: m_iOK:int | GameServer/GSAccountDBThread.cpp:1662（+1） |
| `P_MQuests_Repeat_GET` | ✔ | Account |  | int(enum const) | N: m_iQuestID:int, wstrCompleteDate:nvarchar | GameServer/GSAccountDBThread.cpp:497（+1） |
| `P_MQuests_Repeat_INT` | ✔ | Account |  | int(enum const), bigint, int, nvarchar | — | GameServer/GSAccountDBThread.cpp:1709 |
| `P_MUserKeyBoard_GET` | ✔ | Account |  | bigint | N: iResult:int, iKey:smallint, iValue:smallint | GameServer/GSAccountDBThread.cpp:1524 |
| `P_MUserKeyBoard_INT` | ✔ | Account |  | bigint, smallint, smallint | 1: iResult:int | GameServer/GSAccountDBThread.cpp:1487 |
| `P_QueryStats_INS` | ✔ | Log_SOLES |  | int, nvarchar, int?, int, int?, int?, int?, int? | — | CenterServer/CnLogDBThread.cpp:25（+4） |
| `P_Rank_SpaceTime_Day_DEL` | ✔ | Log_SOLES |  | int | — | LoginServer/LoginLogDBThread.cpp:450（+1） |
| `P_Rank_SpaceTime_Day_INS` | ✔ | Log_SOLES |  | int, int?, int?, nvarchar, int, int, int?, int?, nvarchar, nvarchar | — | LoginServer/LoginLogDBThread.cpp:562 |
| `P_Rank_SpaceTime_Day_SEL` | ✔ | Log_SOLES |  | int | N: m_iRank:int, m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cUnitClass:tinyint, m_ucLevel:tinyint, m_iStageCount:int, m_ulPlayTime:int, wstrRegDate:nvarchar | LoginServer/LoginLogDBThread.cpp:319 |
| `P_Rank_SpaceTime_Month_DEL` | ✔ | Log_SOLES |  | int | — | LoginServer/LoginLogDBThread.cpp:472（+1） |
| `P_Rank_SpaceTime_Month_INS` | ✔ | Log_SOLES |  | int, int?, int?, nvarchar, int, int, int?, int?, nvarchar, nvarchar | — | LoginServer/LoginLogDBThread.cpp:596 |
| `P_Rank_SpaceTime_Month_SEL` | ✔ | Log_SOLES |  | int | N: m_iRank:int, m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cUnitClass:tinyint, m_ucLevel:tinyint, m_iStageCount:int, m_ulPlayTime:int, wstrRegDate:nvarchar | LoginServer/LoginLogDBThread.cpp:399 |
| `P_Rank_SpaceTime_Week_DEL` | ✔ | Log_SOLES |  | int | — | LoginServer/LoginLogDBThread.cpp:461（+1） |
| `P_Rank_SpaceTime_Week_INS` | ✔ | Log_SOLES |  | int, int?, int?, nvarchar, int, int, int?, int?, nvarchar, nvarchar | — | LoginServer/LoginLogDBThread.cpp:579 |
| `P_Rank_SpaceTime_Week_SEL` | ✔ | Log_SOLES |  | int | N: m_iRank:int, m_iUnitUID:bigint, m_wstrNickName:nvarchar, m_cUnitClass:tinyint, m_ucLevel:tinyint, m_iStageCount:int, m_ulPlayTime:int, wstrRegDate:nvarchar | LoginServer/LoginLogDBThread.cpp:359 |
| `P_ReleaseTick_SEL` | ✔ | Account/Log_SOLES |  | int | N: iAbuserType:int, iReleaseTick:int | CenterServer/CnLogDBThread.cpp:632（+7） |
| `P_ResurrectionStoneLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:1791 |
| `P_StatCCUMinute_INS` | ✔ | Log_SOLES |  | int, nvarchar, int?, int? | — | LoginServer/LoginLogDBThread.cpp:667 |
| `P_StatCCUMinute_Nowtime_SEL` | ✔ | Log_SOLES |  | int, bigint, nvarchar | N: wstrDate:nvarchar, iServerUID:int, m_iCCUCount:int | ChannelServer/ChannelLogDBThread.cpp:304 |
| `P_StatCCUMinute_SEL` | ✔ | Log_SOLES |  | int, bigint, nvarchar | — | ChannelServer/ChannelLogDBThread.cpp:296 |
| `P_StatCCUMinute_Today_SEL` | ✔ | Log_SOLES |  | int, bigint | — | ChannelServer/ChannelLogDBThread.cpp:282 |
| `P_StatCCUMinute_Yesterday_SEL` | ✔ | Log_SOLES |  | int, bigint | — | ChannelServer/ChannelLogDBThread.cpp:289 |
| `P_StatCCUMinuteGuestUser_INS` | ✔ | Log_SOLES |  | int, nvarchar, bigint, int | — | LoginServer/LoginLogDBThread.cpp:258（+1） ⚠️2 種呼叫形式 |
| `P_StatsAbnormalReason_SEL` | ✔ | Log_SOLES |  | int, bigint, int, int | — | GameServer/GSLogDBThread.cpp:2494 |
| `P_StatsAbusingLog_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, nvarchar, int, int, bit, int, nvarchar, int, int, int, int, int | 1: iOK:int | CenterServer/CnLogDBThread.cpp:579 |
| `P_StatsAllSkillDelete_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2397 |
| `P_StatsAttrib_AttachLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, bigint, int, int, int, int, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2656 |
| `P_StatsCashLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, smallint, int, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:1845 |
| `P_StatsCharmItemLog_Direct_INS` | ✔ | Log_SOLES |  | int, bigint, int, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2272 |
| `P_StatsCharmItemLog_INS` | ✔ | Log_SOLES |  | int, int, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2308 |
| `P_StatsCSPLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, int, bit | 1: iOK:int | GameServer/GSLogDBThread.cpp:2430 |
| `P_StatsDecomposition_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2032 |
| `P_statsEnchantAid_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, bit, bit, bit | 1: iOK:int | GameServer/GSLogDBThread.cpp:2196 |
| `P_StatsEnchantLog_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:1976 |
| `P_StatsFieldBossKill_INS` | ✔ | Log_SOLES |  | int, int, int | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1537 |
| `P_StatsFieldBossSpawn_INS` | ✔ | Log_SOLES |  | int, int | 1: iOK:int | CenterServer/CnLogDBThread.cpp:1513 |
| `P_StatsGetItemLog_INS` | ✔ | Log_SOLES |  | int, bigint, int?, int?, int? | 1: iOK:int | GameServer/GSLogDBThread.cpp:1940 |
| `P_statsHackUser_INS` | ✔ | Log_SOLES |  | int, nvarchar, int | — | GameServer/GSLogDBThread.cpp:2548 |
| `P_StatsItemBreak_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2065 |
| `P_StatsItemResurrection_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2238 |
| `P_StatsJackPot_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:1817 |
| `P_StatsLoginLOG_INS` | ✔ | Log_SOLES |  | int, bigint, int, int | 1: iOK:int | ChannelServer/ChannelLogDBThread.cpp:588 |
| `P_StatsMegaphone_INS` | ✔ | Log_SOLES |  | int, bigint, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2464 |
| `P_StatsMoneyLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, int, int | — | GameServer/GSLogDBThread.cpp:2014 |
| `P_StatsMoneySupply_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, int, bigint, bigint, bigint, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:1261 |
| `P_StatsNickNameChange_INS` | ✔ | Log_SOLES |  | int, bigint, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:2342 |
| `P_StatsNickNameRestore_INS` | ✔ | Log_SOLES |  | int, bigint, nvarchar | 1: iOK:int | GameServer/GSLogDBThread.cpp:2369 |
| `P_StatsQuestInfo_SET` | ✔ | Log_SOLES |  | int, int, bigint, bigint, bigint, bigint, bigint, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:1418 |
| `P_StatsSealLog_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, bigint, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:2515 |
| `P_StatsSpiritLog_INS` | ✔ | Log_SOLES |  | int, bigint, int, int, int | — | GameServer/GSLogDBThread.cpp:2622 |
| `P_StatsStoneCnt_SET` | ✔ | Log_SOLES |  | int, bigint, bigint | 1: iOK:int | CenterServer/CnLogDBThread.cpp:512 |
| `P_StatsTimeSpaceTop100_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int | 1: iOK:int | CenterServer/CnLogDBThread.cpp:783 |
| `P_StatsVsMap_SET` | ✔ | Log_SOLES |  | int, int, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:427 |
| `P_STrade_INS` | ✔ | Log_SOLES |  | int, bigint, bigint, int, bigint, int, int, bit, int | 1: iOK:int | CenterServer/CnLogDBThread.cpp:441 |
| `P_UnitStatistics_Delete_SET` | ✔ | Log_SOLES |  | int, bigint | 1: iOK:int | GameServer/GSLogDBThread.cpp:1749 |
| `P_UnitStatistics_UnitClass_UPD` | ✔ | Log_SOLES |  | int, bigint, int | 1: iOK:int | GameServer/GSLogDBThread.cpp:1769 |
| `SMS.dbo.SMS_Send` | ✘ | sms |  | nvarchar, nvarchar, nvarchar, nvarchar, nvarchar, int, int | — | CenterServer/CnSMSDBThread.cpp:54（+3） |
| `sp_ConvertCenter_Exchange` | ✔ | GashBilling |  | int, nvarchar, nvarchar, nvarchar, nvarchar | 1: iReturnValue:int, iEventID:int, iGiftID:int | Common/OnlyGlobal/AuthAndBilling/TW/GSGASHBillingThread.cpp:110 |
| `sp_KOG_AddSuspend` | ✔ | GashBilling |  | bigint, nvarchar, bigint, nvarchar, bigint, varchar | 1: iReturnValue:int | Common/OnlyGlobal/AuthAndBilling/TW/GSGASHBillingThread.cpp:274 |
| `spCoupenItemList` | ✔ | GashBilling |  | int, int | N: m_iProductNO:int, m_iCount:int | Common/OnlyGlobal/AuthAndBilling/TW/GSGASHBillingThread.cpp:184 |
| `temp_get_info` | ✘ | other |  | int | N: iServerGroupID:int, m_iDBType:int, wstrDBString:nvarchar, m_iThreadCount:int | Common/DBConnectionManager.cpp:301 |
