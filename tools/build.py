"""Сборка автономного HTML и PWA; исходники не меняются."""
import hashlib
import json
import shutil
from pathlib import Path
from validate_bank import validate, resolve_modes, resolve_explanations, resolve_editorial

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / 'dist'
records = json.loads((ROOT / 'questions.json').read_text(encoding='utf-8'))
validate(records)
records = resolve_modes(records, json.loads((ROOT / 'question-modes.json').read_text(encoding='utf-8')))
explanations = json.loads((ROOT / 'fact-explanations.json').read_text(encoding='utf-8'))
records = resolve_explanations(records, explanations)
records = resolve_editorial(records, json.loads((ROOT / 'question-editorial.json').read_text(encoding='utf-8')))
active = [record for record in records if not record.get('excluded')]
page = (ROOT / 'index.html').read_text(encoding='utf-8')
stylesheet = (ROOT / 'styles.css').read_text(encoding='utf-8')
script = (ROOT / 'game.js').read_text(encoding='utf-8')
data = json.dumps(records, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
page = page.replace('__QUESTION_COUNT__', str(len(active)))
page = page.replace('<link rel="stylesheet" href="./styles.css">', '<style>\n' + stylesheet + '</style>')
page = page.replace('<script src="./game.js"></script>', '<script>\n' + script + '</script>')
page = page.replace('__QUESTION_BANK__', data)
assets = ['manifest.webmanifest','apple-touch-icon.png','icon-192.png','icon-512.png','share.png','robots.txt','_headers']
worker = (ROOT / 'sw.js').read_text(encoding='utf-8')
revision = hashlib.sha256(page.encode() + worker.encode() + b''.join((ROOT / asset).read_bytes() for asset in assets)).hexdigest()[:16]
DESTINATION.mkdir(exist_ok=True)
(DESTINATION / 'index.html').write_text(page, encoding='utf-8')
(DESTINATION / 'sw.js').write_text(worker.replace('__BUILD_REVISION__', revision), encoding='utf-8')
for asset in assets:
    shutil.copyfile(ROOT / asset, DESTINATION / asset)
(DESTINATION / '.nojekyll').touch()
(DESTINATION / 'build-info.json').write_text(json.dumps({'version':'1.9.2','revision':revision,'questions':len(active),'bankQuestions':len(records),'excludedQuestions':len(records)-len(active),'enhancedExplanations':sum(record['id'] in explanations for record in active),'bankEnhancedExplanations':len(explanations),'modes':{'mixed':len(active), **{mode:sum(record['mode'] == mode for record in active) for mode in ('nostalgia','modern','kids','general')}}}, indent=2)+'\n')
print(f'Сайт собран: {len(active)} активных вопросов из {len(records)}, ревизия {revision}')
