Option Explicit

Dim fileSystem, shell, scriptDirectory, projectRoot, startupScript, command, exitCode

Set fileSystem = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDirectory = fileSystem.GetParentFolderName(WScript.ScriptFullName)
projectRoot = fileSystem.GetParentFolderName(scriptDirectory)
startupScript = fileSystem.BuildPath(scriptDirectory, "start-sios-stack.ps1")

shell.CurrentDirectory = projectRoot
command = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass " & _
  "-WindowStyle Hidden -File """ & startupScript & """ -SkipEngineRecovery"

exitCode = shell.Run(command, 0, True)
WScript.Quit exitCode
