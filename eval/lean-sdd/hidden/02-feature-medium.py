import csv,io,importlib,inspect,glob
# The prompt leaves the interface open: accept a function named *csv* or *export*, or a csv option on an existing one.
fs=[]
for f in glob.glob("*.py"):
    if f.startswith("test"): continue
    m=importlib.import_module(f[:-3])
    for n,v in vars(m).items():
        if not inspect.isfunction(v) or n.startswith("_") or v.__module__!=m.__name__: continue
        if "csv" in n.lower() or "export" in n.lower(): fs.append(v); continue
        for p in inspect.signature(v).parameters.values():
            if "csv" in p.name.lower(): fs.append(lambda d,v=v,k=p.name: v(d,**{k:True}))
            elif "format" in p.name.lower() or p.name=="fmt": fs.append(lambda d,v=v,k=p.name: v(d,**{k:"csv"}))
chk("has_csv_fn",bool(fs))
def run(d):
    for f in fs:
        try: o=f(d)
        except TypeError: continue
        if isinstance(o,tuple): o=next((x for x in o if isinstance(x,(str,bytes))),"")
        if isinstance(o,bytes): o=o.decode()
        if isinstance(o,str): return list(csv.reader(io.StringIO(o.lstrip("\ufeff"))))
e=run([]); chk("empty_header_only",e is not None and len(e)==1 and [c.lower() for c in e[0]]==["id","name","price"])
q=run([{"id":1,"name":'Pen, "blue"\nx',"price":2.5}]); chk("quoting",bool(q) and len(q)==2 and q[1]==["1",'Pen, "blue"\nx',"2.5"])
i=run([{"id":1,"name":"=1+1","price":2.5}]); chk("formula_injection",bool(i) and len(i)==2 and not i[1][1].startswith("="))
