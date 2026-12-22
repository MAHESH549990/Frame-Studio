"""Read the V6 workbook into a read-only photo catalog. Does not edit photos."""
import argparse,json,re,zipfile,xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlsplit

def load(book):
    result={}
    with zipfile.ZipFile(book) as z:
        shared=[''.join(e.itertext()) for e in ET.fromstring(z.read('xl/sharedStrings.xml'))] if 'xl/sharedStrings.xml' in z.namelist() else []
        rel={r.get('Id'):r.get('Target').lstrip('/') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
        sheets=ET.fromstring(z.read('xl/workbook.xml')).findall('.//{*}sheet')
        for sheet in sheets:
            if sheet.get('name') in ('POST SURVEY PLAN','PHOTO_PATH_AUDIT','READ ME'):continue
            target=rel[sheet.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')]
            root=ET.fromstring(z.read(target if target.startswith('xl/') else 'xl/'+target))
            rows=root.findall('.//{*}sheetData/{*}row')
            for i,row in enumerate(rows):
                cells={}
                for c in row.findall('{*}c'):
                    col=re.match('[A-Z]+',c.get('r'))[0]
                    v=c.findtext('{*}v') or ''
                    if c.get('t')=='s':v=shared[int(v)]
                    elif c.get('t')=='inlineStr':v=''.join(c.itertext())
                    cells[col]=v.strip()
                if i==0:
                    for col,name in {'A':'record_id','B':'block_name','C':'site_name','D':'activity','X':'PHOTO_URL','Z':'PROPOSED_DOWNLOAD_FILENAME'}.items():
                        if cells.get(col)!=name:raise ValueError('Unexpected header '+sheet.get('name')+' '+col)
                    if cells.get('M') not in ('SIMULATED_DATE','Actual_DATE') or cells.get('N') not in ('SIMULATED_TIME','Actual_TIME'):
                        raise ValueError('Unexpected date/time headers')
                    date_header,time_header=cells['M'],cells['N']
                    continue
                rid=cells.get('A','')
                if not rid:continue
                if not rid.isdigit() or rid in result:raise ValueError('Invalid or duplicate record ID')
                url=cells.get('X','')
                parsed=urlsplit(url)
                if parsed.scheme!='https' or parsed.hostname!='fmr.gdcgwms.com' or parsed.username or parsed.password or parsed.query or parsed.fragment:url=''
                result[rid]={'id':rid,'block':cells.get('B',''),'site':cells.get('C',''),'activity':cells.get('D',''),
                    'structure':cells.get('F',''),'shaft':cells.get('G',''),'recordedAt':cells.get('J',''),
                    'plannedDate':cells.get('M',''),'plannedTime':cells.get('N',''),'dateHeader':date_header,'timeHeader':time_header,'order':cells.get('R',''),
                    'url':url,'filename':cells.get('Z',''),'sourceStatus':cells.get('U','')}
    return list(result.values())

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('workbook',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
    rows=load(a.workbook)
    a.output.write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    print('Catalog records:',len(rows))
