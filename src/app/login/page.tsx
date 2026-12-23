"use client";

import { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";

function LoginForm() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const searchParams = useSearchParams();
  const redirect = searchParams.get("redirect") || "/";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const data = await response.json();

      if (response.ok) {
        // Hard navigation (not router.push) so the browser sends the
        // just-set session cookie on the next request. A client-side
        // transition can race the cookie and bounce back to /login,
        // which is why login previously took two attempts.
        window.location.href = redirect;
        return;
      } else {
        setError(data.error || "Login failed");
        setLoading(false);
      }
    } catch {
      setError("An error occurred. Please try again.");
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="mt-8 space-y-6">
      <div className="bg-white/10 rounded-2xl p-6 shadow-xl border border-white/20">
        <label htmlFor="password" className="block text-sm font-medium text-slate-300 mb-2">
          Enter Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-800 focus:border-transparent transition-all"
          placeholder="••••••••••••"
        />

        {error && (
          <div className="mt-3 text-sm text-red-400 bg-red-500/10 px-3 py-2 rounded-lg">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="min-h-10 md:min-h-0 mt-4 w-full py-3 px-4 bg-rose-900 text-white font-medium rounded-xl hover:bg-rose-950 focus:outline-none focus:ring-2 focus:ring-rose-800 focus:ring-offset-2 focus:ring-offset-slate-900 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? (
            <span className="flex items-center justify-center">
              <svg className="animate-spin -ml-1 mr-2 h-5 w-5 text-white" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
              Signing in...
            </span>
          ) : (
            "Sign in"
          )}
        </button>
      </div>
    </form>
  );
}

function LoginFormFallback() {
  return (
    <div className="mt-8 space-y-6">
      <div className="bg-white/10 rounded-2xl p-6 shadow-xl border border-white/20 animate-pulse">
        <div className="h-4 bg-white/20 rounded w-24 mb-2"></div>
        <div className="h-12 bg-white/10 rounded-xl mb-4"></div>
        <div className="h-12 bg-white/20 rounded-xl"></div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <div className="dark min-h-screen flex items-center justify-center bg-slate-950">
      <div className="w-full max-w-md p-8 space-y-8">
        <div className="">
          <h1 className="text-3xl font-semibold text-white">Modern Mesh</h1>
          <p className="mt-2 text-slate-400">Image Creator</p>
        </div>

        <Suspense fallback={<LoginFormFallback />}>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  );
}
