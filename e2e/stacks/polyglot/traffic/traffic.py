"""Steady mixed traffic for the polyglot stack (what a test can rely on
always being there). Weights are per minute; --once runs a fixed plan."""
import os
import random
import sys
import time
import urllib.request

GW = os.environ.get('GATEWAY', 'http://py-gateway:8000')
EB = os.environ.get('EBPF', 'http://ebpf-go:9101')
RPS = float(os.environ.get('RPS', '4'))
PLAN = [(f'{GW}/checkout', 40), (f'{GW}/cart', 20), (f'{GW}/publish', 10), (f'{GW}/fail', 4), (f'{GW}/slow', 3),
        (f'{GW}/nope', 3), (f'{GW}/external', 5), (f'{GW}/pii', 1), (f'{EB}/quote', 10), (f'{EB}/fail', 2)]
urls = [u for u, w in PLAN for _ in range(w)]


def hit(url):
    try:
        with urllib.request.urlopen(url, timeout=15) as r:
            r.read()
    except Exception:  # noqa: BLE001 - errors are part of the traffic
        pass


while True:
    hit(random.choice(urls))
    time.sleep(1 / RPS)
