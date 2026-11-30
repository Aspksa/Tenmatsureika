@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul 2>&1
color 06
title TENMATSUREIKA - System Loader
set "TM_FILE=%~f0"
set "TM_PROBE=import sys,sqlite3,venv; sys.exit(0 if sys.version_info >= (3,11) else 1)"
if exist "%~dp0runtime\python\python.exe" (
  "%~dp0runtime\python\python.exe" -c "%TM_PROBE%" >nul 2>&1
  if not errorlevel 1 goto :localruntime
)
if exist "%~dp0python\python.exe" (
  "%~dp0python\python.exe" -c "%TM_PROBE%" >nul 2>&1
  if not errorlevel 1 goto :localpython
)
py -3.13 -c "%TM_PROBE%" >nul 2>&1
if not errorlevel 1 goto :launcher
python -c "%TM_PROBE%" >nul 2>&1
if not errorlevel 1 goto :systempython
echo [ERROR] Python 3.11+ with SQLite and venv is required. Recommended: 3.13.
if not exist "%~dp0logs" mkdir "%~dp0logs" >nul 2>&1
>>"%~dp0logs\bootstrap-errors.log" echo [%date% %time%] Python unavailable
set "TM_RC=1"
goto :finish
:localruntime
set "TM_PY="%~dp0runtime\python\python.exe""
goto :run
:localpython
set "TM_PY="%~dp0python\python.exe""
goto :run
:launcher
set "TM_PY=py -3.13"
goto :run
:systempython
set "TM_PY=python"
:run
%TM_PY% -X utf8 -c "import sys,pathlib; p=pathlib.Path(sys.argv[1]); sys.argv=sys.argv[1:]; exec(compile(p.read_text(encoding='utf-8').split('\n#===PYTHON===\n',1)[1],str(p),'exec'))" "%TM_FILE%" %*
set "TM_RC=%errorlevel%"
:finish
if "%~1"=="" pause
exit /b %TM_RC%
#===PYTHON===
import argparse
import contextlib
import datetime as dt
import hashlib
import logging
import logging.handlers
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import time
import uuid

VERSION = '1.1.0'
SCHEMA = 1
ROOT = Path(sys.argv[0]).resolve().parent
DATA, LOGS, BACKUPS, TEMP = (ROOT / p for p in ('data', 'logs', 'backups', 'tmp'))
DB = DATA / 'Tenmatsureika.sqlite3'
ENV = ROOT / '.venv'
START = time.monotonic()
KEEP = 14
LOG = logging.getLogger('Tenmatsureika')


def stamp():
    return dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')


def console(message, error=False):
    stream = sys.stderr if error else sys.stdout
    enabled = stream.isatty()
    if enabled and os.name == 'nt':
        import ctypes
        kernel = ctypes.windll.kernel32
        handle = kernel.GetStdHandle(-12 if error else -11)
        mode = ctypes.c_uint()
        enabled = bool(kernel.GetConsoleMode(handle, ctypes.byref(mode)) and kernel.SetConsoleMode(handle, mode.value | 4))
    color = '31' if error else '32' if message.startswith('[OK]') else '33'
    print(f'\x1b[{color}m{message}\x1b[0m' if enabled else message, file=stream, flush=True)


def say(message):
    console(message)
    LOG.info(message)


def setup_logs():
    LOGS.mkdir(exist_ok=True, parents=True)
    LOG.setLevel(logging.INFO)
    for name, level in [('startup.log', logging.INFO), ('errors.log', logging.ERROR)]:
        handler = logging.handlers.RotatingFileHandler(LOGS / name, maxBytes=1_000_000, backupCount=4, encoding='utf-8')
        handler.setLevel(level)
        handler.setFormatter(logging.Formatter('%(asctime)s %(levelname)s %(message)s'))
        LOG.addHandler(handler)


@contextlib.contextmanager
def exclusive():
    with (ROOT / '.tenmatsureika.lock').open('a+b') as handle:
        handle.seek(0, 2)
        if handle.tell() == 0:
            handle.write(b'0')
            handle.flush()
        handle.seek(0)
        if os.name == 'nt':
            import msvcrt
            lock = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            unlock = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            lock = lambda: fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            unlock = lambda: fcntl.flock(handle, fcntl.LOCK_UN)
        try:
            lock()
        except OSError as exc:
            raise RuntimeError('Другой экземпляр уже работает или файл блокировки недоступен.') from exc
        try:
            yield
        finally:
            handle.seek(0)
            unlock()


