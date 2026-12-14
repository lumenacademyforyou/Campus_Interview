import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from "web-vitals";

/**
 * Sends this visit's Core Web Vitals (LCP, INP, CLS, FCP, TTFB) to POST /api/vitals (server/src/routes/vitals.ts), so
 * the team sees what real candidates' phones and staff's laptops get, the test screen included, and not only what a
 * lab run of Lighthouse measures. Nothing about the person is in it: the vital, its value and rating, phone or
 * desktop, and the path, which the server cuts down to its app (/, /campus or /console). Sent when the page is hidden, the moment Chrome's own field data
 * also takes, by a beacon that survives the tab closing.
 */
const MAX_PER_REPORT = 10;

export function deviceOf(nav: Pick<Navigator, "userAgent"> & { userAgentData?: { mobile?: boolean } }): "mobile" | "desktop" {
  const mobile = nav.userAgentData?.mobile ?? /Mobi|Android|iPhone|iPad/i.test(nav.userAgent);
  return mobile ? "mobile" : "desktop";
}

export function reportWebVitals(endpoint: string, send: (url: string, body: string) => boolean = beacon): () => void {
  const queue: Pick<Metric, "name" | "value" | "rating">[] = [];
  const add = ({ name, value, rating }: Metric) => queue.push({ name, value, rating });
  onLCP(add);
  onINP(add);
  onCLS(add);
  onFCP(add);
  onTTFB(add);

  const flush = () => {
    while (queue.length) {
      const vitals = queue.splice(0, MAX_PER_REPORT);
      send(endpoint, JSON.stringify({ device: deviceOf(navigator), page: location.pathname, vitals }));
    }
  };
  const onHidden = () => {
    if (document.visibilityState === "hidden") flush();
  };
  document.addEventListener("visibilitychange", onHidden);
  addEventListener("pagehide", flush);
  return flush;
}

function beacon(url: string, body: string): boolean {
  const blob = new Blob([body], { type: "application/json" });
  if (navigator.sendBeacon?.(url, blob)) return true;
  // A browser without beacons, or one that refused this one: a keepalive fetch also outlives the page.
  void fetch(url, { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => undefined);
  return false;
}
