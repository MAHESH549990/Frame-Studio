"""Read-only comparison of incoming records with completed local evidence sources."""
import csv, datetime, hashlib, io, json, os, re, sqlite3, sys, zipfile
from collections import Counter, defaultdict
from pathlib import Path
from PIL import Image
from site_audit import ROOT, PHOTOS, status, write
from site_compare import compare

MB=1024**2
def store(payload):
    sha=hashlib.sha256(payload).hexdigest()
    target=PHOTOS/sha
    if not target.exists():
        temp=target.with_suffix('.part')
        temp.write_bytes(payload)
        os.replace(temp,target)
    return sha

def location(file,meta):
    parts=[p for p in file.replace('\\','/').split('/') if p and p!='.']
    folders=parts[:-1]
    if 'Activities' in folders:folders=folders[:folders.index('Activities')]
    block,site='',''
    structured='Activities' in parts or len(folders)==2 or (len(folders)==3 and folders[0].lower().startswith('maintenance of rwhs'))
    if structured and len(folders)>=2 and 'rwhs' not in folders[-2].casefold():
        block,site=folders[-2:]
    # Explicit source folders take priority over OCR labels.
    return dict(block=block or meta.get('block') or '',site=site or meta.get('location') or meta.get('site') or '',
                activity=meta.get('activity') or meta.get('stage') or meta.get('filenameStage') or '',
                structure=meta.get('structure') or '')

def zip_rows(source,info):
    rows=[]
    with zipfile.ZipFile(source) as z:
        items=z.infolist()
        if len(items)>1200 or sum(i.file_size for i in items)>300*MB:
            raise ValueError('ZIP exceeds 1,200 entries or 300 MB expanded.')
        meta={}
        for item in items:
            if item.filename.lower()=='manifest.csv':
                if item.file_size>MB:raise ValueError('Manifest too large.')
                meta={m.get('file'):m for m in csv.DictReader(io.StringIO(z.read(item).decode('utf-8-sig')))}
        for item in items:
            if item.is_dir() or item.filename.lower()=='manifest.csv':continue
            if not item.filename.lower().endswith(('.jpg','.jpeg','.png','.webp')):
                info['skipped']+=1
                continue
            if item.file_size>25*MB or len(rows)>=1000:raise ValueError('Maximum 1,000 photos, each up to 25 MB.')
            file=item.filename
            raw=z.read(item)
            with Image.open(io.BytesIO(raw)) as image:
                if image.format not in ('JPEG','PNG','WEBP') or image.width*image.height>40000000:
                    raise ValueError('Unsupported photo format or size.')
                image.verify()
            rows.append(dict(file=file,sha=store(raw),**location(file,meta.get(file,{}))))
    return rows

def pdf_rows(source,info):
    import pymupdf
    rows=[]
    with pymupdf.open(stream=source.read_bytes(),filetype='pdf') as doc:
        if doc.needs_pass:raise ValueError('Choose an unlocked PDF.')
        if len(doc)>1000:raise ValueError('PDF exceeds 1,000 pages.')
        total=0
        info['pages']=len(doc)
        info['pagesWithoutPhotos']=[]
        for n,page in enumerate(doc,1):
            if n%10==1:status(state='Reading PDF',done=n,total=len(doc),photos=len(rows))
            # A repeated picture on different pages is a separate occurrence.
            seen=set()
            for entry in page.get_image_info(xrefs=True):
                xref=entry['xref']
                if xref in seen and xref:continue
                seen.add(xref)
                w,h=entry['width'],entry['height']
                if not xref or min(w,h)<64 or w*h>40000000:
                    info['skipped']+=1
                    continue
                if len(rows)>=3000:raise ValueError('PDF exceeds 3,000 pictures.')
                picture=doc.extract_image(xref)
                if not picture:
                    info['skipped']+=1
                    continue
                raw=picture['image']
                if picture['ext'] not in ('png','jpeg','jpg','webp'):
                    with Image.open(io.BytesIO(raw)) as im:
                        buf=io.BytesIO()
                        im.convert('RGB').save(buf,'PNG')
                        raw=buf.getvalue()
                total+=len(raw)
                if total>1024*MB:raise ValueError('Extracted PDF images exceed 1 GB.')
                rows.append(dict(file=f'Page {n} / image {xref}.'+picture['ext'],page=n,sha=store(raw),block='',site=''))
            if not rows or rows[-1]['page']!=n:info['pagesWithoutPhotos'].append(n)
    return rows

