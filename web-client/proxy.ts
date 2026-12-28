import { NextResponse, type NextRequest } from "next/server";
import { LOGIN, SESSION_COOKIE } from "@/features/auth/session";

/** Shows the login to visitors without a session. This only saves them an error: the API is what protects the data. */
export function proxy(request: NextRequest) {
  return request.cookies.has(SESSION_COOKIE) ? NextResponse.next() : NextResponse.redirect(new URL(LOGIN, request.url));
}

export const config = { matcher: "/dashboard/:path*" };
