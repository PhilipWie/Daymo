export async function register() {
  // Next.js calls this in every runtime. The check needs Node.js.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}
