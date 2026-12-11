// Node tests for the Study screen's undo bookkeeping (src/app/study-undo.ts): Undo may
// only take back what the study screen itself changed, never what came before (an
// import), whatever the engine's undo stack holds.
import { describe, expect, it } from "vitest";
import { OWN_OPS, StudyUndo } from "../src/app/study-undo";

describe("StudyUndo", () => {
  it("offers nothing before the screen changed anything, whatever the engine could undo", () => {
    const undo = new StudyUndo();
    expect(undo.offer("Import")).toBeNull();
    expect(undo.offer("Answer Card")).toBeNull();
    expect(undo.offer(null)).toBeNull();
  });

  it("offers the screen's own change while the engine's next undo is it", () => {
    const undo = new StudyUndo();
    undo.record(1, "Answer Card");
    expect(undo.offer("Answer Card")).toBe("Answer Card");
    undo.record(1, "Set Flag");
    expect(undo.offer("Set Flag")).toBe("Set Flag");
    undo.undone();
    expect(undo.offer("Answer Card")).toBe("Answer Card");
    undo.undone();
    expect(undo.offer("Import")).toBeNull();
  });

  it("counts no change that changed nothing (the engine kept no undo step for it)", () => {
    const undo = new StudyUndo();
    undo.record(0, "Import");
    undo.record(0, "Set Flag");
    expect(undo.count).toBe(0);
    expect(undo.offer("Import")).toBeNull();
  });

  it("refuses when the engine's next undo is not this screen's own kind of change", () => {
    const undo = new StudyUndo();
    undo.record(1, "Answer Card");
    expect(undo.offer("Import")).toBeNull();
    expect(undo.offer("Set Flag")).toBeNull();
    // A change recorded under a name that is not the screen's own is not counted.
    const other = new StudyUndo();
    other.record(1, "Import");
    expect(other.count).toBe(0);
  });

  it("forgets everything when the engine has nothing to undo (it restarted)", () => {
    const undo = new StudyUndo();
    undo.record(1, "Answer Card");
    undo.record(1, "Bury");
    expect(undo.offer(null)).toBeNull();
    expect(undo.count).toBe(0);
    expect(undo.offer("Bury")).toBeNull();
  });

  it("after a failed undo trusts only a status read again", () => {
    const failed = new StudyUndo();
    failed.record(1, "Answer Card");
    failed.record(1, "Answer Card");
    // The status could not be read: whether the undo happened is unknown.
    failed.failed(undefined);
    expect(failed.count).toBe(0);

    const kept = new StudyUndo();
    kept.record(1, "Answer Card");
    // The engine still has the screen's change on top (the undo was refused): it stays.
    kept.failed("Answer Card");
    expect(kept.offer("Answer Card")).toBe("Answer Card");
    // Nothing left in the engine (a timeout restarted it): forgotten.
    kept.failed(null);
    expect(kept.count).toBe(0);
  });

  it("knows the screen's own changes by Anki's English names", () => {
    expect([...OWN_OPS].sort()).toEqual(["Answer Card", "Bury", "Remove Tag", "Set Flag", "Suspend", "Update Tag"]);
  });
});
