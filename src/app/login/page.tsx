import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { Logo } from "@/components/shell/logo";
import { appName } from "@/lib/app";
import { safeNextPath } from "@/server/auth/next-path";
import { getSession } from "@/server/auth/session";

import { LoginForm } from "./login-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Login");
  return { title: t("title") };
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const next = safeNextPath((await searchParams).next);
  if (await getSession()) redirect(next);
  const t = await getTranslations("Login");

  return (
    <main className="flex min-h-dvh items-center justify-center pt-[env(safe-area-inset-top)] pr-[calc(1rem+env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[calc(1rem+env(safe-area-inset-left))]">
      <div className="w-full max-w-sm py-8">
        <p className="mb-6 flex items-center justify-center gap-2.5 font-display text-2xl font-bold">
          <Logo />
          {appName}
        </p>
        <div className="rounded-panel bg-surface p-6 shadow-raised">
          <h1 className="mb-6 font-display text-[2rem] leading-[1.1] font-bold tracking-[-0.02em]">
            {t("title")}
          </h1>
          <LoginForm next={next} />
        </div>
      </div>
    </main>
  );
}
