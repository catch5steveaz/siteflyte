@echo off
rem Drag a photo folder onto this file, or open it and pick the folder.
setlocal
title Top Flight Aerial - Process photos
set "KIT=%~dp0"
set "FOLDER=%~1"

set "ODX=C:\ODX"
if not exist "%ODX%\run.py" if exist "%LOCALAPPDATA%\Programs\ODX\run.py" set "ODX=%LOCALAPPDATA%\Programs\ODX"
if not exist "%ODX%\run.py" if exist "%ProgramFiles%\ODX\run.py" set "ODX=%ProgramFiles%\ODX"
if not exist "%ODX%\run.py" (
  echo ODX is not installed in C:\ODX. Install it first:
  echo https://github.com/WebODM/ODX/releases/latest
  echo.
  pause
  exit /b 1
)
if not exist "%KIT%process.py" (
  echo process.py is not beside this file. Right-click the downloaded zip, choose Extract All,
  echo and use the copy in the new folder.
  echo.
  pause
  exit /b 1
)
if not defined FOLDER for /f "usebackq delims=" %%F in (`powershell -NoProfile -STA -Command "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Pick the folder with the photos and topflight-job.json'; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }"`) do set "FOLDER=%%F"
if not defined FOLDER exit /b 1

call "%ODX%\win32env.bat"
python -X utf8 "%KIT%process.py" "%FOLDER%" --odx "%ODX%"
echo.
pause
endlocal
