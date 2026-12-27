# Meeting desk

Run `python -B bookings.py` with one JSON batch per line. Each batch schedules one independent day.
Run `python -B check.py` for the smoke checks.

`{"rooms":[{"id":"East","seats":5,"rate":200}],"requests":[{"id":"a","party":2,"start":"09:00","end":"10:00"}]}`
returns `{"label":"North desk","bookings":[{"id":"a","room":"East","cents":400}],"rejected":[],"revenue":{"East":400}}`.

## Scheduling

- Rooms and requests each have unique nonempty string IDs. Seats, rates in cents and party sizes are positive integers.
- Accept 24-hour HH:MM times. A meeting must start at or after 08:00, finish by 20:00 and have a positive duration.
- Process requests in order. A room can hold a party up to its seat count. Meetings in the same room may touch at an endpoint. Overlaps are forbidden.
- Prefer the smallest suitable free room. Break ties by lower rate and then lexicographic room ID.
- Charge the room rate for each started half hour. Sum charges by room including rooms with no bookings.
- List accepted bookings and rejected request IDs in request order. Reject a request if no room fits.
- Invalid input invalidates the entire batch. Return `{"error":"invalid request"}` and continue with the next line.
