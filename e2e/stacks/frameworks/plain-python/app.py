"""A Flask app with NO OpenTelemetry at all: in Kubernetes the OpenTelemetry
Operator injects the Python auto-instrumentation into this pod from an
Instrumentation resource (annotation instrumentation.opentelemetry.io/inject-python)."""
import requests
from flask import Flask, jsonify, request

app = Flask(__name__)


@app.get('/ok')
def ok():
    return jsonify(ok=True, app='tf-plain-python')


@app.get('/chain')
def chain():
    return jsonify(downstream=requests.get(request.args['to'], timeout=30).status_code)


@app.get('/error')
def error():
    raise RuntimeError('tf: injected failure')
