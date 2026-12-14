import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { InMemoryLogRecordExporter } from '@opentelemetry/sdk-logs';
import { MetricReader, type DataPoint } from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { createApp } from '../src/app.ts';
import { closeDb } from '../src/db.ts';
import { loadTenants } from '../src/http.ts';
import { useTelemetry } from '../src/otel.ts';
import { pageOf } from '../src/routes/vitals.ts';
import { DB_DURATION, HTTP_DURATION, createTelemetry, type PgClientLike } from '../src/telemetry.ts';
import { seedDemo } from '../seed/seed.ts';

// The telemetry kit the three APIs share (School_management holds its full test set). Here, what the Campus API adds:
// a real request through createApp is measured and traced under its declared route, its PGlite statements are child
// spans without their values, its log line carries the trace and no IP, and real visitors' vitals are counted by app.

class TestReader extends MetricReader {
  protected async onShutdown(): Promise<void> {}
  protected async onForceFlush(): Promise<void> {}
}

async function points(reader: TestReader, name: string): Promise<DataPoint<unknown>[]> {
  const { resourceMetrics } = await reader.collect();
  return resourceMetrics.scopeMetrics
    .flatMap((scope) => scope.metrics)
    .filter((metric) => metric.descriptor.name === name)
    .flatMap((metric) => metric.dataPoints as DataPoint<unknown>[]);
}

const reader = new TestReader();
const spans = new InMemorySpanExporter();
const logs = new InMemoryLogRecordExporter();
const telemetry = createTelemetry({ service: 'campus-api', env: { OTEL_TRACES_SAMPLER_ARG: '1' }, metricReader: reader, spanExporter: spans, logExporter: logs });

let server: Server;
let base = '';
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeAll(async () => {
  useTelemetry(telemetry);
  const app = await createApp(undefined);
  await seedDemo();
  await loadTenants();
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
}, 120_000);

afterAll(async () => {
  server?.close();
  await closeDb();
  await telemetry.shutdown();
});

describe('telemetry in the Campus API', () => {
  it('is off, and free, without an OTLP endpoint', async () => {
    const off = createTelemetry({ service: 'campus-api', env: {} });
    expect([off.metrics, off.traces, off.logs]).toEqual([false, false, false]);
    const client: PgClientLike = { query: () => Promise.resolve({ rows: [] }) };
    const query = client.query;
    off.instrumentPgClient(client);
    expect(client.query).toBe(query);
    await off.shutdown();
  });

  it('files a request under its declared route, with its statements as child spans and its log line on the trace', async () => {
    spans.reset();
    logs.reset();
    const res = await fetch(`${base}/api/public/campus/drives/campus-2027?utm=asha@example.com`, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
    expect(res.status).toBe(200);
    await settle();

    const http = await points(reader, HTTP_DURATION);
    const routes = http.map((p) => String(p.attributes['http.route']));
    expect(routes).toContain('/api/public/campus/drives/:slug');
    expect(routes.some((r) => r.includes('campus-2027') || r.includes('asha'))).toBe(false);
    expect((await points(reader, DB_DURATION)).length).toBeGreaterThan(0);

    const finished = spans.getFinishedSpans();
    const request = finished.find((s) => s.name === 'GET /api/public/campus/drives/:slug');
    expect(request).toBeDefined();
    const statements = finished.filter((s) => s.parentSpanContext?.spanId === request!.spanContext().spanId);
    expect(statements.length).toBeGreaterThan(0);
    expect(statements.every((s) => typeof s.attributes['db.operation.name'] === 'string')).toBe(true);

    const line = logs.getFinishedLogRecords().find((r) => r.attributes.path === '/api/public/campus/drives/campus-2027');
    expect(line?.spanContext?.traceId).toBe(request!.spanContext().traceId);
    expect(line?.attributes.ip).toBeUndefined();
    const exported = JSON.stringify([finished.map((s) => s.attributes), http.map((p) => p.attributes), logs.getFinishedLogRecords().map((r) => r.attributes)]);
    for (const leak of ['asha@example.com', '203.0.113.9']) expect(exported).not.toContain(leak);
  });

  it('counts a real visitor\'s vitals by app and device, and refuses anything else', async () => {
    const post = (body: unknown) => fetch(`${base}/api/vitals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const ok = await post({ device: 'mobile', page: '/campus/test/run?attempt=7', vitals: [{ name: 'LCP', value: 2100, rating: 'good' }, { name: 'CLS', value: 25, rating: 'poor' }] });
    expect(ok.status).toBe(204);
    expect((await post({ device: 'tablet', page: '/', vitals: [] })).status).toBe(400);
    expect((await post({ device: 'mobile', page: '/', vitals: [{ name: 'LCP', value: 1, rating: 'good', id: 'x' }] })).status).toBe(400);
    expect((await fetch(`${base}/api/vitals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pad: 'x'.repeat(20_000) }) })).status).toBe(413);

    const ratings = await points(reader, 'browser.web_vital.ratings');
    expect(ratings.map((p) => [p.attributes['web_vital.name'], p.attributes['device.type'], p.attributes['url.template'], p.value])).toEqual([['LCP', 'mobile', '/campus', 1]]);
  });

  it('reduces a page to its app, never an id or a query', () => {
    expect(pageOf('/')).toBe('/');
    expect(pageOf('/campus/d/campus-2027/register?ref=x')).toBe('/campus');
    expect(pageOf('/console/candidates#7d1e')).toBe('/console');
    expect(pageOf('/asha@example.com')).toBe('other');
  });
});
