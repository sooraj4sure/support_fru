import { NextResponse } from 'next/server';
import { loadWebhookDebug } from '@/lib/tickets';

// Protected by dashboard basic-auth middleware (not under /api/webhooks/).
// Open https://supportfru.vercel.app/api/debug-webhooks after login to see
// the last Chatomatic payloads and what the CRM did with them.
export async function GET() {
  return NextResponse.json({ ok: true, attempts: await loadWebhookDebug() });
}
