"""Optional read-only SHA-256 refresh for approved RWHS portal paths."""
import json,hashlib,http.client,threading,re,concurrent.futures,sys,time
from pathlib import Path
from PIL import Image
from io import BytesIO
state=threading.local()
def check(s):
 if not re.fullmatch(r'uploads/hindustan_zinc_ltd_ram/2026/maintenance_of_rwhs/[-_a-zA-Z0-9/]+[.](jpg|jpeg|png|webp)',s,re.I):return 'invalid'
 for attempt in range(3):
  try:
   if not getattr(state,'client',None):state.client=http.client.HTTPSConnection('fmr.gdcgwms.com',timeout=20)
   state.client.request('GET','/geo/'+s,headers={'User-Agent':'Frame Studio photo review'})
   result=state.client.getresponse()
   if result.status!=200 or not result.getheader('Content-Type','').startswith('image/'):
    status=result.status;state.client.close();state.client=None
    if status in (429,500,503):time.sleep(4);continue
    return 'http '+str(status)
   b=result.read(25*1024*1024+1)
   if len(b)>25*1024*1024:return 'oversize'
   with Image.open(BytesIO(b)) as im:im.verify()
   return hashlib.sha256(b).hexdigest()
  except Exception as e:
   state.client=None
   if attempt==2:return type(e).__name__
   time.sleep(1)
 return 'unavailable'

def fetch(paths,cache):
    paths=list(dict.fromkeys(paths))
    existing={}
    def save():
        tmp=cache.with_suffix('.part')
        tmp.write_text(json.dumps(existing))
        tmp.replace(cache)
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        for i,(path,sha) in enumerate(zip(paths,pool.map(check,paths)),1):
            existing[path]=sha
            if i%250==0:print(i,'paths checked',flush=True)
    save()