def preflight():
    if os.name == 'nt':
        import ctypes
        if ctypes.windll.kernel32.GetDriveTypeW(str(ROOT.anchor)) == 4:
            raise RuntimeError('Сетевая папка не поддерживается для локальной SQLite.')
    for folder in (DATA, LOGS, BACKUPS, TEMP):
        folder.mkdir(exist_ok=True, parents=True)
        probe = folder / ('write-test-' + uuid.uuid4().hex + '.tmp')
        with probe.open('xb') as f:
            f.write(b'OK')
        probe.unlink()
    size = DB.stat().st_size if DB.exists() else 0
    free = shutil.disk_usage(ROOT).free
    if free < max(64 * 1024**2, 3 * size):
        raise RuntimeError('Недостаточно места для безопасного запуска и копирования.')
    say(f'[OK] 01 | Папки и запись. Свободно {free // 1024**2} МБ')
    for p in TEMP.glob('tenmatsureika-*.tmp'):
        if p.is_file() and not p.is_symlink() and time.time() - p.stat().st_mtime > 86400:
            p.unlink()


def venv_exe():
    return ENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')


def ensure_env():
    exe = venv_exe()
    marker = ENV / '.tenmatsureika-root'
    expected = str(ROOT) + '\n' + str(Path(sys.executable).resolve())
    def valid():
        try:
            return marker.read_text(encoding='utf-8') == expected and subprocess.run([str(exe), '-c', 'import sqlite3,sys; assert sys.prefix != sys.base_prefix; assert sys.version_info >= (3,11)'], capture_output=True, timeout=30).returncode == 0
        except (OSError, subprocess.SubprocessError):
            return False
    if not valid():
        if ENV.exists():
            ENV.rename(ROOT / ('.venv-preserved-' + stamp()))
            say('[INFO] Старое окружение сохранено, создаётся новое.')
        subprocess.run([sys.executable, '-m', 'venv', '--without-pip', str(ENV)], check=True, timeout=120)
        marker.write_text(expected, encoding='utf-8')
        if not valid():
            raise RuntimeError('Новое виртуальное окружение не прошло проверку.')
    say(f'[OK] 02 | Python {sys.version.split()[0]}, автономное venv')
    return exe


@contextlib.contextmanager
def connect(path, readonly=False):
    uri = path.resolve().as_uri() + '?mode=ro' if readonly else str(path)
    db = sqlite3.connect(uri, uri=readonly, timeout=10)
    try:
        db.execute('PRAGMA busy_timeout=10000')
        db.execute('PRAGMA foreign_keys=ON')
        yield db
    finally:
        db.close()


def integrity(db):
    if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise RuntimeError('SQLite не прошла проверку целостности.')
    if db.execute('PRAGMA foreign_key_check').fetchone() is not None:
        raise RuntimeError('SQLite: нарушены внешние ключи.')


def verify(path):
    with connect(path, True) as db:
        integrity(db)
        return db.execute('PRAGMA user_version').fetchone()[0]


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def backups():
    return sorted(BACKUPS.glob('*.sqlite3'), reverse=True)


def verified_backup(path):
    try:
        return path.with_suffix('.sha256').read_text(encoding='ascii').strip() == digest(path) and verify(path) <= SCHEMA
    except (OSError, sqlite3.Error, RuntimeError):
        return False


def snapshot(db, prefix='backup'):
    name = stamp() + '-' + prefix
    target = BACKUPS / (name + '.sqlite3')
    staging = BACKUPS / (name + '.partial')
    checksum_tmp = BACKUPS / (name + '.sha256.partial')
    deadline = time.monotonic() + 60
    def progress(status, remaining, total):
        if time.monotonic() > deadline:
            raise TimeoutError('Превышено время резервного копирования SQLite.')
    try:
        with connect(staging) as dest:
            db.backup(dest, pages=128, progress=progress)
            dest.execute('PRAGMA journal_mode=DELETE')
            integrity(dest)
        checksum_tmp.write_text(digest(staging) + '\n', encoding='ascii')
        os.replace(staging, target)
        os.replace(checksum_tmp, target.with_suffix('.sha256'))
        if not verified_backup(target):
            raise RuntimeError('Резервная копия не прошла проверку.')
        return target
    finally:
        staging.unlink(missing_ok=True)
        checksum_tmp.unlink(missing_ok=True)


def restore():
    source = next((p for p in backups() if verified_backup(p)), None)
    if source is None:
        raise RuntimeError('Нет проверенной резервной копии. Исходные данные не изменены.')
    quarantine = DATA / ('preserved-' + stamp())
    original = [p for p in (DB, Path(str(DB) + '-wal'), Path(str(DB) + '-shm'), Path(str(DB) + '-journal')) if p.exists()]
    if original:
        quarantine.mkdir()
        for p in original:
            shutil.copy2(p, quarantine / p.name)
        say('[INFO] Исходные файлы сохранены: ' + str(quarantine))
    staging = DATA / ('restore-' + uuid.uuid4().hex + '.tmp')
    try:
        shutil.copy2(source, staging)
        if digest(staging) != digest(source):
            raise RuntimeError('Контрольная сумма восстановления не совпала.')
        verify(staging)
        for p in original:
            if p != DB:
                p.unlink()
        os.replace(staging, DB)
    except BaseException:
        for p in original:
            if not p.exists():
                shutil.copy2(quarantine / p.name, p)
        raise
    finally:
        staging.unlink(missing_ok=True)
    say('[OK] Восстановлено из ' + source.name)


