#!/usr/bin/env python3
"""PM55 InfoKiosk API and Magic FM controller; binds to localhost only."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote
from email.parser import BytesParser
from email.policy import default
import json, os, re, subprocess, threading, time, uuid, secrets, hmac, http.cookies
from argon2.low_level import hash_secret_raw, Type as Argon2Type

STREAM_URL = "https://live.magicfm.ro/magicfm.aacp"
HOST, PORT = "127.0.0.1", 8765
DATA_DIR = Path(os.environ.get("PM55_DATA_DIR", str(Path.home() / ".local/share/pm55-infokiosk/data")))
DOCS_DIR = DATA_DIR / "documents"
DOCS_INDEX = DATA_DIR / "documents.json"
SETTINGS_FILE = DATA_DIR / "settings.json"
PLAYBACK_FILE = DATA_DIR / "playback.json"
AUTH_FILE = DATA_DIR / "admin-auth.json"
SESSION_TTL = 2 * 60 * 60
COOKIE_NAME = 'pm55_admin_session'
_sessions = {}
_login_attempts = {}
_display_heartbeats = {}
DEFAULT_PLAYBACK = {"isPlaying": True, "currentPageIndex": 0, "revision": 0, "updatedAt": 0}
MAX_UPLOAD = 30 * 1024 * 1024
DEFAULT_SETTINGS = {
 "associationName":"Asociația de proprietari Bl. PM55, Sc. C",
 "crawlerText":"Bine ați venit la avizierul digital al asociației de proprietari!",
 "crawlerSpeed":35,"crawlerTextSize":16,"crawlerTextColor":"#ffffff","crawlerBgColor":"#2563eb",
 "isCrawlerStatic":False,"pageChangeDelay":15,"zoomLevel":1,"showControls":True,"showUpload":True,"christmasMood":False
}
_lock=threading.RLock(); _player=None; _wanted=False; _last_error=""
DATA_DIR.mkdir(parents=True, exist_ok=True); DOCS_DIR.mkdir(parents=True, exist_ok=True)

def _read_json(path, fallback):
 try: return json.loads(path.read_text(encoding='utf-8'))
 except (OSError, ValueError): return fallback

def _write_json(path, value):
 tmp=path.with_suffix(path.suffix+'.tmp'); tmp.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8'); os.replace(tmp,path)

def _documents():
 items=_read_json(DOCS_INDEX,[])
 valid=[]
 for item in items:
  if (DOCS_DIR / item.get('file','')).is_file(): valid.append(item)
 return sorted(valid,key=lambda x:(int(x.get('order',0)),x.get('createdAt','')))

def _public_doc(item): return {k:item.get(k) for k in ('id','name','size','pageCount','published','order','createdAt')}

def _auth_config():
 return _read_json(AUTH_FILE, {})

def _session_id(self):
 try:
  cookie=http.cookies.SimpleCookie();cookie.load(self.headers.get('Cookie',''))
  morsel=cookie.get(COOKIE_NAME)
  return morsel.value if morsel else None
 except Exception:return None

def _authenticated(self):
 token=_session_id(self)
 if not token:return False
 with _lock:
  expires=_sessions.get(token)
  if not expires:return False
  if expires <= time.time():
   _sessions.pop(token,None);return False
  return True

def _set_session_cookie(self, token, clear=False):
 secure = self.headers.get('X-Forwarded-Proto','').lower() == 'https'
 value=f'{COOKIE_NAME}={token if not clear else ""}; Path=/infokiosk/; HttpOnly; SameSite=Strict; Max-Age={SESSION_TTL if not clear else 0}'
 if secure:value += '; Secure'
 self.send_header('Set-Cookie',value)

def _password_ok(password, config):
 try:
  derived=hash_secret_raw(password.encode(),bytes.fromhex(config['salt']),time_cost=3,memory_cost=65536,parallelism=2,hash_len=32,type=Argon2Type.ID)
  return hmac.compare_digest(derived.hex(),config['hash'])
 except Exception:return False

def _login_limited(ip):
 now=time.time(); attempts=[stamp for stamp in _login_attempts.get(ip,[]) if now-stamp<900]
 _login_attempts[ip]=attempts
 return len(attempts)>=5

def _record_login_failure(ip):
 _login_attempts.setdefault(ip,[]).append(time.time())

def _clear_login_failures(ip):_login_attempts.pop(ip,None)

def _launch():
 global _player,_last_error
 if _player is not None and _player.poll() is None:return
 try:
  _player=subprocess.Popen(['/usr/bin/mpv','--no-video','--really-quiet','--force-window=no','--volume=70','--cache=yes','--cache-secs=10','--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5',STREAM_URL],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True);_last_error=''
 except Exception as exc:_last_error=str(exc);raise

def _stop():
 global _player
 if _player is not None and _player.poll() is None:
  _player.terminate()
  try:_player.wait(timeout=5)
  except subprocess.TimeoutExpired:_player.kill();_player.wait(timeout=2)
 _player=None

def _watchdog():
 global _last_error
 while True:
  time.sleep(5)
  with _lock:
   if _wanted and (_player is None or _player.poll() is not None):
    try:_launch()
    except Exception as exc:_last_error=str(exc)

class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def _send(self,code,payload,content_type='application/json; charset=utf-8'):
  body=payload if isinstance(payload,bytes) else json.dumps(payload,ensure_ascii=False).encode()
  self.send_response(code);self.send_header('Content-Type',content_type);self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(body)
 def _same_origin(self):
  from urllib.parse import urlsplit
  try:
   origin=urlsplit(self.headers.get('Origin','')); host=self.headers.get('Host','').lower()
   return origin.scheme in ('http','https') and origin.netloc.lower()==host and (not self.headers.get('Sec-Fetch-Site') or self.headers.get('Sec-Fetch-Site') in ('same-origin','none'))
  except Exception:return False
 def _body(self):
  length=int(self.headers.get('Content-Length','0'))
  if length<0 or length>100*1024*1024:raise ValueError('Cererea depășește limita de 30 MB.')
  return self.rfile.read(length)
 def _json_body(self):
  raw=self._body();return json.loads(raw.decode('utf-8')) if raw else {}
 def do_GET(self):
  path=unquote(self.path.split('?',1)[0])
  if path=='/health/live':return self._send(200,{'status':'online','timestamp':time.time()})
  if path=='/health/ready':
   ready=DATA_DIR.is_dir() and DOCS_DIR.is_dir()
   return self._send(200 if ready else 503,{'status':'online' if ready else 'offline','checks':{'dataDirectory':ready,'documentsDirectory':DOCS_DIR.is_dir()}})
  if path=='/health/details':
   now=time.time()
   with _lock:
    for key,stamp in list(_display_heartbeats.items()):
     if now-stamp>120:_display_heartbeats.pop(key,None)
    display_last=max(_display_heartbeats.values(),default=0)
    radio_running=_wanted and _player is not None and _player.poll() is None
    radio_wanted=_wanted
    radio_error=_last_error
   docs_ok=DATA_DIR.is_dir() and DOCS_DIR.is_dir() and os.access(DOCS_DIR,os.R_OK|os.W_OK)
   settings_data=_read_json(SETTINGS_FILE,None)
   playback_data=_read_json(PLAYBACK_FILE,None)
   auth_config=_auth_config()
   docs=_documents() if docs_ok else []
   def check(status,detail,**extra):return {'status':status,'detail':detail,**extra}
   checks={
    'nginx':check('online','Cererea de monitorizare a ajuns prin Nginx la API.'),
    'api':check('online','API-ul Python răspunde.'),
    'documents':check('online' if docs_ok else 'offline','Directorul de documente este accesibil.' if docs_ok else 'Directorul de documente nu este accesibil.',count=len(docs)),
    'settings':check('online' if settings_data is not None or not SETTINGS_FILE.exists() else 'degraded','Setările pot fi citite.' if settings_data is not None or not SETTINGS_FILE.exists() else 'Fișierul de setări lipsește sau conține JSON invalid.'),
    'playback':check('online' if playback_data is not None or not PLAYBACK_FILE.exists() else 'degraded','Starea prezentării poate fi citită.' if playback_data is not None or not PLAYBACK_FILE.exists() else 'Starea prezentării nu poate fi citită.'),
    'authentication':check('online' if auth_config.get('hash') else 'degraded','Contul Admin este configurat.' if auth_config.get('hash') else 'Parola Admin nu este configurată.'),
    'magicfmApi':check('online','API-ul de control MagicFM răspunde.'),
    'magicfmPlayer':check('online' if radio_running else ('degraded' if radio_wanted or radio_error else 'stopped'),'Radio redă audio.' if radio_running else (radio_error or ('Redarea este solicitată, dar playerul nu rulează.' if radio_wanted else 'Radio este oprit.'))),
    'display':check('online' if display_last and now-display_last<=25 else 'offline','Ecranul TV comunică cu serverul.' if display_last and now-display_last<=25 else 'Nu a fost primit un heartbeat recent de la ecranul TV.',lastSeen=int(display_last) if display_last else None,secondsAgo=int(now-display_last) if display_last else None)
   }
   states=[item['status'] for item in checks.values()]
   overall='offline' if checks['api']['status']=='offline' else ('degraded' if any(x in ('degraded','offline') for x in states) else 'online')
   return self._send(200,{'status':overall,'timestamp':now,'checks':checks})
  if path=='/auth/status':return self._send(200,{'authenticated':_authenticated(self),'configured':bool(_auth_config().get('hash')),'expiresIn':max(0,int(_sessions.get(_session_id(self),0)-time.time())) if _authenticated(self) else 0})
  if path=='/status':
   with _lock:self._send(200,{'playing':_wanted and _player is not None and _player.poll() is None,'wanted':_wanted,'error':_last_error})
  elif path=='/documents':self._send(200,[_public_doc(x) for x in _documents()])
  elif path=='/settings':self._send(200,{**DEFAULT_SETTINGS,**_read_json(SETTINGS_FILE,{})})
  elif path=='/playback':self._send(200,{**DEFAULT_PLAYBACK,**_read_json(PLAYBACK_FILE,{})})
  elif path.startswith('/documents/') and path.endswith('/file'):
   doc_id=path[len('/documents/'):-len('/file')];item=next((x for x in _documents() if x['id']==doc_id),None)
   if not item:return self._send(404,{'error':'Documentul nu există.'})
   file=DOCS_DIR/item['file']
   if not file.is_file():return self._send(404,{'error':'Fișierul PDF nu există.'})
   data=file.read_bytes();self.send_response(200);self.send_header('Content-Type','application/pdf');self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.send_header('Content-Disposition',"inline; filename*=UTF-8''"+__import__('urllib.parse').parse.quote(item['name']));self.end_headers();self.wfile.write(data)
  else:self._send(404,{'error':'Not found'})
 def do_POST(self):
  global _wanted
  if not self._same_origin():return self._send(403,{'error':'Cross-origin request rejected'})
  path=unquote(self.path.split('?',1)[0])
  try:
   if path=='/display/heartbeat':
    incoming=self._json_body();display_id=str(incoming.get('displayId','default'))[:80] or 'default'
    with _lock:
     _display_heartbeats[display_id]=time.time()
     if len(_display_heartbeats)>20:
      oldest=sorted(_display_heartbeats.items(),key=lambda item:item[1])[:-20]
      for key,_ in oldest:_display_heartbeats.pop(key,None)
    return self._send(200,{'accepted':True})
   if path=='/auth/login':
    config=_auth_config();ip=self.client_address[0]
    if _login_limited(ip):return self._send(429,{'error':'Prea multe încercări. Încearcă din nou peste 15 minute.'})
    incoming=self._json_body();username=str(incoming.get('username',''));password=str(incoming.get('password',''))
    if not config.get('username') or not config.get('hash') or username != config.get('username') or not _password_ok(password,config):
     _record_login_failure(ip);return self._send(401,{'error':'Utilizator sau parolă incorectă.'})
    _clear_login_failures(ip);token=secrets.token_urlsafe(32)
    with _lock:_sessions[token]=time.time()+SESSION_TTL
    self.send_response(200);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store');_set_session_cookie(self,token);self.end_headers();self.wfile.write(json.dumps({'authenticated':True,'expiresIn':SESSION_TTL}).encode());return
   if path=='/auth/logout':
    token=_session_id(self)
    with _lock:
     if token:_sessions.pop(token,None)
    self.send_response(200);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store');_set_session_cookie(self,'',clear=True);self.end_headers();self.wfile.write(b'{"authenticated":false}');return
   if path=='/auth/password':
    if not _authenticated(self):return self._send(401,{'error':'Sesiunea a expirat. Autentifică-te din nou.'})
    incoming=self._json_body();current=str(incoming.get('currentPassword',''));new=str(incoming.get('newPassword',''));config=_auth_config()
    if not _password_ok(current,config):return self._send(400,{'error':'Parola curentă este incorectă.'})
    if len(new)<12:return self._send(400,{'error':'Parola nouă trebuie să aibă cel puțin 12 caractere.'})
    salt=secrets.token_bytes(16);derived=hash_secret_raw(new.encode(),salt,time_cost=3,memory_cost=65536,parallelism=2,hash_len=32,type=Argon2Type.ID)
    _write_json(AUTH_FILE,{'username':config['username'],'salt':salt.hex(),'hash':derived.hex(),'updatedAt':time.time()});os.chmod(AUTH_FILE,0o600)
    with _lock:_sessions.clear()
    return self._send(200,{'changed':True,'reauthenticate':True})
   if path in ('/start','/stop','/settings','/documents') and not _authenticated(self):return self._send(401,{'error':'Autentificare necesară. Sesiunea poate să fi expirat.'})
   if path=='/start':
    with _lock:_wanted=True;_launch();return self._send(200,{'playing':True})
   if path=='/stop':
    with _lock:_wanted=False;_stop();return self._send(200,{'playing':False})
   if path=='/playback':
    incoming=self._json_body()
    current={**DEFAULT_PLAYBACK,**_read_json(PLAYBACK_FILE,{})}
    if 'isPlaying' in incoming:
     if not isinstance(incoming['isPlaying'],bool): return self._send(400,{'error':'isPlaying trebuie să fie boolean.'})
     current['isPlaying']=incoming['isPlaying']
    if 'currentPageIndex' in incoming:
     value=incoming['currentPageIndex']
     if isinstance(value,bool) or not isinstance(value,int) or value<0: return self._send(400,{'error':'currentPageIndex trebuie să fie un întreg pozitiv sau zero.'})
     current['currentPageIndex']=value
    if not any(k in incoming for k in ('isPlaying','currentPageIndex')): return self._send(400,{'error':'Trimite isPlaying și/sau currentPageIndex.'})
    current['revision']=int(current.get('revision',0))+1;current['updatedAt']=time.time()
    _write_json(PLAYBACK_FILE,current);return self._send(200,current)
   if path=='/settings':
    incoming=self._json_body(); merged={**DEFAULT_SETTINGS,**_read_json(SETTINGS_FILE,{})}
    for key in DEFAULT_SETTINGS:
     if key in incoming:merged[key]=incoming[key]
    merged['crawlerTextSize']=max(10,min(25,int(merged['crawlerTextSize'])));merged['crawlerSpeed']=max(1,min(100,int(merged['crawlerSpeed'])));merged['pageChangeDelay']=max(.5,min(45,float(merged['pageChangeDelay'])));merged['zoomLevel']=max(.5,min(2,float(merged['zoomLevel'])))
    _write_json(SETTINGS_FILE,merged);return self._send(200,merged)
   if path=='/documents':
    content_type=self.headers.get('Content-Type','')
    if 'multipart/form-data' not in content_type:return self._send(400,{'error':'Se așteaptă multipart/form-data.'})
    raw=self._body(); msg=BytesParser(policy=default).parsebytes(('Content-Type: '+content_type+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+raw)
    uploaded=[]
    for part in msg.iter_parts():
     if part.get_content_disposition()!='form-data' or part.get_param('name',header='content-disposition')!='files':continue
     filename=Path(part.get_filename() or 'document.pdf').name; data=part.get_payload(decode=True) or b''
     if not filename.lower().endswith('.pdf') or not data.startswith(b'%PDF-'):continue
     if not data or len(data)>MAX_UPLOAD:return self._send(413,{'error':f'{filename}: limita maximă este 30 MB.'})
     doc_id=str(uuid.uuid4());safe_file=doc_id+'.pdf';(DOCS_DIR/safe_file).write_bytes(data)
     uploaded.append({'id':doc_id,'name':filename,'file':safe_file,'size':len(data),'pageCount':0,'published':False,'order':len(_documents())+len(uploaded),'createdAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())})
    if not uploaded:return self._send(400,{'error':'Nu a fost găsit niciun PDF valid în upload.'})
    all_docs=_documents()+uploaded;_write_json(DOCS_INDEX,all_docs);return self._send(201,[_public_doc(x) for x in uploaded])
   self._send(404,{'error':'Not found'})
  except (ValueError,UnicodeDecodeError,json.JSONDecodeError) as exc:self._send(400,{'error':str(exc)})
  except Exception as exc:self._send(500,{'error':str(exc)})
 def do_PATCH(self):
  if not _authenticated(self):return self._send(401,{'error':'Autentificare necesară. Sesiunea poate să fi expirat.'})
  if not self._same_origin():return self._send(403,{'error':'Cross-origin request rejected'})
  path=unquote(self.path.split('?',1)[0]);match=re.fullmatch(r'/documents/([a-f0-9-]+)',path)
  if not match:return self._send(404,{'error':'Not found'})
  try:
   patch=self._json_body();docs=_documents();item=next((x for x in docs if x['id']==match.group(1)),None)
   if not item:return self._send(404,{'error':'Documentul nu există.'})
   if 'published' in patch:item['published']=bool(patch['published'])
   if 'order' in patch:item['order']=max(0,int(patch['order']))
   if 'pageCount' in patch:item['pageCount']=max(0,int(patch['pageCount']))
   _write_json(DOCS_INDEX,docs);self._send(200,_public_doc(item))
  except Exception as exc:self._send(400,{'error':str(exc)})
 def do_DELETE(self):
  if not _authenticated(self):return self._send(401,{'error':'Autentificare necesară. Sesiunea poate să fi expirat.'})
  if not self._same_origin():return self._send(403,{'error':'Cross-origin request rejected'})
  path=unquote(self.path.split('?',1)[0]);match=re.fullmatch(r'/documents/([a-f0-9-]+)',path)
  if not match:return self._send(404,{'error':'Not found'})
  docs=_documents();item=next((x for x in docs if x['id']==match.group(1)),None)
  if not item:return self._send(404,{'error':'Documentul nu există.'})
  try:(DOCS_DIR/item['file']).unlink(missing_ok=True)
  except OSError as exc:return self._send(500,{'error':str(exc)})
  _write_json(DOCS_INDEX,[x for x in docs if x['id']!=item['id']]);self._send(200,{'deleted':item['id']})
 def do_OPTIONS(self):self._send(405,{'error':'Method not allowed'})

if __name__=='__main__':
 threading.Thread(target=_watchdog,daemon=True).start();ThreadingHTTPServer((HOST,PORT),Handler).serve_forever()
