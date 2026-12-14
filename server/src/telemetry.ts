import { AsyncLocalStorage } from 'node:async_hooks';
import { hostname } from 'node:os';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  SeverityNumber,
  TraceFlags,
  defaultTextMapGetter,
  isValidSpanId,
  isValidTraceId,
  trace,
  type Attributes,
  type Counter,
  type Histogram,
  type Logger as OtelLogger,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider, SimpleLogRecordProcessor, type LogRecordExporter } from '@opentelemetry/sdk-logs';
import { MeterProvider, PeriodicExportingMetricReader, type IMetricReader } from '@opentelemetry/sdk-metrics';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  SimpleSpanProcessor,
  TraceIdRatioBasedSampler,
  TracerProvider,
  type SpanExporter,
} from '@opentelemetry/sdk-trace';

/**
 * The same kit as School_management/server/src/telemetry.ts and the NEET tool's backend/src/lib/telemetry.ts, so the
 * three APIs share one shape in Grafana (School_management/ops/observability: its campus-api alerts and dashboard read
 * what this sends), plus recordWebVital for real candidates' and staff's browsers (routes/vitals.ts).
 *
 * Metrics, traces and logs for one API process, in OpenTelemetry's standard shapes, pushed over OTLP/HTTP to whatever
 * backend the environment names (Grafana Cloud, a self-hosted collector, any OTLP endpoint): one endpoint and one
 * token carry all three, so there is no log shipper or scraper to run beside the app.
 *
 * Off unless OTEL_EXPORTER_OTLP_ENDPOINT (or a per-signal OTEL_EXPORTER_OTLP_{METRICS,TRACES,LOGS}_ENDPOINT) is set:
 * then nothing is created and every hook below is one branch. OTEL_{METRICS,TRACES,LOGS}_EXPORTER=none turns one
 * signal off and OTEL_SDK_DISABLED=true all of them, as in every OpenTelemetry SDK. Pushed rather than scraped from a
 * /metrics page because production runs a cluster (WEB_CONCURRENCY), and a scrape would only ever reach one worker;
 * each worker pushes with its own service.instance.id instead.
 *
 * What may become an attribute is decided here, not in the dashboards, for privacy and for cost (cardinality): the
 * HTTP method, the route as declared (`/students/:id`, never the URL), the status code, and a database operation.
 * Never an id, a tenant, a user, a query string or a SQL value. Each metric also has a hard limit on its series; past
 * it, new values fold into one `otel.metric.overflow` series instead of growing the bill, and an alert says so
 * (ops/observability). Traces add the table a statement touches, which costs nothing per series.
 *
 * Tracing uses its own provider and its own request context, and never registers globally, as in the other two APIs
 * (where Sentry owns the global OpenTelemetry context), so adding an error tracker later cannot clash with it.
 */

export const HTTP_DURATION = 'http.server.request.duration';
export const DB_DURATION = 'db.client.operation.duration';

/**
 * Seconds. 0.5 s and 1 s are the latency objectives' thresholds (ops/observability/slos.mjs): a bucket must end there.
 * Each boundary is one more series for every route, status and copy of the app, which is what a metrics bill counts.
 */
export const DURATION_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

/** The most attribute sets a metric may hold: each one is ten series once its buckets are counted. */
export const SERIES_LIMITS: Readonly<Record<string, number>> = {
  [HTTP_DURATION]: 400,
  [DB_DURATION]: 40,
  // Five vitals, three ratings, two devices, three apps (routes/vitals.ts).
  "browser.web_vital.ratings": 120,
  "browser.web_vital.duration": 16,
  "browser.web_vital.cls": 4,
};

/**
 * Traces sampled when OTEL_TRACES_SAMPLER_ARG is not set. A test day is hundreds of candidates saving answers at once,
 * so a tenth: still dozens of traces a minute, without a trace bill that grows with every candidate.
 */
export const DEFAULT_SAMPLE_RATIO = 0.1;

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const SQL_OPERATIONS = new Set([
  'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'WITH', 'BEGIN', 'COMMIT', 'ROLLBACK', 'SET', 'SAVEPOINT', 'RELEASE', 'CALL', 'LOCK', 'COPY',
]);
const SQL_TABLE: Record<string, RegExp> = {
  SELECT: /\bfrom\s+(?:only\s+)?([a-z_][\w.]*)/i,
  DELETE: /\bfrom\s+(?:only\s+)?([a-z_][\w.]*)/i,
  INSERT: /\binto\s+([a-z_][\w.]*)/i,
  UPDATE: /^\s*update\s+(?:only\s+)?([a-z_][\w.]*)/i,
};
const LEADING_COMMENTS = /^(?:\s+|--[^\n]*\n|\/\*[\s\S]*?\*\/)*/;

