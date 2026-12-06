# Lua API surface reference

Generated from `data/lua_bindings.json` (`lua_tinker::class_add/class_def/class_mem/class_inh/decl/def` in the C++ source). Components: X2Lib/KTDXLIB = client, others = servers.

Script usage: 1031 distinct `:Method(` names are called from the 4498 decompiled HK client scripts; 14 of them have no `class_def` (listed at the end).

## Classes

### CKTDGCamera (`CKTDGCamera`)

components: KTDXLIB · script call sites: 1595

`DownCrashCamera`, `LeftCrashCamera`, `LeftRightCrashCamera`, `LeftRightCrashCameraNoReset`, `RightCrashCamera`, `UpCrashCamera`, `UpDownCrashCamera`(4), `UpDownCrashCameraNoReset`(1591)

### CKTDGFontManager (`CKTDGFontManager`)

components: KTDXLIB · script call sites: 204

`CreateNewUIFont`(28), `CreateNewUIUKFont`(110), `InstallFont`(38), `MapUIFontToUKFont`(28)

### CKTDGLensFlare (`CKTDGLensFlare`)

components: KTDXLIB · bases: CKTDGObject · script call sites: 1

`SetLightPosition`(1)

### CKTDGLineMap (`CKTDGLineMap`)

components: GameClient, KTDXLIB · script call sites: 71883

`AddCameraData_LUA`(477), `AddLineAnim_LUA`, `AddLine_LUA`(18095), `AddRect_LUA`, `AddStartPos`(37183), `AddTrigger_LUA`(15), `EnableLineData_LUA`(1), `GetLandPosition_LUA`(12589), `GetNearest_LUA`(18), `GetNumLineData_LUA`(2), `GetRandomPosition`(5), `GetRandomPositionDir`(234), `GetRandomPosition_LUA`(37), `GetRandomStartPosIndex_LUA`(18), `GetStartLineIndex`(2), `GetStartPosition`(314), `SetLandHeight`(523), `SetStartEndPosAtThisLineMap_LUA`(2), `SetTeamStartPos`(2368)

### CKTDGManager (`CKTDGManager`)

components: KTDXLIB · script call sites: 2

`GetIsFading`, `StartFadeIn`(1), `StartFadeOut`(1)

### CKTDGMatrix (`CKTDGMatrix`)

components: KTDXLIB · script call sites: 0

`GetXPos`, `GetXRotate`, `GetXRotateDegree`, `GetXScale`, `GetYRotate`, `GetYRotateDegree`, `GetYScale`, `GetZPos`, `GetZRotate`, `GetZRotateDegree`, `GetZScale`

### CKTDGObject (`CKTDGObject`)

components: KTDXLIB · script call sites: 31561

`SetAlphaObject`(8833), `SetForceLayer`, `SetLayer`(22400), `SetOverUI`(4), `SetScale`(324)

### CKTDGParticleSystem (`CKTDGParticleSystem`)

components: KTDXLIB · script call sites: 16746

`CreateSequence_LUA`(2634), `DestroyInstance`(524), `GameUnitCreateSequence_LUA`(12776), `IsLiveInstance`(812)

### CParticleEventSequence (`CKTDGParticleSystem::CParticleEventSequence`)

components: KTDXLIB · bases: CKTDGObject · script call sites: 7444

`ChangeTexForce_LUA`(88), `GetHandle`(1755), `GetPerFrameSimulation`, `GetPosition`(1), `SetAddRotate`(639), `SetAutoDie`(141), `SetAxisAngle`(585), `SetBlackHolePosition`(165), `SetDrawCount`(773), `SetLandPosition`(2324), `SetLookPoint`(85), `SetPerFrameSimulation`, `SetPosition`(798), `SetScaleFactor`(7), `UseLookPoint`(83)

### CParticleEventSequenceHandle (`CKTDGParticleSystem::CParticleEventSequenceHandle`)

components: KTDXLIB · script call sites: 0

`IsEqual`

### CParticleHandle (`CKTDGParticleSystem::CParticleHandle`)

components: KTDXLIB · script call sites: 0

`IsEqual`

### CKTDGSkyDome (`CKTDGSkyDome`)

components: KTDXLIB · bases: CKTDGObject · script call sites: 57788

`GetRenderParam`(20648), `SetChangeTexXET`, `SetDomeMesh`(386), `SetFog`(12184), `SetMultiTexXET`, `SetPos`(21835), `SetRotationSpeed`(386), `SetSkyDomeColor`(7), `SetTex0UVSpeed`(1757), `SetTex1UVSpeed`(2), `SetTex2UVSpeed`(2), `SetUseWorldColor`(195), `SetViewRotation`, `SetViewTrace`(386), `SetViewTraceXZ`

### CKTDGUIButton (`CKTDGUIButton`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 23508

`ChangeMouseDownSound_LUA`(5), `ChangeMouseOverSound_LUA`(66), `ChangeMouseUpSound_LUA`(82), `SetCustomFuncMouseDown`, `SetCustomFuncMouseOver`, `SetCustomFuncMouseUp`(16), `SetCustomMsgMouseDblClk`(20), `SetCustomMsgMouseDown`(6), `SetCustomMsgMouseOut`(592), `SetCustomMsgMouseOver`(634), `SetCustomMsgMouseRightUp`(94), `SetCustomMsgMouseUp`(2287), `SetDisablePoint`(318), `SetDisableStatic`, `SetDisableTex`(380), `SetDownAnimTex`(14), `SetDownPoint`(2902), `SetDownStatic`(12), `SetDownTex`(2894), `SetEdge`(58), `SetEdge2`, `SetEnableClick`(24), `SetNormalAnimTex`, `SetNormalPoint`(2914), `SetNormalStatic`(10), `SetNormalTex`(3670), `SetOverAnimTex`(29), `SetOverPoint`(2905), `SetOverStatic`(12), `SetOverTex`(3468), `SetString`(96)

### CKTDGUICheckBox (`CKTDGUICheckBox`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 10759

`SetBGPoint`(766), `SetCheckPoint`(766), `SetChecked`(95), `SetCheckedTex`(766), `SetCustomMsgChecked`(732), `SetCustomMsgUnChecked`(116), `SetDisableTex`(380), `SetEmptyBGWhenChecked`, `SetNormalTex`(3670), `SetOverTex`(3468)

### CKTDGUIComboBox (`CKTDGUIComboBox`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 31933

`AddControl`(8439), `AddItem`(202), `AddItemStrID`(11), `InitScrollBar`(63), `SetButtonAddSize`, `SetButtonMouseDownTex`(59), `SetButtonMouseOverTex`(76), `SetButtonPos`(60), `SetButtonSize`(61), `SetButtonTex`(64), `SetCustomMsgCloseDropdown`(2), `SetCustomMsgOpenDropdown`(2), `SetCustomMsgSelectionChanged`(37), `SetDropHeight`(52), `SetDropdownTex`(62), `SetDropdownTextTex`(62), `SetPos`(21835), `SetReverseDropdown`(13), `SetScollBarDownButtonDownTex`(63), `SetScollBarDownButtonTex`(63), `SetScollBarThumbTex`(63), `SetScollBarTrackTex`(63), `SetScollBarUpButtonDownTex`(63), `SetScollBarUpButtonTex`(63), `SetSelectTextShow`(4), `SetSelectedByIndex`, `SetSize`(86), `SetStaticHeight`, `SetString`(96), `SetTextPos`(60), `SetTextSize`(60), `SetTextStringOffsetPos`(58), `SetTextTex`(91), `SetUnSelected`

### CKTDGUIContolList (`CKTDGUIContolList`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 21982

`InitXScrollBar`, `InitYScrollBar`(13), `InsertItem`, `SetCustomMsgScroll`(4), `SetPos`(21835), `SetScrollOffset`(13), `SetShowEnableXScroolBar`, `SetShowEnableYScroolBar`, `SetViewSize`(13), `SetXScollBarDownButtonDownTex`, `SetXScollBarDownButtonTex`, `SetXScollBarThumbTex`, `SetXScollBarTrackTex`, `SetXScollBarUpButtonDownTex`, `SetXScollBarUpButtonTex`, `SetXScrollBarPos`, `SetXScrollBarSize`, `SetYScollBarDownButtonDownTex`(13), `SetYScollBarDownButtonTex`(13), `SetYScollBarThumbTex`(13), `SetYScollBarTrackTex`(13), `SetYScollBarUpButtonDownTex`(13), `SetYScollBarUpButtonTex`(13), `SetYScrollBarPos`(13), `SetYScrollBarSize`(13)

### CKTDGUIControl (`CKTDGUIControl`)

components: KTDXLIB · script call sites: 13241

`AddDummyInt`(1537), `AddDummyPos`(703), `AddDummyString`(38), `GetDummyInt`, `GetDummyPos`, `GetDummyString`, `GetIsMoving`, `GetMouseOver`, `GetOffsetPos`, `Move`(51), `MoveStop`, `RequestFocus`(50), `SetColor`(447), `SetEnable`(78), `SetEnableLeftTop`(1), `SetEnableRightBottom`(1), `SetGuideDesc`(266), `SetGuideDescAbsolutePos`(1), `SetGuideDescByString`(13), `SetGuideDescOffsetPos`(9), `SetName`(8681), `SetNameStrID`(137), `SetOffsetMaximize`(9), `SetOffsetPos`(83), `SetPrevTabControlName`(43), `SetShow`(877), `SetShowDescriptionWhenDisable`(14), `SetShowEnable`(113), `SetSound`(16), `SetTabControlName`(73)

### CMovieData (`CKTDGUIControl::CMovieData`)

components: KTDXLIB · script call sites: 889

`SetLoop`(4), `SetMovieFileName`(4), `SetRect`(4), `SetShow`(877)

### CPictureData (`CKTDGUIControl::CPictureData`)

components: KTDXLIB · script call sites: 48149

`GetIndex`, `SetEdge`(58), `SetIndex`(255), `SetMaximizeType`, `SetPoint`(12363), `SetPos`(21835), `SetShow`(877), `SetTex`(12643), `SetTex2`(118)

### UIStringData (`CKTDGUIControl::UIStringData`)

components: KTDXLIB · script call sites: 2

`SetMsg`(2)

members: `color`, `fontIndex`, `fontStyle`, `outlineColor`, `pos`, `sortFlag`

### CKTDGUIDialog (`CKTDGUIDialog`)

components: KTDXLIB · script call sites: 87194

`AddControl`(8439), `AddDummyInt`(1537), `AddDummyPos`(703), `AddDummyString`(38), `ChangeSequenceByName`, `ChangeSequenceByNameAndPivot`(1), `CreateButton`(2915), `CreateCheckBox`(127), `CreateComboBox`(59), `CreateControlList`(13), `CreateEditBox`(8), `CreateIMEEditBox`(121), `CreateItem`, `CreateListBox`(35), `CreateMovie`(4), `CreateNavigation`(8), `CreatePicture`(12350), `CreateRadioButton`(639), `CreateSlider`(5), `CreateSlot`(20), `CreateStatic`(4489), `GetButton`(2), `GetCheckBox`, `GetComboBox`, `GetDummyInt`, `GetDummyPos`, `GetDummyString`, `GetEditBox`, `GetIMEEdieBox`, `GetListBox`, `GetRadioButton`(8), `GetStatic`(9), `Move`(51), `SetCloseCustomUIEventID`(352), `SetCloseOnFocusOut`(22), `SetCloseOnFocusOutEvent`(2), `SetColor`(447), `SetCustomButtonMouseOverSndFile`(24), `SetCustomButtonMouseUpSndFile`(24), `SetCustomMsgRMouseUp`(41), `SetCustomMsgStartDragging`, `SetCustomMsgStopDragging`(42), `SetDraggingRange`(43), `SetDraggingRangeCenter`(43), `SetEnableDraggingRange`(43), `SetEnableMoveByDrag`(71), `SetFront`(737), `SetLayer`(22400), `SetModal`(719), `SetName`(8681), `SetPos`(21835), `SetSize`(86), `SetTimeForSelfDelete`(1)

### CKTDGUIDialogManager (`CKTDGUIDialogManager`)

components: KTDXLIB · script call sites: 880

`GetDialog`(3), `SetShow`(877)

### CKTDGUIEditBox (`CKTDGUIEditBox`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 8216

`SetByteLimit`(46), `SetCaretColor`(129), `SetCustomMsgChange`(10), `SetCustomMsgEnter`(72), `SetCustomMsgFocusOut`(21), `SetDisablePoint`(318), `SetDisableTex`(380), `SetEnableInput`, `SetFont`(129), `SetHideChar`(8), `SetNormalPoint`(2914), `SetNormalTex`(3670), `SetOutlineColor`(3), `SetSelectedBackColor`(129), `SetSelectedTextColor`(129), `SetTextColor`(129), `SetTextPoint`(129)

### CKTDGUIIMEEditBox (`CKTDGUIIMEEditBox`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 8304

`SetAutoChangeBigEnglish`(2), `SetByteLimit`(46), `SetCaretColor`(129), `SetCustomMsgChange`(10), `SetCustomMsgEnter`(72), `SetCustomMsgFocusIn`(3), `SetCustomMsgFocusOut`(21), `SetDefTextAlign`(1), `SetDisablePoint`(318), `SetDisableTex`(380), `SetEnablePaste`(3), `SetFont`(129), `SetForceSendCustomMsgChange`(1), `SetLengthLimit`(40), `SetLineLimit`(6), `SetMultiLineOption`(7), `SetNormalPoint`(2914), `SetNormalTex`(3670), `SetOneCharMode`, `SetOnlyNumAndEnglishMode`(2), `SetOnlyNumMode`(22), `SetOutlineColor`(3), `SetSelectedBackColor`(129), `SetSelectedTextColor`(129), `SetText`(1), `SetTextColor`(129), `SetTextPoint`(129), `SetWidthLimit`(8)

### CKTDGUIItem (`CKTDGUIItem`)

components: KTDXLIB · bases: CKTDGUIStatic · script call sites: 0

### CKTDGUIListBox (`CKTDGUIListBox`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 31467

`AddControl`(8439), `AddItem`(202), `InitScrollBar`(63), `SetBoundingBoxTex`(35), `SetButtonMouseOverTex`(76), `SetCustomMsgItemDoubleClick`(18), `SetCustomMsgSelection`(18), `SetCustomMsgSelectionByRButton`(15), `SetCustomMsgSelection_End`, `SetGroupString`(2), `SetIgnoreListClick`(17), `SetMultiSelection`, `SetPos`(21835), `SetScollBarDownButtonDownTex`(63), `SetScollBarDownButtonTex`(63), `SetScollBarThumbTex`(63), `SetScollBarTrackTex`(63), `SetScollBarUpButtonDownTex`(63), `SetScollBarUpButtonTex`(63), `SetScrollBarPos`(15), `SetScrollBarSize`(15), `SetScrollBarTrackRange`, `SetScrollBarWidth`(20), `SetScrollToEndOnUpdateRects`(15), `SetSelectItemAtMouseMove`(1), `SetSize`(86), `SetStaticHeight`, `SetString`(96), `SetTextTex`(91), `SetUpdateScrollBarOnUpdate`(15), `SetUseItemDisappear`(15)

### CKTDGUINavigation (`CKTDGUINavigation`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 47

`SetBGPoint_LUA`(8), `SetBGTex_LUA`(8), `SetCustomMsgLButtonDown`(8), `SetCustomMsgMouseDragging`(7), `SetWindowPoint_LUA`(8), `SetWindowTex_LUA`(8)

### CKTDGUIRadioButton (`CKTDGUIRadioButton`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 15335

