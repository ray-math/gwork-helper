"""Save one opened K-에듀파인 document from the local WXSClient handoff."""
from pathlib import Path
import hashlib, io, json, re, sys, time, zipfile
import xml.etree.ElementTree as ET

LIMIT = 50 * 1024 * 1024
sha = lambda data: hashlib.sha256(data).hexdigest()

def require(ok, code):
    if not ok:
        raise ValueError(code)

def local(path):
    return not path.is_symlink() and not getattr(path, 'is_junction', lambda:False)()

def identity(data, title, number):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = z.namelist()
        if (len(names)>2048 or len(set(names))!=len(names) or
            sum(i.file_size for i in z.infolist())>LIMIT or
            z.read('mimetype')!=b'application/vnd.oasis.opendocument.text'):
            return
        xml = z.read('content.xml')
        if b'<!DOCTYPE' in xml or len(xml)>12*1024*1024:
            return
        root = ET.fromstring(xml)
        paragraphs = [''.join(n.itertext()).strip() for n in root.iter('{urn:oasis:names:tc:opendocument:xmlns:text:1.0}p')]
        if title not in paragraphs or number not in paragraphs or z.testzip():
            return
        return paragraphs, sorted(sha(z.read(n)) for n in names if n.startswith('Pictures/'))

def save(folder, desktop, title, number, started, wait=0):
    require(title and number and title==title.strip() and title[-1]!='.' and
            not re.search(r'[<>:"/\\|?*\x00-\x1f]',title) and
            not re.match(r'^(con|prn|aux|nul|com\d|lpt\d)(\.|$)',title,re.I),'WXS_INVALID_NAME')
    require(local(folder) and local(desktop) and desktop.is_dir(), 'WXS_INVALID_PATH')
    end = time.monotonic()+wait
    selected = None
    while True:
        candidates = []
        for f in folder.glob('*.odt'):
            if not local(f) or not f.is_file():
                continue
            st = f.stat()
            if started-2 <= st.st_mtime <= started+120 and 0 < st.st_size <= LIMIT:
                candidates.append((st.st_mtime_ns, f))
        for _, f in sorted(candidates):
            try:
                data = f.read_bytes()
                if len(data)>LIMIT:
                    continue
                key = identity(data, title, number)
            except (OSError, KeyError, RuntimeError, zipfile.BadZipFile, ET.ParseError):
                continue
            if key:
                require(not selected or selected[0]==key, 'WXS_AMBIGUOUS')
                selected = selected or (key,data)
        if selected or time.monotonic()>=end:
            break
        time.sleep(.35)
    require(selected,'WXS_BODY_NOT_FOUND')
    data = selected[1]
    dest = desktop/title
    dest.mkdir(exist_ok=True)
    require(local(dest) and dest.resolve().parent==desktop.resolve(), 'WXS_INVALID_PATH')
    require(re.fullmatch(r'[^<>:"/\\|?*\x00-\x1f]+-\d+', number), 'WXS_INVALID_NAME')
    file = dest/f'({number} (본문)) {title}.odt'
    require(local(file),'WXS_INVALID_PATH')
    try:
        with file.open('xb') as out:
            out.write(data)
        created = True
    except FileExistsError:
        created = False
    require(file.stat().st_size==len(data) and sha(file.read_bytes())==sha(data), 'WXS_DESTINATION_CONFLICT')
    return dict(file=str(file), bytes=len(data), sha256=sha(data), verified=True, created=created)

if __name__=='__main__':
    try:
        arg=json.load(sys.stdin)
        print(json.dumps(save(Path(arg['folder']),Path(arg['desktop']),arg['title'],arg['number'],arg['started'],arg.get('wait',0))))
    except Exception as exc:
        print(json.dumps({'code':str(exc) if re.fullmatch('WXS_[A-Z_]+',str(exc)) else 'WXS_SAVE_FAILED'}))

