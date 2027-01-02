// In the shape of the header and the grid, so that nothing moves.
import { LoadingState } from "@/components/ui/loading-state";

export default function Loading() {
  return (
    <div
      data-wide
      className="md:-mb-10 md:flex md:min-h-[calc(100dvh-2.25rem-env(safe-area-inset-top))] md:flex-col"
    >
      <div aria-hidden="true" className="mb-6 h-12 w-56 rounded-control bg-control md:mb-4" />
      <div aria-hidden="true" className="mb-4 h-11 w-full max-w-md rounded-control bg-control md:hidden" />
      {/* As over the grid, a wheel that starts here does not move the page, where CSS can stop it. */}
      <div
        data-keeps-wheel
        className="overflow-y-auto max-md:h-[calc(100dvh-15rem)] max-md:min-h-96 max-md:rounded-panel max-md:bg-surface max-md:shadow-card md:min-h-64 md:grow"
      >
        <LoadingState />
      </div>
    </div>
  );
}
