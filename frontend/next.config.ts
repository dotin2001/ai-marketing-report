import type { NextConfig } from "next";
import { getPublicApiBaseUrl } from "./lib/env";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Test-only isolation lets maintained browser suites coexist with the user's dev server.
  distDir: process.env.MRA_BROWSER_TEST_OUTPUT_DIR === "auth" ? ".next-auth-test" : process.env.MRA_BROWSER_TEST_OUTPUT_DIR === "workflow" ? ".next-workflow-test" : ".next",
  turbopack: {
    root: process.cwd(),
  },
  async rewrites() {
    const backendOrigin = getPublicApiBaseUrl();
    return backendOrigin
      ? [{ source: "/api/v1/:path*", destination: `${backendOrigin}/api/v1/:path*` }]
      : [];
  },
};

export default nextConfig;
