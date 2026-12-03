import { NextRequest, NextResponse } from 'next/server';
import { cognito, cookieName, cookieOptions, exchangeCode, readFlow, webOrigin } from '../session';

export async function GET(request: NextRequest) {
  let origin: string;
  try { origin = webOrigin(request.headers); }
  catch { return new Response('Unrecognized web origin', { status: 400 }); }

  const flowName = cookieName(origin, 'flow');
  const flow = readFlow(request.cookies.get(flowName)?.value);
  function finish(path: string) {
    const response = NextResponse.redirect(new URL(path, origin), 303);
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  }
  if (!flow || flow.state !== request.nextUrl.searchParams.get('state')) return finish('/?authError=session');

  try {
    const callback = new URL('/auth/callback', origin);
    callback.search = request.nextUrl.search;
    const token = await exchangeCode(await cognito(), callback, flow);
    const response = finish('/');
    response.cookies.set(flowName, '', cookieOptions(origin, 0));
    response.cookies.set(cookieName(origin, 'access'), token.access, cookieOptions(origin, token.expiresIn));
    return response;
  } catch {
    const response = finish('/?authError=callback');
    response.cookies.set(flowName, '', cookieOptions(origin, 0));
    return response;
  }
}
