/**
 * The thread a design is stitched in, as the shared store.ts expects it.
 *
 * The public app lets this be chosen (its own, longer, threads.ts). Here every
 * design is Size 5 Pearl Cotton and the calculator takes no notice of it.
 */
export type ThreadType = "pearl-5";

export interface ThreadChoice {
  threadType: ThreadType;
  threadStrands: number | null;
}

export const DEFAULT_THREAD_CHOICE: ThreadChoice = { threadType: "pearl-5", threadStrands: null };
