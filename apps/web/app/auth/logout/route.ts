import { NextRequest, NextResponse } from 'next/server';
import { cookieName, cookieOptions, signInSettings, webOrigin } from '../session';

export async function POST(request: NextRequest) {
  let origin: string;
  try { origin = webOrigin(request.headers); }
  catch { return new Response('Unrecognized web origin', { status: 400 }); }
  if (request.headers.get('origin') !== origin) return new Response('Invalid origin', { status: 403 });
  const settings = signInSettings();
  let location = new URL('/', origin);
  if (settings) {
    location = new URL('/logout', settings.loginOrigin);
    location.searchParams.set('client_id', settings.clientId);
    location.searchParams.set('logout_uri', origin + '/');
  }
  const response = NextResponse.redirect(location, 303);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Clear-Site-Data', '"storage"');
  for (const type of ['flow', 'access'] as const) {
    response.cookies.set(cookieName(origin, type), '', cookieOptions(origin, 0));
  }
  return response;
}
