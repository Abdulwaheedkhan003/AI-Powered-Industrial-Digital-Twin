@echo off
rem Starts NEXUS and opens http://localhost:8000. Close this window to stop it.
rem The first start installs the Python libraries and builds the web app if they are missing.
cd /d "%~dp0backend"
python -c "import fastapi, uvicorn, serial, pandas, sklearn, anthropic, google.genai, cv2, pycolmap" 2>nul || python -m pip install -r requirements.txt || goto failed
if not exist "..\frontend\dist\index.html" (
  pushd "..\frontend"
  call npm install && call npm run build
  popd
)
if not exist "..\frontend\dist\index.html" echo The web app could not be built. Install Node.js 20 or newer and start again. & goto failed
rem open the browser once the server answers
start "" /min cmd /c "for /l %%i in (1,1,60) do (curl -s -o nul http://localhost:8000/api/health && (start http://localhost:8000 & exit) || timeout /t 1 /nobreak >nul)"
python -m uvicorn main:app --port 8000
:failed
pause
