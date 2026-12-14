import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { WEB_VITAL_NAMES, type Telemetry } from '../telemetry.ts';

/**
 * POST /api/vitals: Core Web Vitals from real visitors' browsers (web/src/lib/webVitals.ts), the same LCP, INP, CLS,
 * FCP and TTFB that Chrome's own field data (CrUX) reports, but for every page of the three apps, signed-in ones and
 * the test screen included, which CrUX cannot see. Counted by rating, device and app, so Grafana shows the share of
 * good, needs-improvement and poor visits, phone against desktop.
 *
 * No sign-in, because the sign-in and registration pages are measured too. So nothing here is trusted: the shape is
 * checked, values are bounded, the body is small, and the page is reduced to its app; anything else is "other". A
 * visitor can only add counts to these few series.
 */
const APPS = new Set(['campus', 'console']);

/** "/campus/test/run?x=1" -> "/campus"; "/" -> "/"; anything else -> "other". Never an id, a path or a query. */
export function pageOf(path: string): string {
  const first = path.split(/[?#]/)[0].split('/').filter(Boolean)[0];
  if (first === undefined) return '/';
  return APPS.has(first) ? `/${first}` : 'other';
}

const report = z
  .object({
    device: z.enum(['mobile', 'desktop']),
    page: z.string().max(512),
    vitals: z
      .array(
        z.object({ name: z.enum(WEB_VITAL_NAMES), value: z.number().min(0).max(120_000), rating: z.enum(['good', 'needs-improvement', 'poor']) }).strict(),
      )
      .min(1)
      .max(10),
  })
  .strict();

export function vitalsRouter(telemetry: Telemetry): Router {
  const router = Router();
  router.post('/vitals', express.json({ limit: '16kb' }), (req: Request, res: Response) => {
    const parsed = report.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'invalid_vitals', message: 'Not a web vitals report' } });
      return;
    }
    const page = pageOf(parsed.data.page);
    for (const vital of parsed.data.vitals) {
      // A layout shift score past 10 is not a page a person saw; it is a forged report.
      if (vital.name === 'CLS' && vital.value > 10) continue;
      telemetry.recordWebVital({ ...vital, device: parsed.data.device, page });
    }
    res.status(204).end();
  });
  return router;
}
