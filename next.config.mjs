const api = process.env.API_ORIGIN ?? 'http://127.0.0.1:4000';
/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: '/api/:path*', destination: api + '/api/:path*' },
      { source: '/socket.io', destination: api + '/socket.io' },
    ];
  },
};
export default config;
