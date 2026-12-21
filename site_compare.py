"""Compare distinct portal sites. Identical files and visual candidates stay separate."""
import csv, datetime, itertools, json, os, re, sys, unicodedata
from collections import defaultdict
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
from scipy.fft import dctn
from site_audit import PHOTOS, ROOT, write, status

def key(name):
    return ' '.join(unicodedata.normalize('NFKC',name).casefold().split())

def describe(row):
    parts=row['file'].replace('\\','/').split('/')
    row['name']=parts[-1]
    row['activity']=row.get('activity') or 'Unclassified'
    row['structure']=row.get('structure') or ''
    row['filenameTime']=''
    if 'Activities' in parts:
        i=parts.index('Activities')
        if i+1<len(parts)-1:
            row['activity']=parts[i+1]
        if i+2<len(parts)-1:
            row['structure']=' / '.join(parts[i+2:-1])
    m=re.search(r'_(\d{8}_\d{6})(?:_\d+)?\.\w+$',row['name'])
    if m:
        try:
            row['filenameTime']=datetime.datetime.strptime(m[1],'%Y%m%d_%H%M%S').isoformat(' ')
        except ValueError:
            pass
    return key(row['block']),key(row['site'])

def feature(sha):
    thumb=ROOT/'previews'/(sha+'.jpg')
    cache=ROOT/'features'/(sha+'.npz')
    if cache.exists() and thumb.exists():
        with np.load(cache,allow_pickle=False) as f:
            return f['hashes'],f['pixels'],f['aspect'].item()
    with Image.open(PHOTOS/sha) as im:
        if im.width*im.height>80000000:raise ValueError('image too large')
        im.draft('RGB',(480,480))
        im=ImageOps.exif_transpose(im).convert('RGB')
        im.thumbnail((720,720))
        im.save(thumb,format='JPEG',quality=84)
        aspect=im.width/im.height
        gray=im.convert('L')
        # Compare both the whole frame and the scene away from camera captions.
        regions=[gray,gray.crop((0,round(im.height*.06),im.width,round(im.height*.72)))]
        pixels=np.array([np.asarray(region.resize((48,48),Image.Resampling.BILINEAR)) for region in regions])
        freq=dctn(pixels.astype(np.float32),axes=(-2,-1),norm='ortho')[:,:8,:8].reshape(2,64)
        hashes=np.packbits(freq>np.median(freq[:,1:],axis=1,keepdims=True),axis=1)
    temp=cache.with_suffix('.part')
    with temp.open('wb') as out:np.savez(out,hashes=hashes,pixels=pixels,aspect=aspect)
    os.replace(temp,cache)
    return hashes,pixels,aspect

def candidates(features, focus=None):
    if len(features)<2:return
    # A ZIP only needs new-to-new and new-to-archive comparisons.
    shas=list(features) if focus is None else sorted(features,key=lambda sha:sha not in focus)
    hashes=np.stack([features[k][0] for k in shas])
    aspect=np.array([features[k][2] for k in shas])
    bits=np.array([i.bit_count() for i in range(256)],dtype=np.uint8)
    for i,a in enumerate(shas):
        if focus is not None and a not in focus:break
        dist=bits[hashes[i+1:]^hashes[i]].sum(axis=2)
        hits=(dist.min(axis=1)<=10)&(np.abs(aspect[i+1:]/aspect[i]-1)<.045)
        for j in np.flatnonzero(hits)+i+1:
            b=shas[j]
            for region in [0,1]:
                if dist[j-i-1,region]>10:continue
                x=features[a][1][region].astype(np.float32)
                y=features[b][1][region].astype(np.float32)
                if min(x.std(),y.std())<8:continue
                mae=np.abs(x-y).mean()
                corr=np.mean((x-x.mean())*(y-y.mean()))/(x.std()*y.std())
                if corr>=.96 and mae<=19:
                    yield a,b,'Full frame' if region==0 else 'Scene region'
                    break

