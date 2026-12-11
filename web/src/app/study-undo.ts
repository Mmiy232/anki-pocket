// The Study screen's undo bookkeeping: Undo may only take back what the study screen
// itself changed, never what came before it (an import, say), whatever else the
// engine's undo stack holds.
// License: GNU AGPL, version 3 or later.
//
// Two checks, both needed:
// - The screen's changes are counted only when they changed something: the engine keeps
//   no undo step for an operation without changes (a flag the card already has), so
//   counting one would let Undo reach the step before it.
// - The engine's next undo must be one of the screen's own kinds of change, named as
//   the engine names it (Anki's English op names), and the one the screen recorded last.
// When the engine has nothing to undo (it restarted after a timeout: the undo history
// lives in memory), everything recorded is forgotten. After a failed undo only a status
// read again is trusted: unreadable means unknown, and unknown means forget.

/** The engine's names (rslib ops.rs, English) of the changes the study screen makes. */
export const OWN_OPS: ReadonlySet<string> = new Set([
  "Answer Card",
  "Set Flag",
  "Update Tag", // adding "marked"
  "Remove Tag", // removing it
  "Bury",
  "Suspend",
]);

export class StudyUndo {
  /** The engine's names of this screen's changes still undoable, oldest first. */
  #steps: string[] = [];

  /** How many of this screen's changes Undo may still take back. */
  get count(): number {
    return this.#steps.length;
  }

  /**
   * A change of this screen was saved. `changed`: how many cards or notes it changed
   * (0: the engine kept no undo step for it). `engineUndo`: the engine's next undo
   * read right after it, which is this change if it was kept.
   */
  record(changed: number, engineUndo: string | null): void {
    if (changed > 0 && engineUndo !== null && OWN_OPS.has(engineUndo)) {
      this.#steps.push(engineUndo);
    }
  }

  /**
   * What Undo would undo, given the engine's next undo (`null`: nothing), or null if
   * Undo must stay disabled: nothing of this screen's is left, or the engine's next
   * undo is not the screen's last change.
   */
  offer(engineUndo: string | null): string | null {
    if (engineUndo === null) {
      this.#steps = [];
      return null;
    }
    const last = this.#steps.at(-1);
    return last !== undefined && OWN_OPS.has(engineUndo) && engineUndo === last ? engineUndo : null;
  }

  /** The engine undid the screen's last change. */
  undone(): void {
    this.#steps.pop();
  }

  /**
   * An undo failed; `engineUndo` is the engine's next undo read again afterwards
   * (undefined: it could not be read). Unless the engine still shows the screen's last
   * change on top, whether the undo happened is not known: everything is forgotten.
   */
  failed(engineUndo: string | null | undefined): void {
    if (engineUndo === undefined || engineUndo === null || engineUndo !== this.#steps.at(-1)) {
      this.#steps = [];
    }
  }
}
