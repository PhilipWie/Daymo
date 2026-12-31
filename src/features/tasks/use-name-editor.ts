// The dialog of a project or a tag with its input. See `tasks-provider.tsx`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { createProjectSchema, createTagSchema, defaultProjectColor } from "@/lib/task-input";

import type { Outcome, TaskRequest } from "./api";
import { isUnknown, type Core } from "./core";
import type { Change } from "./state";
import type { ProjectView, TagView } from "./types";

export type Values = { name: string; color: string };

export type NameEditor = {
  key: number;
  /** Of all waiting dialogs, task or name, the lowest is shown. */
  rank: number;
  kind: "project" | "tag";
  newId: string;
  base: ProjectView | TagView | null;
  values: Values;
  error?: "nameRequired" | "nameTooLong" | "invalidText";
  saving: boolean;
  /** Asking whether to discard the input, or to trash or delete the item. */
  confirming?: "discard" | "remove";
  lost: Values[];
  gone?: boolean;
  failure?: string;
  signedOut?: boolean;
  conflict?: ProjectView | TagView;
};

const valuesOf = (item: ProjectView | TagView | null): Values => ({
  name: item?.name ?? "",
  color: item && "color" in item ? item.color : defaultProjectColor,
});

const isChanged = (from: Values, values: Values) =>
  from.name !== values.name || from.color !== values.color;

export const isUnsavedName = (editor: NameEditor) =>
  isChanged(valuesOf(editor.base), editor.values);

