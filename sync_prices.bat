@echo off
chcp 65001 >nul
setlocal

echo ============================================================
echo   PC Price Tracker VN - Sync Local Shop Prices
echo   Open Shops + Nguyen Cong PC & HACOM Local Sync
echo ============================================================
echo.

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python is not installed or not in PATH.
    pause
    exit /b 1
)

python -c "import requests, bs4, feedparser, lxml" >nul 2>&1
if errorlevel 1 (
    echo [INFO] Installing Python dependencies from scripts\requirements.txt...
    python -m pip install -r scripts\requirements.txt
    if errorlevel 1 (
        echo [ERROR] Failed to install dependencies.
        pause
        exit /b 1
    )
)

set "CF_ONLY=0"
set "SYNC_ARGS="
:parse_args
if "%~1"=="" goto after_args
if /i "%~1"=="--cf-only" set "CF_ONLY=1"
if /i not "%~1"=="--cf-only" set "SYNC_ARGS=%SYNC_ARGS% %1"
shift
goto parse_args

:after_args
if "%CF_ONLY%"=="0" (
    echo [1/2] Updating open Vietnamese PC retailers...
    python scripts\update_pc_data.py
    if errorlevel 1 (
        echo [ERROR] update_pc_data.py failed.
        pause
        exit /b 1
    )
) else (
    echo [1/2] Skipping open shops (--cf-only).
)

echo.
echo [2/2] Running local sync for Nguyen Cong PC and HACOM...
python scripts\sync_cf_shops.py --push%SYNC_ARGS%

echo.
echo Done!
pause
