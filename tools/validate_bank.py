"""Проверка структуры, неизменности и уникальности банка."""
import argparse
import datetime
import difflib
import hashlib
import json
import math
import re
import subprocess
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
BASE_COUNT = 301
BASE_HASH = '552342df50202b9319cb82714e8c5fee6700387c3200250138438e7d52b87dfa'
REQUIRED = {'id', 'category', 'question', 'answer', 'unit', 'fact'}
EXTRA = {'source', 'sourceUrl', 'verifiedAt', 'factKey'}
MODE_START = 312
QUESTION_MODES = {'general', 'nostalgia', 'modern', 'kids'}


def digest(records):
    return hashlib.sha256(json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def normalize(value):
    return re.sub(r'[^\w]+', ' ', unicodedata.normalize('NFKC', value).casefold().replace('ё', 'е')).strip()


def validate(records, previous=None):
    if not isinstance(records, list) or len(records) < BASE_COUNT:
        raise ValueError('Банк должен содержать не менее 301 карточки.')
    if digest(records[:BASE_COUNT]) != BASE_HASH:
        raise ValueError('Исходные 301 карточка изменены, удалены или переставлены.')
    if previous is not None and (len(records) < len(previous) or records[:len(previous)] != previous):
        raise ValueError('Банк должен только дополняться: предыдущие карточки изменены.')
    normalized = {}
    fact_keys = set()
    warnings = []
    for index, record in enumerate(records, 1):
        identifier = f'q{index:04d}'
        if not isinstance(record, dict) or not REQUIRED <= record.keys() or record.keys() - REQUIRED - EXTRA - {'mode'}:
            raise ValueError(f'{identifier}: некорректные поля')
        if index < MODE_START and 'mode' in record:
            raise ValueError(f'{identifier}: режим старой карточки определяется отдельной разметкой')
        if index >= MODE_START and (not isinstance(record.get('mode'), str) or record['mode'] not in QUESTION_MODES):
            raise ValueError(f'{identifier}: обязательное поле mode: general, nostalgia, modern или kids')
        if record['id'] != identifier:
            raise ValueError(f'{identifier}: нарушена последовательность ID')
        for field in REQUIRED - {'answer'}:
            if not isinstance(record[field], str) or not record[field].strip():
                raise ValueError(f'{identifier}: пустое поле {field}')
        answer = record['answer']
        if type(answer) not in (int, float) or not math.isfinite(answer):
            raise ValueError(f'{identifier}: ответ должен быть конечным числом')
        question = normalize(record['question'])
        if question in normalized:
            raise ValueError(f'{identifier}: повторяет {normalized[question]}')
        if index > BASE_COUNT:
            if not EXTRA <= record.keys() or any(not isinstance(record[field], str) or not record[field].strip() for field in EXTRA):
                raise ValueError(f'{identifier}: обязательны источник, URL, дата проверки и factKey')
            address = urlsplit(record['sourceUrl'])
            if address.scheme != 'https' or not address.hostname or address.username or address.password or any(character.isspace() for character in record['sourceUrl']):
                raise ValueError(f'{identifier}: нужен корректный HTTPS URL')
            date = datetime.date.fromisoformat(record['verifiedAt'])
            if date.isoformat() != record['verifiedAt'] or date > datetime.date.today():
                raise ValueError(f'{identifier}: некорректная дата проверки')
            if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)+', record['factKey']):
                raise ValueError(f'{identifier}: factKey должен быть стабильным ключом факта в kebab-case')
            if record['factKey'] in fact_keys:
                raise ValueError(f'{identifier}: повтор factKey')
            fact_keys.add(record['factKey'])
            if not re.search(r'[А-Яа-яЁё]', record['question']):
                raise ValueError(f'{identifier}: вопрос должен быть на русском')
            if previous is None or index > len(previous):
                for earlier, earlier_id in normalized.items():
                    similarity = difflib.SequenceMatcher(None, question, earlier, autojunk=False).ratio()
                    if similarity >= .85:
                        warnings.append(f'{identifier} / {earlier_id}: похожие формулировки ({similarity:.0%}), требуется смысловая проверка')
        normalized[question] = identifier
    return warnings


def resolve_modes(records, mapping):
    if not isinstance(mapping, dict):
        raise ValueError('Разметка режимов должна быть объектом JSON')
    legacy_ids = {record['id'] for record in records[:MODE_START - 1]}
    for identifier, mode in mapping.items():
        if identifier not in legacy_ids or not isinstance(mode, str) or mode not in {'nostalgia', 'modern'}:
            raise ValueError(f'{identifier}: некорректная разметка старой карточки')
    return [dict(record, mode=record.get('mode', mapping.get(record['id'], 'general'))) for record in records]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', help='Git SHA предыдущей опубликованной версии')
    arguments = parser.parse_args()
    previous = None
    if arguments.base and arguments.base != '0' * 40:
        if not re.fullmatch(r'[0-9a-f]{40,64}', arguments.base):
            raise ValueError('Некорректный SHA')
        previous = json.loads(subprocess.check_output(['git', 'show', f'{arguments.base}:questions.json'], cwd=ROOT, text=True))
    records = json.loads((ROOT / 'questions.json').read_text(encoding='utf-8'))
    warnings = validate(records, previous)
    resolve_modes(records, json.loads((ROOT / 'question-modes.json').read_text(encoding='utf-8')))
    for warning in warnings:
        print('REVIEW:', warning)
    print(f'OK: {len(records)} карточек, исходный банк сохранён. Похожих пар: {len(warnings)}. Проверка содержания источников выполняется отдельно.')


if __name__ == '__main__':
    main()
