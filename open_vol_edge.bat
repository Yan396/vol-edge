@echo off
setlocal
cd /d "%~dp0"

REM Optional: free ports if last run did not exit cleanly
for /f "tokens=5" %%P in ('netstat -ano ^| findstr :8000 ^| findstr LISTENING') do (
  taskkill /F /PID %%P >nul 2>&1
)
for /f "tokens=5" %%P in ('netstat -ano ^| findstr :5173 ^| findstr LISTENING') do (
  taskkill /F /PID %%P >nul 2>&1
)

ping 127.0.0.1 -n 2 >nul

start "VolEdge-API" /min py -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
ping 127.0.0.1 -n 3 >nul

cd /d "%~dp0frontend"
start "VolEdge-UI" /min npm run dev
ping 127.0.0.1 -n 6 >nul

start "" "http://localhost:5173/"
