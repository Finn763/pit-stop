import json
import re
import sys

LABEL = 'North desk'


def minute(value):
    if not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', value):
        raise ValueError('time')
    return int(value[:2]) * 60 + int(value[3:])


def duration(entry):
    start = minute(entry['start'])
    end = minute(entry['end'])
    if end < start:
        end += 1440
    return end - start


def summarize(request):
    entries = request['entries']
    if not isinstance(entries, list):
        raise ValueError('entries')
    totals = {}
    for entry in entries:
        name = entry['project']
        if not isinstance(name, str) or not name.strip():
            raise ValueError('project')
        totals[name] = totals.get(name, 0) + duration(entry)
    billable = {name: ((minutes + 14) // 15) * 15 for name, minutes in totals.items()}
    return dict(label=LABEL, minutes=totals, billable=billable, total=sum(billable.values()))


if __name__ == '__main__':
    for line in sys.stdin:
        try:
            print(json.dumps(summarize(json.loads(line))))
        except (TypeError, ValueError, KeyError):
            print(json.dumps({'error': 'invalid request'}))
