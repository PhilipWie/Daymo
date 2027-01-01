// In the shape of the header and the grid, so that nothing moves.
import { LoadingState } from "@/components/ui/loading-state";

export default function Loading() {
  return (
    <div data-wide>
      <div aria-hidden="true" className="mb-6 h-12 w-56 rounded-control bg-control" />
      <div aria-hidden="true" className="mb-4 h-11 w-full max-w-md rounded-control bg-control" />
      {/* As over the grid, a wheel that starts here does not move the page, where CSS can stop it. */}
      <div
        data-keeps-wheel
        className="h-[calc(100dvh-15rem)] min-h-96 overflow-y-auto rounded-panel bg-surface shadow-card md:border md:border-border"
      >
        <LoadingState />
      </div>
    </div>
  );
}
