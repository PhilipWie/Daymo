"use client";

// The tasks that are not planned yet, on a phone, opened from the menu.
import { useTranslations } from "next-intl";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { Dialog } from "@/components/ui/dialog";
import { useBackCloses } from "@/lib/changes/use-back-closes";

import type { CalendarSnapshot } from "./types";
import { Unplanned } from "./unplanned";

type List = NonNullable<CalendarSnapshot["unplanned"]>;

type Props = {
  open: boolean;
  onClose: () => void;
  unplanned?: List;
  onPlan: (task: List["tasks"][number]) => void;
};

export function UnplannedSheet({ open, onClose, unplanned, onPlan }: Props) {
  const t = useTranslations("Planning");
  useBackCloses(open, onClose);
  useHoldErrors(open);

  return (
    <Dialog variant="drawer" open={open} onClose={onClose} title={t("unplanned.title")}>
      {/* Only while open: a wide screen has the same list on the page. */}
      {open && unplanned && <Unplanned {...unplanned} onPlan={onPlan} sheet />}
    </Dialog>
  );
}
