// Changes the address in the browser, so that the server renders nothing: the
// page reads its data by itself. Next.js takes `history.pushState` into its
// router, so `useSearchParams` follows.
export function navigate(address: string) {
  // Going back would else stay on the same days.
  if (address === window.location.pathname + window.location.search) return;
  // Not with the present state, which holds the markers of open dialogs.
  window.history.pushState(null, "", address);
  if (window.scrollY > 0) window.scrollTo(0, 0);
}
