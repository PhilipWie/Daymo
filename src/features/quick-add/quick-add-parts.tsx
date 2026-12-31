// Parts of both quick add forms.
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

import type { QuickAddFormState, QuickAddFormProps } from "./use-quick-add-form";
import { listPath, type QuickAdd } from "./use-quick-add";

type StatusProps = Pick<QuickAddFormProps, "meta" | "failures" | "onDiscard" | "onShowFailure"> & {
  quickAdd: QuickAdd;
  form: QuickAddFormState;
};

/** What could not be loaded or saved, and the last task that was sent. */
export function QuickAddStatus({ quickAdd, form, meta, failures, ...props }: StatusProps) {
  const t = useTranslations("QuickAdd");
  const tasks = useTranslations("Tasks");
  const { sent, unavailable } = quickAdd;
  const { parser, waiting, typed } = form;

  return (
    <>
      {(unavailable && !meta) || parser.failed ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p>
            {t(unavailable === "signed_out" ? "signedOut" : "unavailable")}{" "}
            {unavailable === "signed_out" && (
              <a href="/login" target="_blank" rel="noopener" className="font-semibold underline">
                {tasks("loginAgain")}
              </a>
            )}
          </p>
          <Button
            variant="secondary"
            onClick={form.retry}
          >
            {tasks("retry")}
          </Button>
        </div>
      ) : (
        waiting && <p role="status">{t("stillLoading")}</p>
      )}

      {failures > 0 && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-control border border-danger-ink bg-danger-soft p-3 font-semibold text-danger-ink">
          <p className="flex gap-2">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
            {t("failures", { count: failures })}
          </p>
          <Button variant="secondary" onClick={props.onShowFailure}>
            {t("showFailure")}
          </Button>
        </div>
      )}

      {sent && (
        <p className="text-sm break-words">
          {t(sent.created ? "created" : "sending", { title: sent.title })}{" "}
          {sent.created && (
            <Link
              href={listPath(sent.projectId)}
              // Closing would lose what was typed since.
              onClick={typed ? undefined : props.onDiscard}
              className="inline-flex min-h-11 items-center font-semibold underline"
            >
              {t("showList")}
            </Link>
          )}
        </p>
      )}
    </>
  );
}