def reviews():
    dbpath=ROOT.parent/'studio.sqlite'
    if not dbpath.exists():return {}
    db=sqlite3.connect(dbpath.as_uri()+'?mode=ro',uri=True)
    result={}
    try:
        for pid,name,values in db.execute("SELECT p.id,p.name,p.result FROM rwhs_projects p LEFT JOIN rwhs_jobs j ON j.project_id=p.id WHERE j.state IS NULL OR j.state='complete' ORDER BY p.id DESC"):
            records=json.loads(values)
            if not records:continue
            missing={r['sha'] for r in records if re.fullmatch('[a-f0-9]{64}',r['sha']) and not (PHOTOS/r['sha']).exists()}
            if missing:
                raw=b''.join(r[0] for r in db.execute('SELECT payload FROM rwhs_archives WHERE project_id=? ORDER BY part_no',(pid,)))
                if raw:
                    with zipfile.ZipFile(io.BytesIO(raw)) as z:
                        for item in z.infolist():
                            if item.filename.lower().endswith(('.jpg','.jpeg','.png','.webp')) and item.file_size<=20*MB:
                                payload=z.read(item)
                                if hashlib.sha256(payload).hexdigest() in missing:store(payload)
            rows=[]
            for r in records:
                if not re.fullmatch('[0-9a-f]{64}',r['sha']):continue
                rows.append(dict(file=r['file'],sha=r['sha'],source=f'Review #{pid} · {name}',sourceType='Review',**location(r['file'],r)))
            result[pid]=rows
    finally:db.close()
    return result

def run(request):
    folder=ROOT/datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    folder.mkdir()
    status(state='Indexing saved reviews',run=folder.name)
    info=dict(errors=[],skipped=0)
    saved=reviews()
    project=request.get('project')
    if project:
        rows=saved.pop(project,[])
        name=rows[0]['source'] if rows else 'Review'
        kind='Review'
    else:
        source=Path(request['path'])
        name=request['name']
        kind='PDF' if name.lower().endswith('.pdf') else 'ZIP'
        rows=pdf_rows(source,info) if kind=='PDF' else zip_rows(source,info)
        for row in rows:row.update(source=name,sourceType=kind)
    if not rows:raise ValueError('No supported photos found. Choose a completed ZIP review or a PDF with embedded images.')
    info.update(incoming=len(rows),label=name,sourceType=kind,projectId=project)
    if not project:
        # Rechecking the very same upload should not match it against itself.
        digest=hashlib.sha256(source.read_bytes()).hexdigest()
        write(folder/'source.json',dict(digest=digest,rows=rows))
    write(folder/'label.json',dict(label=name,projectId=project))
    archive=[]
    seen=set()
    for past in sorted(ROOT.iterdir(),reverse=True):
        if not re.fullmatch(r'\d{8}-\d{6}',past.name) or not (past/'report.json').exists():continue
        if (past/'inventory.json').exists():
            for row in json.loads((past/'inventory.json').read_text('utf8'))['photos']:
                identity=(row['block'],row['site'],row['file'],row['sha'])
                if identity in seen:continue
                seen.add(identity)
                archive.append(dict(**row,sourceType='Portal',source='Portal · '+past.name))
        elif (past/'source.json').exists():
            content=json.loads((past/'source.json').read_text('utf8'))
            if content['digest'] in seen or (not project and content['digest']==digest):continue
            seen.add(content['digest'])
            archive.extend(content['rows'])
    for records in saved.values():archive.extend(records)
    info['sources']=dict(Counter(r['sourceType'] for r in archive))
    sites=defaultdict(set)
    for r in rows+archive:
        if r['block'] and r['site']:sites[r['block']].add(r['site'])
    info.update(photos=rows+archive,sites={b:sorted(v) for b,v in sites.items()})
    compare(folder,info)

if __name__=='__main__':
    try:run(json.loads(sys.stdin.readline()))
    except Exception as exc:
        message=str(exc)[:170] if isinstance(exc,ValueError) else 'Could not process source ('+type(exc).__name__+'). Check the file and audit dependencies.'
        status(state='Failed',message=message)
        sys.exit(1)
