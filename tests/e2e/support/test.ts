// `test` for all tests with a browser: it fails when anything in any context
// violates the content security policy, or when the app serves a page without
// its policy.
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

/** Marks a response that a test made up, so it is not the app's. */
export const madeUpHeader = "x-made-up-by-the-test";

// The policy with a nonce, or the one of the offline page with its hashes.
const pagePolicies = [
  /(^|; )script-src 'self' 'nonce-[^']+' 'strict-dynamic'(;|$)/,
  /(^|; )script-src 'sha256-[^']+'; style-src 'sha256-[^']+'(;|$)/,
];

// Chromium reports every violation of a page to the console, also without
// JavaScript, and names the policy in the message. A service worker only gets an
// event, so it writes that to the console itself. That listener is added once
// the worker exists, so violations while it installs can be missed.
function watchContext(context: BrowserContext, violations: string[]) {
  // Without a policy there is nothing to violate, so every page is checked.
  context.on("response", (response) => {
    const headers = response.headers();
    if (
      response.request().resourceType() !== "document" ||
      !headers["content-type"]?.startsWith("text/html") ||
      headers[madeUpHeader]
    ) {
      return;
    }
    const policy = headers["content-security-policy"] ?? "none";
    if (!pagePolicies.some((expected) => expected.test(policy))) {
      violations.push(`Page without its policy: ${response.url()} has: ${policy}`);
    }
  });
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
