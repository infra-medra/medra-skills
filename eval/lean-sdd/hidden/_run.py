"""Run one hidden check file against the project in the current folder; print {check: passed} as JSON after '@@'.

usage: python3 -B _run.py <task>.py
"""
import json
import sys

sys.path[0] = "."
results = {}


def chk(name, ok):
    results[name] = bool(ok)


try:
    with open(sys.argv[1], encoding="utf-8") as f:
        exec(compile(f.read(), sys.argv[1], "exec"), {"chk": chk, "__name__": "hidden"})
except Exception as e:  # an agent's code may fail in any way; that is a failed check, not a broken grader
    results["crash: " + repr(e)[:120]] = False
print("@@" + json.dumps(results))
