"""Independent Python oracle for producer-domain JSON: strings, nonnegative safe
integers, booleans, lists and objects only. Not a general floating-point JCS
implementation. UTF-16 key ordering and JSON escaping are independent of TS.
Inputs are already validated synthetic fixtures, not untrusted raw JSON proof.
"""
import hashlib
import json
import sys


def canonical(value):
    if isinstance(value, str):
        value.encode('utf-8', errors='strict')
        return json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    if isinstance(value, bool):
        return 'true' if value else 'false'
    if isinstance(value, int) and 0 <= value <= 9007199254740991:
        return str(value)
    if isinstance(value, list):
        return '[' + ','.join(canonical(v) for v in value) + ']'
    if isinstance(value, dict):
        keys = sorted(value, key=lambda k: k.encode('utf-16-be'))
        return '{' + ','.join(canonical(k) + ':' + canonical(value[k]) for k in keys) + '}'
    raise ValueError('outside producer canonical domain')


result = []
for value in json.load(sys.stdin):
    data = canonical(value)
    result.append({'bytes': data, 'digest': hashlib.sha256(data.encode('utf-8')).hexdigest()})
json.dump(result, sys.stdout)
