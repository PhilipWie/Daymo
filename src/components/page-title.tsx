import type { ComponentProps } from "react";

export function PageTitle({ children, ...props }: ComponentProps<"h1">) {
  return (
    <h1 {...props} className="text-2xl font-semibold tracking-tight md:text-3xl">
      {children}
    </h1>
  );
}