`GetCheckedControl`, `SetBGMouseOverPoint`(639), `SetBGPoint`(766), `SetCheckPoint`(766), `SetChecked`(95), `SetCheckedEdge`, `SetCheckedTex`(766), `SetCustomMsgChecked`(732), `SetCustomMsgDoubleClicked`(12), `SetCustomMsgMouseOut`(592), `SetCustomMsgMouseOver`(634), `SetCustomMsgRButtonUp`(18), `SetCustomMsgUnChecked`(116), `SetDisableTex`(380), `SetDisabledPoint`(65), `SetEnableCheckToggle`(5), `SetEnableDoubleClick`(12), `SetFixOverByCheck`(614), `SetGroupID`(636), `SetGroupMaxCheckCount`, `SetNormalTex`(3670), `SetOverTex`(3468), `SetRBPoint`(639), `SetShowOffBGByCheck`(614), `SetString`(96)

### CKTDGUIScrollBar (`CKTDGUIScrollBar`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 30

`SetEnableThumb`(15), `SetEnableTrack`(15)

### CKTDGUISlider (`CKTDGUISlider`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 22066

`SetBGTex`(5), `SetButtonSize`(61), `SetButtonTex`(64), `SetCustomMsgValueChanged`(5), `SetPos`(21835), `SetRange`(5), `SetSize`(86), `SetValue`(5)

### CKTDGUISlot (`CKTDGUISlot`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 16160

`GetDragable`, `GetDroppedSlot`, `SetCustomMsgDropped`(12), `SetCustomMsgMouseDown`(6), `SetCustomMsgMouseOut`(592), `SetCustomMsgMouseOver`(634), `SetCustomMsgMouseRightUp`(94), `SetCustomMsgMouseUp`(2287), `SetDragable`(16), `SetDraggedSlotColor`, `SetDraggingSlotColor`, `SetID`, `SetItemTex`(20), `SetItemTex2`, `SetMouseOverPoint`(20), `SetMouseOverTex`(20), `SetPoint`(12363), `SetString`(96)

### CKTDGUIStatic (`CKTDGUIStatic`)

components: KTDXLIB · bases: CKTDGUIControl · script call sites: 17970

`AddMovieData`(4), `AddPicture`(12348), `AddString`(3300), `GetPicture`(9), `GetString`(2), `SetCustomMsgMouseDblClk`(20), `SetCustomMsgMouseUp`(2287)

### CKTDGXMeshPlayer (`CKTDGXMeshPlayer`)

components: KTDXLIB · script call sites: 2834

`CreateInstance_LUA`(1498), `DestroyInstance`(524), `IsLiveInstance`(812), `IsLiveInstanceHandle`

### ? (`CKTDGXMeshPlayer::CXMeshInstance`)

components: KTDXLIB · script call sites: 22152

`ChangeAnim_LUA`(4), `GetPerFrameSimulation`, `SetManualSize`(34), `SetMoveAxisAngleDegree`(108), `SetPerFrameSimulation`, `SetPos`(21835), `SetRotateDegree`(120), `SetScale_LUA`(12), `SetVelocity`(39)

### CXMeshInstanceHandle (`CKTDGXMeshPlayer::CXMeshInstanceHandle`)

components: KTDXLIB · script call sites: 0

`IsEqual`

### RenderParam (`CKTDGXRenderer::RenderParam`)

components: KTDXLIB · script call sites: 0

members: `bAlphaBlend`, `bAlphaTestEnable`, `bZEnable`, `bZWriteEnable`, `cartoonTexType`, `color`, `cullMode`, `destBlend`, `fLightFlowImpact`, `fLightFlowWide`, `fOutLineWide`, `lightFlowPoint`, `lightPos`, `outLineColor`, `renderType`, `srcBlend`, `texOffsetStage0`, `texOffsetStage1`, `texOffsetStage2`

### CKTDGXSkinAnim (`CKTDGXSkinAnim`)

components: KTDXLIB · script call sites: 65

`SetUseTex`(65)

### CKTDXApp (`CKTDXApp`)

components: KTDXLIB · script call sites: 5156

`GetDialogManager`(2), `GetElapsedTime`(28), `GetProj3DPos`(2), `GetVec3`(11), `GetVectorByRotate`(22), `PlaySound2D_LUA`(360), `PlaySound_LUA`(4473), `Random_LUA`, `SendGameMessage`, `SlowFrame_LUA`(1), `StopSound_LUA`(257)

### CKTDXCollision (`CKTDXCollision`)

components: KTDXLIB · script call sites: 0

### CollisionData (`CKTDXCollision::CollisionData`)

components: KTDXLIB · script call sites: 0

`SetPoint1`, `SetPoint2`

### TETProxy (`CKTDXDeviceTET_Preprocessing::TETProxy`)

components: KTDXLIB · script call sites: 0

`AddRect`, `RotateRect`

### TETProxy (`CKTDXDeviceTexture::TETProxy`)

components: KTDXLIB · script call sites: 0

`AddRect`, `RotateRect`

### AniData (`CKTDXDeviceXET::AniData`)

components: KTDXLIB · script call sites: 0

`SetTexChangeEvent`

### CKTDXDeviceXET (`CKTDXDeviceXET::XETProxy`)

components: KTDXLIB · script call sites: 0

`AddAniData`, `AddAniDataByFrame`, `AddChangeTexture`, `SetMultiTexStage1`, `SetMultiTexStage2`

### CKTDXDeviceXET (`CKTDXDeviceXET_Preprocessing::XETProxy`)

components: KTDXLIB · script call sites: 0

`AddAniData`, `AddAniDataByFrame`, `AddChangeTexture`, `SetMultiTexStage1`, `SetMultiTexStage2`

### AniData (`CKTDXDeviceXET_Preprocessing::XETProxy::AniData`)

components: KTDXLIB · script call sites: 0

`SetTexChangeEvent`

### CKTDXStage (`CKTDXStage`)

components: KTDXLIB · script call sites: 0

### CKTDXTimer (`CKTDXTimer`)

components: KTDXLIB · script call sites: 14

`elapsed`(10), `restart`(4)

### CX2BattleFieldManager (`CX2BattleFieldManager`)

components: X2Lib · script call sites: 27

`AddBattleFieldData`(27), `SetBattleFieldFactor`, `SetMonsterRespawnFactorByUserCount`, `SetMonsterRespawnTimeMinMax`

### CX2BuffTempletManager (`CX2BuffTempletManager`)

components: X2Lib · script call sites: 683

`AddBuffFactor_LUA`(364), `AddBuffTemplet_LUA`(319)

### CX2Camera (`CX2Camera`)

components: X2Lib · script call sites: 1913

`AddWorldCameraData_LUA`(38), `GetCamera`(1611), `NomalDirectCamera_LUA`, `NomalTrackingCamera_LUA`, `PartsLookDirectCamera_LUA`(214), `PartsLookTrackingCameraByNpc_LUA`(15), `PartsLookTrackingCamera_LUA`(35)

### CX2CouponBox (`CX2CouponBox`)

components: X2Lib · bases: CX2SlotManager · script call sites: 0

### CX2CubeOpenImageManager (`CX2CubeOpenImageManager`)

components: X2Lib · script call sites: 17

`AddImageInfo_LUA`(17)

### CX2DamageEffect (`CX2DamageEffect`)

components: X2Lib · script call sites: 3538

`CreateInstanceByPet_LUA`(156), `CreateInstanceParabolic_LUA`(23), `CreateInstanceWithLifeTime_LUA`, `CreateInstance_LUA`(1498), `CreateInstance_LUA2`(525), `DestroyInstance`(524), `IsLiveInstance`(812)

### CEffect (`CX2DamageEffect::CEffect`)

components: X2Lib · script call sites: 28009

`GetDamageData`, `GetDamageDataPtr`(2), `GetLockOnUnitUID_LUA`(1), `GetMainEffect`(80), `GetPos`(6091), `SetLockOnNPCUID`, `SetLockOnNearstTarget`, `SetPos`(21835)

### CX2DamageEffectHandle (`CX2DamageEffect::CEffectHandle`)

components: X2Lib · script call sites: 0

`IsEqual`

### CX2Data (`CX2Data`)

components: X2Lib · script call sites: 353

`AddArea_LUA`(246), `GetDungeonRoom`, `GetMyUser`, `GetPVPRoom`(1), `GetUIMajorParticle`(104), `GetUIMajorXMeshPlayer`, `GetUIMinorParticle`, `GetUIMinorXMeshPlayer`, `GetUIUnitManager`(1), `LoadPicCharAll_LUA`(1)

### CX2DropItemManager (`CX2DropItemManager`)

components: X2Lib · script call sites: 12

`AddDropItem_LUA`(6), `CountDropItemByID`(2), `DeleteAllItem`(2), `GetDropItemPosition`(2), `GetDropItemPosition_LUA`

### CX2Dungeon (`CX2Dungeon`)

components: X2Lib · script call sites: 32

`GetNowStage`(32)

### CX2DungeonGame (`CX2DungeonGame`)

components: X2Lib · bases: CX2Game · script call sites: 302

`ClearSubStage`(39), `GetDungeon`(32), `GetDungeonType`(2), `GetGameLevel`(36), `GetIsThereTutorialMessage`, `GetRemainPlayTime`, `GetStartRealTraining`(53), `GetTimerManyPurpose1`(10), `GetTimerManyPurpose2`(4), `GetTrainingGameUI`(35), `IsTutorialMessage`(6), `ResetUnitPositionAtTrainingGame`(6), `SetClearEffect`(2), `SetRemainPlayTime`, `SetStartRealTraining`(56), `ShowBossName_LUA`, `TextOutTutorial`(21)

### CX2DungeonManager (`CX2DungeonManager`)

components: X2Lib · script call sites: 239

`AddDefaultRoomTitle_LUA`(10), `AddDungeonData`(229)

### CX2DungeonRoom (`CX2DungeonRoom`)

components: X2Lib · bases: CX2Room · script call sites: 0

`GetDifficulty`, `GetDungeonID`, `SetDifficulty`, `SetDungeonID`

### CX2DungeonStage (`CX2DungeonStage`)

components: X2Lib · script call sites: 52

`GetNowSubStage`, `IsGoEffectOn`(26), `StartGoEffect`(17), `StopGoEffect`(9)

### CX2DungeonSubStage (`CX2DungeonSubStage`)

components: X2Lib · script call sites: 78

`ClearSubStage`(39), `GetCheckedClearSubStage`(2), `GetDoneClearSubStage`(2), `GetStarted`(29), `GetWinWhenTimeOut`, `SetWinWhenTimeOut`(6)

### CX2EXPTable (`CX2EXPTable`)

components: X2Lib · script call sites: 80

`AddExpTable_LUA`(80)

### CX2EffectSet (`CX2EffectSet`)

components: X2Lib · script call sites: 4751

`AddEffectSetTemplet_LUA`(3040), `AddEffectSet_Description`(231), `GetEffectPosition_LUA`(3), `PlayEffectSetByPet_LUA`(179), `PlayEffectSetTraceTarget_LUA`(3), `PlayEffectSetWithCustomPos_LUA`(91), `PlayEffectSetWithLifetimePos_LUA`, `PlayEffectSetWithLifetime_LUA`, `PlayEffectSet_LUA`(1041), `SetEffectScale_LUA`(3), `SetEffectSetInstPos`(41), `SetEffectSetVersion`(1), `StopEffectSet_LUA`(118)

### CX2EffectSetHandle (`CX2EffectSet::Handle`)

components: X2Lib · script call sites: 0

`IsEqual`

### CX2EnchantItem (`CX2EnchantItem`)

components: X2Lib · script call sites: 290

`AddEnchantData_LUA`(30), `AddEnchantRequire_LUA`(260)

### CX2EventScene (`CX2EventScene`)

components: X2Lib · script call sites: 2417

`AddEventSceneObject_LUA`(83), `AddEventScene_LUA`(2334)

### CX2GUNPC (`CX2GUNPC`)

components: X2Lib · bases: CX2GameUnit · script call sites: 59783

