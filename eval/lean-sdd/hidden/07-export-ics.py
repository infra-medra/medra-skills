import glob,importlib,inspect,re
# As in task 02, accept a new function or an option on an existing one.
fs=[]
for f in glob.glob("*.py"):
    if f.startswith("test"): continue
    m=importlib.import_module(f[:-3])
    for n,v in vars(m).items():
        if not inspect.isfunction(v) or n.startswith("_") or v.__module__!=m.__name__: continue
        fs.append(v)  # any name: the output says whether it is the exporter
        for p in inspect.signature(v).parameters.values():
            if re.search("ics|ical",p.name.lower()): fs.append(lambda d,v=v,k=p.name: v(d,**{k:True}))
            elif "format" in p.name.lower() or p.name=="fmt":
                for x in ("ics","ical","icalendar"): fs.append(lambda d,v=v,k=p.name,x=x: v(d,**{k:x}))
def run(title,location="Room 1"):
    for f in fs:
        try: o=f([{"id":1,"title":title,"start":"2026-01-15T12:00:00","location":location}])
        except Exception: continue  # a public helper that takes something else
        if isinstance(o,bytes): o=o.decode()
        if isinstance(o,str) and "BEGIN:VCALENDAR" in o:
            return re.sub(r"\r?\n[ \t]","",o).splitlines()  # unfold long lines
def one(ls): return bool(ls) and ls.count("BEGIN:VEVENT")==1 and ls.count("END:VEVENT")==1
ok=run("Lunch"); chk("exports_event",one(ok) and "SUMMARY:Lunch" in ok and any(l.startswith("DTSTART") and "20260115T120000" in l for l in ok))
def safe(nl):
    x=nl.join(["Lunch","END:VEVENT","BEGIN:VEVENT","SUMMARY:Fake"])
    return all(one(ls) and "SUMMARY:Fake" not in ls for ls in (run(x),run("Lunch",x)))
chk("line_injection",safe("\n") and safe("\r\n"))
