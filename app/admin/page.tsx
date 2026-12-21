import type { Metadata } from 'next';
import { isAdmin } from '@/lib/auth';
import AdminApp from './AdminApp';
import Login from './Login';

// Not linked from any page and kept out of search engines.
export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return (await isAdmin()) ? <AdminApp /> : <Login />;
}
