import json
import sys

from intake import interval, validate
from calendar_day import Calendar
from billing import invoice

LABEL = 'North desk'


def schedule(batch):
    rooms = validate(batch['rooms'], ['seats', 'rate'])
    requests = validate(batch['requests'], ['party'])
    calendar = Calendar(rooms)
    allocations = []
    for request in requests:
        start, end = interval(request)
        room = calendar.reserve(request['party'], start, end)
        allocations.append((request['id'], room, end - start))
    return invoice(LABEL, rooms, allocations)


if __name__ == '__main__':
    for line in sys.stdin:
        try:
            print(json.dumps(schedule(json.loads(line))))
        except (TypeError, ValueError, KeyError):
            print(json.dumps({'error': 'invalid request'}))
