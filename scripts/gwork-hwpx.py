"""Portable HWPX operations. No job storage, Office automation or template data."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from xml.dom import minidom
import zipfile

HP = 'http://www.hancom.co.kr/hwpml/2011/paragraph'
M = 1024 * 1024
BLANK = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')


def require(condition, code):
    if not condition:
        raise ValueError(code)


def unpack(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        items = z.infolist()
        names = {i.filename.casefold() for i in items}
        require(len(names) == len(items) <= 4096 and sum(i.file_size for i in items) <= 64*M, 'PACKAGE_LIMIT_OR_DUPLICATE')
        for i in items:
            require(not (i.flag_bits & 1) and not re.search(r'(^/|\\|:|(?:^|/)\.\.(?:/|$))', i.filename), 'UNSAFE_MEMBER')
        require({'mimetype','contents/header.xml','contents/content.hpf','contents/section0.xml'} <= names
                and z.read('mimetype').strip() == b'application/hwp+zip', 'NOT_HWPX')
        require(not any('signature' in n or n.endswith('/encryption.xml') for n in names), 'PROTECTED_DOCUMENT')
        files = {i.filename: z.read(i) for i in items}
        for name, raw in files.items():
            if name.lower().endswith(('.xml', '.hpf')):
                require(b'\0' not in raw and not re.search(br'<!DOCTYPE|<!ENTITY', raw, re.I), 'UNSAFE_XML')
                require(not re.search(br'<(?:\w+:)?encryption-data\b', raw, re.I), 'PROTECTED_DOCUMENT')
        return files, items


def is_tag(node, name):
    return node.namespaceURI == HP and node.localName == name


def children(node, name):
    return [x for x in node.childNodes if is_tag(x, name)]


def ancestor(node, name):
    while node is not None and not is_tag(node, name):
        node = node.parentNode
    return node


def records(files):
    paths = sorted((n for n in files if re.fullmatch(r'Contents/section[0-9]+\.xml', n)),
                   key=lambda n: int(n[16:-4]))
    require(paths, 'NO_SECTIONS')
    docs, rows, tables = {}, [], {}
    for path in paths:
        require(len(files[path]) <= 8*M, 'SECTION_LIMIT')
        doc = docs[path] = minidom.parseString(files[path])
        for table in doc.getElementsByTagNameNS(HP, 'tbl'):
            tables[table] = len(tables)
        for index, p in enumerate(doc.getElementsByTagNameNS(HP, 'p')):
            # Never include a nested table's text in its enclosing paragraph.
            texts = [x for r in children(p, 'run') for x in children(r, 't')]
            parts = [''.join(c.data if c.nodeType in (3, 4) else '\ufffc' for c in x.childNodes) for x in texts]
            item = dict(section=int(path[16:-4]), paragraph=index, text=''.join(parts))
            cell = ancestor(p, 'tc')
            if cell is not None:
                addr = children(cell, 'cellAddr')
                require(len(addr) == 1, 'BAD_CELL')
                item.update(table=tables[ancestor(cell, 'tbl')], row=int(addr[0].getAttribute('rowAddr')),
                            col=int(addr[0].getAttribute('colAddr')))
            rows.append((item, p, texts, parts, path))
    return docs, rows


def string(x):
    return isinstance(x, str) and len(x) <= 8192 and not re.search(r'[\x00-\x1f\ud800-\udfff\ufffe\uffff]', x)


def unique(pairs):
    d = dict(pairs)
    require(len(d) == len(pairs), 'DUPLICATE_KEY')
    return d


def edit(files, items, docs, rows, plan, digest):
    require(type(plan) is dict and set(plan) <= {'replace','cells','sha256'}, 'INVALID_PLAN')
    require(plan.get('sha256', digest) == digest, 'SOURCE_CHANGED')
    repl, cells = plan.get('replace', []), plan.get('cells', [])
    require(type(repl) is list and type(cells) is list and (repl or cells)
            and len(repl) <= 64 and len(cells) <= 2000, 'INVALID_PLAN')
    for op in repl:
        require(type(op) is dict and set(op) == {'old','new','count'} and op['old'] and
                string(op['old']) and string(op['new']) and type(op['count']) is int and op['count'] > 0, 'INVALID_REPLACE')
    targets = {}
    for op in cells:
        require(type(op) is dict and set(op) == {'table','row','col','expected','text'} and
                string(op['expected']) and string(op['text']), 'INVALID_CELL')
        key = tuple(op[k] for k in ('table','row','col'))
        require(all(type(n) is int and n >= 0 for n in key) and key not in targets, 'INVALID_CELL')
        targets[key] = op

    counts, touched, found = [0]*len(repl), set(), set()
    for item, p, texts, parts, path in rows:
        key = tuple(item.get(k) for k in ('table','row','col'))
        cell = targets.get(key)
        original = item['text']
        # Match all requested literals simultaneously, never cascade replacements.
        matches = []
        for i, op in enumerate(repl):
            pos = original.find(op['old'])
            while pos >= 0:
                counts[i] += 1
                require(counts[i] <= op['count'] and len(matches) < 10000, 'COUNT_MISMATCH')
                matches.append((pos, pos+len(op['old']), op['new']))
                pos = original.find(op['old'], pos+1)
        if not matches and not cell:
            continue
        sub = ancestor(p, 'subList')
        require(not sub or sub.getAttribute('lineWrap') != 'SQUEEZE', 'SQUEEZED_TEXT')
        require(all(c.nodeType == 3 for x in texts for c in x.childNodes), 'INLINE_CONTROL')
        if cell:
            require(key not in found and not matches and original == cell['expected'], 'CELL_MISMATCH')
            found.add(key)
            runs = children(p, 'run')
            require(len(runs) == 1 and len(texts) <= 1 and
                    all(is_tag(c,'t') for c in runs[0].childNodes if c.nodeType == 1), 'COMPLEX_CELL')
            if not texts:
                prefix = runs[0].prefix
                texts.append(runs[0].appendChild(p.ownerDocument.createElementNS(HP, prefix+':t' if prefix else 't')))
            new = [cell['text']]
        else:
            new, last = parts[:], len(original)
            for start, end, replacement in sorted(matches, reverse=True):
                require(end <= last, 'OVERLAPPING_MATCH')
                last, offset = start, 0
                affected = []
                for j, part in enumerate(parts):
                    left, right = max(0,start-offset), min(len(part),end-offset)
                    if left < right:
                        new[j] = new[j][:left]+('' if affected else replacement)+new[j][right:]
                        affected.append(texts[j].parentNode)
                    offset += len(part)
                    if offset >= end:
                        break
                if len(affected)>1:
                    runs = children(p,'run')
                    span = runs[runs.index(affected[0]):runs.index(affected[-1])+1]
                    require(len({r.getAttribute('charPrIDRef') for r in span})==1 and
                            all(is_tag(x,'t') for r in span for x in r.childNodes if x.nodeType == 1), 'SPLIT_RUN')
        for x, value in zip(texts, new):
            if x.firstChild:
                x.firstChild.data = value
            else:
                x.appendChild(p.ownerDocument.createTextNode(value))
        item['text'] = ''.join(new)
        for cache in children(p, 'linesegarray'):
            p.removeChild(cache)
        touched.add(path)
    require(counts == [op['count'] for op in repl], 'COUNT_MISMATCH')
    require(found == targets.keys(), 'CELL_NOT_FOUND')
    for path in touched:
        files[path] = docs[path].toxml(encoding='utf-8')
    # Keep manifest targets intact but never ship an outdated thumbnail or preview.
    for path in files:
        if path.lower() == 'preview/prvtext.txt':
            files[path] = '\r\n'.join(x[0]['text'] for x in rows)[:32768].encode()
        if path.lower() == 'preview/prvimage.png':
            files[path] = BLANK
    buf = io.BytesIO()
    with zipfile.ZipFile(buf,'w') as z:
        for info in items:
            z.writestr(info, files[info.filename])
    data = buf.getvalue()
    verified, _ = unpack(data)
    require(verified == files and [r[0] for r in records(verified)[1]] == [r[0] for r in rows], 'VERIFY_FAILED')
    return data, dict(replaced=counts, cells=len(found), verified=True)


def read_hwp(source):
    """Convert only a copy. Keep the original digest separate from the temporary package."""
    require(sys.platform == 'win32', 'HANCOM_CONVERTER_REQUIRED')
    script = Path(__file__).resolve().with_name('convert-hanword.ps1')
    shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    require(script.is_file() and shell.is_file(), 'HANCOM_RUNTIME_MISSING')
    with tempfile.TemporaryDirectory(prefix='gwork-hwp-') as folder:
        output = Path(folder) / 'inspect.hwpx'
        try:
            proc = subprocess.run(
                [str(shell), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
                 '-File', str(script), '-InputFile', str(source.absolute()), '-OutputFile', str(output)],
                stdin=subprocess.DEVNULL, capture_output=True, timeout=115,
                creationflags=subprocess.CREATE_NO_WINDOW)
        except subprocess.TimeoutExpired:
            raise ValueError('HANCOM_CONVERSION_TIMEOUT') from None
        if proc.returncode:
            for code in ('HANCOM_CONVERTER_REQUIRED', 'HANCOM_CONVERSION_TIMEOUT',
                         'UNSAFE_DOCUMENT_FOLDER', 'UNSAFE_INPUT_FILE', 'INPUT_COPY_CHANGED'):
                if code.encode() in proc.stderr:
                    raise ValueError(code)
            raise ValueError('HANCOM_CONVERSION_FAILED')
        require(output.is_file() and output.stat().st_size <= 64*M, 'HANCOM_OUTPUT_INVALID')
        data = output.read_bytes()
        receipt = json.loads(proc.stdout.decode('utf-8-sig'))
        require(receipt.get('ok') is True and receipt.get('verified') == 'package_xml'
                and receipt.get('sha256','').lower() == hashlib.sha256(data).hexdigest(),
                'HANCOM_OUTPUT_INVALID')
        return data


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command',required=True)
    read = sub.add_parser('inspect')
    read.add_argument('--contains',default='')
    read.add_argument('--table',type=int)
    read.add_argument('--offset',type=int,default=0)
    read.add_argument('--limit',type=int,default=40)
    write = sub.add_parser('edit')
    for cmd in (read,write):
        cmd.add_argument('source',type=Path)
    write.add_argument('output',type=Path)
    args = parser.parse_args()
    suffix = args.source.suffix.lower()
    require(suffix in ('.hwpx','.hwp') and args.source.is_file() and args.source.stat().st_size<=64*M,'INPUT_REQUIRED')
    require(suffix!='.hwp' or args.command=='inspect','HWP_EDIT_REQUIRES_COPY')
    data = args.source.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if suffix == '.hwp':
        data = read_hwp(args.source)
        require(hashlib.sha256(args.source.read_bytes()).hexdigest()==digest,'SOURCE_CHANGED')
    files, items = unpack(data)
    docs, rows = records(files)
    if args.command == 'inspect':
        require(0<=args.offset and 1<=args.limit<=200,'INVALID_PAGE')
        hits = [x[0] for x in rows if args.contains in x[0]['text'] and
                (args.table is None or x[0].get('table') == args.table)]
        page = hits[args.offset:args.offset+args.limit]
        return dict(sha256=digest, total=len(hits), items=[
            x if len(x['text'])<=512 else dict(x,text=x['text'][:512],truncated=True) for x in page])
    require(args.output.suffix.lower()=='.hwpx','OUTPUT_REQUIRED')
    raw = sys.stdin.buffer.read(M+1)
    require(len(raw)<=M,'PLAN_LIMIT')
    plan = json.loads(raw.decode('utf-8-sig'),object_pairs_hook=unique)
    output, result = edit(files, items, docs, rows, plan, digest)
    require(args.source.read_bytes()==data,'SOURCE_CHANGED')
    with args.output.open('xb') as f:
        try:
            f.write(output)
            f.flush()
        except OSError:
            f.close()
            args.output.unlink(missing_ok=True)
            raise
    require(args.output.read_bytes()==output,'OUTPUT_CHANGED')
    return result


if __name__ == '__main__':
    try:
        print(json.dumps(dict(ok=True, **main()), ensure_ascii=False))
    except Exception as error:
        code = 'OUTPUT_EXISTS' if isinstance(error,FileExistsError) else 'INVALID_PACKAGE_OR_INPUT'
        if type(error) is ValueError and re.fullmatch('[A-Z_]+',str(error)):
            code = str(error)
        hints = {
            'HANCOM_CONVERTER_REQUIRED':'./scripts/setup-hancom.ps1',
            'HANCOM_RUNTIME_MISSING':'./scripts/setup-runtime.ps1 -Check',
            'HWP_EDIT_REQUIRES_COPY':'./scripts/convert-hanword.ps1 -InputFile <source.hwp> -OutputFile <copy.hwpx>',
            'HANCOM_CONVERSION_FAILED':'Check the source format, password protection and Hancom converter.',
            'HANCOM_CONVERSION_TIMEOUT':'Check for a Hancom prompt before retrying.',
        }
        print(json.dumps(dict(ok=False,code=code,**({'hint':hints[code]} if code in hints else {}))))
        sys.exit(1)
