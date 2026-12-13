const api = process.env.API_ORIGIN || 'http://127.0.0.1:4000';
const realtime = process.env.NEXT_PUBLIC_REALTIME_ORIGIN;
for (const value of [api, realtime].filter(Boolean)) {
  if (!/^https?:/.test(value) || new URL(value).origin !== value) throw new Error('API and realtime URLs must be exact HTTP(S) origins');
}
/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: '/api/:path*', destination: api + '/api/:path*' },
      ...(realtime ? [] : [{ source: '/socket.io', destination: api + '/socket.io' }]),
    ];
  },
};
export default config;
