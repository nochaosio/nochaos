"""The common endpoint contract of the framework test apps (stacks/frameworks/README.md).

Zero-code instrumentation: `opentelemetry-instrument` wraps FastAPI, httpx,
redis, psycopg, pymongo and the logging module without touching this file.
"""
import asyncio
import logging
import os

import httpx
import psycopg
import redis
from fastapi import FastAPI
from opentelemetry import metrics
from pymongo import MongoClient

NAME = 'tf-python-fastapi'
log = logging.getLogger(NAME)
app = FastAPI()
r = redis.Redis(host=os.environ.get('REDIS_HOST', 'tf-redis'))
pg = psycopg.connect(os.environ.get('DATABASE_URL', 'postgresql://tf:tf@tf-postgres:5432/shop'), autocommit=True)
pg.execute('CREATE TABLE IF NOT EXISTS visits (id SERIAL PRIMARY KEY, app TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())')
mongo = MongoClient(os.environ.get('MONGO_URL', 'mongodb://tf-mongo:27017'))['shop']
counter = metrics.get_meter(NAME).create_counter('tf_custom_total')
custom = 0


@app.get('/ok')
def ok():
    return {'ok': True, 'app': NAME}


@app.get('/redis')
def redis_():
    r.set(f'tf:{NAME}', 'hit')
    return {'value': r.get(f'tf:{NAME}').decode()}


@app.get('/db')
def db():
    pg.execute('INSERT INTO visits(app) VALUES (%s)', (NAME,))
    return {'count': pg.execute('SELECT count(*) FROM visits WHERE app = %s', (NAME,)).fetchone()[0]}


@app.get('/mongo')
def mongo_():
    mongo.visits.insert_one({'app': NAME})
    return {'count': mongo.visits.count_documents({'app': NAME})}


@app.get('/all')
def all_():
    return {'redis': redis_()['value'], 'db': db()['count'], 'mongo': mongo_()['count']}


@app.get('/error')
def error():
    raise RuntimeError('tf: injected failure')


@app.get('/slow')
async def slow(ms: int = 500):
    await asyncio.sleep(ms / 1000)
    return {'slept_ms': ms}


@app.get('/log')
def log_(level: str = 'info', msg: str = 'tf log line'):
    getattr(log, level if level in ('error', 'warning', 'warn', 'info') else 'info')(msg)
    return {'logged': level}


# Async on purpose: a sync route runs in the thread pool, and a slow outbound
# httpx call from there leaked the OpenTelemetry context into later requests
# (their spans landed in an earlier trace;).
http = httpx.AsyncClient(timeout=30)


@app.get('/chain')
async def chain(to: str):
    return {'downstream': (await http.get(to)).status_code}


@app.get('/metric')
def metric(n: int = 1):
    global custom
    counter.add(n)
    custom += n
    return {'custom': custom}

