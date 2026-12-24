@echo off
rem Kills any running family_pdf.exe (it locks release\family_pdf.exe, which
rem otherwise makes the build:exe copy step fail), rebuilds, then relaunches it.
cd /d "%~dp0"
taskkill /F /IM family_pdf.exe >nul 2>nul

call npm run build:exe
if errorlevel 1 (
  echo Build failed, not relaunching.
  exit /b 1
)

xcopy /y /i "%~dp0ai_connector\claude_connector.py" "%~dp0..\release\Data\pdf\" >nul

start "" "%~dp0..\release\family_pdf.exe"