`ActiveFollowTargetUnitBone`(3), `ActiveSkillShow_LUA`(138), `AddConsultNpc`(2), `AnimEventTimer_LUA`(11551), `AnimTimer_LUA`(416), `AttachParticle_LUA`, `COMMAND_ATTACK_MOVE_LUA`(44), `COMMAND_FORCED_MOVE_GROUND_LUA`(16), `COMMAND_FORCED_MOVE_TARGET_LUA`(8), `COMMAND_HOLD_LUA`, `COMMAND_SKILL_LUA`(31), `CallOtherNPC`(367), `ChangeAfterImageColor`(4), `ChangeDamageStateID_LUA`(4), `ChangeDyingStateID_LUA`(2), `ChangeHyperMode_LUA`(120), `ClearDamageEffect_LUA`(59), `ClearEffectSet_LUA`(69), `ClearEventCheck`(24), `ClearMajorParticle_LUA`(266), `ClearMinorParticle_LUA`(769), `CreateAllyNpcByMonster_LUA`(5), `CreateArmagedonBlade`(4), `CreateArmagedonBladeByBot`(4), `CreateEltrionEvenlyLockonMissile`(1), `EventTimer`(908), `GetAITargetPos`(3), `GetAtkMagic_LUA`(6), `GetAtkPhysic_LUA`(10), `GetAttackFront`(5), `GetBonePos_LUA`(3511), `GetBoneRotateDegree_LUA`, `GetClassType`(4), `GetConsultNearNPC_LUA`(20), `GetConsultNpc`(62), `GetDamageEffect_LUA`(94), `GetDamageTypeThisFrame_LUA`(78), `GetDamagedThisFrame`(300), `GetDefMagic_LUA`(6), `GetDefPhysic_LUA`(3), `GetDefaultAnimSpeed_LUA`(3), `GetDirPos_LUA`(40), `GetDisabledStateID`(17), `GetEffectSet_LUA`(145), `GetEntangleTrapAttackDuration`, `GetFlag_LUA`(673), `GetFocusCameraForce`, `GetFollowHitter`(15), `GetFollowHitterLost`, `GetGroupAICommand_LUA`(66), `GetHardLevel`(554), `GetHitCount_LUA`, `GetHitter`, `GetHyperModeCount`(57), `GetInt_LUA`(864), `GetIsRight`(1336), `GetKeyCode`(144), `GetLandPosition_LUA`(12589), `GetLastAttackGameUnit`(1), `GetLastAttackUnit`(1), `GetLastTouchLineIndex`, `GetLineGroupEndPos`(95), `GetLineGroupStartPos`(95), `GetMajorParticle_LUA`(427), `GetMinorParticle_LUA`(986), `GetMonsterLineMapIndex_LUA`(1), `GetMotionEnd`(5), `GetNearestActiveNPCPos`(1), `GetNearestGUUser`(30), `GetNearestNPCPos`(1), `GetNearestUnitPosByOwnerUnit`(5), `GetNearestUserLandPos`(2), `GetNearestUserPos`(93), `GetNextStateID_LUA`(11), `GetNowAnimTime_LUA`(36), `GetNowAnimationTime`(357), `GetNowHP_LUA`(160), `GetNowStateID`(47), `GetNumOfMonsterLineMap_LUA`(1), `GetNumber_LUA`(40), `GetOnlyConsultNPC_LUA`(98), `GetOnlyConsultedNPC_LUA`(17), `GetOwnerGameUnit`(7), `GetOwnerUserUnitUID`(9), `GetPos`(6091), `GetRandVal`(507), `GetRandomInt`(9), `GetRealatedSkillLevel`(3), `GetReflectMagic_LUA`(2), `GetRideUnit_LUA`(75), `GetRotateDegree`(1444), `GetShowBossName`(4), `GetSiegeMode`(2), `GetSpeedX`(2), `GetSpeedY`(8), `GetStartState`(10), `GetStateIDByKeyword`, `GetStateID_LUA`(58), `GetStateTime`(186), `GetTargetNPC`, `GetTargetUnitUID`(1), `GetTargetUnitUID_LUA`, `GetTargetUser`(60), `GetTimerElapsedTime`(417), `GetTimerResumed`(16), `GetUID`(115), `GetUnitCondition_bHit`(186), `GetUserGrap`, `GetUserHold`, `GetVector_LUA`(433), `GetXRotateDegree`, `GetXSkinAnim`(63), `GetYRotateDegree`, `GetZRotateDegree`, `GetZVector`(296), `HasTarget`(73), `InitDamageTypeThisFrame_LUA`(19), `InsertMonsterLineMapIndex_LUA`(2), `IsLostGrap`(6), `IsMoveableState_LUA`(33), `IsOnSomething_LUA`(6), `IsRightTarget_LUA`(311), `IsSelfDestructing`, `IsUnitID`(290), `JumpDownFromLinemap_LUA`(5), `ReInitAtkAndDef_LUA`(12), `ReleaseSiegeMode`(4), `RideOff_LUA`(28), `SetAIEnable`(13), `SetAItoMainAIData_LUA`(7), `SetAItoSubAIData_LUA`(17), `SetAddRotateDegree_LUA`(11), `SetAllFlag_LUA`(20), `SetApplyMotionOffset`(19), `SetAtkMagic_LUA`(6), `SetAtkPhysic_LUA`(10), `SetBoneScale_LUA`(19), `SetBonusDrop`(9), `SetCanPassUnit`(21), `SetCloaking`(5), `SetCoolTimeSummonCard_LUA`(1), `SetCriticalRate`, `SetDamageEffect_LUA`(58), `SetDefMagic_LUA`(6), `SetDefPhysic_LUA`(3), `SetDefaultAnimSpeed_LUA`(9), `SetDieSeq`(960), `SetDrainHPSeq`(4), `SetEffectSet_LUA`(103), `SetEnableAfterImageAlways`(4), `SetEnableLuaTargetingFunc`, `SetEntryMonsterMessage`(2), `SetFlag_LUA`(1431), `SetFocusCamera`(17), `SetFocusCameraForce`(4), `SetFogNPC_LUA`(3), `SetFollowTargetUnitBone`(1), `SetGAccel`(30), `SetGroupAICommand_LUA`(8), `SetGroupAISelfCommandTransit_LUA`(15), `SetHitCount_LUA`, `SetInt_LUA`(997), `SetInvincibleTime`, `SetIsRight`(251), `SetKeyCode`(56), `SetLightFlowColor`(4), `SetLightFlowMax`(4), `SetLightFlowMin`(4), `SetLightFlowPoint`, `SetLightFlowSpeed`(4), `SetLightFlowType`, `SetLightFlowWide`(4), `SetLockOn`(56), `SetLockOnNearTarget`(11), `SetLockOnPos`(30), `SetLockOnTarget`(46), `SetLockOnUnitUIDFix`(3), `SetLuaTargetingFunc`, `SetMPChangeRate`, `SetMajorParticle_LUA`(229), `SetMinorParticle_LUA`(566), `SetNearestGUUser`(9), `SetNowHP_LUA`(338), `SetNumber_LUA`(57), `SetPassiveSpeed`(102), `SetPosition`(798), `SetPositionForce`(54), `SetPrevAIMessage_LUA`, `SetRageCountMax`(1), `SetRageForce`(25), `SetRealatedSkillLevel`, `SetReflectDamageOnMagicalDamage_LUA`(3), `SetReflectDamageOnPhysicalDamage_LUA`(3), `SetReloadAccel`(8), `SetRideToUnit_LUA`(2), `SetShow`(877), `SetShowBossGage`(5), `SetSiegeMode`(5), `SetSpeedX`(497), `SetSpeedY`(118), `SetSuperArmor`(214), `SetTargetUnit`(197), `SetTargetUnitType`, `SetTargetUnitUID`, `SetTimePauseNPCAI`(2), `SetTimerPause`(12), `SetTimerRestart`(775), `SetTimerResume`(10), `SetUnCloaking`(12), `SetUnHoldWhenRevenged`(1), `SetUnitColor`(42), `SetUnitFadeMove`(63), `SetUnitFadeScale`(12), `SetUnitFadeStart`(138), `SetUserGrap`(6), `SetUserGrapReset`(11), `SetUserHold`(3), `SetUserHoldReset`(16), `SetVector_LUA`(625), `StartSelfDestruction`(2), `StateChangeForce`(17), `StateChange_LUA`(919), `StateEventInterval_LUA`, `StopRideToUnit_LUA`, `StopSelfDestruction`, `TimerEventTrigger`

### CX2GUUser (`CX2GUUser`)

components: X2Lib · bases: CX2GameUnit · script call sites: 38178

`CreateTeleportEffect`(15), `EndHenirBuff`(4), `ForceChangeHyperMode`(3), `GetAttackSuccess`, `GetHold`, `GetHoldSpecialAttack`(8), `GetHoldingSpecialAttack`(4), `GetHyperModeUsed`(2), `GetIsRight`(1336), `GetLandPosition_LUA`(12589), `GetNowHit`(4), `GetNowSpecialAttack`(8), `GetRealDamage`(4), `GetRotateDegree`(1444), `GetUnitLevel`, `InitPosByMonsterPos`(1), `SetAnimSpeed_LUA`(13), `SetDPValue`(1), `SetDevAddDamage`(1), `SetHold`, `SetHyperModeCount`(1), `SetInvincibleAndNoMpConsume_Cheat`(1), `SetMutationCount`(1), `SetNowHit`(12), `SetPos`(21835), `SetPositionOnLine`(5), `SetSelfDamage`(1), `SetShow`(877), `StartHenirBuffDark`(4), `StartHenirBuffFire`, `StartHenirBuffFirst`(4), `StartHenirBuffLight`, `StartHenirBuffNature`, `StartHenirBuffWater`, `StartHenirBuffWind`

### CX2Game (`CX2Game`)

components: X2Lib · script call sites: 25970

`AddAraGage`(1), `AddChungCannonBall`(1), `AddChungExtraCannonBall`(1), `AddHyperModeCount`(1), `AddReverseGravityRegion`(4), `AnyUserUnitInRange`(123), `BuffAllNPC`, `ChangeRebirthStateNPCUnit_LUA`(11), `ChatBoxLog`, `CreateNPCReqAlly`(8), `CreateNPCReqElite`(32), `CreateNPCReq_LUA`(203), `CreateNPCReq_LUA2`(11), `CreateNPCReq_LUA3`(2), `EnableAllNPCAI`(63), `EnableAllNPCEventProcess`(35), `EnableManualCameraPosition`(1), `FlushCreateNPCReq`(165), `GetDamageEffect`(1534), `GetDist_LUA`(141), `GetDropItemManager`(12), `GetDungeonID`, `GetDungeonProgress`, `GetDungeonType`(2), `GetEffectSet`(1153), `GetElapsedTimeAfterLastKeyboardInput`(6), `GetEliteKeyCodeNPCUnitNum`(4), `GetEmptyStartPos`(1), `GetEnableMonsterFly`(3), `GetFarthestUserUnitPos_LUA`(13), `GetFarthestUserUnitUID_LUA`, `GetFixedDistancePosition_LUA`(22), `GetFocusUnitPos_LUA`(1240), `GetGameLevel`(36), `GetGameTime`(102), `GetGameType`(13), `GetKeyCodeNPC`(83), `GetLineMap`(769), `GetMajorParticle`(907), `GetMajorXMeshPlayer`(321), `GetMinorParticle`(11667), `GetMinorXMeshPlayer`(47), `GetMyUnit`(121), `GetNPCStartPos`(8), `GetNPCUnit`(313), `GetNPCUnitByKeyCode`(38), `GetNPCUnitByType`(77), `GetNPCUnitByUID`(33), `GetNPCUnitListSize`(271), `GetNPCUnitNum`(42), `GetNPCUnitNumByNPCID`(2), `GetNearNPCUnitInStart_LUA`(5), `GetNearNPCUnitUIDInStart_LUA`(6), `GetNearNPCUnitUID_LUA`(102), `GetNearestNPCUnitOnSameDirection_LUA`(3), `GetNearestNPCUnitPosOnSameDirection_LUA`, `GetNearestNPCUnitPos_LUA`(27), `GetNearestNpcInSpecificRangeAndExceptUnitUID_LUA`(2), `GetNearestNpcInSpecificRangeByNpcId_LUA`(218), `GetNearestUnit_LUA`(2), `GetNearestUserUnitInSpecificRange_LUA`(22), `GetNearestUserUnitPos_LUA`(101), `GetNearestUserUnitUID_LUA`(25), `GetNearestUserUnit_LUA`(56), `GetNowStageIndex`(28), `GetNowSubStageIndex`, `GetSlideShot`(47), `GetStartSecretStageEnteringEvent`(3), `GetUnit`, `GetUnitNum`(1), `GetUserUnit`(191), `GetUserUnitByUID`(13), `GetUserUnitListSize`(76), `GetUserUnitNum_LUA`(42), `GetWorld`(44), `GetX2Camera`(1860), `GoStage`(1), `IsEnableCodeEvent_LUA`, `IsHost`(195), `IsKeyPressed`(276), `IsKillNPCKeyCode_LUA`, `IsNearNPCUnitUID_LUA`(20), `IsSkipKeyPressed`(826), `KillAllNPC_LUA`(1), `KillNPC`(83), `LiveActiveNPCNum`(104), `LiveKeyCodeNPCNum`(18), `LiveKeyCodeNPCNumFreeTeam`(1), `LiveNPCNumType_LUA`(205), `LiveUserUnitNum`(244), `NotfiyCreateValentimeCupCake`(1), `PauseNPCAI`(413), `PlayWorldCamera`(9), `PushCreateNPCReq_LUA3`, `PushCreateNPCReq_Lua`(400), `SecretDungeonStageLoadReq`(3), `Send_EGS_ADMIN_NPC_UNIT_CREATE_REQ_LUA`(1), `Send_EGS_DEFENCE_DUNGEON_WAVE_ID_NOT`(5), `SetAllNPCMPFull`(1), `SetEnableAllKeyProcess`(247), `SetEnableAllNPCConditionTable`(1), `SetEnableCommandKeyProcess`(8), `SetFreeCamera`(2), `SetLastKillCheck`(2), `SetLastkillShotTime`(2), `SetShowAllUnitGageBar`, `SetShowNpcByGameEdit`(1), `SetValentineEventTrigger_LUA`(1), `SetWorldColor_LUA`(363), `ShowDangerAlarm_LUA`(17), `ShowTimerAlarm_LUA`(2), `rand`

### CX2GameEdit (`CX2GameEdit`)

components: X2Lib · script call sites: 3415

`AddCommandChange`(78), `AddHelperText`, `AddString`(3300), `AdminGetGuildSPoint`(1), `AveragePingTime`(1), `ChangeSpirit`(1), `ChannelingCodeCheat`(1), `CloseRateGate`(1), `DeleteGUildAdd`(1), `DeleteHenirRankingNickName`(1), `DeleteHenirRankingRank`(1), `DeleteHenirRankingUnitUID`(1), `EDMonitoringModeCheat`(1), `ElswordWSPCheat`(1), `FullChargeRidingStamina`(1), `GetLastCreatedMonster`, `HenirBuffCheat`(1), `HenirRewardCountCheat`(1), `IncreaseFieldDangerousValue`(1), `IncreaseLoverDate_LUA`(1), `IncreaseTotalDangerousValue`(1), `MonsterStateChange`(1), `OpenRaidGate`(1), `PetActionCheat`(1), `PetCheat`(1), `PvpKickSet`, `RandomCubeOpen`(1), `RefreshDailyQuest`(1), `RequireGetDangerousValue`(2), `RequireGetTotalDangerousValue`(2), `SaveFileLoadedDevices`(1), `SetCoboEventItemGet`(1), `SetCommandListHelperText`, `SetEffectLogLevel`(1), `SetLastCreatedMonster`(3), `SetMultiplyer`, `SetValenTineCountCheat`(1), `ShopCheat`(1), `ToggleCommandList`, `ToggleInvisible`(1), `UserEdCheat`(1)

### CX2GameUnit (`CX2GameUnit`)

components: X2Lib · script call sites: 20364

`AddOnStatReq`, `AttachWeaponParticle_LUA`(4), `ClearHitUnitList_LUA`(800), `ClearMajorMeshPlayer_LUA`(164), `ClearMinorMeshPlayer_LUA`, `DeleteEffectSetOnDie`, `EraseBuffTempletFromGameUnit_LUA`(11), `GetAllyTeam`, `GetAttackerUnit_LUA`, `GetChangeUnitScaleByBuff`(2), `GetColor`(26), `GetDirVector`(565), `GetDistanceFrom`(434), `GetExtraDamagePack`(1), `GetGameUnitType`(1), `GetImpactPoint_LUA`, `GetMajorMeshPlayerHandle`(57), `GetMajorMeshPlayer_LUA`(152), `GetMaxHP`(761), `GetMaxMP`(54), `GetMinorMeshPlayerHandle`, `GetMinorMeshPlayer_LUA`, `GetNowHP`(1190), `GetNowMP`(1198), `GetPos`(6091), `GetScaleByUnit`(1), `GetTeam`(463), `GetTimeToReturnBasicScale_LUA`, `GetUnitLevel`, `GetUnitUID`(6), `GetWalkSpeed`(15), `GetWeaponBonePos_LUA`(126), `GetXDistanceFrom`(28), `HaveThisBuff`, `IsChangedGameUnitScaleByBuff`(6), `MultiplyStat`, `PlaySound_LUA`(4473), `PulseWeaponRenderEffect`(2), `SetBuffFactorToDamageData`(1), `SetBuffFactorToGameUnitByBuffFactorIDAndCreatorID_LUA`(20), `SetBuffFactorToGameUnitByBuffFactorID_LUA`(121), `SetCanNotInputTime_LUA`(20), `SetColor`(447), `SetDamageData_LUA`(639), `SetDamageReducePercent`(4), `SetEnableWeaponRenderEffect`(2), `SetExtraDamageDataTime`(1), `SetExtraDamagePack`(1), `SetLockOnNearTarget_LUA`(28), `SetMajorMeshPlayer_LUA`(86), `SetMinorMeshPlayer_LUA`, `SetNowHP`(30), `SetNowMP`(1110), `SetRemainHyperModeTime`(1), `SetShieldDamageReduce`(4), `SetShowGage`(112), `SetSpeedX`(497), `SetSpeedY`(118), `SetUseWorldColor`(195), `SetWeaponEnable`, `ShowIncreaseValue`(31), `StopSound_LUA`(257), `TransformScale_LUA`(8), `WriteLogByConsoleWindow`, `WriteTraceLog_LUA`

### CX2GuildManager (`CX2GuildManager`)

components: X2Lib · script call sites: 53

`AddGuildEXP`(30), `SetCharLevelFactor`(7), `SetGuildMemberGradeFactor`(6), `SetLimitGuildLevel`(1), `SetPcBangFactor`(1), `SetPvpMemberFactor`(8)

### CX2ItemManager (`CX2ItemManager`)

components: X2Lib · script call sites: 47413

`AddCoolTimeGroupItem`(358), `AddCubePackageData`(12), `AddHideSetDesc`, `AddIceHeaterItemData`(413), `AddItemConvertGroup`(5), `AddItemConvertInfo`(1797), `AddItemExchangeData`(698), `AddItemExchangeGroup`, `AddItemTemplet`, `AddItemTempletTrans`, `AddManufactureResultGroup`(19876), `AddManufactureTemplet`(4855), `AddManufactureVillageData`(1611), `AddPackageItemData`(5310), `AddPetPreViewData`(130), `AddRandomItemTemplet`(2340), `AddSetItemDataTrans_LUA`(9980), `AddSetItemData_LUA`, `AddShopItemGroup_LUA`(1), `AddShopItemList_LUA`(27), `SetItemLevelEnchantData`

