import './tracing';
import { sdk } from './tracing';
import express, { Request, Response } from 'express';
import winston from 'winston';
import { trace, metrics, SpanStatusCode } from '@opentelemetry/api';

const log = winston.createLogger({ transports: [new winston.transports.Console()], format: winston.format.json() });
const tracer = trace.getTracer('qa.ts');
const counter = metrics.getMeter('qa.ts').createCounter('qa.requests');
const app = express();

app.get('/work', async (req: Request, res: Response) => {
  // span INTERNAL manual dentro do SERVER criado pela instrumentação http/express
  await tracer.startActiveSpan('qa.process', async (span) => {
    await fetch('http://qa-langs-downstream/').then((r) => r.text());
    span.end();
  });
  counter.add(1, { 'http.route': '/work' });
  log.info(`qa-work ok i=${req.query.i}`);
  res.json({ ok: true });
});
app.get('/error', (req: Request) => {
  counter.add(1, { 'http.route': '/error' });
  log.error(`qa-work failed i=${req.query.i}`);
  const span = trace.getActiveSpan();
  span?.setStatus({ code: SpanStatusCode.ERROR, message: 'qa boom' });
  throw new Error(`qa boom typescript i=${req.query.i}`);
});
const srv = app.listen(8080);
process.on('SIGTERM', () => srv.close(() => sdk.shutdown().finally(() => process.exit(0))));
