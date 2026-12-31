"use client";

// After an occurrence of a series was dragged: only this one, or the series.
import { useTranslations } from "next-intl";

import { useDialogTurn, useHoldErrors } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

import type { DropQuestion } from "./use-drag";

type Props = { question: DropQuestion | null; onClose: () => void };

export function DropQuestionDialog({ question, onClose }: Props) {
  const t = useTranslations("Calendar");
  const cancel = useTranslations("Projects");
  const turn = useDialogTurn("calendar-drop", question?.rank);
  useHoldErrors(!!question);
  const choose = (answer: () => void) => () => {
    onClose();
    answer();
  };
  return (
    <Dialog open={!!question && turn} onClose={onClose} title={t("drag.title")}>
      {question && (
        <div className="flex flex-col gap-3">
          <p>{t("drag.text", { title: question.title, when: question.when })}</p>
          <Button onClick={choose(question.one)}>{t("scope.one")}</Button>
          <Button onClick={choose(question.series)}>{t("scope.series")}</Button>
          <Button variant="quiet" onClick={onClose}>
            {cancel("cancel")}
          </Button>
        </div>
      )}
    </Dialog>
  );
}