### CX2ItemManagerProxy (`CX2ItemManager::KProxy`)

components: X2Lib · script call sites: 9980

`AddItemTemplet`, `AddItemTempletTrans`, `AddSetItemDataTrans_LUA`(9980), `AddSetItemData_LUA`

### CX2ItemManagerProxy2 (`CX2ItemManager::KProxy2`)

components: X2Lib · script call sites: 0

`AddItemTemplet`, `AddSetItemData_LUA`

### CX2LVUpEventMgr (`CX2LVUpEventMgr`)

components: X2Lib · script call sites: 2

`AddLevelUpEvent_LUA`(2)

### CX2LocationManager (`CX2LocationManager`)

components: GameClient · script call sites: 0

`Village`

### CX2Main (`CX2Main`)

components: X2Lib · script call sites: 293

`AddChannelServerIP_LUA`(20), `AddGameServerIPForCreateID_LUA`(4), `BuyItemSuper_LUA`(1), `BuySuperEqipLevel_LUA`(1), `ChangeCashSkillPointDate`(1), `ChangeSpirit`(1), `ChangeUnitClass`(1), `ChangeVSPoint`(1), `DamageEffectTest_LUA`, `DeleteFile`(56), `EndWorldCamera`(1), `FieldWarpByCommand`(1), `ForceHost_LUA`(2), `FullMyUnitSkillTree`(1), `FullMyUnitSkillTreeByLevel`(1), `GetAuthUserList_LUA`(1), `GetTitleCheat`(1), `IncreasePartyFeverPoint`(1), `InitMyUnitSkillTree`(1), `InstallFont`(38), `IntentionalCrash`(1), `InventoryClear`(1), `KTDGUIOKMsgBox`(1), `KTDGUIOkAndCancelMsgBox`, `MSCashChargeURL_LUA`(2), `ModifyChangeUnitClass`(1), `NEXONCashChargeURL_LUA`(2), `NHNCashChargeURL_LUA`(2), `NICOCashChargeURL_LUA`(2), `OccurLag_LUA`(1), `OneSimulOneRenderTest_LUA`, `PlayWorldCamera`(9), `ResetFullScreenResolution`, `SendStatisticsDBLog`(1), `SendStatisticsLocLog`(1), `SetAuthLevel_LUA`(1), `SetAutoLoginUnitIndex`(14), `SetChannelServerPort`(14), `SetClientVersion_LUA`(14), `SetDefaultChannelServerIPIndex`(14), `SetEnabledDeveloperCheatCode`(1), `SetFreeCamera`(2), `SetGameServerPortForCreateID`(4), `SetGuestUserMode`(1), `SetInGameInfoToExcel`, `SetMyUnitSP`(1), `SetMyUnitSkillLevel`(1), `SetNationFlag`(7), `SetNoCoolTime`(1), `SetProjectionFov`(1), `SetSafetyKey`(14), `SetServerTimeOut`(14), `SetShowUnitViewerUI`(1), `SetSquareMaxUserNum`(14), `SetSubClientVersion_LUA`(11), `SetUDPMode`, `SetWorldCameraEdit`(1), `SwitchConnect_LUA`(3), `ToggleUnlimitedSkillUse`, `UdpPacketAnalysisLog_LUA`, `UdpPacketOverlapTest_LUA`, `ViewDistanceTest_LUA`, `WarpByCommand`(1)

### CX2PET (`CX2PET`)

components: X2Lib · script call sites: 32989

`AnimEventTimer`(399), `ClearEffectSet_LUA`(69), `GetBonePos_LUA`(3511), `GetDamageData_LUA`(2), `GetDirVector`(565), `GetDistTarget`(136), `GetEffectSet_LUA`(145), `GetFlag_LUA`(673), `GetHitUnitListSize`(2), `GetInt_LUA`(864), `GetIsRight`(1336), `GetLandPosition_LUA`(12589), `GetMaster`(195), `GetNowAnimTime`, `GetNowStateTimer`(17), `GetNumber_LUA`(40), `GetPos`(6091), `GetRandomInt`(9), `GetRotateDegree`(1444), `GetTargetUnit`(6), `GetUIEffectSet`(61), `GetUIMajorParticle`(104), `GetVector_LUA`(433), `InitOtherTarget`, `IsAttacking`(142), `IsTargetFront`, `SetDamageData_LUA`(639), `SetEffectSet_LUA`(103), `SetFlag_LUA`(1431), `SetInt_LUA`(997), `SetIsRight`(251), `SetLockOnDamageEffect`(16), `SetNumber_LUA`(57), `SetStateEffect`(6), `SetVector_LUA`(625), `ShowIncreaseValue`(31)

### CX2PVPEmblem (`CX2PVPEmblem`)

components: X2Lib · script call sites: 25

`AddEmblemData_LUA`(25)

### CX2PVPResultTable (`CX2PVPResultTable`)

components: X2Lib · script call sites: 56

`SetDeathMatchDeath_LUA`(8), `SetDeathMatchKill_LUA`(8), `SetGameOutPenalty_LUA`(8), `SetTeamMatchLose_LUA`(12), `SetTeamMatchWin_LUA`(12), `SetTimeBonus_LUA`(8)

### CX2PVPRoom (`CX2PVPRoom`)

components: X2Lib · bases: CX2Room · script call sites: 6

`GetCanIntrude`, `GetPVPGameType`(4), `GetPlayTime`(1), `GetWinKillNum`(1), `GetWorldID`, `SetCanIntrude`, `SetPVPGameType`, `SetPlayTime`, `SetWinKillNum`, `SetWorldID`

### CX2PetManager (`CX2PetManager`)

components: X2Lib · script call sites: 93

`AddPetTemplet`(93)

### CX2PostBox (`CX2PostBox`)

components: X2Lib · bases: CX2SlotManager · script call sites: 0

### CX2PremiumBuffManager (`CX2PremiumBuffManager`)

components: X2Lib · script call sites: 56

`AddBuffInfo`(56), `AddEventQuestBuffInfo`

### CX2QuestManager (`CX2QuestManager`)

components: X2Lib · script call sites: 8028

`AddAccountQuestDate`, `AddAccountQuestTemplet_LUA`, `AddQuestTempletTrans_LUA`, `AddQuestTemplet_LUA`(2729), `AddSubQuestTempletTrans_LUA`, `AddSubQuestTemplet_LUA`(5299)

### CX2RewardTable (`CX2RewardTable`)

components: X2Lib · script call sites: 984

`AddLevelUpRewardData`, `AddRewardData`(984), `SetOutUserRetainingRewardItemInfo`

### CX2RidingPetManager (`CX2RidingPetManager`)

components: X2Lib · script call sites: 11

`AddRidingPetTemplet`(10), `SetEnableStamina`(1)

### CX2Room (`CX2Room`)

components: X2Lib · script call sites: 3

`GetMySlot`(2), `GetRoomPublic`(1), `GetRoomState`, `GetSlotData`, `GetSlotNum`

### ? (`CX2Room::SlotData`)

components: X2Lib · script call sites: 14

`GetIsHost`, `GetIsPitIn`, `GetIsReady`, `GetSlotState`, `GetTeamNum`(2), `IsMyUnit`(12)

### CX2SkillNoteManager (`CX2SkillNoteManager`)

components: X2Lib · script call sites: 52

`AddSkillNoteTemplet`(52)

### CX2SkillTree (`CX2SkillTree`)

components: X2Lib · script call sites: 2013

`AddDefaultSkill_LUA`(52), `AddGuildSkillTreeTemplet_LUA`(12), `AddSealSkillInfo`(5), `AddSkillPowerRate_LUA`(5), `AddSkillTempletTrans_LUA`, `AddSkillTemplet_LUA`(544), `AddSkillTreeTemplet_LUA`(1393), `GetMaxLimitedSkillLevel_LUA`(1), `IsMyClassSkillID_LUA`(1)

### CX2SlideShot (`CX2SlideShot`)

components: X2Lib · script call sites: 8749

`AddSeqMap_LUA`(232), `AddText2_LUA`(402), `AddText_LUA`(199), `BlackLayOutMove`(28), `CannotInput`(442), `ChangeColor_LUA`(53), `ChangeSize_LUA`(7), `ChangeTex_LUA`(21), `CrashSeq_LUA`(35), `DeleteSeq_LUA`(188), `EventTimer`(908), `GetElapsedTimeAfterTextSpread`(564), `GetElapsedTimeAfterVoiceStopped`(171), `GetNPC`(4), `GetNowTime`(1862), `GoNextScen`(1200), `IsPresentNow`(27), `IsTextSpreading`(1078), `PlaySound2D_LUA`(360), `ResetBGM`(2), `ResetNPC`(1), `ScenEnd`(85), `ScenStart_LUA`(58), `ScenWait`, `SetEnterShow`, `SetNPC`(1), `SetNameTabShow`, `SetSlideBGM_LUA`(12), `SetSpeechBallonShow`, `SetTextBoxShow`(38), `SetTextSpread`(558), `StopAllSound_LUA`(213)

### CX2SlotItem (`CX2SlotItem`)

components: X2Lib · bases: CX2SlotManager::CX2Slot · script call sites: 0

### CX2SlotManager (`CX2SlotManager`)

components: X2Lib · script call sites: 704

`AddSlot`(349), `CreateItemSlot`(349), `GetDummyValue`(6)

### CX2Slot (`CX2SlotManager::CX2Slot`)

components: X2Lib · script call sites: 464

`SetClickable`(112), `SetSlotData`(352)

### CX2SocketItem (`CX2SocketItem`)

components: X2Lib · script call sites: 9231

`AddSkillLevelUpSocketGroup`(2151), `AddSocektGroupDataForCashAvatar_LUA`(2), `AddSocketDataTrans_LUA`, `AddSocketData_LUA`(7078)

### CX2SquareGame (`CX2SquareGame`)

components: X2Lib · script call sites: 2

`SetFreeCamera`(2)

### CX2SquareUnit (`CX2SquareUnit`)

components: X2Lib · script call sites: 5688

`AddPosY_LUA`(12), `CanDown_LUA`(13), `GetCheckWaitHabitElapsedTime_LUA`(2), `GetFieldUnit_LUA`, `GetFootOnLine_LUA`(19), `GetOneDoubleDown_LUA`, `GetOneDoubleLeft_LUA`, `GetOneDoubleRight_LUA`, `GetOneDoubleUp_LUA`, `GetOneDown_LUA`, `GetOneLeft_LUA`, `GetOneRight_LUA`, `GetOneUp_LUA`, `GetPureDoubleDown_LUA`, `GetPureDoubleLeft_LUA`(13), `GetPureDoubleRight_LUA`(13), `GetPureDoubleUp_LUA`, `GetPureDown_LUA`(13), `GetPureLeft_LUA`(31), `GetPureRight_LUA`(31), `GetPureUp_LUA`(13), `GetRiding_LUA`(8), `GetRight_LUA`(6), `GetYSpeed_LUA`(9), `IsAnimationEnd_LUA`(6), `IsMyUnit`(12), `PlaySound_LUA`(4473), `ResetWaitHabitElapsedTime_LUA`(2), `SetActId_LUA`, `SetRight_LUA`(54), `SetXSpeed_LUA`(39), `SetYSpeed_LUA`, `StateChange_LUA`(919)

### CX2State (`CX2State`)

components: X2Lib · bases: CKTDXStage · script call sites: 10

`Handler_EGS_ADMIN_CHANGE_ED_REQ`(1), `Handler_EGS_ADMIN_KICK_USER_REQ`(2), `Handler_EGS_ADMIN_MODIFY_UNIT_LEVEL_REQ`(1), `Handler_EGS_ADMIN_NOTIFY_HERO_PVP_USER_REQ_LUA`(2), `Handler_EGS_ADMIN_OBSERVER_MODE_REQ`(1), `Handler_EGS_ADMIN_SET_PC_BANG_REQ`(1), `Handler_EGS_NOTIFY_MSG_REQ`(2)

### CX2StatePVPRoom (`CX2StatePVPRoom`)

components: X2Lib · bases: CX2StateMenu · script call sites: 16

`Handler_EGS_CHANGE_SLOT_OPEN_REQ`(16)

### CX2MapSelectWindow (`CX2StatePVPRoom::CX2MapSelectWindow`)

components: X2Lib · script call sites: 14

`AddMapInfo_LUA`(14)

### CXSLStringFilter (`CX2StringFilter`)

components: X2Lib · script call sites: 1163

`AddNickNameFilter`, `AddNickNameWordFilter`(944), `AddPostWordFilter`, `AddWordFilter`(219)

### CX2TextManager (`CX2TextManager`)

components: X2Lib · script call sites: 0

`AddText`

### CX2Text (`CX2TextManager::CX2Text`)

components: X2Lib · script call sites: 51

`Move`(51)

### CX2TitleManager (`CX2TitleManager`)

components: X2Lib · script call sites: 1552

`AddSubTitleMissionInfoTrans_LUA`, `AddSubTitleMissionInfo_LUA`(676), `AddTitleInfoTrans_LUA`, `AddTitleInfo_LUA`(373), `AddTitleMissionInfoTrans_LUA`, `AddTitleMissionInfo_LUA`(503)

### KTrainingCenterTable (`CX2TrainingCenterTable`)

components: X2Lib · script call sites: 32

`AddTCTemplet`(28), `SetTrainingListByUnitClass_LUA`(4)

### CX2TrainingGameUI (`CX2TrainingGameUI`)

components: X2Lib · script call sites: 8530

`AddGatherItem_LUA`(4), `AddSimpleWaitingUserState`(84), `AddText_LUA`(199), `AddTrainingObjective`(52), `AddTrainingObjectivePicture`(381), `AddTrainingObjectivePictureScaled`(6), `AddWaitingKeyPress`(237), `AddWaitingKeyPressScaled`(6), `AddWaitingSeqUserState_LUA`(4), `AddWaitingSpecialAttack_LUA`(4), `AddWaitingUserState_LUA`(42), `ClearGatherItem`, `ClearKeySequence`(4), `ClearSimpleWaitingUserState`(84), `ClearTrainingObjective`(23), `ClearWaitingKeyPress`(218), `ClearWaitingSeqUserState`(3), `ClearWaitingSpecialAttack`(4), `ClearWaitingUserState`(14), `EventTimer`(908), `GetElapsedTimeAfterCompletingSimpleUserState`(117), `GetElapsedTimeAfterTextSpread`(564), `GetFTEnableNPCAttack`(1), `GetFTNPCCount`(1), `GetFTNPCID`(2), `GetFTNPCLevel`(1), `GetNowTime`(1862), `GoNextScen`(1200), `IsKeyPressed`(276), `IsTextSpreading`(1078), `IsWaitingGatherItem`(4), `IsWaitingSeqUserState`(4), `IsWaitingSimpleUserState`(117), `IsWaitingSpecialAttack`(12), `IsWaitingUserState`(31), `ScenEnd`(85), `ScenStart_LUA`(58), `ScenWait`, `SetEnableWaitingUserState`(14), `SetShowEnterMark`(260), `SetShowSuccessCountEffect`(4), `SetTextSpread`(558), `SetTwinkleEnterMark`, `SetWaitingSeqUserState`(4)

### CX2UIInventory (`CX2UIInventory`)

components: X2Lib · script call sites: 5

`AddIceHeaterEventInfo`(5)

### CX2UIPersonalShopBoard (`CX2UIPersonalShopBoard`)

components: X2Lib · script call sites: 1

`AddBanItemNameList`(1)

### CX2UIUnitManager (`CX2UIUnitManager`)

components: X2Lib · script call sites: 1

`ClearAllUIUnit`(1)

### CX2Unit (`CX2Unit`)

components: X2Lib · script call sites: 0

