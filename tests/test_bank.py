import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from validate_bank import validate, resolve_modes, resolve_explanations, resolve_editorial

BANK = json.loads((ROOT / 'questions.json').read_text(encoding='utf-8'))
NEW = {'id': f'q{len(BANK)+1:04d}', 'category':'Наука и измерения', 'question':'Какое число обозначено в тестовой карточке для проверки валидатора?', 'answer':42,'unit':'ед.', 'fact':'Это тестовая запись, не для публикации.', 'source':'Тест', 'sourceUrl':'https://example.com/fixture','verifiedAt':'2026-01-01','factKey':'validator-test-fixture', 'mode':'general'}

class BankTests(unittest.TestCase):
    def test_explanations_preserve_bank(self):
        entries = json.loads((ROOT / 'fact-explanations.json').read_text(encoding='utf-8'))
        original = copy.deepcopy(BANK)
        resolved = resolve_explanations(BANK, entries)
        self.assertEqual(BANK, original)
        self.assertEqual(len(resolved), len(BANK))
        for before, after in zip(BANK, resolved):
            self.assertEqual({key: value for key, value in before.items() if key != 'fact'}, {key: value for key, value in after.items() if key not in {'fact', 'factSource', 'factSourceUrl'}})
            if before['id'] in entries:
                self.assertEqual(after['fact'], entries[before['id']]['fact'])
                self.assertEqual(after['factSourceUrl'], entries[before['id']]['sourceUrl'])
            else:
                self.assertEqual(before, after)
    def test_explanations_invalid(self):
        entries = json.loads((ROOT / 'fact-explanations.json').read_text(encoding='utf-8'))
        entry = next(iter(entries.values()))
        for changed in (dict(entry, fact='x'*251), dict(entry, sourceUrl='javascript:alert(1)'), dict(entry, verifiedAt='9999-01-01'), dict(entry, answer=1)):
            with self.assertRaises(ValueError):
                resolve_explanations(BANK, {BANK[0]['id']: changed})
        with self.assertRaises(ValueError):
            resolve_explanations(BANK, {'q999999': entry})
    def test_editorial_preserves_bank_and_compatibility_ids(self):
        editorial = json.loads((ROOT / 'question-editorial.json').read_text(encoding='utf-8'))
        resolved = resolve_modes(BANK, json.loads((ROOT / 'question-modes.json').read_text(encoding='utf-8')))
        original = copy.deepcopy(resolved)
        result = resolve_editorial(resolved, editorial)
        self.assertEqual(resolved, original)
        self.assertEqual([record['id'] for record in result], [record['id'] for record in BANK])
        self.assertEqual({record['id'] for record in result if record.get('excluded')}, set(editorial['excludedIds']))
        for before, after in zip(original, result):
            expected = dict(before, question=editorial['questionOverrides'].get(before['id'], before['question']))
            if before['id'] in editorial['excludedIds']:
                expected['excluded'] = True
            self.assertEqual(after, expected)
        self.assertGreaterEqual(sum(record['mode'] == 'kids' and not record.get('excluded') for record in result), 50)
        validate(BANK)
        validate(BANK + [NEW], BANK)

    def test_editorial_rejects_invalid_entries(self):
        resolved = resolve_modes(BANK, json.loads((ROOT / 'question-modes.json').read_text(encoding='utf-8')))
        first, second = BANK[:2]
        for bad in (
            {'excludedIds': ['q999999'], 'questionOverrides': {}},
            {'excludedIds': [first['id'], first['id']], 'questionOverrides': {}},
            {'excludedIds': [], 'questionOverrides': {'q999999': 'Новый вопрос?'}},
            {'excludedIds': [first['id']], 'questionOverrides': {first['id']: 'Новый вопрос?'}},
            {'excludedIds': [], 'questionOverrides': {first['id']: second['question']}},
            {'excludedIds': [], 'questionOverrides': {first['id']: ''}},
            {'excludedIds': [], 'questionOverrides': {}, 'answer': 7},
            {'excludedIds': [record['id'] for record in resolved if record['mode'] == 'kids'], 'questionOverrides': {}},
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                resolve_editorial(resolved, bad)

    def test_future_fact_length(self):
        with self.assertRaises(ValueError):
            validate(BANK + [dict(NEW, fact='x'*251)], BANK)
    def test_modes(self):
        mapping = json.loads((ROOT / 'question-modes.json').read_text(encoding='utf-8'))
        resolved = resolve_modes(BANK, mapping)
        self.assertEqual(len(resolved), len(BANK))
        self.assertEqual({record['id'] for record in resolved}, {record['id'] for record in BANK})
        self.assertGreater(sum(record['mode'] == 'nostalgia' for record in resolved), 0)
        self.assertGreater(sum(record['mode'] == 'modern' for record in resolved), 0)
        self.assertGreaterEqual(sum(record['mode'] == 'kids' for record in resolved), 50)
        self.assertEqual(resolve_modes(BANK + [dict(NEW, mode='kids')], mapping)[-1]['mode'], 'kids')
        self.assertEqual(resolve_modes(BANK + [dict(NEW, mode='modern')], mapping)[-1]['mode'], 'modern')
        with self.assertRaises(ValueError):
            resolve_modes(BANK, {'q999999': 'modern'})
    def test_reject_missing_or_invalid_mode(self):
        missing = dict(NEW)
        missing.pop('mode')
        with self.assertRaises(ValueError):
            validate(BANK + [missing], BANK)
        for mode in ('mixed', 'other', ['modern']):
            with self.assertRaises(ValueError):
                validate(BANK + [dict(NEW, mode=mode)], BANK)
    def test_accept_new_kids_card(self):
        validate(BANK + [dict(NEW, mode="kids")], BANK)
    def test_existing(self):
        validate(BANK)
    def test_append(self):
        validate(BANK + [NEW], BANK)
    def test_reject_modified(self):
        changed = copy.deepcopy(BANK)
        changed[0]['answer'] += 1
        with self.assertRaises(ValueError):
            validate(changed)
    def test_reject_deletion(self):
        with self.assertRaises(ValueError):
            validate(BANK[:-1], BANK)
    def test_reject_duplicate_question(self):
        with self.assertRaises(ValueError):
            validate(BANK + [dict(NEW, question=BANK[0]['question'].upper())])
    def test_reject_duplicate_id(self):
        with self.assertRaises(ValueError):
            validate(BANK + [dict(NEW, id=BANK[0]['id'])])
    def test_reject_missing_source(self):
        with self.assertRaises(ValueError):
            validate(BANK + [dict(NEW, sourceUrl='')])
    def test_reject_non_number(self):
        with self.assertRaises(ValueError):
            validate(BANK + [dict(NEW, answer='42')])
    def test_reject_changed_new_card(self):
        previous = BANK + [NEW]
        with self.assertRaises(ValueError):
            validate(BANK + [dict(NEW, answer=43)], previous)
    def test_reject_duplicate_fact_key(self):
        second = dict(NEW, id=f'q{len(BANK)+2:04d}', question='Тест второй записи с повторяющимся ключом факта?')
        with self.assertRaises(ValueError):
            validate(BANK + [NEW, second])

if __name__ == '__main__':
    unittest.main()
