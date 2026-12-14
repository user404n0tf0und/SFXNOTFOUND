; Remove the old "GlassBoard" 1.0.0 install (the app was renamed to SFXNOTFOUND).
; Sounds are NOT deleted: the app moves them over on first launch.
!macro customInstall
  nsExec::Exec 'taskkill /F /IM "GlassBoard.exe"'
  IfFileExists "$LOCALAPPDATA\Programs\GlassBoard\GlassBoard.exe" 0 +2
    RMDir /r "$LOCALAPPDATA\Programs\GlassBoard"
  Delete "$DESKTOP\GlassBoard.lnk"
  Delete "$SMPROGRAMS\GlassBoard.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\GlassBoard"
  DeleteRegKey HKCU "Software\GlassBoard"
!macroend
