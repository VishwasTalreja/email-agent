import { NextResponse, type NextRequest } from "next/server";

/**
 * CSRF protection for state-changing API calls: require same-origin requests.
 * (The app is single-user and meant to run locally; see README for hardening.)
 */
export function proxy(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    if (!origin || !host || new URL(origin).host !== host) {
      return NextResponse.json({ error: "Cross-origin request blocked" }, { status: 403 });
    }
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
