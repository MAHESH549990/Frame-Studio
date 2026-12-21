@echo off
setlocal
cd /d "%~dp0"
set "NODE_ENV=production"
set "PORT=3000"
echo Frame Studio - local workstation
echo Open http://localhost:3000/rwhs.html after Studio starts.
echo Keep this window open. To stop the server press Ctrl+C.
node server.js
if errorlevel 1 (
 echo Could not start. If port 3000 is already in use, stop the old Studio terminal with Ctrl+C first.
 pause
)
