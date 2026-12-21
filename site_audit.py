"""Download the portal's read-only, activity-wise exports, one site at a time."""
import datetime, getpass, hashlib, http.cookiejar, json, os, re, sys
import time, urllib.parse, urllib.request, zipfile
from pathlib import Path

URL = 'https://fmr.gdcgwms.com/geo/dnd2.php'
PROJECT = 'Maintenance of RWHS'
ROOT = Path(os.environ.get('DATA_DIR') or Path(__file__).parent / 'data') / 'site-audit'
ROOT.mkdir(parents=True, exist_ok=True)
PHOTOS = ROOT / 'originals'
PHOTOS.mkdir(exist_ok=True)

def write(dest, data):
    tmp = dest.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding='utf8')
    for attempt in range(12):
        try:
            os.replace(tmp, dest)
            return
        except PermissionError:
            if attempt==11:raise
            time.sleep(.1)

def status(**data):
    write(ROOT / 'progress.json', dict(updated=datetime.datetime.now().isoformat(), **data))

class SamePortal(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if newurl.split('?')[0] != URL:
            raise ValueError('Unexpected portal redirect')
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def summary_counts(op,inventory,folder):
    counts=[]
    for block,sites in inventory.items():
        for site in sites:
            query=urllib.parse.urlencode(dict(api='summary',project=PROJECT,block=block,site=site))
            try:
                with op.open(URL+'?'+query,timeout=20) as response:
                    info=json.load(response)
                count=info.get('total_photos')
                if count is None:
                    count=sum(int(a['photo_count']) for a in info['activities'])
                count=int(count)
            except Exception:
                count=None
            counts.append(dict(block=block,site=site,listed=count))
    write(folder/'coverage.json',counts)

def fetch(username, password, folder):
    op = urllib.request.build_opener(SamePortal(),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def submit(**fields):
        return op.open(URL,urllib.parse.urlencode(fields).encode(),timeout=120)
    def options(key, **params):
        query=urllib.parse.urlencode(dict(api=key,project=PROJECT,**params))
        with op.open(URL+'?'+query,timeout=60) as resp:
            values=json.load(resp)[key]
        if not isinstance(values,list) or any(not isinstance(v,str) or not v.strip() for v in values):
            raise ValueError('Invalid site list')
        return list(dict.fromkeys(values))
    op.open(URL,timeout=25).close()
    with submit(username=username,password=password,login='1') as response:
        html=response.read().decode('utf8','replace')
    token=re.search(r'name="csrf"\s+value="([^"]+)"',html)
    if not token or 'activity_wise' not in html:
        raise ValueError('Check portal login or download permissions.')
    inventory={block:options('sites',block=block) for block in options('blocks')}
    sites=[(block,site) for block,values in inventory.items() for site in values]
    if not sites: raise ValueError('Portal returned no sites.')
    write(folder/'sites.json',inventory)
    print('Sites per block', {k:len(v) for k,v in inventory.items()},flush=True)
    rows,errors,skipped=[],[],0
    for number,(block,site) in enumerate(sites):
        status(state='Downloading',run=folder.name,done=number,total=len(sites),block=block,site=site,photos=len(rows),errors=len(errors))
        archive=folder/'incoming.zip'
        index=folder/f'site-{number}.json'
        try:
            if index.exists():
                prev=json.loads(index.read_text(encoding='utf8'))
                if (prev['block'],prev['site'])==(block,site):
                    rows.extend(prev['photos'])
                    skipped+=prev['skipped']
                    continue
            with submit(project=PROJECT,block=block,site=site,csrf=token[1],download_mode='activity_wise',download_zip='1') as response, archive.open('wb') as out:
                while chunk:=response.read(1024*1024):
                    out.write(chunk)
                    if out.tell()>1024**3: raise ValueError('Site export exceeds 1 GB')
            batch=[]
            ignored=0
            with zipfile.ZipFile(archive) as z:
                if sum(x.file_size for x in z.infolist())>2*1024**3: raise ValueError('Site exceeds expanded size limit')
                for item in z.infolist():
                    if item.is_dir():continue
                    if not item.filename.lower().endswith(('.jpg','.jpeg','.webp','.png')):
                        ignored+=1
                        continue
                    if item.file_size>50*1024**2:raise ValueError('Photo exceeds 50 MB')
                    data=z.read(item)
                    sha=hashlib.sha256(data).hexdigest()
                    path=PHOTOS/sha
                    if not path.exists():
                        tmp=path.with_suffix('.part')
                        tmp.write_bytes(data)
                        os.replace(tmp,path)
                    batch.append(dict(block=block,site=site,file=item.filename,sha=sha))
            if not batch:raise ValueError('No supported photos returned')
            if not rows:print('First archive paths', [r['file'] for r in batch[:3]],flush=True)
            write(index,dict(block=block,site=site,photos=batch,skipped=ignored))
            rows.extend(batch)
            skipped+=ignored
            print(number+1,block,len(batch),len(rows),flush=True)
        except Exception as exc:
            reason=str(exc)[:120] if isinstance(exc,ValueError) else type(exc).__name__
            errors.append(dict(block=block,site=site,reason=reason))
            print('Site unavailable',number+1,reason,flush=True)
        finally:
            archive.unlink(missing_ok=True)
    write(folder/'inventory.json',dict(project=PROJECT,sites=inventory,photos=rows,errors=errors,skipped=skipped))
    status(state='Checking coverage',run=folder.name,photos=len(rows))
    summary_counts(op,inventory,folder)

if __name__=='__main__':
    if sys.stdin.isatty():
        user=sys.argv[1]
        password=getpass.getpass('Portal password: ')
    else:
        user,password=json.loads(sys.stdin.readline())
    folder=ROOT/datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    folder.mkdir()
    try:
        status(state='Connecting',run=folder.name)
        fetch(user,password,folder)
        status(state='Comparing',run=folder.name)
        from site_compare import compare
        compare(folder)
    except Exception as exc:
        status(state='Failed',run=folder.name,message=str(exc)[:140] if isinstance(exc,ValueError) else type(exc).__name__)
        sys.exit(1)
