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

// Chatomatic/Meta-style verification: GET with hub.challenge (or challenge)
// must echo the challenge value back as plain text.
export async function GET(req) {
  const url = new URL(req.url);
  const challenge = url.searchParams.get('hub.challenge') || url.searchParams.get('challenge');
  if (challenge) {
    return new NextResponse(challenge, { status: 200, headers: { 'content-type': 'text/plain' } });
  }
  return NextResponse.json({ ok: true, service: 'FR U Support Chatomatic webhook', expects: 'POST JSON with customer phone, name and message text' });
}

export async function POST(req) {
  if (!secretOk(req)) return NextResponse.json({ ok: false, error: 'Bad webhook secret' }, { status: 401 });
  let body;
  const raw = await req.text().catch(() => '');
  try { body = JSON.parse(raw); } catch {
    // Accept form-encoded verification/message posts too.
    body = Object.fromEntries(new URLSearchParams(raw));
    if (!Object.keys(body).length) return NextResponse.json({ ok: false, error: 'Body must be JSON' }, { status: 400 });
  }
  // Verification challenge sent in POST body: echo it back.
  const challenge = body?.challenge || body?.hub?.challenge || body?.['hub.challenge'];
  if (challenge && !body.message && !body.text && !body.body) {
    return NextResponse.json({ challenge });
  }
  const result = await handleIncoming(body, 'WhatsApp');
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
