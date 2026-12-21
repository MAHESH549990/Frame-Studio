"""Pack one verified source image per hash, preserving every workbook reference."""
import json,csv,io,hashlib,zipfile,re,collections
from pathlib import Path
from PIL import Image
root=Path('data/site-audit')
out=Path('output')
data=json.loads((root/'workbook-audit.json').read_text('utf8'))
assert data['revised']
rows=data['records']
groups=collections.defaultdict(list)
for r in rows:
    if r['matched']:groups[r['sha']].append(r)
def part(v):
    return re.sub(r'[^\w ,()-]','_',v.strip())[:58] or 'Unknown'
def table(name,head,body):
    text=io.StringIO()
    w=csv.writer(text)
    w.writerow(head)
    for row in body:w.writerow(["'"+v if isinstance(v,str) and v.lstrip().startswith(('=','-','+','@')) else v for v in row])
    z.writestr(name,text.getvalue().encode('utf-8-sig'),compress_type=zipfile.ZIP_DEFLATED)
def sort(r):return r['block'],r['site'],r['activity'],r['actual'],r['id']
def main(r):return r.get('representative',r['id'])==r['id']
dest=out/'RWHS-revised-photos.zip'
with zipfile.ZipFile(dest.with_suffix('.part'),'w',allowZip64=True) as z:
    for sha,items in groups.items():
        r=next(r for r in items if main(r))
        src=root/'originals'/sha
        b=src.read_bytes()
        if hashlib.sha256(b).hexdigest()!=sha:raise RuntimeError('Archive mismatch '+r['id'])
        with Image.open(io.BytesIO(b)) as im:ext=im.format.lower()
        shared=len({(x['block'],x['site']) for x in items})>1
        folder='Shared - verify assignment' if shared else '/'.join(['Photos',part(r['block']),part(r['site']),part(r['activity'])])
        path=folder+'/record-'+r['id']+'.'+ext
        z.writestr(path,b)
        for x in items:x['imagePath']=path
    fields='id block site activity structure shaft shafts latitude longitude pondLat pondLon offsetKm actual created imagePath representative repeatCount sha file tab row'.split()
    def records(name,rs):
        table(name,fields,([r.get(k,'') for k in fields] for r in sorted(rs,key=sort)))
    records('01-unique-photos.csv',[r for r in rows if main(r) and r['matched']])
    records('02-all-references.csv',rows)
    records('03-repeated-records.csv',[r for r in rows if r.get('representative')])
    records('04-unmatched.csv',[r for r in rows if not r['matched']])
    records('05-check-coordinates.csv',[r for r in rows if r.get('offsetKm',0)>1])
    summary=collections.defaultdict(list)
    for r in rows:summary[sort(r)[:3]].append(r)
    table('06-services.csv',['Block','Pond','Service','Source records','Distinct matched files here','Unmatched','Extra copies across project','Photo over 1 km from pond'],[list(keys)+[len(rs),len({r['sha'] for r in rs if r['matched']}),sum(not r['matched'] for r in rs),sum(not main(r) for r in rs),sum(r.get('offsetKm',0)>1 for r in rs)] for keys,rs in sorted(summary.items())])
    table('07-training-plan-only.csv',['Record','Simulation only','Planned minutes','Simulated team','Simulated lane','Note'],([r['id'],r['sim'],r['plannedMinutes'],r['team'],r['crew'],r['sourceCheck']] for r in rows))
    z.write(out/'pond-distances.csv','08-pond-distances.csv')
    z.writestr('READ ME.txt','One original file per verified SHA-256. See 02-all-references.csv for every site assignment. A representative ID is an index, not evidence of the true site. Cross-site files are held separately. Missing files are listed in 04-unmatched.csv. Offset is straight-line km from the pond register. Review distances above 1 km against source logs. Dates marked simulated are estimates only. No source file was altered.')
with zipfile.ZipFile(dest.with_suffix('.part')) as z:
    assert z.testzip() is None
    assert len([n for n in z.namelist() if n.startswith(('Photos/','Shared -'))])==len(groups)
dest.with_suffix('.part').replace(dest)
print('Verified archive',len(groups),len(summary),dest.stat().st_size)
