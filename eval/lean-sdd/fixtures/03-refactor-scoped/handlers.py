from datetime import datetime

def create_event(payload):
    raw = payload.get("date", "")
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError:
        raise ValueError(f"Invalid ISO date: {raw}")
    return {"event": payload.get("name"), "date": dt.date().isoformat()}

def reschedule_event(payload):
    raw = payload.get("new_date", "")
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError:
        raise ValueError(f"Invalid ISO date: {raw}")
    return {"event": payload.get("name"), "new_date": dt.date().isoformat()}

def delete_event(payload):
    return {"deleted": payload.get("id")}
