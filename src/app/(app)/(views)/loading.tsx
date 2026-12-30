// Not for the settings: React shows a large page inside such a boundary with
// JavaScript only, and the settings work without it.
import { LoadingState } from "@/components/ui/loading-state";

export default function Loading() {
  return <LoadingState />;
}
