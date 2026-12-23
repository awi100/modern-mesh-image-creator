import Link from "next/link";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-8 max-w-md w-full text-center">
        <p className="font-mono text-sm text-slate-500 dark:text-slate-400 mb-2">404</p>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-white mb-2">Page not found</h1>
        <p className="text-slate-600 dark:text-slate-400 mb-6">
          The page you&apos;re looking for doesn&apos;t exist or has been moved.
        </p>
        <Link
          href="/"
          className="inline-flex items-center min-h-10 md:min-h-0 px-6 py-3 bg-rose-900 text-white rounded-lg hover:bg-rose-950 transition-colors"
        >
          Back to designs
        </Link>
      </div>
    </div>
  );
}
