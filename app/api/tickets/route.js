import { NextResponse } from 'next/server';
import { loadTickets, updateTicket } from '@/lib/tickets';

export async function GET() {
  return NextResponse.json({ ok: true, tickets: await loadTickets() });
}

export async function PATCH(req) {
  const body = await req.json().catch(() => ({}));
  if (!body.id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 });
  const ticket = await updateTicket(body.id, body);
  if (!ticket) return NextResponse.json({ ok: false, error: 'Ticket not found (demo tickets cannot be saved)' }, { status: 404 });
  return NextResponse.json({ ok: true, ticket });
}
