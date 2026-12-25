"""Cuts the shop's fonts from the published originals. See README.md in this folder."""
import argparse
import hashlib
import io
import json
import tarfile
import urllib.request
import zipfile
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).parent
OUTPUT = HERE.parent.parent / 'app/assets/fonts'
ESTEDAD = 'https://registry.npmjs.org/@fontsource-variable/estedad/-/estedad-5.3.1.tgz'
MIKHAK = 'https://github.com/aminabedi68/Mikhak/releases/download/3.4/Mikhak-v3.4.zip'
WEIGHTS = (400, 850)

FILES = {
    'estedad.woff2': {
        'source': (ESTEDAD, 'package/files/estedad-arabic-wght-normal.woff2'),
        'sha256': 'e0efecd488020d6c82fe6fe11c9473d0b5c474c1adac739c6b6ff677a2d6cce1',
        'characters': ['persian'], 'axes': {'wght': WEIGHTS},
    },
    'estedad-punctuation.woff2': {
        'source': (ESTEDAD, 'package/files/estedad-latin-wght-normal.woff2'),
        'sha256': 'e593cc01586f3fb22e30ac9c4be8f1071a879ac195ab3a71813d717eee3b2eaf',
        'characters': ['punctuation'], 'axes': {'wght': WEIGHTS},
    },
    'estedad-latin.woff2': {
        'source': (ESTEDAD, 'package/files/estedad-latin-wght-normal.woff2'),
        'sha256': 'e593cc01586f3fb22e30ac9c4be8f1071a879ac195ab3a71813d717eee3b2eaf',
        'characters': ['basic-latin', 'latin', 'punctuation'], 'axes': {'wght': WEIGHTS},
    },
    'mikhak.woff2': {
        'source': (MIKHAK, 'Mikhak-v3.4/webfonts/variable/Mikhak[DSTY,KSHD,wght].woff2'),
        'sha256': '18e507e1ae85db40fac1ae651655ebdf5b7ec990835328bdede753ce6654007a',
        'characters': ['persian', 'basic-latin', 'punctuation'], 'axes': {'wght': WEIGHTS, 'DSTY': 0, 'KSHD': 100},
    },
}

downloads = {}


def original(url, member, sha256):
    """Reads one file of an archive in memory. Nothing is unpacked to disk."""
    if url not in downloads:
        with urllib.request.urlopen(url, timeout=60) as response:
            downloads[url] = response.read()
    archive = io.BytesIO(downloads[url])
    if url.endswith('.zip'):
        data = zipfile.ZipFile(archive).read(member)
    else:
        data = tarfile.open(fileobj=archive).extractfile(member).read()
    found = hashlib.sha256(data).hexdigest()
    if found != sha256:
        raise SystemExit(f'{member} has SHA-256 {found}, expected {sha256}')
    return data


def code_points(lists):
    known = json.loads((HERE / 'characters.json').read_text())
    points = set()
    for item in (item for name in lists for item in known[name]):
        first, _, last = item.partition('-')
        points.update(range(int(first, 16), int(last or first, 16) + 1))
    return points


def build(name, spec):
    font = TTFont(io.BytesIO(original(*spec['source'], spec['sha256'])), recalcTimestamp=False)
    options = Options()
    options.layout_features = ['*']  # Joining, ligatures, marks and kerning must all survive.
    options.hinting = False
    options.notdef_outline = True
    options.name_IDs = ['*']  # Copyright and license stay in the file.
    options.drop_tables += ['vhea', 'vmtx', 'VVAR', 'meta']
    cutter = Subsetter(options)
    cutter.populate(unicodes=code_points(spec['characters']))
    cutter.subset(font)
    font = instantiateVariableFont(font, spec['axes'])
    font.flavor = 'woff2'
    font.save(OUTPUT / name)
    print(f'{name}: {(OUTPUT / name).stat().st_size} bytes, {len(font.getBestCmap())} characters')


PERSIAN = 'کاسه‌ها، چراغ‌ها و دفترهایی که هر روز به کار می‌آیند. دیدن همه‌ی کالاها و خرید آسان با ارسال به سراسر کشور ۱۲۳۴۵۶۷۸۹۰'
LATIN = 'Bowls, lamps and notebooks that you use every day. See all products and buy with delivery across the country 1234567890'


def width(font, text, weight):
    """Average advance in ems, with the joined forms of letters."""
    if 'fvar' in font:
        axes = {axis.axisTag: axis.defaultValue for axis in font['fvar'].axes}
        font = instantiateVariableFont(font, {**axes, 'wght': weight}, inplace=False)
    cmap, metrics = font.getBestCmap(), font['hmtx'].metrics
    forms = {}
    for record in font['GSUB'].table.FeatureList.FeatureRecord if 'GSUB' in font else []:
        if record.FeatureTag in ('init', 'medi', 'fina'):
            for index in record.Feature.LookupListIndex:
                for table in font['GSUB'].table.LookupList.Lookup[index].SubTable:
                    table = getattr(table, 'ExtSubTable', table)
                    if getattr(table, 'LookupType', 0) == 1:
                        forms.setdefault(record.FeatureTag, {}).update(table.mapping)
    ends_join = 'اأإآدذرزژوؤةء'
    joins = lambda a, b: a.isalpha() and b.isalpha() and a > '\u05ff' and a not in ends_join and b != 'ء'
    total = 0
    for index, letter in enumerate(text):
        before = index > 0 and joins(text[index - 1], letter)
        after = index + 1 < len(text) and joins(letter, text[index + 1])
        glyph = cmap.get(ord(letter))
        if glyph is None:
            continue
        form = {(True, True): 'medi', (True, False): 'fina', (False, True): 'init'}.get((before, after))
        total += metrics[forms.get(form, {}).get(glyph, glyph)][0]
    return total / font['head'].unitsPerEm / len(text)


def compare(paths):
    for path in paths:
        other = TTFont(path)
        for name, spec in FILES.items():
            if name == 'estedad-punctuation.woff2':
                continue
            own = TTFont(io.BytesIO(original(*spec['source'], spec['sha256'])))
            for label, text in (('persian', PERSIAN), ('latin', LATIN)):
                if ord(text[0]) not in own.getBestCmap() or ord(text[0]) not in other.getBestCmap():
                    continue
                weight = 700 if 'Bold' in Path(path).name else 400
                adjust = width(own, text, weight) / width(other, text, weight)
                units, line = own['head'].unitsPerEm, own['hhea']
                print(f'{name} {label} {weight}, over {Path(path).name}: size-adjust {adjust:.1%}, '
                      f'ascent-override {line.ascent / units / adjust:.1%}, descent-override {-line.descent / units / adjust:.1%}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--compare', nargs='+', metavar='FONT', help='only print how these fonts differ in width')
    chosen = parser.parse_args()
    if chosen.compare:
        compare(chosen.compare)
    else:
        for file, details in FILES.items():
            build(file, details)
