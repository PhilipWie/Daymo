"use client";

import { ErrorContent } from "@/components/error-view";

// Keeps the navigation when a page fails.
export default function ErrorPage({ retry }: { retry: () => void }) {
  return <ErrorContent retry={retry} />;
}
