"""Import a review-only Excel plan. Never rewrite photos or captured_at."""
import argparse
import collections
import datetime as dt
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ORDER = ["Pre Survey", "Desilting", "Shaft Cleaning",
         "Filter Media Removal - Sand", "Filter Media Removal - Geo Textile",
         "Filter Media Removal - Grit", "Filter Media Removal - Boulder",
         "Filter Media Pouring - Boulder", "Filter Media Pouring - Grit",
         "Filter Media Pouring - Geo Textile", "Filter Media Pouring - Sand", "Recharge Test"]

def norm(s):
    return " ".join(str(s or "").casefold().split())

def stamp(s):
    try:
        return dt.datetime.fromisoformat(s)
    except (ValueError, TypeError):
        return None

def read_records(book):
    with zipfile.ZipFile(book) as z:
        shared = [''.join(e.itertext()) for e in ET.fromstring(z.read('xl/sharedStrings.xml'))] if 'xl/sharedStrings.xml' in z.namelist() else []
        root = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
        rows = []
        for row in root.findall('.//{*}sheetData/{*}row'):
            cells = {}
            for c in row.findall('{*}c'):
                col = re.match('[A-Z]+', c.get('r')).group()
                v = c.findtext('{*}v') or ''
                if c.get('t') == 's': v = shared[int(v)]
                elif c.get('t') == 'inlineStr': v = ''.join(c.itertext())
                cells[col] = v
            rows.append(cells)
    expected = ['RECORD_ID','BLOCK','SITE','ACTIVITY','URL','FILENAME','CAPTURED_AT','PLANNED_DATETIME']
    if not rows or [rows[0].get(chr(65+i)) for i in range(8)] != expected:
        raise ValueError('Expected the clean RWHS required-fields workbook.')
    return rows[1:]

def build(book, archive):
    source = read_records(book)
    index = json.loads((archive/'v3-index.json').read_text(encoding='utf8'))
    by_id = {}
    for sha, refs in index.items():
        for r in refs:
            key = str(r.get('id',''))
            if key in by_id: raise ValueError('Duplicate archive record ID: '+key)
            by_id[key] = (sha, r)
    result = {}
    structures = collections.defaultdict(list)
    sites = collections.defaultdict(list)
    for row in source:
        rid = row.get('A','')
        if not rid or rid in result: raise ValueError('Missing or duplicate Excel ID.')
        flags = []
        sha, record = by_id.get(rid, ('', {}))
        filename = re.split(r'[/\\]',record.get('file',''))[-1]
        available = bool(re.fullmatch('[a-f0-9]{64}',sha) and (archive/'originals'/sha).is_file())
        if not record: flags.append('Record absent from archive')
        if not available: flags.append('Original photo unavailable')
        if filename != row.get('F',''): flags.append('Filename differs')
        for field, col in [('block','B'),('site','C'),('activity','D')]:
            if norm(record.get(field)) != norm(row.get(col)): flags.append(field+' differs')
        plan = stamp(row.get('H',''))
        if not plan: flags.append('No readable simulated plan')
        else:
            end = dt.date(2026,7,7) if norm(row.get('D')) == 'post survey' else dt.date(2026,7,3)
            if not dt.date(2026,6,15) <= plan.date() <= end: flags.append('Plan outside project dates')
            if not dt.time(7) <= plan.time() <= dt.time(18): flags.append('Plan outside working hours')
        item = dict(id=rid, sha=sha if available else '', block=row.get('B',''), site=row.get('C',''),
                    activity=row.get('D',''), filename=row.get('F',''), capturedAt=row.get('G',''),
                    plannedAt=row.get('H',''), source='Simulated Excel plan', flags=flags)
        result[rid] = item
        if plan and record and not flags:
            sites[(norm(item['block']),norm(item['site']))].append((plan,item))
            if record.get('structure') and item['activity'] in ORDER:
                structures[(norm(item['block']),norm(item['site']),str(record['structure']),str(record.get('cycle','')))].append((plan,item))
    for events in structures.values():
        previous = None
        for time, item in sorted(events, key=lambda e: ORDER.index(e[1]['activity'])):
            stage = ORDER.index(item['activity'])
            if previous and stage > previous[0] and time < previous[1]:
                item['flags'].append('Planned stage order needs review')
            if previous is None or stage > previous[0] or time > previous[1]:
                previous = (stage,time)
    for events in sites.values():
        work = [time for time,item in events if norm(item['activity']) != 'post survey']
        for time,item in events:
            if norm(item['activity']) == 'post survey' and work and time.date() <= max(work).date():
                item['flags'].append('Post plan not after last non-post plan date at site')
    return result

if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('workbook', type=Path)
    p.add_argument('--archive', type=Path, default=Path('data/site-audit'))
    p.add_argument('--output', type=Path, default=Path('data/site-correction-plan.json'))
    args = p.parse_args()
    result = build(args.workbook, args.archive)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix('.tmp')
    temporary.write_text(json.dumps(result, ensure_ascii=False), encoding='utf8')
    temporary.replace(args.output)
    print(json.dumps(dict(records=len(result), withPhoto=sum(bool(r['sha']) for r in result.values()),
                          review=sum(bool(r['flags']) for r in result.values()))))