def migrate(db):
    version = db.execute('PRAGMA user_version').fetchone()[0]
    if version > SCHEMA:
        raise RuntimeError('База создана более новой версией. Изменения запрещены.')
    if version == 0:
        with db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('CREATE TABLE IF NOT EXISTS project_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
            db.execute('INSERT OR IGNORE INTO project_metadata VALUES (?,?)', ('project_name', 'Tenmatsureika'))
            db.execute('PRAGMA user_version=1')
    if db.execute("SELECT value FROM project_metadata WHERE key='project_name'").fetchone() != ('Tenmatsureika',):
        raise RuntimeError('Некорректная структура или имя проекта в базе.')


def database_work(args):
    if args.restore or (not DB.exists() and backups()):
        restore()
    if not DB.exists() and any(Path(str(DB) + ext).exists() for ext in ('-wal','-shm','-journal')):
        raise RuntimeError('Найдены файлы журнала без основной базы. Требуется восстановление.')
    existed = DB.exists()
    with connect(DB) as db:
        integrity(db)
        version = db.execute('PRAGMA user_version').fetchone()[0]
        if existed and version < SCHEMA:
            snapshot(db, 'pre-migration')
        migrate(db)
        mode = db.execute('PRAGMA journal_mode=WAL').fetchone()[0]
        if mode.lower() != 'wal':
            raise RuntimeError('Не удалось включить SQLite WAL.')
        db.execute('PRAGMA synchronous=FULL')
        integrity(db)
        say(f'[OK] 03 | SQLite {sqlite3.sqlite_version}, схема {SCHEMA}, WAL, целостность')
        if not args.diagnose:
            target = snapshot(db)
            say('[OK] 04 | Резервная копия SHA-256: ' + target.name)
            ordinary = [p for p in backups() if p.name.endswith('-backup.sqlite3') and verified_backup(p)]
            for old in ordinary[KEEP:]:
                old.unlink()
                old.with_suffix('.sha256').unlink(missing_ok=True)
        else:
            say('[INFO] Диагностика: плановое копирование пропущено.')
        db.execute('PRAGMA wal_checkpoint(PASSIVE)')
    say('[OK] 05 | Система готова. База: ' + str(DB))


def main():
    parser = argparse.ArgumentParser(description='Tenmatsureika SQLite loader')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--diagnose', action='store_true')
    group.add_argument('--restore', action='store_true', help='Восстановить последнюю проверенную копию; закройте другие программы SQLite.')
    args = parser.parse_args()
    try:
        with exclusive():
            setup_logs()
            say(f'=== TENMATSUREIKA {VERSION} | {dt.datetime.now().astimezone().isoformat(timespec="seconds")} ===')
            preflight()
            exe = ensure_env()
            # Parent holds the process lock; the same embedded source runs in the venv.
            worker = "import sys,pathlib; p=pathlib.Path(sys.argv[1]); sys.argv=sys.argv[1:]; ns={'__name__':'tenmatsureika_worker'}; exec(compile(p.read_text(encoding='utf-8').split('\\n#===PYTHON===\\n',1)[1],str(p),'exec'),ns); ns['worker_main']()"
            for handler in LOG.handlers[:]:
                LOG.removeHandler(handler)
                handler.close()
            result = subprocess.run([str(exe), '-X', 'utf8', '-c', worker, sys.argv[0], *sys.argv[1:]])
            setup_logs()
            if result.returncode:
                raise RuntimeError(f'Рабочий процесс завершился с кодом {result.returncode}.')
            say(f'Готово за {time.monotonic()-START:.2f} с.')
        return 0
    except Exception as exc:
        LOG.exception('Сбой запуска: %s', exc)
        console('[ERROR] ' + str(exc), error=True)
        return 1


def worker_main():
    setup_logs()
    args = argparse.Namespace(restore='--restore' in sys.argv[1:], diagnose='--diagnose' in sys.argv[1:])
    try:
        database_work(args)
        if not (args.restore or args.diagnose):
            sys.path.insert(0, str(ROOT))
            from atlas_server import serve
            serve()
    except Exception as exc:
        LOG.exception('Ошибка SQLite: %s', exc)
        console('[ERROR] ' + str(exc), error=True)
        raise SystemExit(1)


if __name__ == '__main__':
    raise SystemExit(main())