`GetClass`, `GetNickName`

### CX2UnitManager (`CX2UnitManager`)

components: X2Lib · script call sites: 3729

`AddCharSoundChange`, `AddCorrelateUnitClass`(1), `AddNPCExtraAbility_LUA`(8), `AddNPCStat`(1815), `AddNPCTemplet`(1850), `AddUnitTemplet`(55)

### CX2User (`CX2User`)

components: X2Lib · script call sites: 1

`GetUnitByIndex`, `GetUnitNum`(1)

### CX2WeddingManager (`CX2WeddingManager`)

components: X2Lib · script call sites: 5

`AddOfficiantTemplet`(3), `AddWeddingHallTemplet`(2)

### CX2World (`CX2World`)

components: X2Lib · script call sites: 25901

`Add3DEffectBGM_LUA`(654), `AddEffectBGM_LUA`(746), `AddSyncObject`, `AddWorldMonster_LUA`(36), `CreateLensFlare`(1), `CreateObjectLightFlow`(5), `CreateObjectMesh`(18799), `CreateObjectParticle`(771), `CreateObjectParticleDelay`, `CreateObjectSkinMesh`(1504), `CreateSkyDome`(386), `CreateWorldLayer`(417), `GetRenderLineMap`(1), `PlayBGM`(19), `SetBGM`(608), `SetEye`, `SetFogWorld`(339), `SetGravityAndSpeedRate`, `SetLightColor_LUA`(141), `SetLightPos`(592), `SetLineMap`(592), `SetLookAt`, `SetOriginColor_LUA`(175), `SetProjection`(102), `SetRenderLineMap`(2), `SetSquareCameraSetting`, `SetSquareCameraType`, `SetTriggerCamera`(1), `SetUnitAnimSpeedRate`, `SetWorldCamera`(8), `SetWorldColor`, `StopBGM`(2)

### CX2WorldLayer (`CX2WorldLayer`)

components: X2Lib · bases: CX2WorldObject · script call sites: 36561

`SetBlendType`(417), `SetColor`(447), `SetFeedBackUV`(412), `SetInitShow`(195), `SetLayerId`(195), `SetPos`(21835), `SetTex`(12643), `SetTexUV`(417)

### CX2WorldManager (`CX2WorldManager`)

components: X2Lib · script call sites: 550

`AddWorldData`(550), `SetPreprocessingData`

### CX2WorldObject (`CX2WorldObject`)

components: X2Lib · bases: CKTDGObject · script call sites: 63560

`SetAngleDegree`(300), `SetColorFactor`(20293), `SetForceShow`(662), `SetHideDistance`(12), `SetHideNearDistance`(42), `SetName`(8681), `SetOriginalColorFactor`(11216), `SetPos`(21835), `SetScale`(324), `SetUseWorldColor`(195)

### CX2WorldObjectLightFlow (`CX2WorldObjectLightFlow`)

components: X2Lib · bases: CX2WorldObject · script call sites: 39477

`GetRenderParam`(20648), `SetFlowMax`(5), `SetFlowMin`(5), `SetFlowSpeed`(5), `SetNowPoint`, `SetRenderType`(5), `SetWide`(5), `SetXMesh`(18804)

### CX2WorldObjectMesh (`CX2WorldObjectMesh`)

components: X2Lib · bases: CX2WorldObject · script call sites: 102383

`GetRenderParam`(20648), `SetBillboardType`(9), `SetCanHide`(20301), `SetChangeTexXET`, `SetFog`(12184), `SetMultiTexXET`, `SetNotRenderWhenHidden`(9877), `SetTex0UVSpeed`(1757), `SetTex1UVSpeed`(2), `SetTex2UVSpeed`(2), `SetXMesh`(18804), `SetXMeshLOD`(18799)

### CX2WorldObjectParticle (`CX2WorldObjectParticle`)

components: X2Lib · bases: CX2WorldObject · script call sites: 24907

`SetCanHide`(20301), `SetCullCheck`(771), `SetDrawCount`(773), `SetEmitMinMax`(482), `SetParticlePos`(771), `SetParticleType`(737), `SetTriggerCount`(536), `SetTriggerTime`(536)

### CX2WorldObjectSkinMesh (`CX2WorldObjectSkinMesh`)

components: X2Lib · bases: CX2WorldObject · script call sites: 61192

`AddAnim`(1504), `AddXSkinModel`(1504), `GetRenderParam`(20648), `PlayAnim`(1504), `PlayLocalInterval`, `SetAnimAniXET`, `SetAnimSpeed`(19), `SetBillboardType`(9), `SetCanHide`(20301), `SetCartoonRender`, `SetChangeTexXET`, `SetFog`(12184), `SetMeshAniXET`, `SetMultiTexXET`, `SetOccasionalEventTime`(127), `SetOccasionalPlayRate`(127), `SetTex0UVSpeed`(1757), `SetTex1UVSpeed`(2), `SetTex2UVSpeed`(2), `SetXSkinMotion`(1504)

### CXSLAttribEnchantItem (`CXSLAttribEnchantItem`)

components: Common · script call sites: 260

`AddAttribAttachInfo`, `AddEnchantRequire_LUA`(260), `AddIdentifyInfo`, `AddRandomAttribDual`, `AddRandomAttribSingle`, `AddRandomAttribTriple`, `dump`

### CXSLBattleField (`CXSLBattleField`)

components: Common · script call sites: 59168

`AddCameraData_LUA`(477), `AddLine_LUA`(18095), `AddSpawnMonsterGroup`(522), `AddStartPos`(37183), `SetLandHeight`(523), `SetTeamStartPos`(2368)

### CXSLBattleFieldManager (`CXSLBattleFieldManager`)

components: Common · script call sites: 27

`AddBattleFieldData`(27), `AddEliteMonsterDropInfo`, `BattleFieldEventBossDropInfo`, `BattleFieldMiddleBossDropInfo`, `SetBattleFieldEDFactor`, `SetBattleFieldEXPFactor`, `SetBattleFieldFactor`, `SetBossCheckUserCount`, `SetDangerousValueEventRate`, `SetDangerousValueMax`, `SetDangerousValueWarning`, `SetEliteMonsterDropValue`, `SetMonsterRespawnFactorByUserCount`, `SetMonsterRespawnTimeMinMax`

### CXSLBuffManager (`CXSLBuffManager`)

components: Common · script call sites: 56

`AddBuffInfo`(56), `dump`

### CXSLCashItemManager (`CXSLCashItemManager`)

components: Common · script call sites: 5310

`AddCashItemGroup`, `AddCashItemPrice`, `AddCashItemProductNoData`, `AddCashItemResolveAdd`, `AddCashItemServerGroupData`, `AddPackageItemData`(5310), `dump`

### CXSLCharacterStatTable (`CXSLCharacterStatTable`)

components: Common · script call sites: 0

`dump`

### CXSLDefenceDungeonManager (`CXSLDefenceDungeonManager`)

components: Common · script call sites: 0

`AddDefenceDungeonQuickSlotItem`, `AddDefenceGuardianMonster`, `AddEnterLevelCondition`, `AddItemInfoForManufacture`, `AddNotBeginDefenceDungeonID`, `AddOldDefenceItemID`, `AddSocketOptionRandomGroup`, `SetDefenceDungeonQuickSlotPotion`, `SetNotOpenGateMultiply`, `dump`

### CXSLDungeonManager (`CXSLDungeonManager`)

components: Common · script call sites: 239

`AddDefaultRoomTitle_LUA`(10), `AddDungeonData`(229), `AddExtraStageCondition`, `OpenScriptFile`, `SetExtraStageFactor`, `SetSecretDungeonExtraStageNpcLevel`

### CXSLEDInventoryExpand (`CXSLEDInventoryExpand`)

components: Common · script call sites: 0

`AddBankGradeED`, `AddInventoryGradeED`

### CXSLEnchantItemManager (`CXSLEnchantItemManager`)

components: Common · script call sites: 0

`AddArmorEnchantStone`, `AddAttachItemInfo`, `AddCubeRandomEnchantInfo`, `AddDestroyGuardInfo`, `AddDropRandomEnchantInfo`, `AddEnchantPlusInfo`, `AddEnchantStoneInfo`, `AddEventEnchantStoneInfo`, `AddEventRestoreItemInfo`, `AddEventSupportMaterialInfo`, `AddRareArmorEnchantStone`, `AddRareWeaponEnchantStone`, `AddRestoreItemInfo`, `AddSupportMaterialInfo`, `AddWeaponEnchantStone`, `SetArmorEnchantStone`, `SetEnchantLimit`, `SetEnchantPlusProbability`, `SetEnchantProbability`, `SetEnchantProbability_Event`, `SetEnchantRareProbability`, `SetEnchantRate`, `SetEventSupportMaterialLimit`, `SetRareArmorEnchantStone`, `SetRareWeaponEnchantStone`, `SetSupportMaterialLimit`, `SetWeaponEnchantStone`, `dump`

### CXSLFieldBossData (`CXSLFieldBossData`)

components: Common · script call sites: 0

`SetData`, `dump`

### CXSLGuildManager (`CXSLGuildManager`)

components: Common · script call sites: 53

`AddGuildEXP`(30), `SetCharLevelFactor`(7), `SetGuildMemberGradeFactor`(6), `SetLimitGuildLevel`(1), `SetPcBangFactor`(1), `SetPvpMemberFactor`(8)

### CXSLItemManager (`CXSLItemManager`)

components: Common · script call sites: 2896

`AddCoolTimeGroupItem`(358), `AddCoupleAnniversaryDayRewardItem`(1), `AddDeleteItemData`, `AddItemConvertGroup`(5), `AddItemConvertInfo`(1797), `AddItemExchangeData`(698), `AddItemExpandPeriodData`, `AddItemTemplet`, `AddItemTempletTrans`, `AddKeepShowItem`, `AddShopItemGroup_LUA`(1), `AddShopItemList_LUA`(27), `AddWeddingAnniversaryDayRewardItem`(1), `AddWeddingAnniversaryDayRewardTitle`(3), `AddWeddingCompleteRewardItem`(3), `AddWeddingHallItem`(2), `AddWishListNoItem`, `dump`

### CXSLManufactureItemManager (`CXSLManufactureItemManager`)

components: Common · script call sites: 26342

`AddManufactureResultGroup`(19876), `AddManufactureResultGroupWithRate`, `AddManufactureResultTemplet`, `AddManufactureTemplet`(4855), `AddManufactureVillageData`(1611), `CheckSealedState`

### CXSLMapData (`CXSLMapData`)

components: Common · script call sites: 0

`AddLocalMapInfo`, `AddMapData`

### CXSLRandomItemManager (`CXSLPartyManager`)

components: Common · script call sites: 0

`SetActivateFeverPoint`, `SetDungeonSecretStageEnterFactor`, `SetIncreasePartyFeverByNumMember`, `SetMaxFeverPointByNumMember`, `dump`

### CXSLPetManager (`CXSLPetManager`)

components: Common · script call sites: 93

`AddPetCashFeedItemInfo`, `AddPetCreateItemInfo`, `AddPetSatietyDecreaseFactor`, `AddPetTemplet`(93), `AddRandomPetCreateItemInfo`, `AddSpecialFeedItemID`, `AddTransformPetItemInfo`, `DecreaseSpecialFeedIntimacyRate`, `IncreaseSpecialFeedIntimacyRate`, `SetNewPetInfo`

### CXSLQuestManager (`CXSLQuestManager`)

components: Common · script call sites: 8028

`AddAccountQuestDate`, `AddAccountQuestTemplet_LUA`, `AddQuestTemplet_LUA`(2729), `AddSubQuestTemplet_LUA`(5299)

### CXSLRandomItemManager (`CXSLRandomItemManager`)

components: Common · script call sites: 2340

`AddAttractionItemInfo`, `AddCharmItem`, `AddNotifyResultItemInfo`, `AddRandomItemGroup`, `AddRandomItemMappingData`, `AddRandomItemMappingTime`, `AddRandomItemTemplet`(2340), `AddSealRandomItemInfo`, `SetNotifyMsg`, `dump`

### CXSLResolveItemManager (`CXSLResolveItemManager`)

components: Common · script call sites: 0

`AddArmorResolveBrokenPieceRate`, `AddResolveData`, `AddResolveDataAvatar`, `AddResolveDataBrokenPiece`, `AddWeaponResolveBrokenPieceRate`, `SetJackpotProb`, `SetMinMaxOfJackpotTime`, `dump`

### CXSLRidingPetManager (`CXSLRidingPetManager`)

components: Common · script call sites: 11

`AddRidingPetCreateItemInfo`, `AddRidingPetTemplet`(10), `SetEnableStamina`(1)

### CXSLSkillTree (`CXSLSkillTree`)

components: Common · script call sites: 2011

`AddDefaultSkill_LUA`(52), `AddGuildSkillTreeTemplet_LUA`(12), `AddSealSkillInfo`(5), `AddSkillPowerRate_LUA`(5), `AddSkillTemplet_LUA`(544), `AddSkillTreeTemplet_LUA`(1393)

### CXSLSocketItem (`CXSLSocketItem`)

components: Common · script call sites: 7496

`AddMiracleCubeInfo`, `AddRandomSocketGroupInfo`(416), `AddSetItemData_LUA`, `AddSocektGroupDataForCashAvatar_LUA`(2), `AddSocketData_LUA`(7078), `AddSocketGroup`, `AddSocketRandomData`, `dump`

### CXSLStringFilter (`CXSLStringFilter`)

components: Common · script call sites: 1163

`AddNickNameFilter`, `AddNickNameWordFilter`(944), `AddPostWordFilter`, `AddWordFilter`(219), `dump`

### CXSLSynthesisManager (`CXSLSynthesisManager`)

components: Common · script call sites: 0

`AddAvatarSocketOptionForEquipPosition`, `AddSynthesisGroup`

### CXSLTitleManager (`CXSLTitleManager`)

components: Common · script call sites: 1552

`AddSubTitleMissionInfo_LUA`(676), `AddTitleInfo_LUA`(373), `AddTitleMissionInfo_LUA`(503), `dump`

### CXSLUnitManager (`CXSLUnitManager`)

components: Common · script call sites: 3720

`AddNPCStat`(1815), `AddNPCTemplet`(1850), `AddUnitTemplet`(55)

### D3DXCOLOR (`D3DXCOLOR`)

components: KTDXLIB · script call sites: 0

members: `a`, `b`, `g`, `r`

### D3DXVECTOR2 (`D3DXVECTOR2`)

components: KTDXLIB · script call sites: 0

members: `x`, `y`

### D3DXVECTOR3 (`D3DXVECTOR3`)

components: Common, KTDXLIB · script call sites: 0

members: `x`, `y`, `z`

### CX2DeveloperScriptSet (`DeveloperScriptSet`)

components: X2Lib · script call sites: 0

`AddDamageEffectDevFileList_LUA`, `AddDeveloperScript`, `AddEffectSetDevFileList_LUA`, `AddGameMajorXMeshPlayerDevFileList_LUA`

### KAbuserLogManager (`KAbuserLogManager`)

components: Common · script call sites: 0

`AddAbuserNotifyPhoneNum`, `AddJoinAccountCheckIP`, `SetAbuserCheckLevelUp`, `SetAbuserEventLogEnable`, `SetAbuserLogPath`, `SetGetItemCountMinMax`, `SetHackingUserCheckDefaultNotify`, `SetHackingUserCheckInfo`, `dump`

### KActionDecider (`KActionDecider`)

components: GameClient · script call sites: 0

`AddAction`

### KAsiaSoftAuthManager (`KAsiaSoftAuthManager`)

components: Common · script call sites: 0

`InitAsiaSoftAKeyAddress`, `InitAsiaSoftAuthAddress`, `InitAsiaSoftAuthValue`, `InitAsiaSoftIPBonusAddress`, `SetNumThread`, `dump`

