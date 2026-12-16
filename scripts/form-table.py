"""Read HWPX table coordinates or write checked plain-text changes to a new file."""
import base64
import io
import json
from pathlib import Path
import re
import sys
from xml.dom import minidom
from zipfile import ZipFile

M = 1024 * 1024
HP = 'http://www.hancom.co.kr/hwpml/2011/paragraph'
# Preserve the package's preview references without carrying old document data.
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')


def require(ok, code='FORM_INVALID'):
    if not ok:
        raise ValueError(code)


def local(name):
    p = Path(name)
    require(p.is_absolute() and not str(p).startswith(('\\\\', '//')) and ':' not in str(p)[2:]
            and p.suffix.lower() == '.hwpx' and '..' not in p.parts, 'FORM_PATH')
    for parent in (p, *p.parents):
        require(not parent.is_symlink() and not getattr(parent, 'is_junction', lambda: False)(), 'FORM_PATH')
    return p


def direct(node, tag):
    return [x for x in node.childNodes if x.namespaceURI == HP and x.localName == tag]


def tables(z):
    names = z.namelist()
    require(len(names) <= 2048 and len(set(names)) == len(names)
            and sum(i.file_size for i in z.infolist()) <= 48*M)
    require(z.read('mimetype').strip() == b'application/hwp+zip')
    require(all(not re.search(r'(^/|\\|:|(?:^|/)\.\.(?:$|/))', n) for n in names))
    sections = sorted((n for n in names if re.fullmatch(r'Contents/section\d+\.xml', n)),
                      key=lambda n: int(n[16:-4]))
    require(sections and sum(z.getinfo(n).file_size for n in sections) <= 8*M)
    docs, cells, index = {}, {}, 0
    for name in sections:
        raw = z.read(name)
        require(b'<!DOCTYPE' not in raw and b'\0' not in raw and b'<!ENTITY' not in raw)
        doc = docs[name] = minidom.parseString(raw.decode('utf-8-sig'))
        for table in doc.getElementsByTagNameNS(HP, 'tbl'):
            for row in direct(table, 'tr'):
                for cell in direct(row, 'tc'):
                    addr, = direct(cell, 'cellAddr')
                    key = (index, int(addr.getAttribute('rowAddr')), int(addr.getAttribute('colAddr')))
                    require(min(key) >= 0 and key not in cells and len(cells) < 5000)
                    runs = [run for sub in direct(cell, 'subList') for para in direct(sub, 'p')
                            for run in direct(para, 'run')]
                    nodes = [n for run in runs for n in direct(run, 't')]
                    old = ''.join(t.data for n in nodes for t in n.childNodes if t.nodeType == t.TEXT_NODE)
                    cells[key] = (old, name, runs, nodes, cell)
            index += 1
    require(cells, 'FORM_NO_TABLE')
    return docs, cells


def edit(z, docs, cells, changes):
    require(isinstance(changes, list) and 0 < len(changes) <= 500)
    changed = set()
    expected = {k: c[0] for k, c in cells.items()}
    used = set()
    for change in changes:
        require(set(change) == {'table','row','col','old','value'})
        key = tuple(change[n] for n in ('table','row','col'))
        require(all(type(i) is int for i in key) and key in cells and key not in used, 'FORM_BAD_CELL')
        used.add(key)
        old, name, runs, nodes, cell = cells[key]
        require(old == change['old'], 'FORM_STALE')
        value = change['value']
        require(isinstance(value, str) and len(value) <= 2000 and not re.search(r'[\x00-\x1f]', value))
        require(runs and not cell.getElementsByTagNameNS(HP, 'tbl')
                and all(not n.hasChildNodes() or all(t.nodeType == t.TEXT_NODE for t in n.childNodes) for n in nodes)
                and all(t.nodeType != t.ELEMENT_NODE or t in nodes for r in runs for t in r.childNodes),
                'FORM_COMPLEX_CELL')
        if not nodes:
            run = runs[0]
            nodes.append(run.appendChild(docs[name].createElementNS(HP, (run.prefix + ':' if run.prefix else '')+'t')))
        for node in nodes:
            for child in list(node.childNodes):
                node.removeChild(child)
        nodes[0].appendChild(docs[name].createTextNode(value))
        changed.add(name)
        expected[key] = value
    buf = io.BytesIO()
    with ZipFile(buf, 'w') as out:
        for info in z.infolist():
            name = info.filename
            data = z.read(info)
            if name in changed:
                data = docs[name].toxml(encoding='UTF-8')
            elif name.lower().startswith('preview/'):
                data = PNG if name.lower().endswith('.png') else b''
            out.writestr(name, data, compress_type=info.compress_type)
    data = buf.getvalue()
    with ZipFile(io.BytesIO(data)) as verify:
        require(not verify.testzip() and {k:c[0] for k,c in tables(verify)[1].items()} == expected, 'FORM_VERIFY')
    return data


def main(req):
    require(set(req) in ({'file'}, {'file','output','cells'}))
    src = local(req['file'])
    require(src.is_file() and src.stat().st_size <= 32*M, 'FORM_PATH')
    with ZipFile(src) as z:
        docs, cells = tables(z)
        if 'output' not in req:
            return dict(ok=True, cells=[dict(table=t,row=r,col=c,old=v[0]) for (t,r,c),v in cells.items()])
        dest = local(req['output'])
        require(not dest.exists(), 'FORM_EXISTS')
        data = edit(z, docs, cells, req['cells'])
    with dest.open('xb') as f:
        f.write(data)
    require(dest.read_bytes() == data, 'FORM_VERIFY')
    return dict(ok=True, file=str(dest), updated=len(req['cells']), verified=True)


if __name__ == '__main__':
    try:
        result = main(json.loads(sys.stdin.buffer.read(2*M)))
    except Exception as e:
        result = dict(ok=False, code=str(e) if re.fullmatch('FORM_[A-Z_]+', str(e)) else 'FORM_INVALID')
    print(json.dumps(result))
    sys.exit(0 if result['ok'] else 1)
