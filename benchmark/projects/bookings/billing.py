def charge(rate, duration):
    blocks = (duration + 29) // 30
    return blocks * rate


def invoice(label, rooms, allocations):
    revenue = {room['id']: 0 for room in rooms}
    bookings, rejected = [], []
    for identifier, room, duration in allocations:
        if room is None:
            rejected.append(identifier)
            continue
        cents = charge(room['rate'], duration)
        revenue[room['id']] += cents
        bookings.append(dict(id=identifier, room=room['id'], cents=cents))
    return dict(label=label, bookings=bookings, rejected=rejected, revenue=revenue)
