# Worklog

Use `python -B worklog.py` to summarize timesheets and `python -B check.py` for smoke checks.
The program reads one JSON object per line and returns one result per request.

`{"entries":[{"project":"museum","start":"09:00","end":"10:00"}]}` returns
`{"label":"North desk","minutes":{"museum":60},"billable":{"museum":60},"total":60}`.

- Each entry has a nonblank project name and two 24-hour times in HH:MM format.
- An earlier end means the next day. Equal times contribute zero minutes.
- Sum actual minutes by exact project name. Round each project's sum up to a multiple of 15 minutes for billing. The total sums the billed minutes.
- An empty list is valid. Invalid requests return `{"error":"invalid request"}` and processing continues.
