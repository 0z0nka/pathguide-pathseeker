; Custom NSIS rules for Pathguide's Lodge ("Ложа Путеводителя").
; Encoding: UTF-8 with BOM (required by NSIS for Cyrillic text).

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!ifdef BUILD_UNINSTALLER
  Var LodgeDataDialog
  Var LodgeDeleteDocsCheckbox
  Var LodgeDeleteDocs
  Var LodgeDataDir
  Var LodgeUserDataDir

  !macro customHeader
    Function un.LodgeResolvePaths
      ReadEnvStr $LodgeUserDataDir "LODGE_USER_DATA_DIR"
      ${if} $LodgeUserDataDir == ""
        StrCpy $LodgeUserDataDir "$APPDATA\PathguidesLodge"
      ${endIf}

      ReadEnvStr $LodgeDataDir "LODGE_CAMPAIGNS_DIR"
      ${if} $LodgeDataDir == ""
        StrCpy $LodgeDataDir "$DOCUMENTS\Lozha_Putevoditelya"
      ${endIf}
    FunctionEnd

    Function un.LodgeDataPage
      ${if} ${isUpdated}
        Abort
      ${endIf}

      Call un.LodgeResolvePaths
      StrCpy $LodgeDeleteDocs "${BST_UNCHECKED}"

      !insertmacro MUI_HEADER_TEXT "Удаление данных «Ложи Путеводителя»" "Выберите, что сделать с вашими кампаниями и персонажами."

      nsDialogs::Create 1018
      Pop $LodgeDataDialog
      ${If} $LodgeDataDialog == error
        Abort
      ${EndIf}

      ${NSD_CreateLabel} 0u 0u 300u 26u "Сама программа, встроенная база правил, служебные файлы (кэш, настройки обновлений, отчёты) и ярлыки будут удалены."
      Pop $0

      ${NSD_CreateCheckbox} 0u 34u 300u 24u "Также удалить все кампании, персонажей и настройки из папки «Документы»"
      Pop $LodgeDeleteDocsCheckbox
      ${NSD_SetState} $LodgeDeleteDocsCheckbox ${BST_UNCHECKED}

      ${NSD_CreateLabel} 0u 66u 300u 68u "Внимание: папка «$LodgeDataDir» содержит ваши кампании, персонажей, резервные копии и привязанные телефоны.$\r$\n$\r$\nПо умолчанию галочка снята, чтобы сохранить ваши партии. Если поставить галочку, эти данные будут удалены навсегда — восстановить их будет нельзя."
      Pop $0

      nsDialogs::Show
    FunctionEnd

    Function un.LodgeDataPageLeave
      ${NSD_GetState} $LodgeDeleteDocsCheckbox $LodgeDeleteDocs
      ${if} $LodgeDeleteDocs == ${BST_CHECKED}
        MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Вы точно хотите навсегда удалить все кампании, персонажей и настройки из папки:$\r$\n$LodgeDataDir$\r$\n$\r$\nВосстановить их будет невозможно." IDYES +2
        Abort
      ${endIf}
    FunctionEnd
  !macroend

  !macro customUnWelcomePage
    !insertmacro MUI_UNPAGE_WELCOME
    UninstPage custom un.LodgeDataPage un.LodgeDataPageLeave
  !macroend

  !macro customUnInstall
    ${ifNot} ${isUpdated}
      Call un.LodgeResolvePaths
      SetOutPath $TEMP
      ${if} $LodgeUserDataDir != ""
        RMDir /r "$LodgeUserDataDir"
      ${endIf}
      ${if} $LodgeDeleteDocs == ${BST_CHECKED}
      ${andIf} $LodgeDataDir != ""
        RMDir /r "$LodgeDataDir"
      ${endIf}
    ${endIf}
  !macroend
!endif
