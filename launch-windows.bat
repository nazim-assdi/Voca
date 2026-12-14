@echo off
title Voca Offline Transcriber
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or later is required to launch Voca.
  echo Install Node.js once, then run this file again.
  pause
  exit /b 1
)
start "Voca local server" cmd /k node scripts\serve.mjs
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:4173"
