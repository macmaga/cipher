; The data folder holds the vault: ask once more before the uninstaller deletes it ("No" by default).
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro StopBrowserRelay
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
  ${AndIfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(confirmDeleteVault)" IDYES +2
    StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
!macroend

; Browsers must not look for a relay that is gone. Kept by an update.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\com.macmaga.cipher"
    DeleteRegKey HKCU "Software\Mozilla\NativeMessagingHosts\com.macmaga.cipher"
  ${EndIf}
!macroend

; An open browser keeps its relay running, and Windows cannot replace a running program. The browser
; starts it again when needed.
!macro StopBrowserRelay
  nsis_tauri_utils::KillProcessCurrentUser "cipher-bridge.exe"
  Pop $R0
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro StopBrowserRelay
!macroend
