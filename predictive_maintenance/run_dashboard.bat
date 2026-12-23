@echo off
rem Starts the dashboard in your browser. Close this window to stop it.
rem The first start installs the Python libraries if they are missing.
cd /d "%~dp0"
python -c "import streamlit, pandas, sklearn, serial" 2>nul || python -m pip install -r requirements.txt || goto failed
rem Without the option, Streamlit waits for an email address on the first start.
python -m streamlit run app.py --server.showEmailPrompt false
:failed
pause
