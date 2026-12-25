// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

type PendingInput = {
  coalesce?: 'hover' | 'drag';
  run: (isCurrent: () => boolean) => Promise<void>;
};

/** Orders WebGPU readbacks across layer replacements. Coalesce only adjacent samples of the same kind. */
export class PointerEventQueue {
  private inputs: PendingInput[] = [];
  private active = false;

  enqueue(input: PendingInput) {
    if (input.coalesce && this.inputs.at(-1)?.coalesce === input.coalesce) {
      this.inputs.pop();
    }
    this.inputs.push(input);
    if (!this.active) void this.drain();
  }

  cancel() {
    // Changing the array invalidates the in-flight read as well as the remaining inputs.
    this.inputs = [];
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
      if (isCurrent()) this.active = false;
    }
  }
}
