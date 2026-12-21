"""Independent archive integrity and known-source retrieval checks. No portal writes."""
from pathlib import Path
import json, tempfile, random, hashlib, itertools, collections
from PIL import Image
import site_compare as sc

def run():
    base=sc.ROOT
    run=json.loads((base/'latest.json').read_text())['run']
    folder=base/run
    rows=json.loads((folder/'inventory.json').read_text('utf8'))['photos']
    report=json.loads((folder/'report.json').read_text('utf8'))
    groups=collections.defaultdict(list)
    for i,r in enumerate(rows):groups[r['sha']].append(i)
    def loc(i):return tuple(sc.key(rows[i][k]) for k in ['block','site'])
    def pairs(cluster):return {tuple(sorted(p)) for p in itertools.combinations(cluster,2) if loc(p[0])!=loc(p[1])}
    truth=set()
    for sha,idx in groups.items():
        if len(idx)>1:
            raw=(sc.PHOTOS/sha).read_bytes()
            assert hashlib.sha256(raw).hexdigest()==sha
            truth.update(pairs(idx))
    actual={tuple(sorted(pair)) for g in report['groups'] if g['kind']=='Exact' for pair in g['pairs']}
    results=dict(snapshot=run,records=len(rows),unique=len(groups),exact_pairs=len(truth),false_positive=len(actual-truth),missed=len(truth-actual))
    print(results,flush=True)
    rng=random.Random(20261221)
    sample=rng.sample(sorted(groups),min(300,len(groups)))
    features={k:sc.feature(k) for k in sample}
    old=sc.ROOT,sc.PHOTOS
    try:
        with tempfile.TemporaryDirectory() as tmp:
            sc.ROOT=Path(tmp)
            sc.PHOTOS=Path(tmp)/'originals'
            for name in ['features','previews','originals']:(sc.ROOT/name).mkdir()
            for label in ('jpeg','footer'):
                copies={}
                for k in sample:
                    with Image.open(base/'previews'/(k+'.jpg')) as src:
                        im=src.convert('RGB')
                        if label=='footer':im.paste((235,235,235),(0,int(im.height*.80),im.width,im.height))
                        im.save(sc.PHOTOS/('copy'+k),'JPEG',quality=58)
                    copies['copy'+k]=sc.feature('copy'+k)
                hits={a for a,b,region in sc.candidates({**features,**copies},set(copies)) if a=='copy'+b}
                results[label]=dict(known_sources=len(sample),found=len(hits),recall_percent=round(100*len(hits)/len(sample),2))
                print(label,results[label],flush=True)
    finally:sc.ROOT,sc.PHOTOS=old
    results['limits']='Exact pairs check the saved archive. Visual checks measure retrieval of generated variants only, without independently labelled negatives or identity verification.'
    Path('output').mkdir(exist_ok=True)
    Path('output/quality-results.json').write_text(json.dumps(results,indent=2))
if __name__=='__main__':run()
