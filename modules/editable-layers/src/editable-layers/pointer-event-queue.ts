// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {_deepEqual} from '@deck.gl/core';

/** Rows whose identity can be checked when a prior queued edit replaced the data. */
export function getEditableRows(data: unknown): unknown[] | undefined {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object' && 'features' in data && Array.isArray(data.features)) {
    return data.features;
  }
  return undefined;
}

type PendingInput = {
  press?: boolean;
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
    // A second press may already be waiting behind several controlled renders.
    // Only check for a copied collection when that earlier link is still needed.
    if (
      !this.sources ||
      (source !== this.latestEdit &&
        !(this.inputs.some(input => input.press) && this.matchesEdit(source)))
    ) {
      this.sources = new WeakSet();
    }
    if (source && typeof source === 'object') this.sources.add(source);
    this.latestEdit = result;
  }

  followsEdit(source: unknown, result: unknown) {
    return this.sources?.has(source as object) && this.matchesEdit(result);
  }

  private matchesEdit(data: unknown) {
    if (data === this.latestEdit) return true;
    const proposed = getEditableRows(this.latestEdit);
    return proposed && _deepEqual(proposed, getEditableRows(data), -1);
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

  /** A controller pan must wait for earlier picks to finish in the original view. */
  get busy(): boolean {
    return this.active;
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
