import { NextResponse } from 'next/server';
import { handleIncoming } from '@/lib/tickets';

// Paste this URL in Chatomatic webhook settings:
//   https://YOUR-CRM-DOMAIN/api/webhooks/chatomatic
// If CHATOMATIC_WEBHOOK_SECRET is set in .env.local, Chatomatic must send
// header  x-webhook-secret: <secret>  (or add ?secret=<secret> to the URL).
function secretOk(req) {
  const secret = process.env.CHATOMATIC_WEBHOOK_SECRET;
  if (!secret) return true;
  const url = new URL(req.url);
  return req.headers.get('x-webhook-secret') === secret || url.searchParams.get('secret') === secret;
}

export async function GET() {
  return NextResponse.json({ ok: true, service: 'FR U CRM Chatomatic webhook', expects: 'POST JSON with customer phone, name and message text' });
}

export async function POST(req) {
  if (!secretOk(req)) return NextResponse.json({ ok: false, error: 'Bad webhook secret' }, { status: 401 });
  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'Body must be JSON' }, { status: 400 }); }
  const result = await handleIncoming(body, 'WhatsApp');
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
