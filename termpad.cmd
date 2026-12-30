@echo off
setlocal DisableDelayedExpansion
if exist "%~dp0runtime\node.exe" goto packaged
for %%N in (node.exe) do set "termpad_node=%%~$PATH:N"
if not defined termpad_node exit /b 1
"%termpad_node%" "%~dp0src\cli.ts" %*
exit /b %errorlevel%
:packaged
"%~dp0runtime\node.exe" "%~dp0src\cli.ts" %*
exit /b %errorlevel%
