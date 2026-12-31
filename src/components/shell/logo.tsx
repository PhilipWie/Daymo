/** The mark of the app icon, see `public/icons/icon.svg`. */
export function Logo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 28 28" className="size-7 shrink-0">
      <rect x="1" y="1" width="26" height="26" rx="8" className="fill-nav-active" />
      <path d="M7 18a7 7 0 0 1 14 0Z" className="fill-nav-active-text" />
      <path d="M6 21.5h16" strokeWidth="2" strokeLinecap="round" className="stroke-nav-active-text" />
    </svg>
  );
}
