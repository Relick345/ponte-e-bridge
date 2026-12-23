import { spawnSync } from 'node:child_process';

type Check = (label: string, condition: boolean, detail?: string) => void;

// Runs the real LocalStandaloneHandler taken from the generated runtime (which cannot be
// imported whole off Windows) on a free port with a stub API, and sends it real requests.
const DRIVER = `
import ast, http.client, json, mimetypes, os, socket, sys, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

NAMES = {'LOCAL_HOSTNAMES', 'ALLOWED_WEB_ORIGINS', 'BRIDGE_HOST', 'ThreadingHTTPServerV6', '_url_origin',
         '_is_allowed_origin', '_is_local_host_header', 'ActionStopped', 'start_local_http_servers'}
def name_of(n):
    return n.targets[0].id if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) else getattr(n, 'name', '')
tree = ast.parse(sys.stdin.read())
nodes = [n for n in tree.body if name_of(n) in NAMES]
assert {name_of(n) for n in nodes} == NAMES

class DesktopBridgeApi:
    cfg = {'api_server_url': 'https://Studio.example.com:443/app/'}
    clicks = 0
    stops = 0
    _request = threading.local()
    auth = []
    def _release_thread_uia(self): pass
    def get_runtime_info(self): return {'ok': True}
    def execute_click(self, *a):
        self.clicks += 1
        return {'ok': True}
    def abort_actions(self):
        self.stops += 1
        return {'ok': True}
    def start_desktop_google_auth(self): return {'ok': True, 'state': 's'}
    def complete_desktop_google_auth(self, **kw):
        self.auth.append(kw['id_token'])
        return {'ok': True}
    def poll_desktop_google_auth(self, state): return {'ok': True, 'status': 'done'}

with socket.socket() as s:
    s.bind(('127.0.0.1', 0))
    BRIDGE_PORT = s.getsockname()[1]
_release_existing_instance = lambda port: None
log_diag = lambda msg: None
_resolve_active_webapp_dir = lambda: '/nonexistent'
exec(compile(ast.Module(body=nodes, type_ignores=[]), '<runtime>', 'exec'))
api = DesktopBridgeApi()
start_local_http_servers(api)
port = api.active_port

def req(method, path, origin=None, host=None):
    c = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    headers = {'Host': host or f'localhost:{port}', 'Content-Type': 'application/json'}
    if origin is not None:
        headers['Origin'] = origin
    c.request(method, path, body=b'{"idToken":"t"}' if method == 'POST' else None, headers=headers)
    r = c.getresponse()
    r.read()
    out = {'status': r.status, 'acao': r.getheader('Access-Control-Allow-Origin'), 'vary': r.getheader('Vary'),
           'pna': r.getheader('Access-Control-Allow-Private-Network')}
    c.close()
    return out

local = f'http://localhost:{port}'
allowed = [local, f'http://127.0.0.1:{port}', 'http://localhost:3000', 'https://relick345.github.io', 'https://studio.example.com']
foreign = ['https://evil.example', 'null', '', 'http://localhost.evil.example', 'http://localhost@evil.example',
           'https://relick345.github.io.evil.example', 'http://relick345.github.io', 'http://studio.example.com',
           'https://studio.example.com:8443', 'http://localhost:x']
res = {
    'allowed': [[o, m, req(m, p, o)] for o in allowed for m, p in
                (('GET', '/desktop/config'), ('POST', '/action/click'), ('OPTIONS', '/action/click'))],
}
res['clicksAllowed'] = api.clicks
res['foreign'] = [[o, m, req(m, p, o)] for o in foreign for m, p in
                  (('GET', '/desktop/config'), ('GET', '/'), ('POST', '/action/click'), ('OPTIONS', '/action/click'),
                   ('POST', '/desktop/auth-start'), ('POST', '/desktop/auth-complete'), ('GET', '/desktop/auth-poll?state=s'))]
res['rebinding'] = [req('GET', '/desktop/config', None, f'evil.example:{port}'),
                    req('POST', '/action/click', local, f'evil.example:{port}'),
                    req('POST', '/action/click', f'http://evil.example:{port}', f'evil.example:{port}')]
res['clicksTotal'] = api.clicks
res['abort'] = [req('POST', '/action/abort', 'https://evil.example')['status'], api.stops,
                req('POST', '/action/abort', local)['status'], api.stops]
res['native'] = [req('GET', '/desktop/config'), req('POST', '/action/click', None, f'127.0.0.1:{port}')]
res['auth'] = [req('POST', '/desktop/auth-start', local), req('POST', '/desktop/auth-complete', local),
               req('GET', '/desktop/auth-poll?state=s')]
res['authTokens'] = api.auth
api.cfg['api_server_url'] = ''
res['noServer'] = [req('GET', '/desktop/config', o) for o in ('https://studio.example.com', '', 'null')]
print(json.dumps(res))
`;

interface Reply {
  status: number;
  acao: string | null;
  vary: string | null;
  pna: string | null;
}

export function checkBridgeOrigins(check: Check, runtime: string): void {
  const proc = spawnSync('python3', ['-c', DRIVER], { input: runtime, encoding: 'utf-8', timeout: 60000 });
  check('Server locale del bridge avviato e interrogato', proc.status === 0, proc.stderr?.slice(-600));
  if (proc.status !== 0) return;
  const res = JSON.parse(proc.stdout) as {
    allowed: [string, string, Reply][];
    foreign: [string, string, Reply][];
    rebinding: Reply[];
    native: Reply[];
    auth: Reply[];
    noServer: Reply[];
    authTokens: string[];
    abort: number[];
    clicksAllowed: number;
    clicksTotal: number;
  };
  const denied = (r: Reply) => r.status === 403 && r.acao === null && r.pna === null;

  const badAllowed = res.allowed.filter(
    ([origin, method, r]) =>
      r.status !== (method === 'OPTIONS' ? 204 : 200) || r.acao !== origin || r.vary !== 'Origin' || r.pna !== 'true'
  );
  check('App locale, server configurato e sito GitHub Pages accettati (origine ripetuta, mai *)', badAllowed.length === 0, JSON.stringify(badAllowed));
  const badForeign = res.foreign.filter(([, , r]) => !denied(r));
  check('Origin estranea: 403 senza header CORS su GET, POST e OPTIONS', badForeign.length === 0, JSON.stringify(badForeign));
  check('Host estraneo (DNS rebinding): 403', res.rebinding.every(denied), JSON.stringify(res.rebinding));
  check('Le richieste rifiutate non eseguono mai il click', res.clicksAllowed === 5 && res.clicksTotal === 5, `${res.clicksAllowed}/${res.clicksTotal}`);
  check('Stop immediato: accettato dall app, rifiutato da un sito estraneo', res.abort.join() === '403,0,200,1', res.abort.join());
  check('Client nativo senza Origin accettato', res.native.every((r) => r.status === 200 && r.acao === null), JSON.stringify(res.native));
  check('Accesso Google (auth-start, auth-complete, auth-poll) funziona dalla pagina locale', res.auth.every((r) => r.status === 200) && res.authTokens.join() === 't', JSON.stringify(res.auth));
  check('Senza server configurato nessuna origine web in piu viene accettata', res.noServer.every(denied), JSON.stringify(res.noServer));
}