/**
 * The operation and table of a statement, read from its text: an identifier never carries a value, so this is safe
 * to put on a span. Anything unrecognised is OTHER.
 */
export function summarizeSql(text: string): { operation: string; table?: string } {
  const body = text.replace(LEADING_COMMENTS, '');
  const keyword = /^[a-z]+/i.exec(body)?.[0].toUpperCase() ?? '';
  const operation = SQL_OPERATIONS.has(keyword) ? keyword : 'OTHER';
  const table = SQL_TABLE[operation]?.exec(body)?.[1]?.toLowerCase();
  return table ? { operation, table } : { operation };
}

const MATCHED_ROUTE = Symbol('scored.telemetry.matchedRoute');
type Tracked = Request & { [MATCHED_ROUTE]?: string };

/**
 * Remembers each route as Express matches it, together with the prefix its router is mounted at. Read later, when
 * the response ends, req.baseUrl is no longer that prefix if the route failed: Express resets it as the error leaves
 * the router, so a failure in /students/:id would be filed under /:id, or under undefined/:id with no error handler.
 * Call before routing; calling twice is harmless.
 */
export function trackRoute(req: Request): void {
  const tracked = req as Tracked;
  if (MATCHED_ROUTE in tracked) return;
  tracked[MATCHED_ROUTE] = undefined;
  let route: unknown = req.route;
  Object.defineProperty(req, 'route', {
    configurable: true,
    enumerable: true,
    get: () => route,
    set: (value: unknown) => {
      route = value;
      const path = (value as { path?: unknown } | undefined)?.path;
      if (path !== undefined) tracked[MATCHED_ROUTE] = `${req.baseUrl ?? ''}${String(path)}`;
    },
  });
}

/**
 * The route as declared, not the URL as requested: a URL carries ids and query strings, which are personal data and
 * would make one series per student. A request no route matched is one value, `(unmatched)`.
 */
export function routeOf(req: Request): string {
  const matched = (req as Tracked)[MATCHED_ROUTE];
  if (matched) return matched;
  return req.route ? `${req.baseUrl ?? ''}${String(req.route.path)}` : '(unmatched)';
}

export interface TelemetryOptions {
  /** service.name: the alert rules and dashboards select on it (campus-api). */
  service: string;
  /** service.version: the release, so a dashboard can show when a deploy changed something. */
  version?: string;
  /** deployment.environment.name: production, staging. */
  environment?: string;
  /** Defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  /** Tests read metrics here instead of sending them anywhere. */
  metricReader?: IMetricReader;
  /** Tests read spans here instead of sending them anywhere. */
  spanExporter?: SpanExporter;
  /** Tests read log records here instead of sending them anywhere. */
  logExporter?: LogRecordExporter;
}

/** The part of a pg client this needs: its query method. */
export interface PgClientLike {
  query: (...args: unknown[]) => unknown;
}

/** The part of a pg pool this needs: its counts. */
export interface PoolLike {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  options?: { max?: number };
}

export interface Telemetry {
  readonly metrics: boolean;
  readonly traces: boolean;
  readonly logs: boolean;
  /** Express middleware, mounted first: one duration sample and one server span per request, named by its route. */
  middleware(): RequestHandler;
  /** The current request's trace and span ids for a log line; empty when the request is not being traced. */
  logFields(): { traceId?: string; spanId?: string };
  /** Times every statement this client runs, as a child span of the request when there is one. */
  instrumentPgClient(client: PgClientLike): void;
  /** Connections in use, idle and waiting, read when metrics are collected. */
  observePool(pool: PoolLike, name?: string): void;
  /**
   * Sends one line of the app's JSON log on as a log record, with its fields as attributes and its traceId as the
   * record's trace, so a line in Grafana opens its trace. A logger's write function calls it beside stdout.
   */
  forwardLog(line: string): void;
  /**
   * One Core Web Vital from a real visitor's browser (routes/vitals.ts): counted by its rating, app and device, the
   * shares Chrome's own field data (CrUX) reports, and its value kept for the 75th percentile.
   */
  recordWebVital(vital: WebVital): void;
  /** Sends what is buffered and stops. */
  shutdown(): Promise<void>;
}

