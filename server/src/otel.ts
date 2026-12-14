import { config } from './config.ts';
import { createTelemetry, type Telemetry } from './telemetry.ts';

/**
 * This process's metrics, traces and logs (each cluster worker has its own): off, and free, until
 * OTEL_EXPORTER_OTLP_ENDPOINT is set. The campus-api alerts and dashboard in School_management/ops/observability read
 * what it sends; docs/observability.md there says how to point it at Grafana Cloud.
 */
export let telemetry: Telemetry = createTelemetry({
  service: 'campus-api',
  version: process.env.APP_VERSION,
  environment: process.env.DEPLOY_ENV ?? (config.production ? 'production' : 'development'),
});

/** Tests swap in a kit that keeps what it measures in memory; call before createApp. */
export function useTelemetry(next: Telemetry): void {
  telemetry = next;
}
