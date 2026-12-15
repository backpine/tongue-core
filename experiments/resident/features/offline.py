"""Package the exact verified gallery and media for offline inspection."""
from pathlib import Path
import hashlib
import json
import os
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
alpha = os.environ.get('TONGUE_SUITE') == 'alpha'
suite = 'alpha' if alpha else 'features'
results = root / suite / 'results'
source = root / 'out' / suite
page = (source / 'index.html').read_text()
assert hashlib.sha256(page.encode()).hexdigest() == json.loads((results / 'publication.json').read_text())['sha256']
urls = json.loads((results / 'urls.json').read_text())
quality = json.loads((results / 'quality.json').read_text())
copies = json.loads((results / 'summary.json').read_text()).get('compatibility', {})
with zipfile.ZipFile(sys.argv[1], 'w', compression=zipfile.ZIP_STORED) as archive:
    for key, url in urls.items():
        file = source / (key + '.mp4')
        studio, side, *_ = key.split('-')
        metadata = copies[key] if key in copies else quality[studio][side]
        assert hashlib.sha256(file.read_bytes()).hexdigest() == metadata['sha256']
        assert page.count(url) == 1
        page = page.replace(url, file.name)
        archive.write(file, file.name)
    if alpha:
        for studio in json.loads((results / 'summary.json').read_text())['studios']:
            overlay = root / '.lab/alpha/media/originals' / studio['sourceHash']
            assert hashlib.sha256(overlay.read_bytes()).hexdigest() == studio['sourceHash']
            name = studio['key'] + '.webm'
            page = page.replace(studio['source'], name)
            archive.write(overlay, name)
    archive.writestr('index.html', page)
    for path in results.glob('*.json'):
        archive.write(path, 'results/' + path.name)
    archive.write(root / 'films/dial/assets/fonts/OFL-Inter.txt', 'OFL-Inter.txt')
with zipfile.ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None
