export async function register() {
  // Next also calls this while building, where there's nothing to protect yet.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV === "production") {
    const { checkStartup } = await import("./server/startup");
    await checkStartup();
  }
  const { startHousekeeping } = await import("./server/housekeeping");
  startHousekeeping();
}
