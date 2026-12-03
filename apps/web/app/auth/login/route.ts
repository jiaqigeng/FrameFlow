import { NextRequest, NextResponse } from 'next/server';
import { cognito, cookieName, cookieOptions, encodeFlow, newFlow, signInUrl, webOrigin } from '../session';

export async function GET(request: NextRequest) {
  let origin: string;
  try { origin = webOrigin(request.headers); }
  catch { return new Response('Unrecognized web origin', { status: 400 }); }

  try {
    const config = await cognito();
    const flow = newFlow();
    const location = await signInUrl(config, origin, flow);
    const response = NextResponse.redirect(location, 303);
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(cookieName(origin, 'flow'), encodeFlow(flow), cookieOptions(origin, 600));
    return response;
  } catch {
    return NextResponse.redirect(new URL('/?authError=unavailable', origin), 303);
  }
}
