"use client";

// The form of a time block and its changes on their way. It sits in the root
// layout around the tasks and the calendar, which both use it, so that input
// survives navigation and an ended session. It knows neither of them: they join
// with `usePlanningParticipant`.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useChanges, useDialogTurn } from "@/components/changes/changes-provider";
import type { Snapshot, TaskView } from "@/features/tasks/types";
import { useUnsaved } from "@/lib/changes/unsaved";
import { isUnknown } from "@/lib/request";

import { loadBlockTask, sendBlock, type Answer, type Outcome } from "./api";
import { BlockFormDialog } from "./block-form-dialog";
import type { PlanAt } from "./draft";
import type { BlockChange, BlockInput, BlockParts, PlanBlock, PlanTask } from "./types";
import { isUnsaved, useBlockEditor, type BlockEditor, type Command } from "./use-block-editor";

export type PlanningParticipant = {
  /** Fields that the request of a change gets, to say what to send back. */
  ask?: (change: BlockChange) => object;
  /** Takes its own part of the answer. Says whether it was there. */
  take?: (parts: BlockParts) => boolean;
  /** Loads what it shows again, if the answer could not bring it. */
  reload?: () => void;
  /** Shows the dialog of a task, which `snapshot` has the list of. */
  openTask?: (task: TaskView, snapshot: Snapshot) => void;
  /**
   * Hears that a change was made. `readAt` is when the server read what came with
   * the answer, if anything did.
   */
  done?: (change: BlockChange, readAt?: number) => void;
};

type Pending = { key: number; change: BlockChange };

type Planning = {
  /** Changes that the server has not answered yet. */
  pending: Pending[];
  /** The form for a new block of this task. `timeZone` is that of the user. */
  planTask: (task: PlanTask, timeZone: string, at?: PlanAt) => void;
  /** The form for a block that there is. `offersTask` adds a way to its task. */
  openBlock: (
    block: PlanBlock,
    timeZone: string,
    offersTask?: boolean,
    /** Completes its task, or opens it again. The form offers it with this. */
    toggle?: () => void,
  ) => void;
  /** Sends a change of a block in its turn, and shows it as pending. */
  send: (command: Command) => void;
  /** Saves what was dragged, without a form. */
  drop: (drop: Drop) => void;
  /** Returns how to leave. Use `usePlanningParticipant`. */
  join: (participant: PlanningParticipant) => () => void;
};

/** A block that was planned or changed by dragging. */
export type Drop = {
  /** None for a new block. */
  block?: PlanBlock;
  task: { id: string; title: string };
  /** As the server will have them, to show them at once. */
  startsAt: string;
  endsAt: string;
  input: BlockInput;
  /** Says it after it was saved. */
  text: string;
  /** Called with every answer. */
  after: () => void;
};

const nothing = () => {};

// Without a provider, nothing is planned.
const Context = createContext<Planning>({
  pending: [],
  planTask: nothing,
  openBlock: nothing,
  send: nothing,
  drop: nothing,
  join: () => nothing,
});

export const usePlanning = () => useContext(Context);

export function usePlanningParticipant(participant: PlanningParticipant) {
  const { join } = usePlanning();
  // Answers arrive later, so they go to the newest functions.
  const latest = useRef(participant);
  useEffect(() => {
    latest.current = participant;
  });
  useEffect(
    () =>
      join({
        ask: (change) => latest.current.ask?.(change) ?? {},
        take: (parts) => latest.current.take?.(parts) ?? true,
        reload: () => latest.current.reload?.(),
        openTask: (task, snapshot) => latest.current.openTask?.(task, snapshot),
        done: (change, readAt) => latest.current.done?.(change, readAt),
      }),
    [join],
  );
}

/** Why a change did not work, as a message key. */
const reasons = {
  offline: "offline",
  timeout: "timeout",
  server_error: "serverError",
  signed_out: "signedOut",
  not_found: "gone",
  invalid: "rejected",
  conflict: "changed",
  ok: "rejected",
} as const;

