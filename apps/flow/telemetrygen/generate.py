"""Continuous OTLP/HTTP JSON generator: 20 resources, correlated traces/logs/metrics."""
import json, os, random, secrets, signal, time
from urllib.request import Request, urlopen
SERVICES=['checkout-api','payments','inventory','api-gateway','orders','shipping','catalog','search','auth','users','notifications','ledger','recommendations','cart','fraud','warehouse','rates','analytics','support','scheduler']
ENDPOINT=os.environ.get('OTLP_ENDPOINT','http://lab:8787').rstrip('/')
RUNNING=True

def attributes(values):
    return [{'key':k,'value':{'boolValue':v} if isinstance(v,bool) else {'intValue':str(v)} if isinstance(v,int) else {'doubleValue':v} if isinstance(v,float) else {'stringValue':str(v)}} for k,v in values.items()]

def batch():
    traces=[];logs=[];metrics=[]
    for i,service in enumerate(SERVICES):
        env='staging' if i>=15 else 'prod'
        resource={'attributes':attributes({'service.name':service,'service.instance.id':f'fake-resource-{i+1:02d}','deployment.environment.name':env,'host.name':f'lab-host-{i+1:02d}','service.namespace':'flow-lab','telemetry.generator':'flow-telemetrygen'})}
        now=time.time_ns();duration=random.randint(20,900);bad=random.random()<.2;trace=secrets.token_hex(16);span=secrets.token_hex(8)
        attrs=attributes({'http.request.method':'POST','http.route':'/v1/orders','http.response.status_code':503 if bad else 200,'method':'POST','route':'/v1/orders'})
        traces.append({'resource':resource,'scopeSpans':[{'scope':{'name':'flow.telemetrygen','version':'1.0'},'spans':[{'traceId':trace,'spanId':span,'name':'POST /v1/orders','kind':2,'startTimeUnixNano':str(now-duration*1000000),'endTimeUnixNano':str(now),'attributes':attrs,'status':{'code':2 if bad else 1}}]}]})
        logs.append({'resource':resource,'scopeLogs':[{'scope':{'name':'flow.telemetrygen'},'logRecords':[{'timeUnixNano':str(now),'observedTimeUnixNano':str(now),'traceId':trace,'spanId':span,'severityNumber':17 if bad else 9,'severityText':'ERROR' if bad else 'INFO','body':{'stringValue':'request failed' if bad else 'request completed'},'attributes':attrs}]}]})
        metrics.append({'resource':resource,'scopeMetrics':[{'scope':{'name':'flow.telemetrygen'},'metrics':[{'name':'http.server.request.duration','unit':'ms','gauge':{'dataPoints':[{'timeUnixNano':str(now),'asDouble':float(duration),'attributes':attrs}]}}]}]})
    return {'traces':{'resourceSpans':traces},'logs':{'resourceLogs':logs},'metrics':{'resourceMetrics':metrics}}

def main():
    global RUNNING
    def stop(*_):
        global RUNNING
        RUNNING=False
    signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
    accepted=0;failures=0;cycles=0
    while RUNNING:
        start=time.monotonic()
        for kind,payload in batch().items():
            try:
                req=Request(ENDPOINT+'/v1/'+kind,data=json.dumps(payload).encode(),headers={'Content-Type':'application/json'})
                with urlopen(req,timeout=5) as response:
                    if response.status!=200:raise RuntimeError(response.status)
                    result=json.load(response)
                    if result.get('partialSuccess'):raise RuntimeError(result)
                accepted+=len(SERVICES)
            except Exception as error:
                failures+=1;print(json.dumps({'error':str(error),'signal':kind,'failed_batches':failures}),flush=True)
        cycles+=1
        if cycles%10==0:print(json.dumps({'resources':len(SERVICES),'exported_events':accepted,'failed_batches':failures,'endpoint':ENDPOINT}),flush=True)
        time.sleep(max(0,1-(time.monotonic()-start)))
if __name__=='__main__':main()
