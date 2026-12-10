Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")
strDir = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = strDir

' Inicia o servidor Node oculto em segundo plano e abre o painel no navegador
WshShell.Run "cmd /c node src\server.mjs --open", 0, False
