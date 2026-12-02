# A support-bot backend: each request is a SERVER span that calls the model
# through the official openai SDK, traced by opentelemetry-instrumentation-openai-v2
# (GenAI semantic conventions). 10 x gpt-5-mini, 3 x gpt-5, 2 x gpt-5-mini rate-limited.
import time
from openai import OpenAI, RateLimitError
from opentelemetry import trace
from opentelemetry.trace import SpanKind
tracer = trace.get_tracer("support-bot")
client = OpenAI(base_url="http://fake-openai:8000/v1", api_key="sk-fake", max_retries=0)
for _ in range(30):
    try:
        import urllib.request; urllib.request.urlopen("http://fake-openai:8000/", timeout=1)
    except Exception as e:
        if "Connection refused" not in str(e) and "Name or service" not in str(e): break
    time.sleep(1)
calls = [("gpt-5-mini", "summarize ticket")] * 10 + [("gpt-5", "draft refund email")] * 3 + [("gpt-5-mini", "RATE_LIMIT please")] * 2
for i, (model, prompt) in enumerate(calls):
    with tracer.start_as_current_span("POST /ask", kind=SpanKind.SERVER, attributes={"http.request.method": "POST", "http.route": "/ask", "app.team": "support" if model == "gpt-5-mini" else "billing"}) as sp:
        try:
            client.chat.completions.create(model=model, messages=[{"role": "user", "content": f"{prompt} #{i}"}])
            sp.set_attribute("http.response.status_code", 200)
        except RateLimitError:
            sp.set_attribute("http.response.status_code", 503)
print("15 calls done", flush=True)
time.sleep(8)
