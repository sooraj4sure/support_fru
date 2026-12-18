import { NextResponse } from 'next/server';
import { handleIncoming } from '@/lib/tickets';

// Same ticket flow for support email (mail provider / n8n posts here).
export async function POST(req) {
  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'Body must be JSON' }, { status: 400 }); }
  const result = await handleIncoming(body, 'Email');
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
