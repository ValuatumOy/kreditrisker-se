"""Build a verified, dated company-status snapshot and a rebuild queue from Bolagsverket."""
import argparse
from datetime import date, datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import tempfile
import urllib.request
import zipfile
import time

URL = 'https://vardefulla-datamangder.bolagsverket.se/bolagsverket/bolagsverket_bulkfil.zip'
HEADER = ['organisationsidentitet', 'namnskyddslopnummer', 'registreringsland', 'organisationsnamn', 'organisationsform', 'avregistreringsdatum', 'avregistreringsorsak', 'pagandeAvvecklingsEllerOmstruktureringsforfarande', 'registreringsdatum']
ROW = re.compile(rb'^"([0-9]{10})\$ORGNR-IDORG";')
EVENT = re.compile(r'\|([A-Z]+)-AVOMFO\$(\d{4}-\d\d-\d\d)')
OTHER = {'FUOL', 'FUOT', 'DEOL', 'DEOT', 'GROM', 'OM', 'RES', 'AC'}


def parse_status(ended, procedures, registry_date):
    if ended:
        when = date.fromisoformat(ended).isoformat()
        if when > registry_date:
            raise ValueError('Future deregistration date')
        return {'code': 'deregistered', 'since': when}
    matches = list(EVENT.finditer(procedures))
    if ''.join(m[0] for m in matches) != procedures:
        raise ValueError('Unrecognised registry procedure notation')
    events = {}
    for match in matches:
        code, when = match[1], date.fromisoformat(match[2]).isoformat()
        if code in events or when > registry_date:
            raise ValueError('Duplicate procedure or future date')
        events[code] = when
    if set(events) - OTHER - {'KK', 'LI', 'FR'}:
        raise ValueError('Unknown procedure code')
    for code, result in [('KK', 'bankruptcy'), ('LI', 'liquidation'), ('FR', 'reconstruction')]:
        if code in events:
            return {'code': result, 'since': events[code]}
    return {'code': 'other' if events else 'registered'}


def planned_status(row, entry, registry_date):
    if row.get('ss', '') > registry_date or ((row.get('sr') or {}).get('source') == 'bolagsverket-foretagsinformation' and ((row.get('sr') or {}).get('registeredAt') or (row.get('sr') or {}).get('retrievedAt', '')) > registry_date):
        return row['st'], row.get('ss')
    code = entry['code']
    if code in ('registered', 'other'):
        code = 'active' if row['st'] == 'active' else 'unknown'
    return code, entry.get('since')


def prepare(index, archive, registry_date, today):
    issued = date.fromisoformat(registry_date)
    if issued > today or (today-issued).days > 14:
        raise ValueError('Registry date is future or older than 14 days')
    rows = {}
    with index.open(encoding='utf-8-sig') as file:
        for line in file:
            row = json.loads(line)
            if row.get('syn'):
                raise ValueError('Synthetic data cannot be combined with registry data')
            org = row['o']
            if not re.fullmatch(r'\d{10}', org) or org in rows or not row['p'].startswith('/foretag/'+org+'/'):
                raise ValueError('Invalid or duplicate index company')
            rows[org] = row
    if not rows:
        raise ValueError('Empty company index')
    entries = {}
    with zipfile.ZipFile(archive) as z, z.open('bolagsverket_bulkfil.txt') as file:
        version = z.getinfo('bolagsverket_bulkfil.txt').date_time[:3]
        if date(*version) != issued:
            raise ValueError('ZIP member date differs from registry date')
        if file.readline().decode('utf-8-sig').strip().split(';')[:len(HEADER)] != HEADER:
            raise ValueError('Unexpected Bolagsverket header')
        for line in file:
            match = ROW.match(line)
            if not match:
                continue
            org = match[1].decode('ascii')
            if org not in rows:
                continue
            if org in entries:
                raise ValueError('Duplicate company in register '+org)
            # Status fields precede free-text fields, which contain unescaped quotes and newlines.
            fields = line[1:].split(b'";"', 9)
            if len(fields) != 10:
                raise ValueError('Incomplete register row '+org)
            entries[org] = parse_status(fields[5].decode('ascii'), fields[7].decode('ascii'), registry_date)
    absent = [org for org, row in rows.items() if row.get('sm') is True and org not in entries]
    if absent:
        raise ValueError('Public companies absent from register: '+str(len(absent)))
    if not entries:
        raise ValueError('No matching registry records')
    queue = []
    for org, entry in entries.items():
        row = rows[org]
        code, since = planned_status(row, entry, registry_date)
        if (row['st'], row.get('ss')) != (code, since):
            priority = 1 if code == 'bankruptcy' else 2 if row['st'] == 'bankruptcy' else 3
            queue.append((priority, org))
    checksum = hashlib.sha256()
    with archive.open('rb') as raw:
        for block in iter(lambda: raw.read(1024 * 1024), b''):
            checksum.update(block)
    digest = checksum.hexdigest()
    snapshot = {'schemaVersion': 1, 'registryDate': registry_date, 'retrievedAt': today.isoformat(), 'sha256': digest, 'entries': entries}
    return snapshot, [o for _, o in sorted(queue)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--index', type=Path, required=True)
    parser.add_argument('--registry', type=Path, required=True)
    parser.add_argument('--registry-date')
    parser.add_argument('--download', action='store_true')
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--companies', type=Path, required=True)
    args = parser.parse_args()
    if args.download:
        import email.utils
        for attempt in range(3):
            pending_name = None
            try:
                req = urllib.request.Request(URL, headers={'User-Agent': 'Kreditrisker.se company status sync'})
                with urllib.request.urlopen(req, timeout=60) as response:
                    if response.status != 200:
                        raise ValueError('Expected full register download')
                    issued = email.utils.parsedate_to_datetime(response.headers['Last-Modified']).date().isoformat()
                    if args.registry_date and args.registry_date != issued:
                        raise ValueError('Registry download version differs from requested date')
                    expected = int(response.headers['Content-Length'])
                    received = 0
                    with tempfile.NamedTemporaryFile(dir=args.registry.parent, delete=False) as pending:
                        pending_name = Path(pending.name)
                        while block := response.read(1024*1024):
                            received += pending.write(block)
                    if received != expected:
                        raise ValueError('Register response was truncated')
                with zipfile.ZipFile(pending_name) as checked:
                    if checked.testzip() is not None:
                        raise ValueError('Register ZIP integrity failed')
                pending_name.replace(args.registry)
                args.registry_date = issued
                break
            except Exception:
                if pending_name is not None:
                    pending_name.unlink(missing_ok=True)
                if attempt == 2:
                    raise
                time.sleep(2**attempt)
    if not args.registry_date:
        parser.error('--registry-date is required when using a local ZIP')
    snapshot, queue = prepare(args.index, args.registry, args.registry_date, datetime.now(timezone.utc).date())
    for target, payload in [(args.output, json.dumps(snapshot, separators=(',', ':'))), (args.companies, '\n'.join(queue)+'\n' if queue else '')]:
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf8', dir=target.parent, delete=False) as pending:
            pending.write(payload)
            name = Path(pending.name)
        name.replace(target)
    print(f'Verified {len(snapshot["entries"])} register companies, queued {len(queue)} changed profiles, dated {args.registry_date}')


if __name__ == '__main__':
    main()
