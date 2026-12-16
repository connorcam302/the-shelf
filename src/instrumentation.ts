// Runs once when the app server starts. The Node server checks for scheduled draws (migration 029)
// that are due; `next build` and the edge runtime don't. Set DRAW_SCHEDULER=off to disable it,
// for example on extra instances or a preview deployment.
export async function register() {
  // The import stays inside this check so the edge build leaves the database code out entirely.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.NEXT_PHASE === 'phase-production-build' || process.env.DRAW_SCHEDULER === 'off') return;
    const { startDrawScheduler } = await import('./server/draw-scheduler');
    startDrawScheduler();
  }
}
