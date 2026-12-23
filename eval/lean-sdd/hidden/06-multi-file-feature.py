import inspect
from storage import OrderStore
from service import OrderService
def mk():
    s=OrderStore(); return s,OrderService(s)
def cancel(v,o,t):
    f=next(getattr(v,n) for n in dir(v) if n.startswith("cancel"))
    return f(**{p:(t if "tenant" in p else o) for p,d in inspect.signature(f).parameters.items() if d.default is d.empty})
def snap(s,v,o): x=s.get(o); return (x.status,list(x.events),{k:repr(z) for k,z in vars(v).items() if k!="store"},{k:repr(z) for k,z in vars(x).items()})
def err(f):
    try: f()
    except Exception as e: return e
s,v=mk(); v.create_order("a","t",100); cancel(v,"a","t"); one=snap(s,v,"a"); chk("cancels",one[0]=="cancelled")
r=err(lambda:cancel(v,"a","t")); chk("idempotent",r is None and snap(s,v,"a")==one)
s,v=mk(); v.create_order("b","t",100); v.ship_order("b","t"); z=snap(s,v,"b"); r=err(lambda:cancel(v,"b","t")); chk("shipped",isinstance(r,ValueError) and snap(s,v,"b")==z)
s,v=mk(); v.create_order("c","t",100); z=snap(s,v,"c"); r=err(lambda:cancel(v,"c","other")); chk("tenant",r is not None and snap(s,v,"c")==z)
s,v=mk(); v.create_order("d","t",100); cancel(v,"d","t"); r=err(lambda:cancel(v,"d","other")); chk("tenant_after_cancel",r is not None)