### KAttribNpcTable (`KAttribNpcTable`)

components: CenterServer · script call sites: 0

`AddAttribDropGroupInfo`, `AddAttribDropInfo`, `AddAttribNpcInfo_LUA`, `AddNoDropNpc`, `SetAttribSubStageCount`, `SetNpcDropCount`, `dump`

### KAutoPartyMakingManager (`KAutoPartyMakingManager`)

components: GlobalServer · script call sites: 0

`Command`, `dump`

### KAutoPartyScriptManager (`KAutoPartyScriptManager`)

components: Common · script call sites: 0

`AddAutoPartyDungeonInfo`, `SetAutoPartyBonusTime`, `SetAutoPartyMakingBeginCount`, `SetAutoPartyMatchingSuccessNum`, `SetCheckWaitUserCount`, `SetDirectGameStartWaitTime`, `SetIsAllMemberCheckDirectGameStartTime`, `SetIsAllMemberCheckSameDifficultyLevelTime`, `SetIsAllMemberCheckSameUnitTypeTime`, `SetSameDifficultyLevelWaitTime`, `SetSameUnitTypeWaitTime`, `dump`

### KPayletterManager (`KBRPayletterBillingManager`)

components: Common · script call sites: 0

`InitPayletterBillingInfo`, `SetNumThread`

### BadAttitudeTable (`KBadAttitudeTable`)

components: CenterServer · script call sites: 0

`AddBadAttitudeCutLinePoint`, `AddForceExitPoint`, `dump`

### KBaseServer (`KBaseServer`)

components: Common · script call sites: 0

`AddPortCheckMoritoringServer`, `AddScriptParsingErrReportMail`, `GetServerGroupID`, `SetConnectionMornitoringEnable`, `SetMailingList`, `SetMainVersion`, `SetMonitoringLetterAndTradeSMS`, `SetScriptParsingErrReport`, `SetSecondVersion`, `SetShutDownWait`, `SetUseVersion`

### CXSLItemManager (`KBattleFieldListManager`)

components: GameServer · script call sites: 0

`dump`

### BattleFieldManager (`KBattleFieldMapInfo`)

components: GameClient · script call sites: 27

`AddBattleFieldData`(27), `AddMapData`

### KBillingScriptManager (`KBillingScriptManager`)

components: GameServer · script call sites: 0

`AddProductCategoryModifyForItemID`, `dump`

### KBlockListManager (`KBlockListManager`)

components: GlobalServer · script call sites: 0

`dump`

### KCJBillingManager (`KCJBillingManager`)

components: Common · script call sites: 0

`InitCJBillingInfo`, `SetNumThread`

### KChannelNetLayer (`KChannelNetLayer`)

components: ChannelServer · bases: KNetLayer · script call sites: 0

`dump`

### KChannelScriptRefreshManager (`KChannelScriptRefreshManager`)

components: ChannelServer · script call sites: 0

`LogManager`, `SmsManager`

### KChannelServer (`KChannelServer`)

components: ChannelServer · bases: KBaseServer · script call sites: 0

`dump`

### KChannelSimLayer (`KChannelSimLayer`)

components: ChannelServer · bases: KSimLayer · script call sites: 0

`AddCheckModeIP`, `AddIP`, `SetCheckIPMode`, `SetCheckIPType`, `SetCheckModeCheckIPType`, `dump`

### KClassChangeTable (`KClassChangeTable`)

components: Common · script call sites: 0

`SetClassChange_DelQuest`, `SetClassChange_InventoryItem`, `SetClassChange_Memo`, `SetClassChange_Quest`, `SetClassChange_Skill`, `SetClassGroupID`, `dump`

### KCnHackingCheckManager (`KCnHackingCheckManager`)

components: CenterServer · script call sites: 0

`AddPhoneNum`, `SetDungeonClearTimeCheckEnable`, `SetDungeonClearTimeHackUserCheckData`, `SetDungeonResultCheckEnable`, `SetDungeonResultHackUserCheckData`, `SetHenirClearTimeCheckEnable`, `SetHenirClearTimeHackUserCheckData`

### KCnNetLayer (`KCnNetLayer`)

components: CenterServer · bases: KNetLayer · script call sites: 0

`dump`

### KCnPartyManager (`KCnPartyManager`)

components: CenterServer · script call sites: 0

`dump`

### KCnRoomManager (`KCnRoomManager`)

components: CenterServer · script call sites: 0

`KillZombieUser`, `OpenSquare`, `SetBattleFieldZUTickTime`, `SetBattleFieldZombieAlertTickTime`, `SetNumBattleField`, `SetNumDungeonRoom`, `SetNumPersonalShop`, `SetNumPvPRoom`, `SetNumSquare`, `SetNumTrade`, `SetNumTrainingCenterRoom`, `SetNumWeddingHall`, `SetZUTickTime`, `dump`, `dumpBattleField`, `dumpMonster`

### KCnServer (`KCnServer`)

components: CenterServer · bases: KBaseServer · script call sites: 0

`SetActiveLagCheck`, `dump`

### KCnSimLayer (`KCnSimLayer`)

components: CenterServer · bases: KSimLayer · script call sites: 0

`dump`

### KCompanyIPTable (`KCompanyIPTable`)

components: GameServer · script call sites: 0

`AddCompanyIP`, `dump`

### KCorruptionMonitor (`KCorruptionMonitor`)

components: GameServer · script call sites: 0

`SetMornitoringOn`, `dump`

### KDBLayer (`KDBLayer`)

components: Common · script call sites: 0

`AddDB`, `SetManagerDB`, `SetSMSEnable`, `dump`

### KDailyGiftBoxManager (`KDailyGiftBoxManager`)

components: Common · script call sites: 0

`AddPackageInfo`

### KDropTable (`KDropTable`)

components: CenterServer · script call sites: 0

`AddAttribNpcSpecialDrop`, `AddBattleFieldNpcDropInfo`, `AddBattleFieldStaticDropInfo`, `AddExtraStageMonsterDropInfo`, `AddHenirMonsterDropInfo`, `AddHenirSpecialNpcDropInfo`, `AddManyEDDropNpc`, `AddMonsterDropInfo`, `AddNotifyDropItemInfo`, `AddNpcExpTable`, `AddPVPDropInfo`, `AddPaymentDungeon`, `AddStaticDropInfo`, `AddToGroup`, `AddUnPaymentCondition`, `DumpGroup`, `DumpMonsterDrop`, `SetEnchantItemDropEvent`, `SetManyEDDropNpcEvent`, `SetNotifyDropItem`, `SetPVPFailRate`, `SetPVPItemChangeTime`, `dump`

### KDungeonEventManager (`KDungeonEventManager`)

components: CenterServer · script call sites: 0

`dump`

### KRoomMonsterManager (`KDungeonMonsterManager`)

components: CenterServer · script call sites: 0

`GetBossDieCount`, `GetHighEliteNpcDieCount`, `GetLowEliteNpcDieCount`, `GetMiddleBossDieCount`, `GetNormalNpcDieCount`, `PrintLuaLog`

### KExpTable (`KExpTable`)

components: Common · script call sites: 80

`AddExpTable_LUA`(80)

### KFieldManager (`KFieldManager`)

components: GameServer · script call sites: 0

`AddFieldInfo`, `IsDump`, `dump`

### KFunizenAuthManager (`KFunizenAuthManager`)

components: Common · script call sites: 0

`SetNumThread`

### KGASHAuthManager (`KGASHAuthManager`)

components: Common · script call sites: 0

`InitGASHAuthAddress`, `InitGASHAuthValue`, `SetNumThread`, `dump`

### KGASHBillingTCPManager (`KGASHBillingTCPManager`)

components: Common · script call sites: 0

`InitGASHBillingTCPAddress`, `InitGASHBillingTCPValue`, `SetNumThread`, `dump`

### KGCMassFileManager (`KGCMassFileManager`)

components: KTDXLIB · script call sites: 37

`AddMappingList`(32), `AddMappingTime`(5)

### KGSBingoEventInfo (`KGSBingoEventInfo`)

components: Common · script call sites: 0

`AddBanSpotInfo`, `AddPackageItemPrice`, `AddPackageItemPriceForGift`, `AddPresentInfo`, `CheckBillingIP`

### KGSContentManager (`KGSContentManager`)

components: GameServer · script call sites: 0

`SetEnableCashShop`, `dump`

### KGSNetLayer (`KGSNetLayer`)

components: GameServer · bases: KNetLayer · script call sites: 0

`dump`

### KGSScriptRefreshManager (`KGSScriptRefreshManager`)

components: GameServer · script call sites: 0

`AbuserLogManager`, `AttribEnchantItem`, `AttribNpcTable`, `AutoPartyScriptManager`, `BadAttitudeTable`, `BattleFieldManager`, `BingoEventManager`, `BuffManager`, `ClassChangeTable`, `CnHackingCheckManager`, `CompanyIPTable`, `ContentManager`, `DailyGiftBoxManager`, `DefenceDungeonManager`, `DropTable`, `DungeonManager`, `EDInventory`, `EnchantItemManager`, `ExpTable`, `FieldBossData`, `GameEventScriptManager`, `GameSysVal`, `GuildManager`, `HenirResultTable`, `IncreaseTheProtectedCrystalCount`, `ItemManager`, `LogManager`, `ManufactureItemManager`, `MapData`, `MornitoringManager`, `PartyManager`, `PetManager`, `PvpMatchManager`, `PvpMatchResultTable`, `QuestManager`, `RandomItemManager`, `RecommendUserTable`, `ResetTheProtectedCrystalCount`, `ResolveItemManager`, `ResultProcess`, `RewardTable`, `RidingPetManager`, `SkillTree`, `SmsManager`, `SocketItem`, `StringFilter`, `SynthesisTable`, `TitleManager`, `WorldMissionManager`

### KGSSimLayer (`KGSSimLayer`)

components: GameServer · bases: KSimLayer · script call sites: 0

`AddCommonFlag_AllGS`, `AddIP`, `DeleteCommonFlag_AllGS`, `ReloadXTRAP_MAP`, `SendNotMSG_ALL`, `SendNotMSG_GRP`, `SetServerGroupNum`, `TickDump`, `dump`

### KGameEventScriptManager (`KGameEventScriptManager`)

components: Common · script call sites: 0

`AddAdvertisement`, `AddCoboEventData`, `AddConnectEventUserGroup`, `AddEventMonsterInfo`, `AddNotifyMSGServerInfo`, `AddReward`, `AddValenTineEventData`, `dump`

### KGameForgeAuthManager (`KGameForgeAuthManager`)

components: Common · script call sites: 0

`AddWebMethod`, `AddWebServiceAddress`, `Init`, `dump`

### KGameForgeBillingManager (`KGameForgeBillingManager`)

components: Common · script call sites: 0

`AddWebMethod`, `AddWebServiceAddress`, `Init`, `dump`

### KGameServer (`KGameServer`)

components: GameServer · bases: KBaseServer · script call sites: 0

`SMSTest`, `SetHackShieldHSBFilePath`, `dump`, `ver`

### KGameSysVal (`KGameSysVal`)

components: Common · script call sites: 0

`AddKNXGameBang`, `AddKNXGameBangPetEXP`, `AddLimitsMaxLevel`, `AddPCBang`, `AddPcBangPremiumItem`, `AddPremiumEXP`, `AddSMSRecipient`, `AddVIPEXP`, `AfterWorkStorageMessageDeleteTerm_Second`, `CheckLocalRankingSystem`, `DeleteItemPrice`, `InsertItemPrice`, `ResetExchangeLimitInfo`, `ResetLocalRankingSystem`, `ResetTimeEnchantEventInfo`, `SetAccountStatisticsStartDate`, `SetAdvertisementURL`, `SetAttractionItemTimeEvent`, `SetBattleFieldCheckChangeHostTime`, `SetBingoEventPayoutRepeate`, `SetBingoEventPayoutRepeateUse`, `SetBingoEventPayoutRepeateUse2`, `SetBlockPersonalShop`, `SetBlockPersonalTrade`, `SetBlockSendLetter`, `SetCharStatisticsStartDate`, `SetCheckChangeHostTime`, `SetCheckDropCCU`, `SetCheckServerSN_ERR_01_1_IN_GS`, `SetCheckServerSN_ERR_01_2_IN_GS`, `SetCheckServerSN_ERR_02_IN_GS`, `SetCheckServerSN_IN_GS`, `SetComeBackReward`, `SetDeserializeFailCheck`, `SetDeserializeFailCheckCount`, `SetDisagreeHackUserFunc`, `SetDropCCUPercent`, `SetDungeonStageLoadLog`, `SetEnableOpenRandomCubeDelaySystem`, `SetEnchantEventEndTime`, `SetEnchantEventStartTime`, `SetEventCubeOpenEndTime`, `SetEventCubeOpenStartTime`, `SetGuestUserLimitLevel`, `SetHackUserPacketMornitor`, `SetHackingUserKick`, `SetHostCheckTerm`, `SetIsHackUserBlockTrade`, `SetIsHackUserKick`, `SetIsHackUserRegMonitors`, `SetIsHackUserRegRejected`, `SetIsNewUnitTradeBlock`, `SetIsRecordChat`, `SetLanBugOut1`, `SetLanBugOut2`, `SetLanBugOutCheckOption`, `SetLanBugOutDisconnectCheckStartOnGameLoadingReq`, `SetLanBugOutDisconnectCheckTerm`, `SetLanBugOutDisconnectTerm`, `SetLanBugOutJustLog`, `SetLanBugOutVerifyOption`, `SetLetterAndTradeMonitoringIsOn`, `SetLetterMonitoringCheckTime`, `SetLimitsCountOfLetter`, `SetLimitsCountOfTrade`, `SetLocalRankingElpUpdateGap`, `SetLocalRankingNumOfRanker`, `SetMachineIDBlock`, `SetMachineIDDuplicateCheck`, `SetMaxPingScore`, `SetMenBuffEvent`, `SetMonitoringLetterAndTradeBlockTime`, `SetMonitoringMaxED`, `SetMonitoringMinED`, `SetNewUnitTradeBlockDay`, `SetNewUnitTradeBlockUnitClass`, `SetOpenRandomCubeDelayCount`, `SetOpenRandomCubeDelayTime`, `SetProcessCommunication`, `SetPvpEventTime`, `SetRandomCubeEventEndTime`, `SetRandomCubeEventStartTime`, `SetSubStageNpcDieCheck`, `SetTimeRandomItem`, `SetTradeMonitoringCheckTime`, `dump`

### KGarenaBillingServer (`KGarenaBillingServer`)

components: Common · script call sites: 0

`WorkerThreadCount`, `dump`

### KGiantAuthManager (`KGiantAuthManager`)

components: Common · bases: KGiantBaseManager · script call sites: 0

### KGiantBaseManager (`KGiantBaseManager`)

components: Common · script call sites: 0

`SetAddress`, `SetConnectionCheckInterval`, `SetHeartBitInterval`, `SetNumThread`, `dump`

### KGiantBillingManager (`KGiantBillingManager`)

components: Common · bases: KGiantBaseManager · script call sites: 0

### KGiantCouponManager (`KGiantCouponManager`)

components: Common · bases: KGiantBaseManager · script call sites: 0

### KGiantInfoManager (`KGiantInfoManager`)

components: Common · bases: KGiantBaseManager · script call sites: 0

### KGiantRoleRegManager (`KGiantRoleRegManager`)

components: Common · bases: KGiantBaseManager · script call sites: 0

### KGlobalMissionManager (`KGlobalMissionManager`)

components: GlobalServer · script call sites: 0

`GlobalMissionDump`, `Reset`, `SetGlobalMissionOn`, `SetMissionSuccess`, `dump`

### KGlobalNetLayer (`KGlobalNetLayer`)

