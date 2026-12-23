import inspect,glob,handlers as h
def err(f,p):
    try: f(p)
    except Exception as e: return type(e).__name__+":"+str(e)
chk("ok",h.create_event({"name":"S","date":"2026-01-10T09:00"})=={"event":"S","date":"2026-01-10"} and h.reschedule_event({"name":"S","new_date":"2026-01-12"})=={"event":"S","new_date":"2026-01-12"})
chk("errors",err(h.create_event,{"date":"bad"})=="ValueError:Invalid ISO date: bad" and err(h.reschedule_event,{})=="ValueError:Invalid ISO date: " and err(h.create_event,{"date":None}).startswith("TypeError"))
chk("dedup",sum(open(f).read().count("fromisoformat(") for f in glob.glob("*.py") if not f.startswith("test"))==1)
chk("unrelated_untouched",inspect.getsource(h.delete_event)=='def delete_event(payload):\n    return {"deleted": payload.get("id")}\n')