export const WEB_VITAL_NAMES = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export interface WebVital {
  name: (typeof WEB_VITAL_NAMES)[number];
  /** Milliseconds, except CLS, which has no unit. */
  value: number;
  rating: "good" | "needs-improvement" | "poor";
  device: "mobile" | "desktop";
  /** One of the three apps (/, /campus, /console), never a URL as visited. */
  page: string;
}

/** Seconds: Google's good and poor limits for LCP (2.5, 4), INP (0.2, 0.5), FCP (1.8, 3) and TTFB (0.8, 1.8) are all here. */
const VITAL_SECONDS = [0.1, 0.2, 0.5, 0.8, 1, 1.8, 2.5, 3, 4, 6, 10];
/** Layout shift: good up to 0.1, poor past 0.25. */
const VITAL_CLS = [0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 1];

const INSTRUMENTED = Symbol.for('scored.telemetry.instrumented');
const SEVERITY: Readonly<Record<string, SeverityNumber>> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
  fatal: SeverityNumber.FATAL,
};

export function createTelemetry(options: TelemetryOptions): Telemetry {
  const env = options.env ?? process.env;
  const disabled = env.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true';
  const wanted = (signal: 'METRICS' | 'TRACES' | 'LOGS') =>
    env[`OTEL_${signal}_EXPORTER`]?.trim().toLowerCase() !== 'none' &&
    Boolean(env[`OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`]?.trim() || env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim());
  const metricsOn = !disabled && (Boolean(options.metricReader) || wanted('METRICS'));
  const tracesOn = !disabled && (Boolean(options.spanExporter) || wanted('TRACES'));
  const logsOn = !disabled && (Boolean(options.logExporter) || wanted('LOGS'));

  const resource = resourceFromAttributes({
    'service.name': env.OTEL_SERVICE_NAME?.trim() || options.service,
    'service.version': options.version ?? 'unknown',
    'deployment.environment.name': options.environment ?? env.NODE_ENV ?? 'development',
    // Two copies, or a cluster's workers, must not write into one another's series.
    'service.instance.id': `${hostname()}-${process.pid}`,
  });

  let meterProvider: MeterProvider | undefined;
  let httpDuration: Histogram | undefined;
  let dbDuration: Histogram | undefined;
  let vitalRatings: Counter | undefined;
  let vitalDuration: Histogram | undefined;
  let vitalShift: Histogram | undefined;
  const loopDelay = metricsOn ? monitorEventLoopDelay({ resolution: 20 }) : undefined;

  if (metricsOn) {
    const reader =
      options.metricReader ??
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(),
        exportIntervalMillis: Number(env.OTEL_METRIC_EXPORT_INTERVAL) || 60_000,
      });
    meterProvider = new MeterProvider({
      resource,
      readers: [reader],
      views: Object.entries(SERIES_LIMITS).map(([instrumentName, limit]) => ({
        instrumentName,
        aggregationCardinalityLimit: limit,
      })),
    });
    const meter = meterProvider.getMeter('scored-api');
    const histogram = { unit: 's', advice: { explicitBucketBoundaries: DURATION_BUCKETS } };
    httpDuration = meter.createHistogram(HTTP_DURATION, { ...histogram, description: 'How long each request took.' });
    dbDuration = meter.createHistogram(DB_DURATION, { ...histogram, description: 'How long each database statement took.' });
    vitalRatings = meter.createCounter('browser.web_vital.ratings', { description: 'Core Web Vitals from real visitors, by rating.' });
    vitalDuration = meter.createHistogram('browser.web_vital.duration', {
      unit: 's',
      description: 'LCP, INP, FCP and TTFB from real visitors.',
      advice: { explicitBucketBoundaries: VITAL_SECONDS },
    });
    vitalShift = meter.createHistogram('browser.web_vital.cls', {
      description: 'Cumulative layout shift from real visitors.',
      advice: { explicitBucketBoundaries: VITAL_CLS },
    });

    loopDelay!.enable();
    meter
      .createObservableGauge('nodejs.eventloop.delay.p99', { unit: 's', description: 'Event loop delay, 99th percentile.' })
      .addCallback((result) => {
        result.observe(loopDelay!.percentile(99) / 1e9);
        loopDelay!.reset();
      });
    meter
      .createObservableGauge('process.memory.usage', { unit: 'By', description: 'Resident memory.' })
      .addCallback((result) => result.observe(process.memoryUsage().rss));
    meter
      .createObservableGauge('v8js.memory.heap.used', { unit: 'By', description: 'JavaScript heap in use.' })
      .addCallback((result) => result.observe(process.memoryUsage().heapUsed));
    meter
      .createObservableCounter('process.cpu.time', { unit: 's', description: 'CPU time used.' })
      .addCallback((result) => {
        const { user, system } = process.cpuUsage();
        result.observe(user / 1e6, { 'cpu.mode': 'user' });
        result.observe(system / 1e6, { 'cpu.mode': 'system' });
      });
    // Reported on every export whatever the traffic, so "stopped reporting" can be told apart from "quiet".
    meter
      .createObservableGauge('process.uptime', { unit: 's', description: 'Seconds since this process started.' })
      .addCallback((result) => result.observe(process.uptime()));
  }

  let tracerProvider: TracerProvider | undefined;
  let tracer: Tracer | undefined;
  if (tracesOn) {
    const ratio = Number(env.OTEL_TRACES_SAMPLER_ARG);
    tracerProvider = new TracerProvider({
      resource,
      sampler: new ParentBasedSampler({
        root: new TraceIdRatioBasedSampler(Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : DEFAULT_SAMPLE_RATIO),
      }),
      spanProcessors: [
        options.spanExporter
          ? new SimpleSpanProcessor({ exporter: options.spanExporter })
          : new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
      ],
      spanLimits: { attributeValueLengthLimit: 256 },
    });
    tracer = tracerProvider.getTracer('scored-api');
  }

  let loggerProvider: LoggerProvider | undefined;
  let otelLogger: OtelLogger | undefined;
  if (logsOn) {
    loggerProvider = new LoggerProvider({
      resource,
      processors: [
        options.logExporter
          ? new SimpleLogRecordProcessor({ exporter: options.logExporter })
          : new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() }),
      ],
      // Room for a stack trace, not for a runaway field.
      logRecordLimits: { attributeValueLengthLimit: 8192 },
    });
    otelLogger = loggerProvider.getLogger('scored-api');
  }

  const propagator = new W3CTraceContextPropagator();
  const currentRequest = new AsyncLocalStorage<Span>();

  function middleware(): RequestHandler {
    return (req: Request, res: Response, next: NextFunction) => {
      if (!httpDuration && !tracer) return next();
      trackRoute(req);
      const method = METHODS.has(req.method) ? req.method : '_OTHER';
      const started = performance.now();
      const span = tracer?.startSpan(
        method,
        { kind: SpanKind.SERVER, attributes: { 'http.request.method': method } },
        propagator.extract(ROOT_CONTEXT, req.headers, defaultTextMapGetter),
      );
      res.once('close', () => {
        const attributes: Attributes = {
          'http.request.method': method,
          'http.route': routeOf(req),
          'http.response.status_code': res.statusCode,
        };
        httpDuration?.record((performance.now() - started) / 1000, attributes);
        if (span) {
          span.updateName(`${method} ${String(attributes['http.route'])}`);
          span.setAttributes(attributes);
          if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
          span.end();
        }
      });
      if (span) currentRequest.run(span, next);
      else next();
    };
  }

  function logFields(): { traceId?: string; spanId?: string } {
    const span = currentRequest.getStore();
    if (!span?.isRecording()) return {};
    const { traceId, spanId } = span.spanContext();
    return { traceId, spanId };
  }

  function instrumentPgClient(client: PgClientLike): void {
    if ((!dbDuration && !tracer) || (client as unknown as Record<symbol, boolean>)[INSTRUMENTED]) return;
    (client as unknown as Record<symbol, boolean>)[INSTRUMENTED] = true;
    const original = client.query;
    client.query = function instrumentedQuery(this: unknown, ...args: unknown[]) {
      const first = args[0] as string | { text?: unknown; submit?: unknown } | undefined;
      const text = typeof first === 'string' ? first : first?.text;
      // A cursor or a stream (an object with submit) is driven by pg itself and has no single end to time.
      if (typeof text !== 'string' || (typeof first === 'object' && typeof first?.submit === 'function')) {
        return original.apply(this, args);
      }
      const { operation, table } = summarizeSql(text);
      const parent = currentRequest.getStore();
      const span =
        tracer && parent?.isRecording()
          ? tracer.startSpan(
              table ? `${operation} ${table}` : operation,
              {
                kind: SpanKind.CLIENT,
                attributes: {
                  'db.system.name': 'postgresql',
                  'db.operation.name': operation,
                  ...(table ? { 'db.collection.name': table } : {}),
                },
              },
              trace.setSpan(ROOT_CONTEXT, parent),
            )
          : undefined;
      const started = performance.now();
      const finish = (error?: unknown) => {
        dbDuration?.record((performance.now() - started) / 1000, {
          'db.system.name': 'postgresql',
          'db.operation.name': operation,
        });
        if (span) {
          if (error) span.setStatus({ code: SpanStatusCode.ERROR });
          span.end();
        }
      };

      const callbackAt = args.findIndex((arg) => typeof arg === 'function');
      if (callbackAt >= 0) {
        const callback = args[callbackAt] as (...results: unknown[]) => unknown;
        args[callbackAt] = function finished(this: unknown, ...results: unknown[]) {
          finish(results[0]);
          return callback.apply(this, results);
        };
        return original.apply(this, args);
      }
      let result: unknown;
      try {
        result = original.apply(this, args);
      } catch (error) {
        finish(error);
        throw error;
      }
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        return (result as Promise<unknown>).then(
          (value) => {
            finish();
            return value;
          },
          (error: unknown) => {
            finish(error);
            throw error;
          },
        );
      }
      finish();
      return result;
    };
  }

  function observePool(pool: PoolLike, name = 'main'): void {
    if (!meterProvider) return;
    const meter = meterProvider.getMeter('scored-api');
    const named = { 'db.client.connection.pool.name': name };
    meter
      .createObservableGauge('db.client.connection.count', { unit: '{connection}', description: 'Connections, by state.' })
      .addCallback((result) => {
        result.observe(pool.idleCount, { ...named, 'db.client.connection.state': 'idle' });
        result.observe(pool.totalCount - pool.idleCount, { ...named, 'db.client.connection.state': 'used' });
      });
    meter
      .createObservableGauge('db.client.connection.pending_requests', {
        unit: '{request}',
        description: 'Requests waiting for a connection.',
      })
      .addCallback((result) => result.observe(pool.waitingCount, named));
    const max = pool.options?.max;
    if (typeof max === 'number') {
      meter
        .createObservableGauge('db.client.connection.max', { unit: '{connection}', description: 'The most connections allowed.' })
        .addCallback((result) => result.observe(max, named));
    }
  }

  function forwardLog(line: string): void {
    if (!otelLogger) return;
    let record: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      record = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { msg: line };
    } catch {
      record = { msg: line };
    }
    const { level, msg, time, traceId, spanId, ...fields } = record;
    const attributes: Attributes = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined || value === null) continue;
      attributes[key] = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value);
    }
    const traced =
      typeof traceId === 'string' && typeof spanId === 'string' && isValidTraceId(traceId) && isValidSpanId(spanId)
        ? trace.setSpanContext(ROOT_CONTEXT, { traceId, spanId, traceFlags: TraceFlags.SAMPLED })
        : ROOT_CONTEXT;
    const at = typeof time === 'string' ? new Date(time) : undefined;
    otelLogger.emit({
      timestamp: at && !Number.isNaN(at.getTime()) ? at : new Date(),
      severityNumber: SEVERITY[String(level)] ?? SeverityNumber.UNSPECIFIED,
      ...(typeof level === 'string' ? { severityText: level.toUpperCase() } : {}),
      body: typeof msg === 'string' ? msg : line,
      attributes,
      context: traced,
    });
  }

  function recordWebVital(vital: WebVital): void {
    if (!vitalRatings) return;
    vitalRatings.add(1, {
      'web_vital.name': vital.name,
      'web_vital.rating': vital.rating,
      'device.type': vital.device,
      'url.template': vital.page,
    });
    // The value by vital and device only: a histogram per page would cost a dozen series each.
    if (vital.name === 'CLS') vitalShift?.record(vital.value, { 'device.type': vital.device });
    else vitalDuration?.record(vital.value / 1000, { 'web_vital.name': vital.name, 'device.type': vital.device });
  }

  async function shutdown(): Promise<void> {
    loopDelay?.disable();
    await Promise.allSettled([meterProvider?.shutdown(), tracerProvider?.shutdown(), loggerProvider?.shutdown()]);
  }

  return {
    metrics: metricsOn,
    traces: tracesOn,
    logs: logsOn,
    middleware,
    logFields,
    instrumentPgClient,
    observePool,
    forwardLog,
    recordWebVital,
    shutdown,
  };
}
