import type { ComponentProps } from "react";

export function PageTitle({ children, ...props }: ComponentProps<"h1">) {
  return (
    <h1 {...props} className="font-display text-[2rem] leading-[1.1] font-bold tracking-[-0.02em] md:text-[2.5rem]">
      {children}
    </h1>
  );
}