def compare(folder,data=None):
    if data is None:data=json.loads((folder/'inventory.json').read_text(encoding='utf8'))
    rows=data.pop('photos')
    incoming=data.get('incoming',0)
    grouped=defaultdict(list)
    sites=[]
    for i,r in enumerate(rows):
        sites.append(describe(r))
        grouped[r['sha']].append(i)
    groups=[]
    def relation(i,j):
        if 'PDF' in (rows[i].get('sourceType'),rows[j].get('sourceType')):return 'pdf'
        if not all(sites[i]) or not all(sites[j]):return 'unknown'
        if sites[i]==sites[j]:return 'same'
        return 'across' if sites[i][0]!=sites[j][0] else 'within'
    total_pairs=0
    def add(kind,pairs,method):
        nonlocal total_pairs
        found=[]
        for i,j in pairs:
            if incoming:
                if min(i,j)>=incoming:continue
                if i>=incoming:i,j=j,i
                if j<incoming and relation(i,j)=='same':continue
            elif relation(i,j) not in ('across','within'):continue
            total_pairs+=1
            if total_pairs>200000:raise ValueError('Over 200,000 pairs. Split the source into smaller batches.')
            found.append((i,j))
        pairs=found
        if not pairs:return
        members=sorted(set(itertools.chain.from_iterable(pairs)))
        groups.append(dict(id=len(groups)+1,kind=kind,method=method,records=members,pairs=pairs))
    focus={r['sha'] for r in rows[:incoming]} if incoming else None
    for indices in grouped.values():
        if len(indices)>1 and (not incoming or indices[0]<incoming):
            add('Exact',((i,j) for n,i in enumerate(indices) if not incoming or i<incoming for j in indices[n+1:]),'SHA-256')
    features={}
    data['unreadable']=[]
    for sub in ('previews','features'):(ROOT/sub).mkdir(exist_ok=True)
    for n,sha in enumerate(grouped):
        if n%50==0:status(state='Reading images',run=folder.name,done=n,total=len(grouped),photos=len(rows))
        try:features[sha]=feature(sha)
        except Exception as exc:data['unreadable'].append(dict(sha=sha,reason=type(exc).__name__))
    status(state='Comparing sites',run=folder.name,photos=len(rows))
    for a,b,region in candidates(features,focus):
        add('Similar',itertools.product(grouped[a],grouped[b]),region)
    stats={'photos':len(rows),'uniqueFiles':len(grouped),'sites':len(set(sites)),
           'listed':sum(len(v) for v in data['sites'].values()),'blocks':len(data['sites'])}
    if (folder/'coverage.json').exists():
        coverage=json.loads((folder/'coverage.json').read_text(encoding='utf8'))
        for entry in coverage:
            site=(key(entry['block']),key(entry['site']))
            entry['loaded']=sites.count(site)
            entry['exactGroups']=sum(g['kind']=='Exact' and any(sites[i]==site for i in g['records']) for g in groups)
        data['coverage']=coverage
        with (folder/'coverage.csv').open('w',encoding='utf-8-sig',newline='') as out:
            w=csv.writer(out)
            w.writerow(['Block','Site','Portal photos','Scanned photos','Exact groups across sites'])
            for e in coverage:
                w.writerow([e['block'],e['site'],e['listed'],e['loaded'],e['exactGroups']])
    for kind in ['Exact','Similar']:
        matches=[g for g in groups if g['kind']==kind]
        stats[kind+'Groups']=len(matches)
        stats[kind+'Pairs']=sum(len(g['pairs']) for g in matches)
        stats[kind+'Sites']=len({sites[i] for g in matches for i in g['records']})
        stats[kind+'CrossBlockPairs']=sum(relation(i,j)=='across' for g in matches for i,j in g['pairs'])
        for category in ('pdf','same','unknown','within'):
            stats[kind+category.title()+'Pairs']=sum(relation(i,j)==category for g in matches for i,j in g['pairs'])
    columns=['block','site','activity','structure','filenameTime','file','sha']
    if incoming:columns=['source','page',*columns]
    def safe(s):
        return "'"+s if s.lstrip().startswith(('=','+','-','@')) else s
    with (folder/'cross-site.csv').open('w',encoding='utf-8-sig',newline='') as out:
        w=csv.writer(out)
        w.writerow(['Group','Finding','Method','Location category']+[side+'_'+col for side in ['A','B'] for col in columns])
        for g in groups:
            for i,j in g['pairs']:
                w.writerow([g['id'],g['kind'],g['method'],relation(i,j)]+[safe(str(rows[k].get(col,''))) for k in [i,j] for col in columns])
    used={i for g in groups for i in g['records']}
    report=dict(run=folder.name,created=datetime.datetime.now().isoformat(),stats=stats,groups=groups,
                records={i:rows[i] for i in sorted(used)},**data)
    write(folder/'report.json',report)
    if not incoming:write(ROOT/'latest.json',{'run':folder.name})
    status(state='Complete',run=folder.name,**stats)
    print(stats,flush=True)

if __name__=='__main__':
    compare(ROOT/sys.argv[1])
