"""Read RWHS training worksheets, match real photo bytes and audit both clocks separately."""
from pathlib import Path
import csv,math,argparse, collections, datetime as dt, json, os, re, zipfile, xml.etree.ElementTree as ET
from PIL import Image

HERE=Path(__file__).resolve().parent
ROOT=Path(os.environ.get('DATA_DIR') or HERE/'data')/'site-audit'
def norm(s):return re.sub('[^a-z0-9]','',str(s).casefold())
def stamp(value):
    try:return dt.datetime.fromisoformat(value)
    except (TypeError, ValueError):return None

def read_book(path):
    # The initial ChatGPT simulation is not a client source workbook.
    if Path(path).name.casefold() == 'rwhs_ai_fake_timestamp_training_simulation.xlsx':
        raise ValueError('Initial simulation workbook excluded. Use the client-revised workbook.')
    with zipfile.ZipFile(path) as z:
        if sum(e.file_size for e in z.infolist())>150_000_000:raise ValueError('Workbook too large')
        names=ET.fromstring(z.read('xl/workbook.xml')).findall('.//{*}sheet')
        rel={r.get('Id'):r.get('Target').lstrip('/') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
        shared=[''.join(s.itertext()) for s in ET.fromstring(z.read('xl/sharedStrings.xml'))] if 'xl/sharedStrings.xml' in z.namelist() else []
        sheets={}
        for sheet in names:
            target=rel[sheet.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')]
            root=ET.fromstring(z.read(target if target.startswith('xl/') else 'xl/'+target))
            rows=[]
            for row in root.findall('.//{*}row'):
                cells=['']*21
                for c in row.findall('{*}c'):
                    col=re.match('[A-Z]+',c.get('r'))[0]
                    if len(col)>1 or col>'U':continue
                    val=c.findtext('{*}v') or ''
                    if c.get('t')=='s':val=shared[int(val)]
                    if c.get('t')=='inlineStr':val=''.join(c.itertext())
                    cells[ord(col)-65]=val.strip()
                if any(cells):rows.append((int(row.get('r')),cells))
            sheets[sheet.get('name')]=rows
    if 'READ ME' in sheets and 'POST SURVEY PLAN' in sheets:
        data=[]
        for tab,records in sheets.items():
            if tab in ('READ ME','POST SURVEY PLAN'):continue
            fields=records[0][1]
            if fields[:5]!=['record_id','block_name','site_name','activity','photo'] or fields[14]!='SIMULATED_TIMESTAMP':raise ValueError('Unexpected revised tab '+tab)
            for n,row in records[1:]:
                data.append((tab,n,[row[i] for i in [0,1,2,3,4,5,6,11,15,16,14,9,10,19,20]]))
        total=next(int(r[1]) for n,r in sheets['READ ME'] if r[0]=='Total source photo records')
        if total!=len(data) or total!=len(set(r[0] for t,n,r in data)):raise ValueError('Record count or ID mismatch')
        return sheets,data
    for tab in sheets:sheets[tab]=[(n,row[:15]) for n,row in sheets[tab]]
    if not {'TRAINING NOTES','Summary'}<=sheets.keys():raise ValueError('Expected training notes and summary tabs.')
    totals={r[0]:int(r[1]) for n,r in sheets['Summary'][1:]}
    output=[]
    for tab,rows in sheets.items():
        if tab in ('Summary','TRAINING NOTES'):continue
        headers=rows[0][1]
        if headers[:5]!=['Record ID','Block','Site / Pond','Activity','Photo file path'] or 'SIMULATED' not in headers[10] or 'captured_at' not in headers[11]:
            raise ValueError('Unexpected fields in '+tab)
        if totals.get(tab)!=len(rows)-1:raise ValueError('Summary count mismatch in '+tab)
        for n,values in rows[1:]:output.append((tab,n,values))
    if totals['TOTAL']!=len(output) or len({r[0] for tab,n,r in output})!=len(output):raise ValueError('Check total or duplicate record IDs')
    return sheets,output

def photo_time(sha):
    try:
        with Image.open(ROOT/'originals'/sha) as im:
            ex=im.getexif()
            value=ex.get_ifd(34665).get(36867) or ex.get(36867)
            if value:return dt.datetime.strptime(value,'%Y:%m:%d %H:%M:%S').isoformat(' ')
    except Exception:pass
    return ''

MEDIA=['Shaft Cleaning']+['Filter Media '+action+' - '+layer for action,layers in [('Removal',['Sand','Geo Textile','Grit','Boulder']),('Pouring',['Boulder','Grit','Geo Textile','Sand'])] for layer in layers]
ORDER=MEDIA+['Recharge Test']
def timing(rows,clock,revised=False):
    # Photo times can flag possible conflicts but cannot prove work completion.
    groups=collections.defaultdict(list)
    sites=collections.defaultdict(list)
    for r in rows:
        when=stamp(r[clock])
        result=r[clock+'Check']={'issues':[]}
        if not when:result['issues'].append('No valid time');continue
        if not dt.time(7)<=when.time()<=dt.time(18):result['issues'].append('Outside 07:00–18:00')
        first,last=('2026-06-16','2026-07-02') if revised else ('2026-06-15','2026-07-03')
        if r['activity']=='Post Survey':first,last=('2026-07-03' if revised else first),'2026-07-07'
        if not first<=r[clock][:10]<=last:result['issues'].append('Outside project dates')
        if r['block']=='Unknown Block':result['issues'].append('Unverified site');continue
        site=(norm(r['block']),norm(r['site']))
        sites[site].append((when,r))
        if r['activity'] not in ORDER:continue
        if not r['structure']:
            result['issues'].append('Missing structure ID')
            continue
        groups[site+(r['structure'],)].append((when,r))
    for events in sites.values():
        pre=[t for t,r in events if r['activity']=='Pre Survey']
        work=[t for t,r in events if r['activity'] in ORDER+['Desilting']]
        for when,r in events:
            flags=r[clock+'Check']['issues']
            if r['activity'] in ORDER+['Desilting']:
                if not pre:flags.append('Missing pre-survey evidence')
                elif when<=min(pre):flags.append('Work at or before first pre-survey photo')
            if r['activity']=='Post Survey':
                if not pre:flags.append('Missing pre-survey evidence')
                elif when.date()<=max(pre).date():flags.append('Post-survey not after pre-survey day')
                if not work:flags.append('No dated site work')
                elif when.date()<=max(work).date():flags.append('Post-survey not after final work day')
    for events in groups.values():
        events.sort(key=lambda e:e[0])
        latest={stage:max((t for t,r in events if r['activity']==stage),default=None) for stage in MEDIA}
        refs={stage:[r['id'] for t,r in events if r['activity']==stage and t==last] for stage,last in latest.items() if last}
        previous=None
        for when,r in events:
            a=r['activity'];out=r[clock+'Check'];flags=out['issues']
            if previous:
                out['previous']=previous[1]['id']
                out['elapsed']=round((when-previous[0]).total_seconds()/60,2)
            previous=(when,r)
            if a.startswith('Filter Media Removal'):
                out['reference']=refs.get('Shaft Cleaning',[])
                if not latest['Shaft Cleaning']:flags.append('Missing shaft cleaning')
                elif latest['Shaft Cleaning']>=when:flags.append('Cleaning not before removal')
            if a in MEDIA[1:]:
                prev=MEDIA[MEDIA.index(a)-1]
                if not latest[prev]:flags.append('Missing prior stage · '+prev)
                elif latest[prev]>=when:flags.append('Check order · '+prev)
            if a=='Recharge Test':
                missing=[s for s in MEDIA if latest[s] is None]
                if missing:flags.append('Incomplete evidence · '+', '.join(missing))
                end=max((t for t in latest.values() if t),default=None)
                if end:
                    out['reference']=[rid for stage,ids in refs.items() if latest[stage]==end for rid in ids]
                    delta=(when-end).total_seconds()/60
                    out['gap']=round(delta,2)
                    if revised and delta<195:flags.append('Below revised planning gap of 195 min')
                    if delta<0:flags.append('Recharge before last cleaning or media photo')
                    elif delta<120:flags.append('Recharge gap below 120 min')
                    if not missing:out['assessment']='Too early' if delta<(195 if revised else 120) else 'Gap met'
                if missing:out['assessment']='Incomplete'
    # Simulated team markers only. Actual data has no confirmed crew assignments.
    if clock=='sim':
        teams=collections.defaultdict(list)
        for r in rows:
            when=stamp(r[clock])
            if when and r['team'] and r['block']!='Unknown Block':teams[(r['team'],r['crew'],when.date())].append((when,r))
        for events in teams.values():
            prev=None
            for t,r in sorted(events,key=lambda e:e[0]):
                if prev and norm(prev[1]['site'])!=norm(r['site']) and (t-prev[0]).total_seconds()<3600:
                    r['simCheck']['issues'].append('Simulated team lane changed site in under 60 min')
                prev=(t,r)

def reconcile(book,scan,hashes,prior=None):
    sheets,source=read_book(book)
    inventory=json.loads((ROOT/scan/'inventory.json').read_text('utf8'))
    blocks=collections.defaultdict(set)
    for block,sites in inventory['sites'].items():
        for name in sites:blocks[norm(name)].add(block)
    bysha=collections.defaultdict(list)
    for photo in inventory['photos']:
        if re.fullmatch('[a-f0-9]{64}',photo['sha']):bysha[photo['sha']].append(photo)
    exif={};rows=[]
    for tab,n,vals in source:
        rid,raw,site,activity,file,structure,shaft,size,team,crew,sim,actual,created,label,check=vals
        issues=[];block=raw or 'Unknown Block'
        if block=='Unknown Block' and len(blocks[norm(site)])==1:
            block=next(iter(blocks[norm(site)]))
        if block=='Unknown Block':issues.append('Block unresolved')
        elif block not in blocks[norm(site)]:issues.append('Source block differs from register')
        sha=hashes.get(file,'')
        live=bool(re.fullmatch('[a-f0-9]{64}',sha))
        if not live:
            issues.append('Photo unavailable · '+(sha or 'unchecked'))
            sha=(prior or {}).get(file,'')
            if sha not in bysha:sha=''
            if sha:issues.append('Using earlier file hash from duplicate review')
        matches=bysha.get(sha,[])
        same=[x for x in matches if norm(x['site'])==norm(site) and x['block']==block]
        candidates=[x for x in same if norm(x['file'].split('/Activities/')[-1].split('/')[0])==norm(activity)]
        if sha and not matches:issues.append('Image absent from saved inventory')
        elif matches and not same:issues.append('No match at stated site')
        elif same and not candidates:issues.append('Activity differs from export')
        elif len(candidates)>1:issues.append('Multiple records at matching activity')
        inferred=''
        filenameTime=''
        if len(candidates)==1:
            path=candidates[0]['file']
            m=re.search(r'/RWHS (\d+)/',path)
            if m:
                if not structure:inferred=m[1]
                elif int(m[1])!=int(structure):issues.append('Structure mismatch')
            m=re.search(r'_(\d{8}_\d{6})(?:_\d+)?\.\w+$',path)
            if m:
                try:filenameTime=dt.datetime.strptime(m[1],'%Y%m%d_%H%M%S').isoformat(' ')
                except ValueError:pass
        if sha and matches and sha not in exif:exif[sha]=photo_time(sha)
        original=exif.get(sha,'')
        if original and original!=actual:issues.append('EXIF differs from captured_at')
        if filenameTime and filenameTime!=actual:issues.append('Export filename differs from captured_at')
        if not stamp(actual):issues.append('Missing capture timestamp')
        if actual==created:issues.append('Capture equals database creation')
        if sha and len({(x['block'],x['site']) for x in matches})>1:issues.append('Same file at multiple sites')
        rows.append(dict(id=rid,tab=tab,row=n,raw=raw,block=block,site=site,activity=activity,file=file,sha=sha,
           sourceStructure=structure,structure=structure or inferred,shaft=shaft,team=team,crew=crew,sim=sim,actual=actual,created=created,training=label,
           live=live,original=original,filenameTime=filenameTime,issues=issues,matched=bool(matches),sameSite=bool(same),sameActivity=bool(candidates),
           matches=[p['file'] for p in matches],sourceCheck=check))
    revised='READ ME' in sheets
    for clock in ['actual','sim']:timing(rows,clock,revised)
    result=dict(source=book.name,tabs=list(sheets),scan=scan,records=rows,revised=revised)
    if revised:enrich(result,sheets)
    return result

def enrich(result,sheets):
    ponds={(p['block'],norm(p['site'])):p for p in json.loads((ROOT.parent/'ponds.json').read_text('utf8'))}
    raw={(tab,n):v for tab in sheets for n,v in sheets[tab]}
    buckets=collections.defaultdict(list)
    for row in result['records']:
        v=raw[row['tab'],row['row']]
        row.update(latitude=v[7],longitude=v[8],shafts=v[11],stageOrder=v[17],plannedMinutes=v[18])
        pond=ponds.get((row['block'],norm(row['site'])))
        if pond:
            row.update(pondLat=pond['lat'],pondLon=pond['lon'])
            try:
                lat,lon=map(math.radians,[float(v[7]),float(v[8])])
                a,b=map(math.radians,[pond['lat'],pond['lon']])
                h=math.sin((lat-a)/2)**2+math.cos(lat)*math.cos(a)*math.sin((lon-b)/2)**2
                km=12742*math.asin(math.sqrt(max(0,min(1,h))))
                row['offsetKm']=round(km,3)
                if km>1:row['issues'].append('Photo more than 1 km from registered pond')
            except ValueError:row['issues'].append('No usable photo coordinates')
        if row['sha']:buckets[row['sha']].append(row)
    for items in buckets.values():
        if len(items)<2:continue
        items.sort(key=lambda r:(not r['sameActivity'],not r['live'],int(r['id'])))
        for r in items:
            r['representative']=items[0]['id']
            r['repeatCount']=len(items)
    result['postPlan']=[v[:5] for n,v in sheets['POST SURVEY PLAN'][1:]]
    print('GPS review',sum(1 for r in result['records'] if r.get('offsetKm',0)>1))
    print('Groups',sum(len(g)>1 for g in buckets.values()),'copies',sum(len(g)-1 for g in buckets.values()))
    print('Main list by block',collections.Counter(r['block'] for r in result['records'] if r.get('representative',r['id'])==r['id']))
    print('Photo coordinates',sum(bool(r['latitude'] and r['longitude']) for r in result['records']))
    print('Sites',len(set((r['block'],r['site']) for r in result['records'] if r['block']!='Unknown Block')))

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('workbook',type=Path)
    ap.add_argument('--scan',default=json.loads((ROOT/'latest.json').read_text())['run'])
    ap.add_argument('--refresh',action='store_true')
    args=ap.parse_args()
    source=ROOT/'workbook-digests.json'
    if args.refresh:
        from workbook_photos import fetch
        fetch([r[4] for _,_,r in read_book(args.workbook)[1]],source)
    old=ROOT/'duplicate-review-digests.json'
    result=reconcile(args.workbook,args.scan,json.loads(source.read_text()),json.loads(old.read_text()) if old.exists() else {})
    output=HERE/'output';output.mkdir(exist_ok=True)
    try:result['previewFolder']=Path(os.path.relpath(ROOT/'previews',output)).as_posix()+'/'
    except ValueError:result['previewFolder']=(ROOT/'previews').resolve().as_uri()+'/'
    payload=json.dumps(result,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
    template=(HERE/'workbook-template.html').read_text('utf8')
    (output/('RWHS-revised-review.html' if result['revised'] else 'RWHS-workbook-review.html')).write_text(template.replace('/*DATA*/',payload),encoding='utf8')
    (ROOT/'workbook-audit.json').write_text(payload,encoding='utf8')
    rows=result['records']
    print('Rows',len(rows),'matches',sum(r['matched'] for r in rows),'site',sum(r['sameSite'] for r in rows),'activity',sum(r['sameActivity'] for r in rows))
    print('block filled',sum(r['block']!=r['raw'] for r in rows),'structure filled',sum(r['sourceStructure']!=r['structure'] for r in rows))
    print(collections.Counter(issue for r in rows for issue in r['issues']))
    for clock in ['actualCheck','simCheck']:
        print(clock,collections.Counter(r[clock].get('assessment','No ID') for r in rows if r['activity']=='Recharge Test'))
        print(collections.Counter(msg for r in rows for msg in r[clock]['issues']).most_common(10))
