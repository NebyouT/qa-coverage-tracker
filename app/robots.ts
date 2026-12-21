import type { MetadataRoute } from 'next';

/** Keep the admin and the API out of search engines. */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/api/'] }] };
}
