import type { RunEvent } from "./contracts.js";

export interface EventWindow {
  /** Events after the sequence number asked for, oldest first. */
  readonly events: readonly RunEvent[];
  /** True when events were dropped before this window, so the client must reload a snapshot. */
  readonly gap: boolean;
  /** The sequence number the client should ask from next. */
  readonly nextSequence: number;
}

/**
 * A fixed-size ring of run events. A client that falls behind is told it fell
 * behind rather than being handed a silently incomplete story.
 */
export class EventBuffer {
  readonly #capacity: number;
  #events: RunEvent[] = [];
  #nextSequence = 0;

  constructor(capacity = 500) {
    if (capacity < 1) throw new Error("An event buffer needs room for at least one event.");
    this.#capacity = capacity;
  }

  get size(): number {
    return this.#events.length;
  }

  get nextSequence(): number {
    return this.#nextSequence;
  }

  /** Events must arrive in order and without repeats, or the buffer refuses them. */
  push(event: RunEvent): void {
    if (event.sequence !== this.#nextSequence) {
      throw new Error(
        `Event ${String(event.sequence)} arrived out of order; ${String(this.#nextSequence)} was expected.`,
      );
    }
    this.#nextSequence += 1;
    this.#events.push(event);
    if (this.#events.length > this.#capacity) {
      this.#events = this.#events.slice(this.#events.length - this.#capacity);
    }
  }

  /** Everything after `sequence`. Pass -1 for the whole window. */
  since(sequence: number): EventWindow {
    const first = this.#events[0];
    const gap = first !== undefined && first.sequence > sequence + 1;
    const events = this.#events.filter((event) => event.sequence > sequence);
    return { events, gap, nextSequence: this.#nextSequence };
  }
}
