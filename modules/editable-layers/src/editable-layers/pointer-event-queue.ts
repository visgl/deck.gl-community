// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

type PendingInput = {
  coalesce?: 'hover' | 'pointermove' | 'panmove';
  run: (isCurrent: () => boolean) => Promise<void>;
};

/** Orders input and async readbacks across layer replacements and keeps the latest pending move samples. */
export class PointerEventQueue {
  private inputs: PendingInput[] = [];
  private active = false;
  private draining?: Promise<void>;
  private sources?: WeakSet<object>;
  latestEdit?: object;
  // A new controlled collection can arrive before onEdit finishes a background save.
  resumeEdit?: () => void;

  /** Only successive edits of the same collection can carry a queued gesture forward. */
  recordEdit(source: object, result: object) {
    if (!this.sources || source !== this.latestEdit) this.sources = new WeakSet();
    if (source && typeof source === 'object') this.sources.add(source);
    this.latestEdit = result;
  }

  followsEdit(source: unknown, result: unknown) {
    return result === this.latestEdit && this.sources?.has(source as object);
  }

  enqueue(input: PendingInput) {
    const kind = input.coalesce;
    const last = this.inputs.at(-1)?.coalesce;
    if (kind && last === kind) {
      this.inputs.pop();
    } else if (
      ((kind === 'pointermove' && last === 'panmove') ||
        (kind === 'panmove' && last === 'pointermove')) &&
      this.inputs.at(-2)?.coalesce === kind
    ) {
      // Preserve each kind's turn. Moving the next pan behind every pointer
      // sample can starve the drag indefinitely when a pick takes a frame.
      this.inputs.splice(-2, 1, input);
      return;
    }
    this.inputs.push(input);
    if (!this.active) this.draining = this.drain();
  }

  /** Resolves after the current sequence has drained. */
  whenIdle(): Promise<void> {
    return this.draining ?? Promise.resolve();
  }

  cancel() {
    // Changing the array invalidates the in-flight read as well as the remaining inputs.
    this.inputs = [];
    this.finish();
  }

  private finish() {
    this.resumeEdit?.();
    this.resumeEdit = undefined;
    this.latestEdit = undefined;
    this.sources = undefined;
    this.active = false;
  }

  private async drain() {
    this.active = true;
    const inputs = this.inputs;
    const isCurrent = () => inputs === this.inputs;
    try {
      while (isCurrent() && inputs.length) {
        await inputs.shift()!.run(isCurrent);
      }
    } finally {
      if (isCurrent()) this.finish();
    }
  }
}
