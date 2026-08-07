Option Explicit

Dim shell, fileSystem, toolsDirectory, scriptPath, command
Set shell = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")

toolsDirectory = fileSystem.GetParentFolderName(WScript.ScriptFullName)
scriptPath = fileSystem.BuildPath(toolsDirectory, "start-sios-stack.ps1")
command = "powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & scriptPath & """ -SkipEngineRecovery"

' Window style 0 keeps the watchdog fully hidden. The PowerShell script starts
' long-running services independently. Waiting here keeps Task Scheduler's
' IgnoreNew policy effective while a recovery check is still running.
shell.Run command, 0, True
