def list_events(events):
    return [{"id": e["id"], "title": e["title"], "start": e["start"], "location": e["location"]} for e in events]
