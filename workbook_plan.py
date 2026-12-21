"""Export the revised 2026 workbook against a saved archive, retaining source bytes."""
import argparse, collections, csv, hashlib, io, json, os, re, subprocess, zipfile
from pathlib import Path
from PIL import Image
from workbook_audit import HERE, ROOT, reconcile

def table(rows, fields):
    output=io.StringIO()
    writer=csv.writer(output)
    writer.writerow(fields)
    def safe(v):
        return "'"+v if isinstance(v,str) and v.lstrip().startswith(('+','-','=','@')) else v
    for row in rows:
        writer.writerow([safe(row.get(f,'')) for f in fields])
    return output.getvalue().encode('utf-8-sig')

def part(v):
    return re.sub(r'[^\w ,()-]','_',v.strip())[:48] or 'Unknown'

def propose(rows):
    # A simulated lane gives capacity only. No assignment to a real worker is inferred.
    lanes=len({(r['team'],r['crew']) for r in rows if r['crew']}) or 1
    source=[dict(block=r['block'],location=r['site'] if r['block']!='Unknown Block' else '',
        structure=r['structure'],activity=r['activity'],file=r['file'],plannedDay=r['sim'][:10]) for r in rows]
    js="""
    const rows=JSON.parse(require('fs').readFileSync(0,'utf8'));
    const {inferStage}=require('./rwhs');
    for(const r of rows)r.stage=inferStage(r.activity);
    const settings={start:'2026-06-16',end:'2026-07-02',postEnd:'2026-07-07'};
    const result=require('./schedule-copies').build({id:'v3',result:JSON.stringify(rows),settings:JSON.stringify(settings)},{crews:Number(process.argv[1])});
    process.stdout.write(JSON.stringify(result));
    """
    plan=json.loads(subprocess.check_output(['node','-e',js,str(lanes)],cwd=HERE,input=json.dumps(source).encode()))
    for p in plan['items']:
        r=rows[p['index']]
        r.update(proposedStart=p['start'].replace('T',' '),proposedEnd=p['end'].replace('T',' '),planningLane=p['crew'])
        if p['stage']=='post' and not '2026-07-03'<=p['start'][:10]<='2026-07-07':
            raise ValueError('Post outside window')
    for p in plan['missing']:
        rows[p['index']]['review']=p['reason']
    return plan