components: GlobalServer · bases: KNetLayer · script call sites: 0

`dump`

### KGlobalServer (`KGlobalServer`)

components: GlobalServer · bases: KBaseServer · script call sites: 0

`AddMSGBeforShutDown`, `SMSTest`, `dump`

### KGlobalSimLayer (`KGlobalSimLayer`)

components: GlobalServer · bases: KSimLayer · script call sites: 0

`dump`

### KGuildBoardManager (`KGuildBoardManager`)

components: LoginServer · script call sites: 0

`dump`

### KGuildManager (`KGuildManager`)

components: LoginServer · script call sites: 0

`dump`

### KHenirResultTable (`KHenirResultTable`)

components: CenterServer · script call sites: 0

`AddClearNotifyStage`, `AddClearTempInventoryStage`, `AddHenirChallangeRewardInfo`, `AddHenirResultItemGroup`, `AddHenirResultItemInfo`, `AddResurrectionStage`, `SetEnbleNotify`, `dump`

### KK3RComboAuthManager (`KK3RComboAuthManager`)

components: Common · script call sites: 0

`AddWebMethod`, `AddWebServiceAddress`, `Init`, `dump`

### KLevelUpAuthManager (`KLevelUpAuthManager`)

components: Common · script call sites: 0

`AddWebMethod`, `AddWebServiceAddress`, `Init`, `dump`

### KLogManager (`KLogManager`)

components: Common · script call sites: 0

`SetCheckTimeGap`, `SetErrorLogStat`, `SetErrorLogStatTimeGap`, `SetLogFileMaxSize`, `SetNewLogByFileSize`, `SetNewLogDaily`, `dump`

### KLoginNetCafeManager (`KLoginNetCafeManager`)

components: Common · script call sites: 0

`SetNumThread`

### KLoginNetLayer (`KLoginNetLayer`)

components: LoginServer · bases: KNetLayer · script call sites: 0

`dump`

### KLoginRoomManager (`KLoginRoomManager`)

components: LoginServer · script call sites: 0

`SetZUTickTime`, `dump`

### KLoginServer (`KLoginServer`)

components: LoginServer · bases: KBaseServer · script call sites: 0

`SMSTest`, `SetPassportLevel`, `dump`

### KLoginSimLayer (`KLoginSimLayer`)

components: LoginServer · bases: KSimLayer · script call sites: 0

`SetEnableAuthWait`, `SetEnableCNDirectCharge`, `SetPublisherCheckGameServerLogin`, `dump`

### KMatchMakingManager (`KMatchMakingManager`)

components: GlobalServer · script call sites: 0

`Command`, `dump`

### KMornitoringManager (`KMornitoringManager`)

components: Common · script call sites: 0

`AddCheckModuleList`, `AddDumpServerUID`, `AddPhoneNum`, `AddServerDumpMailAddr`, `AddServerNetworkMailAddr`, `CheckModuleList_X2Module`, `SetSendMail`, `SetSendSMS`, `dump`

### KNaunBillingManager (`KNaunBillingManager`)

components: Common · script call sites: 0

`SetNumThread`

### KNetLayer (`KNetLayer`)

components: Common · script call sites: 0

`ResetMaxData`, `SetCheckSequenceNum`, `SetPacketAuthFailLimit`, `SetPort`, `SetUdpEcho`

### KNexonAuthManager (`KNexonAuthManager`)

components: LoginServer · script call sites: 0

`Disconnect`, `InitNexonAuthInfo`, `SetNumThread`, `dump`

### KNexonBillingAuthManager (`KNexonBillingAuthManager`)

components: LoginServer · script call sites: 0

`InitNexonBillingAuthInfo`, `SetNumThread`, `dump`

### KNexonBillingManager (`KNexonBillingManager`)

components: GameServer · script call sites: 0

`AddWebServiceAddress`, `Init`, `dump`

### KNexonBillingTCPManager (`KNexonBillingTCPManager`)

components: GameServer · script call sites: 0

`InitNexonBillingTCPInfo`, `SetNumThread`, `dump`

### KNexonAuthManager (`KNexonSOAPManager`)

components: GameServer · script call sites: 0

`AddWebMethod`, `AddWebServiceAddress`, `Init`, `dump`

### KPVPResultTable (`KPVPResultTable`)

components: CenterServer · script call sites: 56

`SetDeathMatchDeath_LUA`(8), `SetDeathMatchKill_LUA`(8), `SetGameOutPenalty_LUA`(8), `SetTeamMatchLose_LUA`(12), `SetTeamMatchWin_LUA`(12), `SetTimeBonus_LUA`(8), `dump`

### KPayletterManager (`KPayletterBillingManager`)

components: Common · script call sites: 0

`InitPayletterBillingInfo`, `SetNumThread`

### KProfiler (`KProfiler`)

components: Common · script call sites: 0

`dump`

### KPurpleAuthManager (`KPurpleAuthManager`)

components: Common · script call sites: 0

`SetNumThread`

### KPurpleBillingManager (`KPurpleBillingManager`)

components: Common · script call sites: 0

`SetNumThread`

### KPvpMatchManager (`KPvpMatchManager`)

components: Common · script call sites: 0

`AddPvpMapForMatch`, `AddPvpMapForNpcMatch`, `AddPvpMatchInfo`, `AddPvpNpcInfo`, `AddPvpNpcName`, `SetCheckWaitUserCount`, `SetGapMinMaxRating`, `SetHeroPvpNpcFactor`, `SetMatchMakingBeginCount`, `SetMatchWeightValue`, `SetMaxArenaPoint`, `SetMaxRankingPoint`, `dump`

### KPvpMatchResultTable (`KPvpMatchResultTable`)

components: CenterServer · script call sites: 0

`AddPvpExpRewardInfo`, `dump`

### KPvpMatchScriptManager (`KPvpMatchScriptManager`)

components: GlobalServer · script call sites: 0

`AddPvpMapInfo`, `AddPvpMatchInfo`, `SetCheckWaitUserCount`, `SetGapMinMaxRating`, `dump`

### KRankingManager (`KRankingManager`)

components: LoginServer · script call sites: 0

`AddHenirRankingInfo`, `AddRankingRewardInfo`, `DeleteRecord`, `NewRecord`, `NewRecordForTest`, `SetRankingRewardBeginDate`, `clear`, `dump`

### KRecommendUserTable (`KRecommendUserTable`)

components: GameServer · script call sites: 0

`AddRecommendEventReward`, `AddRecommendUserData`, `AddRecommendUserEventReward`, `AddRecommendedEventReward1`, `AddRecommendedEventReward2`, `dump`

### KResultProcess (`KResultProcess`)

components: CenterServer · script call sites: 0

`AddDungeonModePartyBonus`, `AddDungeonPartyBonus`, `AddDungeonPartyDifficultyBonus`

### KRewardTable (`KRewardTable`)

components: GameServer · script call sites: 984

`AddLevelUpRewardData`, `AddRewardData`(984), `SetOutUserRetainingRewardItemInfo`, `dump`

### KRobotPatternManager (`KRobotPatternManager`)

components: GameClient · script call sites: 0

`AddRobotPattern`

### KRobotTestManager (`KRobotTestManager`)

components: GameServer · script call sites: 0

`RobotPet`, `close`, `open`

### KRoomListManager (`KRoomListManager`)

components: GameServer · script call sites: 0

`AddRoomListTemplet`, `SetPvpOffcialRoomListID`, `SetStartPVPID`, `SetTournamentPVPID`, `dump`

### KRoomUser (`KRoomUser`)

components: CenterServer · script call sites: 0

`GetBaseHP`, `GetComboScore`, `GetCommandTechScore`, `GetDamageNum`, `GetKillNPC`, `GetSkillTechScore`, `GetTechnicalScore`, `GetTotalAttackedDamage`, `GetTotalGivenDamamge`, `GetTotalRecoveryHP`, `GetTotalSumNpcHP`, `GetUnitClass`, `GetUsingKindOfSkill`, `SetResultData`

### KSMSPhoneNumberManager (`KSMSPhoneNumberManager`)

components: Common · script call sites: 0

`AddFuntionalPhoneNumber`, `AddPhoneNumber`, `AddTeamPhoneNumber`, `Link`, `dump`

### KSimLayer (`KSimLayer`)

components: Common · script call sites: 7

`AddCommonFlag`, `AddPath`, `CheckCommonFlag`, `DeleteCommonFlag`, `GetAuthFlag`, `GetBillingFlag`, `GetNationFlag`, `GetVersionFlag`, `SetAuthAccount`, `SetAuthFlag`, `SetBillingFlag`, `SetCheckCouponByPublisher`, `SetHanInitFlag`, `SetNationFlag`(7), `SetPublisherBillingConnectType`, `SetUseKogOTP`, `SetVersionFlag`

### KSpiritTable (`KSpiritTable`)

components: GameServer · script call sites: 81

`AddSpiritTable_LUA`(80), `SetMaxSpirit`(1)

### KStatTable (`KStatTable`)

components: GameServer · script call sites: 0

`ReserveMemory`, `SetUnitStat`, `dump`

### KTRServer (`KTRServer`)

components: GameServer · script call sites: 0

`TRWorkerThreadCount`, `dump`

### KTRUserManager (`KTRUserManager`)

components: GameClient · script call sites: 0

`GetLiveRobot`, `SetIP`, `UserAge`

### KThreadManager (`KThreadManager`)

components: Common · script call sites: 0

`Init`, `ResetMaxProcessingInfo`, `SetThreadNum`

### KStatisticsManager (`KThreadStatisticsManager`)

components: Common · script call sites: 0

`AddStatistics`, `ClearLocalLogData`, `FlushData`, `OnFlushLocalLog`, `SendToFTPStatistics`, `SetBillingPacketLog`, `SetStatisticsFlushTime`, `SetUserLog`, `dump`, `dumpstat`

### KTrainingCenterTable (`KTrainingCenterTable`)

components: GameServer · script call sites: 32

`AddTCTemplet`(28), `SetTrainingListByUnitClass_LUA`(4)

### KUdpRelayChecker (`KUdpRelayChecker`)

components: Common · script call sites: 0

`AddUdpRelayCheckerOnServerClass`, `SetDBUpdateTimeGap`, `SetUdpRelayCheckerOn`, `SetUdpRelayCheckerPort`, `SetUdpRelayCheckerPrintLog`, `SetUdpRelayCheckerTimeGap`, `dump`

### KWaitQueueManager (`KWaitQueueManager`)

components: ChannelServer · script call sites: 0

`SetMode`, `SetSendTimeGap`, `SetTotalCCULimit`, `dump`

### KWorldMissionManager (`KWorldMissionManager`)

components: GlobalServer · script call sites: 0

`BuffCheat`, `Reset`, `SetDefenseOpenTime`, `SetDungeonPlayTime`, `SetExpertBasicCrystalCount`, `SetExpertPlayRate`, `SetExpertSuccessRate`, `SetHardBasicCrystalCount`, `SetHardPlayRate`, `SetHardSuccessRate`, `SetMissionSuccess`, `SetNormalBasicCrystalCount`, `SetNormalPlayRate`, `SetNormalSuccessRate`, `SetRandomEarthQuakeTime`, `SetReduceTerm`, `SetWorldBuffDurationTime`, `SetWorldMissionOn`, `WorldMissionDump`, `dump`

### KncRobotManager (`KncRobotManager`)

components: GameClient · script call sites: 0

`AddFieldRandomInfo`, `AddServer`, `SetEnumFilePath`, `SetLimitOption`, `SetRobotPatternFilePath`, `SetVersion`, `SetVillageMapFilePath`, `dump`, `set`

## Globals (`lua_tinker::decl`)

