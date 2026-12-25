// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

type PendingInput = {
  coalesce?: 'hover' | 'pointermove' | 'panmove';
  run: (isCurrent: () => boolean) => Promise<void>;
};

/** Orders WebGPU readbacks across layer replacements and keeps the latest pending move samples. */
export class PointerEventQueue {
  private inputs: PendingInput[] = [];
  private active = false;
  /** Last data object emitted during this batch, for presses already waiting behind that edit. */
  latestEdit?: object;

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
      // Mjolnir alternates pressed pointermove and panmove. Keep the latest of each
      // in delivery order, without crossing a press, release or other queued event.
      this.inputs.splice(-2, 1);
    }
    this.inputs.push(input);
    if (!this.active) void this.drain();
  }

  cancel() {
    // Changing the array invalidates the in-flight read as well as the remaining inputs.
    this.inputs = [];
    this.latestEdit = undefined;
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
      if (isCurrent()) {
        this.latestEdit = undefined;
        this.active = false;
      }
    }
  }
}
