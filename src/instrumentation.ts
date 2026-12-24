export async function register() {
  // Next also calls this while building, where there's nothing to protect yet.
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { checkStartup } = await import("./server/startup");
    await checkStartup();
  }
}
