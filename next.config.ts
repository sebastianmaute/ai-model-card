import type { NextConfig } from "next";

// Adapted from AI PM Cockpit 1.23.1, next.config.ts. The content security
// policy needs a new nonce for each request, so it is set in src/proxy.ts.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // CLAUDE.md is written by hand. Without these two settings, "next dev" adds its own files.
  agentRules: false,
  // Send titles with the page for every browser. Otherwise a page has no title for a moment whenever something is saved.
  htmlLimitedBots: /.*/,
  // pdfkit reads its own data files, which bundling would break.
  serverExternalPackages: ["pdfkit"],
  outputFileTracingIncludes: { "/versions/*/export/*": ["./assets/**"] },
  // Component files can have 5 MB, and a card seven sections of 100,000 characters each.
  experimental: { serverActions: { bodySizeLimit: "6mb" }, agentUpgrade: false },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
