// Shared setup of the component tests. They need `// @vitest-environment jsdom`.
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach } from "vitest";

import messages from "@/messages/de.json";

afterEach(cleanup);

/** Renders with the German messages. */
export function renderWithMessages(ui: ReactNode) {
  return render(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="de" messages={messages} timeZone="Europe/Berlin">
        {children}
      </NextIntlClientProvider>
    ),
  });
}
