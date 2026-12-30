import { useTranslations } from "next-intl";

import { Spinner } from "./spinner";

export function LoadingState() {
  const t = useTranslations("Common");

  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-muted">
      <Spinner />
      <p>{t("loading")}</p>
    </div>
  );
}
