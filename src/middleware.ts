import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Routes that don't require authentication
const publicPaths = [
  "/login",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/shopify/webhooks", // Shopify webhooks (authenticated via HMAC)
  "/api/ticket-tailor/webhooks", // Ticket Tailor webhooks (authenticated via HMAC)
];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Allow public paths
  if (publicPaths.some((path) => pathname.startsWith(path))) {
    return NextResponse.next();
  }

  // Allow static files and Next.js internals
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.includes(".")
  ) {
    return NextResponse.next();
  }

  // Check for session cookie
  const sessionCookie = request.cookies.get("modern-mesh-session");

  if (!sessionCookie) {
    // An API call gets a 401, not the login page. Redirected, a fetch
    // followed it and got the login page's HTML with a 200: an auto-save
    // after the session cookie expired failed to parse that and retried as
    // if offline, so the session-expired dialog never opened and the
    // header said "Not saved" until the tab was reloaded.
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    // A page redirects to login.
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Cookie exists - let the request proceed
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
