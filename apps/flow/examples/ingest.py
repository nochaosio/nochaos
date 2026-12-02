#!/usr/bin/env python3
"""Send reproducible OTLP spans to Flow. --continuous keeps sending until Ctrl-C."""
import argparse, json, secrets, time
from urllib.request import Request, urlopen

def payload(service, env):
    now=time.time_ns()
    resource={'attributes':[
        {'key':'service.name','value':{'stringValue':service}},
        {'key':'deployment.environment.name','value':{'stringValue':env}},
        {'key':'service.instance.id','value':{'stringValue':'manual-ingest-01'}}]}
    spans=[]
    for duration,status in [(50,200),(350,200),(900,503)]:
        spans.append({'traceId':secrets.token_hex(16),'spanId':secrets.token_hex(8),
                      'name':'POST /demo/orders','kind':2,'startTimeUnixNano':str(now-duration*1000000),
                      'endTimeUnixNano':str(now),'status':{'code':2 if status==503 else 1},
                      'attributes':[{'key':'http.response.status_code','value':{'intValue':str(status)}},
                                    {'key':'http.route','value':{'stringValue':'/demo/orders'}}]})
    return {'resourceSpans':[{'resource':resource,'scopeSpans':[{'scope':{'name':'flow.manual-demo'},'spans':spans}]}]}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--endpoint',default='http://127.0.0.1:18787')
    parser.add_argument('--service',default='checkout-api')
    parser.add_argument('--env',default='prod')
    parser.add_argument('--continuous',action='store_true')
    args=parser.parse_args()
    try:
        while True:
            request=Request(args.endpoint.rstrip('/')+'/v1/traces',data=json.dumps(payload(args.service,args.env)).encode(),headers={'Content-Type':'application/json'})
            with urlopen(request,timeout=10) as response:
                if response.status!=200:raise RuntimeError(response.status)
                print(json.dumps({'accepted_spans':3,'service':args.service,'env':args.env,'durations_ms':[50,350,900],'http_statuses':[200,200,503]}),flush=True)
            if not args.continuous:break
            time.sleep(1)
    except KeyboardInterrupt:pass
if __name__=='__main__':main()
