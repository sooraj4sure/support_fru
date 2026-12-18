import { NextResponse } from 'next/server';

// Demo CRM has no login yet. If CRM_BASIC_USER + CRM_BASIC_PASSWORD are set
// in .env.local, the dashboard asks for that password. Webhook endpoints
// stay open (they have their own secret) so Chatomatic can reach them.
// Set these before putting the CRM on any public URL / tunnel.
export function middleware(req) {
  const user = process.env.CRM_BASIC_USER;
  const pass = process.env.CRM_BASIC_PASSWORD;
  if (!user || !pass) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith('/api/webhooks/')) return NextResponse.next();
  const auth = req.headers.get('authorization') || '';
  const expected = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  if (auth === expected) return NextResponse.next();
  return new NextResponse('Login required', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="FR U CRM"' },
  });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
