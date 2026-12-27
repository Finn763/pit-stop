import re


def validate(rows, numeric_fields):
    if not isinstance(rows, list):
        raise ValueError('rows')
    identifiers = set()
    for row in rows:
        key = row['id']
        if not isinstance(key, str) or not key or key in identifiers:
            raise ValueError('id')
        identifiers.add(key)
        for field in numeric_fields:
            if type(row[field]) is not int or row[field] < 1:
                raise ValueError(field)
    return rows


def clock(value):
    if not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', value):
        raise ValueError('time')
    return int(value[:2]) * 60 + int(value[3:])


def interval(request):
    start, end = clock(request['start']), clock(request['end'])
    if not 8 * 60 <= start < end <= 20 * 60:
        raise ValueError('hours')
    return start, end
