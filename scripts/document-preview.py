"""Read one already matched, local attachment. No Office automation or extraction."""
import io
import json
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

M = 1024 * 1024
PARTS = {'.odt': r'content\.xml', '.hwpx': r'Contents/section\d+\.xml', '.docx': r'word/document\.xml',
         '.xlsx': r'xl/(sharedStrings|worksheets/sheet\d+)\.xml',
         '.pptx': r'ppt/slides/slide\d+\.xml'}


def parts(file):
    strings = []
    with zipfile.ZipFile(file) as z:
        if len(z.filelist) > 4096:
            raise ValueError()
        names = [n for n in z.namelist() if re.fullmatch(PARTS[file.suffix.lower()], n)]
        if len(names) != len(set(names)):
            raise ValueError()
        budget = 16 * M
        for name in sorted(names, key=lambda n: int(re.search(r'\d+', n)[0]) if re.search(r'\d+', n) else -1):
            size = z.getinfo(name).file_size
            budget -= size
            if size > 8 * M or budget < 0:
                raise ValueError()
            data = z.read(name)
            if b'\x00' in data or b'<!DOCTYPE' in data or b'<!ENTITY' in data:
                raise ValueError()
            if name == 'content.xml':
                root = ET.fromstring(data)
                ns = '{urn:oasis:names:tc:opendocument:xmlns:text:1.0}'
                for node in root.iter():
                    if node.tag in (ns+'p', ns+'h'):
                        yield ''.join(node.itertext())
                continue
            # Read text only. Never resolve relationships or run formulas.
            cell = ''
            shared = []
            for event, elem in ET.iterparse(io.BytesIO(data), events=('start', 'end')):
                tag = elem.tag.rsplit('}', 1)[-1]
                if event == 'start':
                    if tag == 'c':
                        cell = elem.get('t', '')
                    continue
                value = elem.text or ''
                if name == 'xl/sharedStrings.xml':
                    if tag == 't':
                        shared.append(value)
                    if tag == 'si':
                        strings.append(''.join(shared))
                        shared.clear()
                elif tag == 't':
                    yield value
                elif tag == 'v' and name.startswith('xl/worksheets/'):
                    if cell == 's':
                        if value.isdecimal() and int(value) < len(strings):
                            yield strings[int(value)]
                    else:
                        yield value
                elem.clear()


def hwp(file):
    # Read only the embedded plain-text preview through IStorage and IStream.
    import ctypes as c
    ole = c.OleDLL('ole32')
    ptr = c.c_void_p
    storage, stream = ptr(), ptr()

    def method(obj, index, *types):
        address = c.cast(obj, c.POINTER(c.POINTER(ptr)))[0][index]
        return c.WINFUNCTYPE(c.c_long, ptr, *types)(address)

    ole.CoInitialize(None)
    try:
        ole.StgOpenStorage(str(file), None, 0x20, None, 0, c.byref(storage))
        open_stream = method(storage, 4, c.c_wchar_p, ptr, c.c_ulong, c.c_ulong, ptr)
        if open_stream(storage, 'PrvText', None, 0x10, 0, c.byref(stream)) < 0:
            return
        buf, count = c.create_string_buffer(M), c.c_ulong()
        if method(stream, 3, ptr, c.c_ulong, ptr)(stream, buf, M, c.byref(count)) >= 0:
            yield buf.raw[:count.value].decode('utf-16-le', 'replace')
    finally:
        for obj in (stream, storage):
            if obj.value:
                method(obj, 2)(obj)
        c.windll.ole32.CoUninitialize()


def chunks(file):
    ext = file.suffix.lower()
    if ext in PARTS:
        yield from parts(file)
    elif ext == '.txt':
        with file.open('rb') as f:
            data = f.read(M)
        if data.startswith((b'\xff\xfe', b'\xfe\xff')):
            yield data.decode('utf-16', 'replace')
        else:
            try:
                yield data.decode('utf-8-sig')
            except UnicodeDecodeError:
                yield data.decode('cp949', 'replace')
    elif ext == '.pdf':
        try:
            import fitz
        except ImportError:
            from pypdf import PdfReader
            pdf = PdfReader(str(file))
            for i in range(min(len(pdf.pages), 30)):
                yield pdf.pages[i].extract_text() or ''
        else:
            with fitz.open(str(file)) as pdf:
                if not pdf.is_pdf or pdf.needs_pass:
                    return
                for i in range(min(len(pdf), 30)):
                    yield pdf[i].get_text()
    elif ext == '.hwp' and os.name == 'nt':
        yield from hwp(file)
    else:
        raise ImportError()


def preview(request):
    file = Path(request['file'])
    term = request.get('term', '')
    if (not file.is_absolute() or str(file).startswith(('\\\\', '//')) or ':' in str(file)[2:]
            or not isinstance(term, str) or len(term) > 100 or not file.is_file()
            or file.resolve() != file or file.stat().st_size > 50 * M):
        return {'error': 'PREVIEW_FILE_INVALID'}
    out = io.StringIO()
    for chunk in chunks(file):
        out.write(chunk[:M] + ' ')
        if out.tell() >= (M if term else 4096):
            break
    text = ' '.join(out.getvalue().replace('\0', ' ').split())
    if not text:
        return {'error': 'PREVIEW_TEXT_UNAVAILABLE'}
    start = max(0, text.lower().find(term.lower()) - 220)
    result = {'text': text[start:start+900]}
    if term:
        result['matched'] = term.lower() in text.lower()
    return result


try:
    result = preview(json.loads(sys.stdin.buffer.read(16384)))
except ImportError:
    result = {'error': 'PREVIEW_UNSUPPORTED'}
except Exception:
    result = {'error': 'PREVIEW_UNAVAILABLE'}
sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode('utf-8', 'replace'))
