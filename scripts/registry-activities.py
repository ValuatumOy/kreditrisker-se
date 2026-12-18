"""Extract only published business activities. Never copy the following address field."""
import csv
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile


def extract(archive, snapshot, batch):
    companies = set()
    for line in batch.read_text(encoding="utf-8-sig").splitlines():
        if line.strip():
            companies.add(line.split("\t")[4].replace("-", "").strip())
    digest = hashlib.sha256()
    with archive.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != snapshot["sha256"]:
        raise ValueError("Activity and status sources differ")
    values = {}
    with zipfile.ZipFile(archive) as z, z.open("bolagsverket_bulkfil.txt") as source:
        if source.readline().decode("utf-8-sig").split(";")[9] != "verksamhetsbeskrivning":
            raise ValueError("Unexpected activity column")
        for line in source:
            org = line[1:11].decode("ascii", errors="ignore")
            if org not in companies:
                continue
            try:
                row = next(csv.reader([line.decode("utf-8")], delimiter=";", strict=True))
            except (csv.Error, UnicodeError):
                continue
            if len(row) != 11 or row[0] != org + "$ORGNR-IDORG" or org not in snapshot["entries"]:
                continue
            text = " ".join(row[9].split())
            if 10 < len(text) <= 1500 and not re.search(r"@|https?://|\d{6}[-+ ]?\d{4}|[<>]", text, re.I):
                values[org] = text
    return {"sha256": snapshot["sha256"], "values": values}


if __name__ == "__main__":
    archive, registry, batch, output = map(Path, sys.argv[1:])
    document = extract(archive, json.loads(registry.read_text(encoding="utf-8-sig")), batch)
    output.write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")
    print(f'Verified {len(document["values"])} registered business descriptions')
