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
        if len(record['fact']) > 250:
            raise ValueError(f'{identifier}: пояснение длиннее 250 символов')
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


def resolve_explanations(records, explanations):
    if not isinstance(explanations, dict):
        raise ValueError('Пояснения должны быть объектом JSON')
    lookup = {record['id']: record for record in records}
    for identifier, entry in explanations.items():
        if identifier not in lookup:
            raise ValueError(f'{identifier}: неизвестная карточка пояснения')
        if not isinstance(entry, dict) or set(entry) != {'fact', 'source', 'sourceUrl', 'verifiedAt'}:
            raise ValueError(f'{identifier}: неверные поля пояснения')
        if any(not isinstance(value, str) or not value.strip() for value in entry.values()):
            raise ValueError(f'{identifier}: пустое поле пояснения')
        if len(entry['fact']) > 250 or normalize(entry['fact']) == normalize(lookup[identifier]['question']):
            raise ValueError(f'{identifier}: пояснение должно быть самостоятельным и не длиннее 250 символов')
        address = urlsplit(entry['sourceUrl'])
        if address.scheme != 'https' or not address.hostname or address.username or address.password or any(character.isspace() for character in entry['sourceUrl']):
            raise ValueError(f'{identifier}: нужен корректный HTTPS URL пояснения')
        date = datetime.date.fromisoformat(entry['verifiedAt'])
        if date.isoformat() != entry['verifiedAt'] or date > datetime.date.today():
            raise ValueError(f'{identifier}: некорректная дата проверки пояснения')
    return [dict(record, fact=explanations[record['id']]['fact'], factSource=explanations[record['id']]['source'], factSourceUrl=explanations[record['id']]['sourceUrl']) if record['id'] in explanations else dict(record) for record in records]


def resolve_modes(records, mapping):
    if not isinstance(mapping, dict):
        raise ValueError('Разметка режимов должна быть объектом JSON')
    legacy_ids = {record['id'] for record in records[:MODE_START - 1]}
    for identifier, mode in mapping.items():
        if identifier not in legacy_ids or not isinstance(mode, str) or mode not in {'nostalgia', 'modern'}:
            raise ValueError(f'{identifier}: некорректная разметка старой карточки')
    return [dict(record, mode=record.get('mode', mapping.get(record['id'], 'general'))) for record in records]


def resolve_editorial(records, editorial):
    """Apply owner-approved text overrides and archive flags without mutating the bank."""
    if not isinstance(editorial, dict) or set(editorial) != {'excludedIds', 'questionOverrides'}:
        raise ValueError('Некорректная редакторская разметка')
    lookup = {record['id']: record for record in records}
    excluded = editorial['excludedIds']
    overrides = editorial['questionOverrides']
    if (not isinstance(excluded, list) or any(not isinstance(identifier, str) or identifier not in lookup for identifier in excluded)
            or len(excluded) != len(set(excluded))):
        raise ValueError('Некорректные или повторяющиеся ID исключённых карточек')
    if not isinstance(overrides, dict):
        raise ValueError('Правки вопросов должны быть объектом JSON')
    for identifier, question in overrides.items():
        if (identifier not in lookup or identifier in excluded or not isinstance(question, str)
                or not question.strip() or question != question.strip() or not re.search(r'[А-Яа-яЁё]', question)):
            raise ValueError(f'{identifier}: некорректная редакторская правка')
    resolved = [dict(record, question=overrides.get(record['id'], record['question']),
                     **({'excluded': True} if record['id'] in excluded else {})) for record in records]
    # Check effective wording against the entire bank, including archived originals.
    originals = {normalize(record['question']): record['id'] for record in records}
    effective = {}
    for record in resolved:
        question = normalize(record['question'])
        identifier = record['id']
        if (question in effective or (question in originals and originals[question] != identifier)):
            raise ValueError(f'{identifier}: редакторская правка повторяет другой вопрос')
        effective[question] = identifier
    active = [record for record in resolved if not record.get('excluded')]
    if not active or any(not any(record.get('mode') == mode for record in active)
                         for mode in ('nostalgia', 'modern', 'kids')):
        raise ValueError('Редакторская разметка не должна оставлять режим без вопросов')
    return resolved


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
    resolved = resolve_modes(records, json.loads((ROOT / 'question-modes.json').read_text(encoding='utf-8')))
    resolved = resolve_explanations(resolved, json.loads((ROOT / 'fact-explanations.json').read_text(encoding='utf-8')))
    resolve_editorial(resolved, json.loads((ROOT / 'question-editorial.json').read_text(encoding='utf-8')))
    for warning in warnings:
        print('REVIEW:', warning)
    print(f'OK: {len(records)} карточек, исходный банк сохранён. Похожих пар: {len(warnings)}. Проверка содержания источников выполняется отдельно.')


if __name__ == '__main__':
    main()
