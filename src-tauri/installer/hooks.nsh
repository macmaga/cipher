; The data folder holds the vault: ask once more before the uninstaller deletes it ("No" by default).
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
  ${AndIfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(confirmDeleteVault)" IDYES +2
    StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
!macroend
