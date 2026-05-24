import type { MetadataRoute } from "next";

// Public, crawlable routes only. Dashboard/app routes are disallowed in
// public/robots.txt and intentionally excluded here so robots.txt and the
// generated sitemap agree (Sprint D1 / frontend audit Issue 7).
const SITE_URL = "https://dashboard.metricguard.io";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [
    { url: `${SITE_URL}/`, lastModified, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/docs`, lastModified, changeFrequency: "weekly", priority: 0.8 },
    { url: `${SITE_URL}/faq`, lastModified, changeFrequency: "monthly", priority: 0.6 },
  ];
}
