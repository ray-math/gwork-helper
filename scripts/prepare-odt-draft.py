"""Build a local draft from a trusted blank WXS form. No portal operations."""
import argparse, io, json, datetime
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

from xml.dom.minidom import parseString


def xml(blob):
    require(b'\0' not in blob and b'<!DOCTYPE' not in blob.upper() and b'<!ENTITY' not in blob.upper(), 'UNSAFE_XML')
    return parseString(blob.decode('utf-8-sig'))


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def one(items):
    a,=items
    return a
def make(raw, data):
    with ZipFile(io.BytesIO(raw)) as f:
        require(set(f.namelist()) == {'content.xml','styles.xml','settings.xml','meta.xml','META-INF/manifest.xml','mimetype'}, 'STANDARD_TEMPLATE_REQUIRED')
        require(len(f.infolist())==6 and sum(i.file_size for i in f.infolist())<8_000_000, 'TEMPLATE_SIZE')
        require(f.read('mimetype')==b'application/vnd.oasis.opendocument.text','ODT_REQUIRED')
        parts={k:f.read(k) for k in f.namelist()}
    t=xml(parts['content.xml'])
    def single(doc,tag):return one(doc.getElementsByTagName(tag))
    for label,val in [('결재제목',data['title']),('수신',data['recipient'])]:
        p=one(x for x in t.getElementsByTagName('text:bookmark') if '¡'+label+'¡' in x.getAttribute('text:name')).parentNode
        span=single(p,'text:span')
        require(not span.childNodes and isinstance(val,str) and val.strip(), 'EMPTY_FIELD_REQUIRED')
        span.appendChild(t.createTextNode(val))
    start=single(t,'text:bookmark-start');end=single(t,'text:bookmark-end')
    orig=start.parentNode.parentNode
    require(orig is end.parentNode.parentNode and orig.parentNode is single(t,'office:text')
                                    and len(start.parentNode.childNodes)==2 and len(orig.childNodes)==1
                                    and len(orig.parentNode.childNodes)==3, 'BLANK_BODY_REQUIRED')
    require(not any(k in parts['content.xml'] for k in [b'OfficialBasic',b'CleanText',b'GulimChe']), 'STYLE_CONFLICT')
    def add(parent, tag, attrs):
        node=t.createElement(tag)
        for k,v in attrs.items(): node.setAttribute(k,v)
        parent.appendChild(node)
        return node
    for key,ns in [('style','style'),('fo','xsl-fo-compatible'),('svg','svg-compatible')]:
        t.documentElement.setAttribute('xmlns:'+key,'urn:oasis:names:tc:opendocument:xmlns:'+ns+':1.0')
    add(single(t,'office:font-face-decls'),'style:font-face',{'style:name':'GulimChe','svg:font-family':'굴림체'})
    styles=single(t,'office:automatic-styles')
    ref=one(data['related'])
    d=datetime.date.fromisoformat(ref['date'])
    require(ref['agency'] and ref['number'] and isinstance(data['body'],list) and data['body']
            and all(isinstance(v,str) and v.strip() and '\n' not in v for v in data['body'])
            and not data.get('attachments'), 'PARAGRAPHS_ONLY')
    lines=[f"1. 관련: {ref['agency']}-{ref['number']}({d.year}. {d.month}. {d.day}.)",*data['body']]
    require(not lines[-1].rstrip().endswith('끝.'),'END_ADDED_AUTOMATICALLY')
    paras=[]
    for i,line in enumerate(lines):
        name='OfficialBasic'+str(i)
        style=add(styles,'style:style',{'style:name':name,'style:family':'paragraph'})
        indent='1.65cm' if not i else '0.65cm'
        add(style,'style:paragraph-properties',{'fo:line-height':'123%','fo:margin-left':indent,'fo:text-indent':'-'+indent})
        add(style,'style:text-properties',{'style:font-name':'GulimChe','style:font-name-asian':'GulimChe','fo:font-size':'12pt','style:font-size-asian':'12pt'})
        p=t.createElement('text:p')
        p.setAttribute('text:style-name',name)
        span=add(p,'text:span',{})
        span.appendChild(t.createTextNode(line))
        paras.append(p)
    add(span,'text:s',{'text:c':'2'})
    span.appendChild(t.createTextNode('끝.'))
    first=paras[0].firstChild
    first.insertBefore(start,first.firstChild);paras[-1].lastChild.appendChild(end)
    for p in paras:orig.parentNode.insertBefore(p,orig)
    orig.parentNode.removeChild(orig)
    parts['content.xml']=t.toxml('utf-8')
    result=io.BytesIO()
    with ZipFile(result,'w',ZIP_DEFLATED) as f:
        f.writestr('mimetype',parts.pop('mimetype'),compress_type=ZIP_STORED)
        for k,v in parts.items():f.writestr(k,v)
    return result.getvalue()


def main():
    parser = argparse.ArgumentParser()
    for name in ('template', 'data', 'output'):
        parser.add_argument('--'+name, required=True, type=Path)
    args = parser.parse_args()
    out = args.output.resolve()
    require(out.suffix.lower()=='.odt' and not out.exists() and
            'handytmp' not in str(out).lower(), 'NEW_LOCAL_ODT_REQUIRED')
    data = json.loads(args.data.read_text(encoding='utf-8-sig'))
    raw = args.template.read_bytes()
    result=make(raw,data)
    with ZipFile(io.BytesIO(result)) as archive:
        doc=xml(archive.read('content.xml'))
        fields=doc.getElementsByTagName('text:span')
        values=[''.join(n.data for n in field.childNodes if n.nodeType==n.TEXT_NODE) for field in fields]
        require(data['title'] in values and data['recipient'] in values and
                values[-len(data['body']):]==[*data['body'][:-1],data['body'][-1]+'끝.'], 'VERIFY_FAILED')
    info={'localFieldsVerified':True}
    with out.open('xb') as f:
        f.write(result)
    print(json.dumps(dict(info, serverVerified=False, autoSend=None)))


if __name__ == '__main__':
    main()