export function useNameEditor(core: Core) {
  const t = useTranslations("Projects");
  // The first one is shown. Others wait, for example after a failed save.
  const [editors, setEditors] = useState<NameEditor[]>([]);
  const editor = editors[0];
  // For answers that arrive late.
  const latest = useRef(editors);
  useEffect(() => {
    latest.current = editors;
  }, [editors]);

  function open(kind: NameEditor["kind"], base: ProjectView | TagView | null) {
    const key = core.nextKey();
    const opened: NameEditor = {
      key,
      // Before any that still wait, which are kept.
      rank: -key,
      kind,
      newId: crypto.randomUUID(),
      base,
      values: valuesOf(base),
      saving: false,
      lost: [],
    };
    setEditors((all) => [opened, ...all]);
  }

  /** Updates the editor, or has it wait again if it was closed while saving. */
  function put(next: NameEditor) {
    if (!latest.current.some((other) => other.key === next.key)) core.hush();
    const rank = core.nextKey();
    setEditors((all) =>
      all.some((other) => other.key === next.key)
        ? all.map((other) => (other.key === next.key ? { ...next, rank: other.rank } : other))
        : [...all, { ...next, rank }],
    );
  }
  const remove = ({ key }: NameEditor) =>
    setEditors((all) => all.filter((other) => other.key !== key));

  function finish(sent: NameEditor, intent: "save" | "remove", outcome: Outcome) {
    const { base, values, lost, kind } = sent;
    const kept = { ...sent, saving: false, confirming: undefined, failure: undefined };
    const title = (intent === "remove" ? base!.name : values.name.trim()) || base?.name || "";

    switch (outcome.status) {
      case "ok": {
        const item = outcome.item as ProjectView | TagView;
        // It exists from an attempt without an answer, maybe with other values.
        if (!base && !outcome.changed && intent === "save") {
          return save({ ...kept, base: item, lost: [] });
        }
        remove(sent);
        if (intent === "remove") {
          const text = t(kind === "project" ? "trashed" : "tagDeleted", { name: title });
          return core.undoable(text, outcome.changeId, title);
        }
        return core.announce(t("saved", { name: title }));
      }
      case "conflict": {
        const current = outcome.current as ProjectView | TagView;
        const now = valuesOf(current);
        // Only this page's own lost attempts changed it: carry on.
        const own =
          lost.length > 0 &&
          (["name", "color"] as const).every(
            (field) =>
              (base && now[field] === valuesOf(base)[field]) ||
              lost.some((other) => other[field] === now[field]),
          );
        const next = { ...kept, base: current, lost: [] };
        if (own) return intent === "remove" ? trash(next) : save(next);
        return put({ ...next, conflict: current });
      }
      case "not_found": {
        if (intent === "remove" || !isUnsavedName(sent)) {
          remove(sent);
          return core.report(outcome, title);
        }
        return put({ ...kept, gone: true, conflict: undefined });
      }
      default: {
        const taken = outcome.status === "invalid" && outcome.reason === "tag_exists";
        return put({
          ...kept,
          lost:
            isUnknown(outcome) && intent === "save"
              ? [...lost, { ...values, name: values.name.trim() }]
              : lost,
          failure: taken ? t("tagExists", { name: title }) : core.explain(outcome, title),
          signedOut: outcome.status === "signed_out",
        });
      }
    }
  }

  function send(
    sent: NameEditor,
    intent: "save" | "remove",
    change: Change,
    request: () => TaskRequest,
  ) {
    put({ ...sent, saving: true, confirming: undefined, failure: undefined });
    core.send({
      change,
      request,
      done: (outcome) => finish(sent, intent, outcome),
      late: (outcome) => {
        if (outcome.status !== "ok") return;
        const waiting = latest.current.find((other) => other.key === sent.key);
        if (!waiting || waiting.saving) return;
        if (!isChanged(sent.values, waiting.values)) remove(sent);
        else put({ ...waiting, gone: intent === "remove", failure: undefined });
      },
    });
  }

  function check(given: NameEditor): boolean {
    const schema = given.kind === "project" ? createProjectSchema : createTagSchema;
    const input = given.kind === "project" ? given.values : { name: given.values.name };
    const issue = schema.safeParse(input).error?.issues[0];
    if (!issue) return true;
    const error =
      issue.code === "too_big"
        ? "nameTooLong"
        : issue.code === "too_small"
          ? "nameRequired"
          : "invalidText";
    put({ ...given, error, confirming: undefined });
    return false;
  }

  function save(given: NameEditor) {
    if (!check(given)) return;
    const { base, values, kind, newId, lost } = given;
    const sent = { ...given, error: undefined, conflict: undefined };
    const name = values.name.trim();
    const { color } = values;

    if (!base) {
      if (kind === "tag") {
        const tag = { id: newId, name, version: 1, taskCount: 0, pending: true };
        return send(sent, "save", { type: "tag-create", tag }, () => ({
          type: "tag-create",
          input: { name },
        }));
      }
      const project: ProjectView = {
        id: newId,
        name,
        color,
        position: Number.MAX_SAFE_INTEGER,
        archived: false,
        version: 1,
        openCount: 0,
        taskCount: 0,
        pending: true,
      };
      return send(sent, "save", { type: "project-create", project }, () => ({
        type: "project-create",
        input: { id: newId, name, color },
      }));
    }

    const from = valuesOf(base);
    const changed = (field: keyof Values) =>
      [{ name, color }, ...lost].some((other) => other[field] !== from[field]);
    const input = {
      ...(changed("name") && { name }),
      ...(kind === "project" && changed("color") && { color }),
    };
    if (Object.keys(input).length === 0) return remove(given);
    send(
      sent,
      "save",
      { type: kind === "project" ? "project-update" : "tag-update", id: base.id, values: input },
      () => ({
        type: kind === "project" ? "project-update" : "tag-rename",
        id: base.id,
        input: { ...input, expectedVersion: core.latestVersion(base.id, base.version) },
      }),
    );
  }

  /** Moves a project to the trash, or deletes a tag. */
  function trash(given: NameEditor) {
    const base = given.base!;
    const project = given.kind === "project";
    send(
      given,
      "remove",
      { type: project ? "project-trash" : "tag-delete", id: base.id },
      () => ({
        type: project ? "project-trash" : "tag-delete",
        id: base.id,
        input: { expectedVersion: core.latestVersion(base.id, base.version) },
      }),
    );
  }

  /** For an item that is gone. */
  function saveAsNew(gone: NameEditor) {
    save({ ...gone, base: null, newId: crypto.randomUUID(), gone: false, lost: [] });
  }

  function close() {
    if (!editor) return;
    if (editor.saving || !isUnsavedName(editor)) return remove(editor);
    put({ ...editor, confirming: editor.confirming ? undefined : "discard" });
  }

  return {
    editor,
    unsaved: editors.some((other) => other.saving || isUnsavedName(other)),
    open,
    put,
    remove,
    save,
    trash,
    saveAsNew,
    close,
  };
}
