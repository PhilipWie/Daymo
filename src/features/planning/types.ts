// Time blocks as the browser gets them. Points in time are ISO 8601 strings.
import type { CalendarSnapshot } from "@/features/calendar/types";
import type { Snapshot, TaskView } from "@/features/tasks/types";
import type { ChangedVersion } from "@/server/services/history";
import type { InvalidReason } from "@/server/services/results";
import type { ListedBlock, TimeBlock } from "@/server/services/time-blocks";

/** A block with what the calendar shows of its task. */
export type BlockView = Omit<ListedBlock, "startsAt" | "endsAt" | "createdAt" | "updatedAt"> & {
  startsAt: string;
  endsAt: string;
  /** Its change has not been answered by the server yet. */
  pending?: boolean;
};

export function toBlockView(block: ListedBlock): BlockView {
  const { createdAt, updatedAt, startsAt, endsAt, ...shown } = block;
  void [createdAt, updatedAt];
  return { ...shown, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
}

/** The planned time of a task, for its row and its dialog. */
export type PlannedView = {
  blockId: string;
  startsAt: string;
  endsAt: string;
  version: number;
  /** Other blocks of the task that have not ended yet. */
  more: number;
};

/** What the form needs of the task that is planned. */
export type PlanTask = { id: string; title: string; estimateMinutes?: number | null };

/** What the form needs of a block that there is. */
export type PlanBlock = {
  id: string;
  taskId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  version: number;
  /** Of its task, as far as the opener knows. */
  completed?: boolean;
};

export type BlockTimes = Omit<PlanBlock, "title">;

export function toBlockTimes(block: TimeBlock): BlockTimes {
  const { id, taskId, version } = block;
  const [startsAt, endsAt] = [block.startsAt.toISOString(), block.endsAt.toISOString()];
  return { id, taskId, version, startsAt, endsAt };
}

/** A change that the server has not answered yet. */
export type BlockChange =
  | {
      type: "create" | "update";
      id: string;
      taskId: string;
      title: string;
      startsAt: string;
      endsAt: string;
      /** The task, if it is created with the block, so that the lists show it. */
      created?: { task: TaskView; projectName: string | null; projectColor: string | null };
    }
  | { type: "remove"; id: string };

/** What a create or an update says, as the service takes it. */
export type BlockInput = { start?: string; minutes?: number; timeZone?: string };

/** A task that is created with its first block. */
export type NewTaskInput = { id: string; title: string; notes: string; projectId: string | null };

export type BlockRequest =
  | { type: "createWithTask"; input: { task: NewTaskInput; block: BlockInput & { id: string } } }
  | { type: "create"; input: BlockInput & { id: string; taskId: string } }
  | { type: "update"; id: string; input: BlockInput & { expectedVersion: number } }
  | { type: "remove"; id: string; input: { expectedVersion: number } };

export type BlockResult =
  | {
      status: "ok";
      item: BlockTimes;
      /** False if the server had it so already. */
      changed: boolean;
      changeId: string | null;
      versions: ChangedVersion[];
    }
  | { status: "conflict"; current: BlockTimes }
  | { status: "invalid"; reason: InvalidReason; fields: string[] }
  | { status: "not_found" };

/** What the answer brings for the views that asked, see `usePlanningParticipant`. */
export type BlockParts = { calendar?: CalendarSnapshot; tasks?: Snapshot };

export type BlockReply = BlockParts & { result: BlockResult };

/** A task, to open it from its block. */
export type BlockTaskReply = { task: TaskView; snapshot: Snapshot };
