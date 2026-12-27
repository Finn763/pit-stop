from worklog import summarize

entries = [{'project': 'museum', 'start': '09:00', 'end': '09:20'},
           {'project': 'museum', 'start': '14:00', 'end': '14:10'}]
assert summarize({'entries': entries}) == {
    'label': 'North desk', 'minutes': {'museum': 30}, 'billable': {'museum': 30}, 'total': 30}
assert summarize({'entries': []})['total'] == 0
