@echo off
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python not found. Please install Python 3 first.
    echo         https://www.python.org/downloads/
    echo.
    pause
    exit /b 1
)

python "run.py"
pause