export function PlanningProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Planning");
  const onLogin = usePathname() === "/login";
  const { report, settle, undoable, announce, quiet, hush, stamp, latestVersion, sendInTurn } =
    useChanges();
  const [pending, setPending] = useState<Pending[]>([]);
  const [participants] = useState(() => new Set<PlanningParticipant>());
  const [join] = useState(() => (participant: PlanningParticipant) => {
    participants.add(participant);
    return () => void participants.delete(participant);
  });

  /** For what was read before the change, which the answer is not. */
  const publish = (change: BlockChange, outcome: Outcome, parts?: BlockParts) => {
    if (outcome.status !== "ok") return;
    const readAt = parts?.calendar?.readAt ?? parts?.tasks?.readAt;
    for (const each of participants) each.done?.(change, readAt);
  };
  const reload = () => {
    for (const each of participants) each.reload?.();
  };
  /** Says whether all of them found their part. */
  const take = (parts: BlockParts) =>
    [...participants].map((each) => each.take?.(parts) ?? true).every(Boolean);

  function send({ change, taskId, request, done, late }: Command) {
    const key = stamp();
    setPending((all) => [...all, { key, change }]);
    const succeeded = ({ status }: Outcome) => {
      if (status === "ok") settle(change.id, key);
    };
    sendInTurn<Answer>({
      item: change.id,
      parent: taskId,
      request: (signal) =>
        sendBlock(
          request(),
          Object.assign({}, ...[...participants].map((each) => each.ask?.(change))),
          signal,
        ),
      done: ({ outcome, parts }) => {
        // In one step, so that no view shows the state in between.
        const complete = !!parts && take(parts);
        publish(change, outcome, parts);
        setPending((all) => all.filter((other) => other.key !== key));
        succeeded(outcome);
        done(outcome);
        // These answers show that the views are not as they are on screen.
        const news = ["ok", "conflict", "not_found"].includes(outcome.status);
        if (isUnknown(outcome) || (news && !complete)) reload();
      },
      late: ({ outcome, parts }) => {
        succeeded(outcome);
        if (parts) take(parts);
        publish(change, outcome, parts);
        reload();
        late(outcome);
      },
    });
  }

  const explain = (outcome: { status: Outcome["status"] }, title: string) =>
    t(`notice.${reasons[outcome.status]}`, { title });

  function drop({ block, task, startsAt, endsAt, input, text, after }: Drop) {
    const id = block?.id ?? crypto.randomUUID();
    const taskId = task.id;
    const { title } = task;
    const answered = (outcome: Outcome) => {
      after();
      if (outcome.status === "ok") {
        if (outcome.changeId) return undoable(text, outcome.changeId, title);
        return announce(text);
      }
      const reason = outcome.status === "invalid" ? outcome.reason : undefined;
      const message =
        reason === "task_not_found" || reason === "task_completed"
          ? t(`error.${reason}`)
          : explain(outcome, title);
      report(message, stamp(), id);
    };
    quiet();
    send({
      change: { type: block ? "update" : "create", id, taskId, title, startsAt, endsAt },
      taskId,
      request: () =>
        block
          ? {
              type: "update",
              id,
              input: { ...input, expectedVersion: latestVersion(id, block.version) },
            }
          : { type: "create", input: { ...input, id, taskId } },
      done: answered,
      late: (outcome) => {
        if (outcome.status === "ok") answered(outcome);
      },
    });
  }

  const editors = useBlockEditor({
    send,
    nextKey: stamp,
    latestVersion,
    announce,
    undoable,
    report: (text, id) => report(text, stamp(), id),
    explain,
    hush,
  });
  const { editor } = editors;

  // The form whose task is being loaded. A ref, as a double click comes before
  // the button shows it.
  const loading = useRef<number>(undefined);
  const [opening, setOpening] = useState<number>();

  async function openTask({ key, task }: BlockEditor) {
    if (loading.current === key) return;
    loading.current = key;
    setOpening(key);
    const reply = await loadBlockTask(task.id);
    if (loading.current === key) {
      loading.current = undefined;
      setOpening(undefined);
    }
    // As it is now, with what was typed meanwhile. A closed form stays closed.
    const current = editors.find(key);
    if (!current) return;
    if ("status" in reply) {
      return editors.put({
        ...current,
        failure: explain(reply, task.title),
        signedOut: reply.status === "signed_out",
      });
    }
    // With input, the form waits behind the task, else it makes way.
    if (!isUnsaved(current) && !current.saving) editors.remove(current);
    quiet();
    for (const each of participants) each.openTask?.(reply.task, reply.snapshot);
  }

  // The tasks and the calendar have dialogs too.
  const turn = useDialogTurn("planning", editor?.rank);

  // Leaving the page would lose input and changes that are still on their way.
  useUnsaved(pending.length > 0 || editors.unsaved);

  const value: Planning = {
    pending,
    planTask: (task, timeZone, at) => {
      quiet();
      editors.openNew(task, timeZone, at);
    },
    openBlock: (block, timeZone, offersTask, toggle) => {
      quiet();
      editors.openBlock(block, timeZone, offersTask, toggle);
    },
    send,
    drop,
    join,
  };

  return (
    <Context value={value}>
      {children}
      <BlockFormDialog
        editors={editors}
        hidden={onLogin || !turn}
        opening={opening}
        onOpenTask={openTask}
      />
    </Context>
  );
}
