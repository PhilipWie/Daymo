// `test` for all tests with a browser: it fails when anything in any context
// violates the content security policy.
import { test as base, expect, type BrowserContext } from "@playwright/test";

export * from "@playwright/test";

export const test = base.extend<{
  /** The violations so far. A test that provokes one takes it out. */
  violations: string[];
  /** For a context that `browser` did not create. */
  watch: (context: BrowserContext) => void;
}>({
  violations: [
    async ({ browser }, use) => {
      const violations: string[] = [];
      const watch = (context: BrowserContext) => watchContext(context, violations);
      browser.on("context", watch);
      await use(violations);
      browser.off("context", watch);
      expect(violations, "content security policy violations").toEqual([]);
    },
    { auto: true },
  ],
  watch: async ({ violations }, provide) => {
    await provide((context) => watchContext(context, violations));
  },
});

// Chromium reports every violation of a page to the console, also without
// JavaScript, and names the policy in the message. A service worker only gets an
// event, so it writes that to the console itself.
function watchContext(context: BrowserContext, violations: string[]) {
  context.on("console", (message) => {
    if (/content security policy/i.test(message.text())) violations.push(message.text());
  });
  context.on("serviceworker", (worker) => {
    const report = worker.evaluate(() => {
      addEventListener("securitypolicyviolation", (event) => {
        const { violatedDirective } = event as SecurityPolicyViolationEvent;
        console.log(`Content Security Policy of the worker: ${violatedDirective}`);
      });
    });
    // The worker may be gone already.
    report.catch(() => {});
  });
}
