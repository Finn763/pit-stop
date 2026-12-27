from bookings import schedule

room = dict(id='East', seats=5, rate=200)
first = dict(id='a', party=2, start='09:00', end='10:00')
second = dict(id='b', party=3, start='09:15', end='09:45')
assert schedule(dict(rooms=[room], requests=[first, second])) == {
    'label': 'North desk', 'bookings': [dict(id='a', room='East', cents=400)],
    'rejected': ['b'], 'revenue': {'East': 400}}
assert schedule(dict(rooms=[], requests=[first]))['rejected'] == ['a']
