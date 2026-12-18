import importlib.util
import json
from datetime import date
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('registry', ROOT/'scripts/company-registry.py')
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)


class RegistryTest(unittest.TestCase):
    def test_precedence_and_dates(self):
        self.assertEqual(r.parse_status('', '|LI-AVOMFO$2026-10-01|KK-AVOMFO$2026-12-01', '2026-12-14'), {'code': 'bankruptcy', 'since': '2026-12-01'})
        self.assertEqual(r.parse_status('2026-12-02', '|KK-AVOMFO$2026-10-01', '2026-12-14'), {'code': 'deregistered', 'since': '2026-12-02'})
        self.assertEqual(r.parse_status('', '|FR-AVOMFO$2026-12-01', '2026-12-14')['code'], 'reconstruction')
        self.assertEqual(r.parse_status('', '|FUOL-AVOMFO$2026-12-01', '2026-12-14')['code'], 'other')
        for procedures in ['|ZZ-AVOMFO$2026-12-01', '|KK-AVOMFO$2026-12-31', '|KK-AVOMFO$2026-12-01|KK-AVOMFO$2026-12-02', 'garbage']:
            with self.assertRaises(ValueError):
                r.parse_status('', procedures, '2026-12-14')

    def test_removed_proceeding_requires_review(self):
        self.assertEqual(r.planned_status({'st': 'bankruptcy', 'ss': '2026-10-01'}, {'code': 'registered'}, '2026-12-14'), ('unknown', None))
        self.assertEqual(r.planned_status({'st': 'bankruptcy', 'ss': '2026-12-16'}, {'code': 'registered'}, '2026-12-14'), ('bankruptcy', '2026-12-16'))

    def test_full_matching_and_duplicates(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            idx = p/'index.jsonl'
            idx.write_text(json.dumps({'o': '5563686749', 'p': '/foretag/5563686749/test/', 'st': 'active', 'sm': True})+'\n', encoding='utf8')
            archive = p/'register.zip'
            row = '"5563686749$ORGNR-IDORG";"1";"SE-LAND";"Company";"AB-ORGFO";"";"";"|KK-AVOMFO$2026-12-01";"2000-01-01";"Free text with "quotes"\nand a newline";"address"\n'
            def write(data):
                with zipfile.ZipFile(archive, 'w') as z:
                    info = zipfile.ZipInfo('bolagsverket_bulkfil.txt', date_time=(2026, 12, 14, 3, 0, 0))
                    z.writestr(info, ';'.join(r.HEADER)+ ';verksamhetsbeskrivning;postadress\n'+data)
            write(row)
            manifest, queue = r.prepare(idx, archive, '2026-12-14', date(2026, 12, 18))
            self.assertEqual(queue, ['5563686749'])
            self.assertEqual(manifest['entries']['5563686749']['code'], 'bankruptcy')
            write(row+row)
            with self.assertRaisesRegex(ValueError, 'Duplicate'):
                r.prepare(idx, archive, '2026-12-14', date(2026, 12, 18))
            write('')
            with self.assertRaisesRegex(ValueError, 'absent'):
                r.prepare(idx, archive, '2026-12-14', date(2026, 12, 18))


if __name__ == '__main__':
    unittest.main()
