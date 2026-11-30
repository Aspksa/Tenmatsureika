@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Tenmatsureika
pushd "%~dp0" || (
    echo [ERROR] Cannot open the project directory.
    pause
    exit /b 1
)
py -3.13 -c "import sqlite3" >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=py -3.13"
) else (
    python -c "import sqlite3, sys; sys.exit(0 if sys.version_info.major == 3 else 1)" >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] Python 3 with SQLite is required. Install Python 3.13.
        goto :failed
    )
    set "PYTHON_CMD=python"
)
%PYTHON_CMD% -c "import sqlite3; from pathlib import Path; p=Path.cwd() / 'data' / 'Tenmatsureika.sqlite3'; p.parent.mkdir(parents=True, exist_ok=True); db=sqlite3.connect(p, timeout=10); db.execute('CREATE TABLE IF NOT EXISTS project_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)'); db.execute('INSERT OR IGNORE INTO project_metadata (key, value) VALUES (?, ?)', ('project_name', 'Tenmatsureika')); db.commit(); db.close(); print('[OK] SQLite database:', p)"
if errorlevel 1 goto :failed
echo [OK] Tenmatsureika initialized.
popd
pause
exit /b 0
:failed
echo [ERROR] Initialization failed.
popd
pause
exit /b 1
