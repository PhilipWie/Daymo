import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";

import { readSnapshot } from "@/features/tasks/snapshot";
import { ProjectPage } from "@/features/tasks/views";
import { requireSession } from "@/server/auth/session";
import { authorOf } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { listProjects } from "@/server/services/projects";
import { getUserTimeZone } from "@/server/services/user-settings";

/** The project at this address, or nothing for an unknown, trashed or malformed ID. */
async function find(session: Session, params: PageProps<"/tasks/projects/[id]">["params"]) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return;
  const result = await listProjects(authorOf(session), { includeArchived: true });
  if (result.status !== "ok") throw new Error(`Projects could not be listed: ${result.status}`);
  return result.value.find((project) => project.id === id.data.toLowerCase());
}

export async function generateMetadata({
  params,
}: PageProps<"/tasks/projects/[id]">): Promise<Metadata> {
  const session = await requireSession();
  const t = await getTranslations("Projects");
  return { title: (await find(session, params))?.name ?? t("notFoundTitle") };
}

export default async function Page({ params }: PageProps<"/tasks/projects/[id]">) {
  const session = await requireSession();
  const project = await find(session, params);
  if (!project) notFound();

  return (
    <ProjectPage
      id={project.id}
      snapshot={await readSnapshot(session, [project.id])}
      timeZone={await getUserTimeZone(session)}
      now={new Date().getTime()}
    />
  );
}
