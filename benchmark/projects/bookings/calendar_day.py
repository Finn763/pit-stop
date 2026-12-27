def available(slots, start, end):
    for left, right in slots:
        if end <= left or start >= right:
            continue
        return False
    return True


def priority(room):
    return room['seats'], room['rate'], room['id']


class Calendar:
    def __init__(self, rooms):
        self.rooms = sorted(rooms, key=priority)
        self.slots = {room['id']: [] for room in rooms}

    def reserve(self, party, start, end):
        for room in self.rooms:
            slots = self.slots[room['id']]
            if room['seats'] >= party and available(slots, start, end):
                slots.append((start, end))
                return room
        return None
