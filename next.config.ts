import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Recipe photos are uploaded through a Server Action. They're shrunk
    // client-side first, but leave headroom over the 1MB default.
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