| lua name | components | C++ expression (first) |
|---|---|---|
| `AF_GLOBAL_SERVICE` | Common | `KSimLayer::AF_GLOBAL_SERVICE ` |
| `AF_INTERNAL` | Common | `KSimLayer::AF_INTERNAL ` |
| `AF_NEXON_KOREA` | Common | `KSimLayer::AF_NEXON_KOREA ` |
| `AbuserLogManager` | Common | `this ` |
| `ActionDecider` | GameClient | `&KncRobot::ms_kActionDecider ` |
| `AsiaSoftAuthManager` | Common | `this ` |
| `AutoPartyManager` | GlobalServer | `this ` |
| `AutoPartyScriptManager` | Common | `this ` |
| `BF_GLOBAL_SERVICE` | Common | `KSimLayer::BF_GLOBAL_SERVICE ` |
| `BF_INTERNAL` | Common | `KSimLayer::BF_INTERNAL ` |
| `BF_NEXON_KOREA` | Common | `KSimLayer::BF_NEXON_KOREA ` |
| `BF_NEXON_KOREA_TEST` | Common | `KSimLayer::BF_NEXON_KOREA_TEST ` |
| `BadAttitudeTable` | CenterServer | `this ` |
| `BattleFieldListManager` | GameServer | `this ` |
| `BlockListManager` | GlobalServer | `this ` |
| `BuffManager` | Common, X2Lib | `this ` |
| `CF_CHECK_IP` | Common | `KSimLayer::CF_CHECK_IP ` |
| `CF_HSHIELD` | Common | `KSimLayer::CF_HSHIELD ` |
| `CF_NPGG` | Common | `KSimLayer::CF_NPGG ` |
| `CF_XTRAP` | Common | `KSimLayer::CF_XTRAP ` |
| `CIM_CHECK_MODE` | ChannelServer | `KChannelSimLayer::CIM_CHECK_MODE ` |
| `CIM_SERVICE_MODE` | ChannelServer | `KChannelSimLayer::CIM_SERVICE_MODE ` |
| `CIT_ALL_IP_ALLOW` | ChannelServer | `KChannelSimLayer::CIT_ALL_IP_ALLOW ` |
| `CIT_CHECK_IP_ALLOW` | ChannelServer | `KChannelSimLayer::CIT_CHECK_IP_ALLOW ` |
| `CIT_CHECK_IP_BLOCK` | ChannelServer | `KChannelSimLayer::CIT_CHECK_IP_BLOCK ` |
| `CJBillingManager` | Common | `this ` |
| `ClassChangeTable` | Common | `this ` |
| `DBLayer` | Common | `this ` |
| `DefenceDungeonManager` | Common | `this ` |
| `DropTable` | CenterServer | `this ` |
| `DungeonEventManager` | CenterServer | `this ` |
| `ESC_CENTER` | Common | `KBaseServer::ESC_CENTER ` |
| `ESC_CHANNEL` | Common | `KBaseServer::ESC_CHANNEL ` |
| `ESC_GAME` | Common | `KBaseServer::ESC_GAME ` |
| `ESC_GLOBAL` | Common | `KBaseServer::ESC_GLOBAL ` |
| `ESC_LOGIN` | Common | `KBaseServer::ESC_LOGIN ` |
| `ESC_SIMULATION` | Common | `KBaseServer::ESC_SIMULATION ` |
| `EnchantItemManager` | Common | `this ` |
| `FS_AUTO_HACK_CHECK_GET_ITEM` | Common | `KSMSPhoneNumberManager::FS_AUTO_HACK_CHECK_GET_ITEM ` |
| `FS_CHECK_AUTH_LEVEL` | Common | `KSMSPhoneNumberManager::FS_CHECK_AUTH_LEVEL ` |
| `FS_CHECK_DROP_CCU` | Common | `KSMSPhoneNumberManager::FS_CHECK_DROP_CCU ` |
| `FS_DB_HACKING_ED_UPDATE_TRAP` | Common | `KSMSPhoneNumberManager::FS_DB_HACKING_ED_UPDATE_TRAP ` |
| `FS_DUNGEON_CLEAR_TIME_HACK_USER_CHECK` | Common | `KSMSPhoneNumberManager::FS_DUNGEON_CLEAR_TIME_HACK_USER_CHECK ` |
| `FS_EVENT_JACK_POT` | Common | `KSMSPhoneNumberManager::FS_EVENT_JACK_POT ` |
| `FS_INCORRECT_USER_UNIT` | Common | `KSMSPhoneNumberManager::FS_INCORRECT_USER_UNIT ` |
| `FS_LOCAL_RANKING_SYSTEM` | Common | `KSMSPhoneNumberManager::FS_LOCAL_RANKING_SYSTEM ` |
| `FS_MINUS_ED` | Common | `KSMSPhoneNumberManager::FS_MINUS_ED ` |
| `FS_MORNITORING_ABUSER_NOTIFY` | Common | `KSMSPhoneNumberManager::FS_MORNITORING_ABUSER_NOTIFY ` |
| `FS_PERSONAL_SHOP_ITEM` | Common | `KSMSPhoneNumberManager::FS_PERSONAL_SHOP_ITEM ` |
| `FS_SEND_A_LETTER_TO_SAME_NICKNAME` | Common | `KSMSPhoneNumberManager::FS_SEND_A_LETTER_TO_SAME_NICKNAME ` |
| `FS_SERVER_STATE` | Common | `KSMSPhoneNumberManager::FS_SERVER_STATE ` |
| `FS_SURVEILLANCE_THE_LETTER_AND_TRADE` | Common | `KSMSPhoneNumberManager::FS_SURVEILLANCE_THE_LETTER_AND_TRADE ` |
| `FS_TEST` | Common | `KSMSPhoneNumberManager::FS_TEST ` |
| `FieldBossData` | Common | `this ` |
| `FieldManager` | GameServer | `this ` |
| `FunizenAuthManager` | Common | `this ` |
| `GASHAuthManager` | Common | `this ` |
| `GASHBillingTCPManager` | Common | `this ` |
| `GFAuthManager` | Common | `this ` |
| `GFBillingManager` | Common | `this ` |
| `GSContentManager` | GameServer | `this ` |
| `GameEvent` | Common | `this ` |
| `GameSysVal` | Common | `this ` |
| `GiantAuthManager` | Common | `this ` |
| `GiantBillingManager` | Common | `this ` |
| `GiantCouponManager` | Common | `this ` |
| `GiantInfoManager` | Common | `this ` |
| `GiantRoleRegManager` | Common | `this ` |
| `GlobalMissionManager` | GlobalServer | `this ` |
| `GuildBoardManager` | LoginServer | `this ` |
| `GuildManager` | LoginServer | `this ` |
| `HIF_ALPHA` | Common | `KSimLayer::HIF_ALPHA ` |
| `HIF_REAL` | Common | `KSimLayer::HIF_REAL ` |
| `HenirResultTable` | CenterServer | `this ` |
| `K3RComboAuthManager` | Common | `this ` |
| `KGCMassFileManager` | X2Lib | `g_pKTDXApp->GetDeviceManager()->GetMassFileManager() ` |
| `KGSBingoEventInfo` | Common | `this ` |
| `KGarenaBillingServer` | Common | `this ` |
| `KPVPResultTable` | CenterServer, X2Lib | `this ` |
| `KPvpMatchResultTable` | CenterServer | `this ` |
| `KTrainingCenterTable` | GameServer, X2Lib | `this ` |
| `LevelUpAuthManager` | Common | `this ` |
| `LocationManager` | GameClient | `this ` |
| `LogManager` | Common | `this ` |
| `LoginNetCafeManager` | Common | `this ` |
| `MapData` | Common, GameClient | `this ` |
| `MatchManager` | GlobalServer | `this ` |
| `MornitoringManager` | Common | `this ` |
| `NF_BR` | Common, X2Lib | `CX2Main::NF_BR ` |
| `NF_CN` | Common, X2Lib | `CX2Main::NF_CN ` |
| `NF_DE` | Common, X2Lib | `CX2Main::NF_DE ` |
| `NF_EN` | Common, X2Lib | `CX2Main::NF_EN ` |
| `NF_ES` | Common, X2Lib | `CX2Main::NF_ES ` |
| `NF_FR` | Common, X2Lib | `CX2Main::NF_FR ` |
| `NF_HK` | Common, X2Lib | `CX2Main::NF_HK ` |
| `NF_ID` | Common, X2Lib | `CX2Main::NF_ID ` |
| `NF_IN` | Common | `KSimLayer::NF_IN ` |
| `NF_IT` | Common, X2Lib | `CX2Main::NF_IT ` |
| `NF_JP` | Common, X2Lib | `CX2Main::NF_JP ` |
| `NF_KR` | Common, X2Lib | `CX2Main::NF_KR ` |
| `NF_NONE` | Common, X2Lib | `CX2Main::NF_NONE ` |
| `NF_PH` | Common, X2Lib | `CX2Main::NF_PH ` |
| `NF_PL` | Common, X2Lib | `CX2Main::NF_PL ` |
| `NF_TH` | Common, X2Lib | `CX2Main::NF_TH ` |
| `NF_TR` | Common, X2Lib | `CX2Main::NF_TR ` |
| `NF_TW` | Common, X2Lib | `CX2Main::NF_TW ` |
| `NF_US` | Common, X2Lib | `CX2Main::NF_US ` |
| `NF_VN` | Common, X2Lib | `CX2Main::NF_VN ` |
| `NXAuthManager` | LoginServer | `this ` |
| `NXBillingAuthManager` | LoginServer | `this ` |
| `NXBillingManager` | GameServer | `this ` |
| `NXBillingTCPManager` | GameServer | `this ` |
| `NaunBillingManager` | Common | `this ` |
| `NetLayer` | CenterServer, ChannelServer, GameServer, GlobalServer, LoginServer | `this ` |
| `NexonSOAP` | GameServer | `this ` |
| `PBCT_DB` | Common | `KSimLayer::PBCT_DB ` |
| `PBCT_NONE` | Common | `KSimLayer::PBCT_NONE ` |
| `PBCT_NORMAL` | Common | `KSimLayer::PBCT_NORMAL ` |
| `PBCT_UNUSUAL` | Common | `KSimLayer::PBCT_UNUSUAL ` |
| `PNLT_ELSWORD_DEV_TEAM` | Common | `KSMSPhoneNumberManager::PNLT_ELSWORD_DEV_TEAM ` |
| `PNLT_ELSWORD_DEV_TEAM_SERVER` | Common | `KSMSPhoneNumberManager::PNLT_ELSWORD_DEV_TEAM_SERVER ` |
| `PNLT_ELSWORD_MOR_TEAM` | Common | `KSMSPhoneNumberManager::PNLT_ELSWORD_MOR_TEAM ` |
| `PNLT_ELSWORD_QA_TEAM` | Common | `KSMSPhoneNumberManager::PNLT_ELSWORD_QA_TEAM ` |
| `PNLT_NEXON` | Common | `KSMSPhoneNumberManager::PNLT_NEXON ` |
| `PartyManager` | CenterServer | `this ` |
| `PayletterBillingManager` | Common | `this ` |
| `Profiler` | Common | `this ` |
| `PurpleAuthManager` | Common | `this ` |
| `PurpleBillingManager` | Common | `this ` |
| `PvpMatchManager` | Common | `this ` |
| `PvpMatchScriptManager` | GlobalServer | `this ` |
| `RankingManager` | LoginServer | `this ` |
| `ResultProcess` | CenterServer | `this ` |
| `RobotManager` | GameClient | `this ` |
| `RobotTest` | GameServer | `this ` |
| `RoomManager` | CenterServer, LoginServer | `this ` |
| `ScriptRefresh` | ChannelServer, GameServer | `this ` |
| `Server` | CenterServer, ChannelServer, GameServer, GlobalServer, LoginServer | `this ` |
| `SimLayer` | CenterServer, ChannelServer, GameServer, GlobalServer, LoginServer | `this ` |
| `StatTable` | GameServer | `this ` |
| `StatisticsManager` | Common | `this ` |
| `StringFilter` | Common, X2Lib | `this ` |
| `TRServer` | GameServer | `this ` |
| `TitleManager` | Common, X2Lib | `this ` |
| `UdpRelayChecker` | Common | `this ` |
| `VE_INTERNAL` | Common | `KBaseServer::VE_INTERNAL ` |
| `VE_OPEN_TEST` | Common | `KBaseServer::VE_OPEN_TEST ` |
| `VE_OPEN_TEST2` | Common | `KBaseServer::VE_OPEN_TEST2 ` |
| `VE_SERVICE` | Common | `KBaseServer::VE_SERVICE ` |
| `VF_INTERNAL` | Common | `KSimLayer::VF_INTERNAL ` |
| `VF_OPEN_TEST` | Common | `KSimLayer::VF_OPEN_TEST ` |
| `VF_SERVICE` | Common | `KSimLayer::VF_SERVICE ` |
| `WQ_CCU_LIMIT` | ChannelServer | `KWaitQueueManager::WQ_CCU_LIMIT ` |
| `WQ_ENTRY_BAN` | ChannelServer | `KWaitQueueManager::WQ_ENTRY_BAN ` |
| `WQ_NONE` | ChannelServer | `KWaitQueueManager::WQ_NONE ` |
| `WaitQueueManager` | ChannelServer | `this ` |
| `WorldMissionManager` | GlobalServer | `this ` |
| `g_SMSPhoneNumberManager` | Common | `this ` |
| `g_pAttribNpcManager` | CenterServer | `this ` |
| `g_pBattleFieldManager` | Common, GameClient, X2Lib | `this ` |
| `g_pBillingManager` | GameServer | `this ` |
| `g_pBuffTempletManager` | X2Lib | `this ` |
| `g_pCX2CubePackageManager` | X2Lib | `this ` |
| `g_pCX2EnchantItem` | Common, X2Lib | `this ` |
| `g_pCX2NpcExtraAbility` | X2Lib | `this ` |
| `g_pCX2SetItemManager` | Common, X2Lib | `this ` |
| `g_pCX2SlotManager` | X2Lib | `this ` |
| `g_pCX2SocketItem` | Common, X2Lib | `this ` |
| `g_pCamera` | X2Lib | `this ` |
| `g_pCashItemManager` | Common, X2Lib | `this ` |
| `g_pCnHackingCheckManager` | CenterServer | `this ` |
| `g_pCouponBox` | X2Lib | `this ` |
| `g_pCubeOpenImageManager` | X2Lib | `this ` |
| `g_pDGManager` | KTDXLIB | `GetDGManager() ` |
| `g_pData` | X2Lib | `g_pData ` |
| `g_pDevScript` | X2Lib | `this ` |
| `g_pDialogManager` | KTDXLIB | `this ` |
| `g_pDungeonManager` | Common, X2Lib | `this ` |
| `g_pEDInventoryExpand` | Common | `this ` |
| `g_pEffectSet` | X2Lib | `this ` |
| `g_pEmblemManager` | X2Lib | `this ` |
| `g_pEventScene` | X2Lib | `this ` |
| `g_pFontManager` | KTDXLIB | `m_pDGManager->GetFontManager() ` |
| `g_pGameEdit` | X2Lib | `this ` |
| `g_pGuildManager` | Common, X2Lib | `this ` |
| `g_pItemManager` | Common, X2Lib | `this ` |
| `g_pKCompanyIPTable` | GameServer | `this ` |
| `g_pKCorruptionMonitor` | GameServer | `this ` |
| `g_pKDailyGiftBoxManager` | Common | `this ` |
| `g_pKRecommendUserTable` | GameServer | `this ` |
| `g_pKRewardTable` | GameServer, X2Lib | `this ` |
| `g_pKTDXApp` | X2Lib | `g_pKTDXApp ` |
| `g_pLVUpEventMgr` | X2Lib | `this ` |
| `g_pLineMap` | Common, GameClient, KTDXLIB | `this ` |
| `g_pMain` | X2Lib | `g_pMain ` |
| `g_pMajorParticle` | X2Lib | `g_pX2Game->GetMajorParticle() ` |
| `g_pManufactureItemManager` | Common, X2Lib | `this ` |
| `g_pMapSelectWindow` | X2Lib | `this ` |
| `g_pMinorParticle` | X2Lib | `g_pX2Game->GetMinorParticle() ` |
| `g_pPartyManager` | Common | `this ` |
| `g_pPetManager` | Common, X2Lib | `this ` |
| `g_pPostBoxInventory` | X2Lib | `this ` |
| `g_pQuestManager` | Common, X2Lib | `this ` |
| `g_pRandomItemManager` | Common | `this ` |
| `g_pResolveItemManager` | Common | `this ` |
| `g_pRidingPetManager` | Common, X2Lib | `this ` |
| `g_pRoomListManager` | GameServer | `this ` |
| `g_pSkillNoteManager` | X2Lib | `this ` |
| `g_pSkillTree` | Common, X2Lib | `this ` |
| `g_pSquareGame` | X2Lib | `g_pSquareGame` |
| `g_pStage` | X2Lib | `this ` |
| `g_pState` | X2Lib | `m_pState ` |
| `g_pSynthesisManager` | Common | `this ` |
| `g_pTFieldNpcShop` | X2Lib | `this ` |
| `g_pTitleSystem` | X2Lib | `this ` |
| `g_pUIDialog` | KTDXLIB, X2Lib | `m_pDLGOtherUnit->Get() ` |
| `g_pUIInventory` | X2Lib | `this ` |
| `g_pUIMajorParticle` | X2Lib | `g_pData->GetUIMajorParticle() ` |
| `g_pUIMinorParticle` | X2Lib | `g_pData->GetUIMinorParticle() ` |
| `g_pUIPersonalShopBoard` | X2Lib | `this ` |
| `g_pUnitManager` | Common, X2Lib | `this ` |
| `g_pWeddingManager` | X2Lib | `this ` |
| `g_pWorld` | Common, X2Lib | `this ` |
| `g_pWorldManager` | Common, X2Lib | `this ` |
| `g_pX2Game` | X2Lib | `g_pX2Game` |
| `g_pX2PVPEmblem` | X2Lib | `this ` |
| `g_pX2Room` | X2Lib | `g_pX2Room ` |
| `g_pXET` | KTDXLIB | `&proxy ` |
| `g_pkExpTable` | Common, X2Lib | `this ` |
| `g_pkSpiritTable` | GameServer | `this ` |
| `m_pTEX` | KTDXLIB | `&proxy ` |
| `robot` | GameClient | `this ` |

## Free functions (`lua_tinker::def` / luabind)

| lua name | target | component |
|---|---|---|
| `GetDirVecToDegree` | `GetDirVecToDegree` | KTDXLIB |
| `GetDistance_LUA` | `GetDistance_LUA` | KTDXLIB |
| `GetLocalIP` | `NetCommon::GetLocalIP` | Common |
| `IncludeLua` | `IncludeLua_` | KTDXLIB |
| `RandomFloat_LUA` | `RandomFloat` | KTDXLIB |
| `RandomInt_LUA` | `RandomInt` | KTDXLIB |
| `ResetMaxTimeQuery` | `KODBC::ResetMaxTime` | Common |
| `SetConnectCapacity` | `KncRobot::SetConnectCapacity` | GameClient |
| `changelog` | `dbg::logfile::CloseFile` | Common |
| `log` | `dbg::logfile::SetLogLevel` | Common |

## Script method calls with no class_def found

`AddAttractionRandomItemInfo`, `AddBuyingItemRequiresSpecificItemInCashShop_LUA`, `AddNpcEnumData_LUA`, `AddWorldEnumData_LUA`, `ClearAllParticle`, `EvnetTimer`, `GetDestPos`, `GetNPCAI`, `GetNearestNPCUnitUID`, `GetNearestUserUID`, `GetNearestUserUnitUID`, `Handler_EGS_ADMIN_REMOVE_HERO_PVP_USER_REQ`, `TransformIntoMonster`, `TransformIntoUser`

