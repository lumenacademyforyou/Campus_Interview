// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

// web-vitals reports through callbacks; here each is called once, as the library does when the page is hidden.
vi.mock("web-vitals", () => {
  const report = (name: string, value: number, rating: string) => (cb: (m: unknown) => void) => cb({ name, value, rating, id: "v5-1", delta: value, entries: [], navigationType: "navigate" });
  return {
    onLCP: report("LCP", 2310, "good"),
    onINP: report("INP", 640, "poor"),
    onCLS: report("CLS", 0.12, "needs-improvement"),
    onFCP: report("FCP", 900, "good"),
    onTTFB: report("TTFB", 300, "good"),
  };
});

import { deviceOf, reportWebVitals } from "./webVitals.ts";

describe("real visitors' web vitals", () => {
  it("tells a phone from a desktop by the browser's own hint, else its user agent", () => {
    expect(deviceOf({ userAgent: "Mozilla/5.0 (Windows NT 10.0)", userAgentData: { mobile: true } })).toBe("mobile");
    expect(deviceOf({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile" })).toBe("mobile");
    expect(deviceOf({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)" })).toBe("desktop");
  });

  it("sends one report when the page is hidden, with the vital, its value and rating, and nothing about the person", () => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    reportWebVitals("/api/vitals", (url, body) => {
      sent.push({ url, body: JSON.parse(body) as Record<string, unknown> });
      return true;
    });
    expect(sent).toHaveLength(0);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("/api/vitals");
    expect(sent[0]?.body).toEqual({
      device: "desktop",
      page: "/",
      vitals: [
        { name: "LCP", value: 2310, rating: "good" },
        { name: "INP", value: 640, rating: "poor" },
        { name: "CLS", value: 0.12, rating: "needs-improvement" },
        { name: "FCP", value: 900, rating: "good" },
        { name: "TTFB", value: 300, rating: "good" },
      ],
    });
  });
});
