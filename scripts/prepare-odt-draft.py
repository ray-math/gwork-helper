"""Build a local draft from a trusted blank WXS form. No portal operations."""
import argparse, io, json, datetime, hashlib, re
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


def prepare_files(data, source):
    require(isinstance(source, list), 'FILE_LIST_REQUIRED')
    files, labels, seen = [], [], set()
    for item in source:
        item = {'path': item} if isinstance(item, str) else item
        path = Path(item['path'])
        require(path.is_absolute() and not str(path).startswith(('\\\\','//')) and
                path.is_file() and not path.is_symlink() and path.resolve()==path, 'LOCAL_ATTACHMENT_REQUIRED')
        require(path.suffix.lower() in {'.hwp','.hwpx','.pdf','.xlsx','.docx','.pptx','.zip','.odt'}, 'UNSUPPORTED_ATTACHMENT')
        require(path.name.casefold() not in seen, 'DUPLICATE_ATTACHMENT')
        seen.add(path.name.casefold())
        with path.open('rb') as f:
            digestor = hashlib.sha256()
            for chunk in iter(lambda: f.read(1024*1024), b''):
                digestor.update(chunk)
            digest = digestor.hexdigest().upper()
        size = path.stat().st_size
        require(size and item.get('length', size)==size and item.get('sha256', digest)==digest,
                'ATTACHMENT_CHANGED')
        name = item.get('name', re.sub(r'^\[?붙임\s*\d+\]?[._)\s-]+','',path.stem))
        quantity = item.get('quantity','1부')
        require(isinstance(name,str) and name.strip()==name and name and not re.search(r'[\x00-\x1f]',name)
                and isinstance(quantity,str) and re.fullmatch(r'(?:각 )?[1-9]\d* *[가-힣]+',quantity),
                'INVALID_ANNEX')
        labels.append(dict(name=name,quantity=quantity))
        files.append(dict(path=str(path),length=size,sha256=digest))
    data['attachments'] = labels
    return files


def annex(data):
    items=data.get('attachments') or []
    return [('붙임' if i==1 else '') + ('\t'+str(i)+'. ' if len(items)>1 else '  ')+
            item['name']+' '+item['quantity']+'.' for i,item in enumerate(items,1)]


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
            and not any(re.match(r'^\s*붙임(?:\s{2,}|\s*\d+\.|\s*:)',v) for v in data['body']), 'PARAGRAPHS_ONLY')
    lines=[f"1. 관련: {ref['agency']}-{ref['number']}({d.year}. {d.month}. {d.day}.)",*data['body']]
    require(not lines[-1].rstrip().endswith('끝.'),'END_ADDED_AUTOMATICALLY')
    first_annex=len(lines)
    lines.extend(annex(data))
    paras=[]
    for i,line in enumerate(lines):
        name='OfficialBasic'+str(i)
        style=add(styles,'style:style',{'style:name':name,'style:family':'paragraph'})
        indent='1.65cm' if not i else '0.65cm'
        appendix=i>=first_annex
        if appendix:
            indent='1.27cm' if '\t' not in line else f'{1.69+0.212*len(str(i-first_annex+1)):.3f}cm'
        props=add(style,'style:paragraph-properties',{'fo:line-height':'123%','fo:margin-left':indent,'fo:text-indent':'-'+indent})
        if appendix and '\t' in line:
            stops=add(props,'style:tab-stops',{})
            add(stops,'style:tab-stop',{'style:position':'1.27cm','style:type':'left'})
        add(style,'style:text-properties',{'style:font-name':'GulimChe','style:font-name-asian':'GulimChe','fo:font-size':'12pt','style:font-size-asian':'12pt'})
        p=t.createElement('text:p')
        p.setAttribute('text:style-name',name)
        span=add(p,'text:span',{})
        if appendix:
            prefix,sep,rest=line.partition('\t' if '\t' in line else '  ')
            if prefix:span.appendChild(t.createTextNode(prefix))
            if sep=='\t':add(span,'text:tab',{})
            else:add(span,'text:s',{'text:c':'2'})
            line=rest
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
    parser.add_argument('--files', type=Path)
    args = parser.parse_args()
    out = args.output.resolve()
    require(out.suffix.lower()=='.odt' and not out.exists() and
            'handytmp' not in str(out).lower(), 'NEW_LOCAL_ODT_REQUIRED')
    data = json.loads(args.data.read_text(encoding='utf-8-sig'))
    require(args.files or not data.get('attachments'), 'FILE_LIST_REQUIRED')
    files=prepare_files(data,json.loads(args.files.read_text(encoding='utf-8-sig'))) if args.files else []
    raw = args.template.read_bytes()
    result=make(raw,data)
    with ZipFile(io.BytesIO(result)) as archive:
        doc=xml(archive.read('content.xml'))
        fields=doc.getElementsByTagName('text:span')
        def visible(n):
            if n.nodeType==n.TEXT_NODE:return n.data
            if n.nodeName=='text:s':return ' '*int(n.getAttribute('text:c') or 1)
            if n.nodeName=='text:tab':return '\t'
            return ''.join(visible(child) for child in n.childNodes)
        values=[visible(field) for field in fields]
        body_values=[visible(field) for field in fields if not field.parentNode.getElementsByTagName('text:bookmark')]
        expected=data['body']+annex(data)
        expected[-1]+='  끝.'
        require(data['title'] in values and data['recipient'] in values and
                len(body_values)==len(expected)+1 and body_values[1:]==expected, 'VERIFY_FAILED')
    targets={out:result}
    if args.files:
        for name,content in [('draft.json',data),('files.json',files)]:
            targets[out.with_name(name)]=json.dumps(content,ensure_ascii=False,indent=2).encode('utf8')
    created=[]
    try:
        for path,payload in targets.items():
            with path.open('xb') as f:
                created.append(path)
                f.write(payload)
            require(path.read_bytes()==payload, 'VERIFY_FAILED')
    except Exception:
        for path in created:path.unlink(missing_ok=True)
        raise
    info={'localFieldsVerified':True,'attachmentCount':len(files)}
    print(json.dumps(dict(info, serverVerified=False, autoSend=None)))


if __name__ == '__main__':
    main()
