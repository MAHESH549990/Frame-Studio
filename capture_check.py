"""Compare independent OCR reads to captured_at. No image or workbook writes."""
import datetime as dt,json,re,collections,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parent
D=ROOT/'data/site-audit'
date=re.compile(r'(?<!\d)(\d{1,2})\s*([/.-])\s*(\d{1,2})\s*[/.-]\s*(20\d\d)[, .T]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?!\d)')
def read(t):
    matches=[]
    for m in date.finditer(t):
        d,sep,mo,yr,h,mi,s=m.groups()
        if re.match(r'\s*(?:AM|PM)\b',t[m.end():],re.I):continue
        day,month=int(d),int(mo)
        # Slash dates on the project stamp are DD/MM. NoteCam hyphen dates vary.
        if month>12:day,month=month,day
        elif sep!='/' and day<=12 and day!=month:
            matches.append((None,m[0]));continue
        try:time=dt.datetime(int(yr),month,day,int(h),int(mi),int(s or 0))
        except ValueError:continue
        matches.append((time.isoformat(' ',timespec='seconds' if s else 'minutes'),m[0]))
    return matches

def compare(actual,stamps):
    if not stamps:return 'Unreadable'
    if any(not s for s,_ in stamps):return 'Ambiguous date'
    longest=max(s for s,_ in stamps)
    if not all(longest.startswith(s) for s,_ in stamps):return 'Conflicting stamps'
    if not actual:return 'Missing captured_at'
    if actual.startswith(longest):return 'Same second' if len(longest)==19 else 'Same minute only'
    if actual[:10]!=longest[:10]:return 'Different date'
    if actual[:16]==longest[:16]:return 'Seconds differ'
    return 'Different time'
def build():
    idx=json.loads((D/'v3-index.json').read_text('utf8'))
    rows=[];pending=0
    for k,refs in idx.items():
        valid=bool(re.fullmatch('[a-f0-9]{64}',k)) and (D/'originals'/k).exists()
        cache=D/'capture-ocr'/(k+'.json')
        if valid and not cache.exists():pending+=1
        data=json.loads(cache.read_text('utf8')) if cache.exists() else {}
        stamps=read(data.get('right',''))+read(data.get('left',''))
        for r in refs:
            status=compare(r['actual'],stamps) if valid else 'File unavailable'
            rows.append([status,r['id'],r['block'],r['site'],r['activity'],r['actual'],' | '.join(v for _,v in stamps),k if valid else '',len(refs) if valid else 0])
    print('Pending',pending,collections.Counter(x[0] for x in rows),flush=True)
    if pending:return
    rows.sort(key=lambda r:(r[2],r[3],r[5]))
    html=(ROOT/'capture-review.html').read_text('utf8').replace('/*ROWS*/',json.dumps(rows,ensure_ascii=False).replace('<',r'\u003c'))
    (ROOT/'output/RWHS-capture-check.html').write_text(html,encoding='utf8')
if __name__=='__main__':build()
