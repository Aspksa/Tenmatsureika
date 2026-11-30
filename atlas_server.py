"""Local read-only atlas served from the existing SQLite database."""
import json
import logging
import sqlite3
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
UI = ROOT / 'web'
DB = ROOT / 'data' / 'Tenmatsureika.sqlite3'
LOG = logging.getLogger('Tenmatsureika')
GROUPS = [
    dict(id='db', label='SQLite', color='#f3d37a'),
    dict(id='backup', label='Резервирование', color='#f5a36d'),
    dict(id='runtime', label='Окружение', color='#f16b94'),
    dict(id='logs', label='Журналы', color='#bd87f4'),
]

def graph():
    nodes = [dict(id='core', group='core', label='Tenmatsureika', detail='Локальное ядро системы. Узлы отражают реальные объекты проекта.')]
    edges = []
    truncated = False
    def add(group, key, label, detail, parent=None):
        nonlocal truncated
        if len(nodes) >= 5000:
            truncated = True
            return None
        ident = group + ':' + key
        nodes.append(dict(id=ident, group=group, label=label, detail=str(detail)))
        edges.append([parent or group + ':root', ident])
        return ident
    for g in GROUPS:
        add(g['id'], 'root', g['label'], 'Созвездие фактических объектов системы', 'core')
    if not DB.is_file():
        raise FileNotFoundError('SQLite database not found')
    db = sqlite3.connect(DB.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
    try:
        version = db.execute('PRAGMA user_version').fetchone()[0]
        journal = db.execute('PRAGMA journal_mode').fetchone()[0]
        add('db', 'file', DB.name, f'{DB.stat().st_size:,} байт')
        add('db', 'version', 'Версия схемы', version)
        add('db', 'journal', 'Журнал SQLite', journal.upper())
        add('db', 'engine', 'Движок SQLite', sqlite3.sqlite_version)
        tables = db.execute("SELECT name, type FROM sqlite_master WHERE type IN ('table','view','index') AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 5000").fetchall()
        for name, kind in tables:
            ident = add('db', 'schema:' + name, name, kind)
            if ident is None:
                break
            if kind == 'table':
                columns = db.execute('SELECT name, type FROM pragma_table_info(?) LIMIT 5000', (name,)).fetchall()
                for col, typ in columns:
                    if add('db', 'column:' + name + ':' + col, col, f'{name} / {typ}', ident) is None:
                        break
        if any(name == 'project_metadata' for name, kind in tables):
            for key, value in db.execute('SELECT key,value FROM project_metadata ORDER BY key LIMIT 40'):
                add('db', 'meta:' + str(key), str(key), str(value)[:300])
    finally:
        db.close()
    for path in sorted((ROOT / 'backups').glob('*.sqlite3'), reverse=True)[:30]:
        checksum = path.with_suffix('.sha256')
        ident = add('backup', path.name, path.name, f'{path.stat().st_size:,} байт · файл SHA-256: ' + ('есть' if checksum.is_file() else 'нет'))
        if checksum.is_file():
            add('backup', checksum.name, 'SHA-256', checksum.read_text(encoding='ascii', errors='replace')[:64], ident)
    import sys
    add('runtime', 'python', 'Python', sys.version.split()[0])
    for name in ('Tenmatsureika.bat','atlas_server.py','.venv','data','backups','logs','tmp','web'):
        p = ROOT / name
        if p.exists():
            add('runtime', name, name, 'Каталог' if p.is_dir() else f'{p.stat().st_size:,} байт')
    for path in sorted((ROOT / 'logs').glob('*.log*'))[:20]:
        if path.is_file():
            add('logs', path.name, path.name, f'{path.stat().st_size:,} байт')
    return dict(nodes=nodes, edges=edges, groups=GROUPS, sqlite='ONLINE', truncated=truncated)

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
            self.send_error(403)
            return
        path = urlsplit(self.path).path
        if path == '/api/graph':
            try:
                payload = json.dumps(graph(), ensure_ascii=False).encode('utf-8')
                self.respond(payload, 'application/json; charset=utf-8')
            except Exception:
                LOG.exception('Atlas API error')
                self.respond(b'{"error":"graph unavailable"}', 'application/json', 503)
            return
        assets = {'/': ('index.html','text/html'), '/style.css': ('style.css','text/css'), '/atlas.ts': ('atlas.ts','text/javascript')}
        if path not in assets:
            self.send_error(404)
            return
        filename, mime = assets[path]
        try:
            self.respond((UI / filename).read_bytes(), mime + '; charset=utf-8')
        except OSError:
            self.send_error(404)
    def respond(self, payload, mime, status=200):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(payload)
    def log_message(self, fmt, *args):
        if len(args) > 1 and str(args[1]).startswith(('4','5')):
            LOG.warning('Atlas HTTP: ' + fmt, *args)

def serve():
    graph()
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        url = f'http://127.0.0.1:{server.server_port}/'
        print('[OK] Атлас: ' + url, flush=True)
        print('Ctrl+C — остановка сервера.', flush=True)
        LOG.info('Atlas server %s', url)
        threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

if __name__ == '__main__':
    serve()
