// Navigation inside the calendar page changes the address in the browser, so
// that the server renders nothing: the page reads its days by itself. Next.js
// takes `history.pushState` into its router, so `useSearchParams` follows.
import Link from "next/link";
import { createContext, useContext, type ComponentProps } from "react";

/** True on the calendar page. Elsewhere its links lead there as usual. */
export const InCalendar = createContext(false);

export function navigate(address: string) {
  // Going back would else stay on the same days.
  if (address === window.location.pathname + window.location.search) return;
  // Not with the present state, which holds the markers of open dialogs.
  window.history.pushState(null, "", address);
  if (window.scrollY > 0) window.scrollTo(0, 0);
}

type Props = Omit<ComponentProps<typeof Link>, "href" | "onNavigate" | "prefetch"> & {
  href: string;
};

/**
 * A real link, for a new tab and the like. Next.js calls `onNavigate` for a
 * plain click only, which is then handled here.
 */
export function CalendarLink({ href, ...props }: Props) {
  const here = useContext(InCalendar);
  return (
    <Link
      {...props}
      href={href}
      // Nothing is rendered on the server for it.
      prefetch={here ? false : undefined}
      onNavigate={
        here
          ? (event) => {
              event.preventDefault();
              navigate(href);
            }
          : undefined
      }
    />
  );
}