def main(book,scan):
    cached=lambda name:json.loads((ROOT/name).read_text('utf8'))
    result=reconcile(book,scan,cached('workbook-digests.json'),cached('duplicate-review-digests.json'))
    if not result['revised']:raise ValueError('Revised workbook expected')
    rows=result['records']
    plan=propose(rows)
    groups=collections.defaultdict(list)
    for r in rows:
        if not re.fullmatch('[0-9]+',r['id']):raise ValueError('Invalid record ID')
        if r['matched']:groups[r['sha']].append(r)
        else:r['hold']='No saved file match'
        r['simulationChecks']=' | '.join(r['simCheck']['issues'])
        r['recordedChecks']=' | '.join(r['actualCheck']['issues'])
        r['sourceChecks']=' | '.join(r['issues'])
    out=HERE/'output';out.mkdir(exist_ok=True)
    dest=out/'RWHS-v3-planning.zip'
    entries={}
    with zipfile.ZipFile(dest.with_suffix('.part'),'w',allowZip64=True) as z:
        for digest,refs in groups.items():
            if not re.fullmatch('[0-9a-f]{64}',digest):raise ValueError('Bad digest')
            b=(ROOT/'originals'/digest).read_bytes()
            if hashlib.sha256(b).hexdigest()!=digest:raise ValueError('Archive mismatch')
            with Image.open(io.BytesIO(b)) as image:
                ext={'JPEG':'jpg','PNG':'png','WEBP':'webp'}[image.format]
            r=refs[0]
            if len(refs)>1 or len(r['matches'])>1:hold='Repeated file. Check site and activity assignments'
            elif not r['live'] or not r['sameActivity'] or 'Structure mismatch' in r['issues']:hold='Check archived link, site, structure and activity'
            elif not r.get('proposedStart'):hold=r['review']
            else:hold=''
            if hold:
                path='Review/record-'+r['id']+'.'+ext
            else:
                when=r['proposedStart'].replace(' ','_').replace('-','').replace(':','')+'00'
                path='/'.join(['Plan',part(r['block']),part(r['site']),'PLANNED_'+when+'_'+part(r['activity'])+'_'+r['id']+'.'+ext])
            for x in refs:x.update(imagePath=path,hold=hold)
            z.writestr(path,b)
            entries[path]=digest
        rows.sort(key=lambda r:(r.get('proposedStart','z'),r['block'],r['site'],r['id']))
        fields='id block site activity structure shaft actual sim proposedStart proposedEnd planningLane hold review imagePath file simulationChecks recordedChecks sourceChecks sha tab row'.split()
        for name,rs in [('01-planning.csv',rows),('02-review.csv',[r for r in rows if r['hold']]),('03-post-survey.csv',[r for r in rows if r['activity']=='Post Survey'])]:
            z.writestr(name,table(rs,fields),compress_type=zipfile.ZIP_DEFLATED)
        z.writestr('04-workload.csv',table(plan['daily'],['date','desilting','filterMedia','withinRange']))
        z.writestr('05-travel.csv',table(plan['trips'],['crew','from','to','start','end','minutes','distanceKm']))
        notes=['RWHS 2026 | Planning review',book.name,'Archive '+scan,
            'Image bytes and original timestamps are unchanged. One file per SHA-256. Review contains ambiguous or unscheduled images.',
            'actual = workbook captured_at (unverified). sim = source simulation. proposedStart / proposedEnd = estimated activity slot only, never a capture time.',
            'Schedule estimates use one lane per simulated crew, one cycle per site, one daily work slot per structure, and the middle of the v3 duration ranges.',
            'Maintenance 16 June to 2 July. Post survey 3 to 7 July, after all scheduled structures. Missing evidence must be checked before relying on the plan.',
            'An estimated time for a stage does not prove work occurred. Check 02-review.csv and the source flags, including pond distances.',
            plan['assumptions'],*plan['warnings']]
        z.writestr('Read me.txt','\n'.join(notes))
        result['previewFolder']=Path(os.path.relpath(ROOT/'previews',out)).as_posix()+'/'
        template=(HERE/'workbook-template.html').read_text('utf8')
        def render():
            return template.replace('/*DATA*/',json.dumps(result,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c'))
        (out/'RWHS-v3-review.html').write_text(render(),encoding='utf8')
        result['packed']=True
        z.writestr('Open review.html',render(),compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(dest.with_suffix('.part')) as z:
        if len(z.namelist())!=len(set(z.namelist())):raise ValueError('Path collision')
        for path in z.namelist():
            b=z.read(path)
            if path in entries and hashlib.sha256(b).hexdigest()!=entries[path]:raise ValueError('Export mismatch')
    dest.with_suffix('.part').replace(dest)
    index=collections.defaultdict(list)
    for r in rows:
        index[r['sha'] or 'unmatched'].append({f:r.get(f,'') for f in fields})
    (ROOT/'v3-index.json').write_text(json.dumps(index),encoding='utf8')
    print('Verified',len(entries),'planned',sum(p.startswith('Plan/') for p in entries),'held unique',sum(p.startswith('Review/') for p in entries),'rows',len(rows),'missing',sum(not r['matched'] for r in rows))
    print('Proposals',len(plan['items']),'workdays',plan['daily'])
    print('Post survey',collections.Counter(r.get('proposedStart','review')[:10] for r in rows if r['activity']=='Post Survey'))
    print('Warnings',len(plan['warnings']),dest.stat().st_size)

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('workbook',type=Path)
    ap.add_argument('--scan',required=True)
    args=ap.parse_args()
    main(args.workbook,args.scan)
