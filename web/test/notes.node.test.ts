// Node tests for the note wrappers (src/engine/notes.ts) that need no engine.
import { describe, expect, it, vi } from "vitest";

const call = vi.fn();
vi.mock("../src/engine/client", () => ({ call: (...args: unknown[]) => call(...args) }));

import { NoteFieldsCheckResponse_State } from "../src/engine/proto/anki/notes_pb";
import { addImage, draftCheckFromState, MAX_IMAGE_BYTES, MediaTooLargeError } from "../src/engine/notes";

describe("checkDraft", () => {
  it("maps every NoteFieldsCheckResponse state", () => {
    expect(draftCheckFromState(NoteFieldsCheckResponse_State.NORMAL)).toBe("ok");
    expect(draftCheckFromState(NoteFieldsCheckResponse_State.EMPTY)).toBe("empty");
    expect(draftCheckFromState(NoteFieldsCheckResponse_State.DUPLICATE)).toBe("duplicate");
    expect(draftCheckFromState(NoteFieldsCheckResponse_State.MISSING_CLOZE)).toBe("missingCloze");
    expect(draftCheckFromState(NoteFieldsCheckResponse_State.NOTETYPE_NOT_CLOZE)).toBe("notetypeNotCloze");
    expect(draftCheckFromState(NoteFieldsCheckResponse_State.FIELD_NOT_CLOZE)).toBe("fieldNotCloze");
    // Every state the protobuf enum has is covered.
    const states = Object.values(NoteFieldsCheckResponse_State).filter((v) => typeof v === "number");
    expect(states).toHaveLength(6);
    expect(() => draftCheckFromState(99 as NoteFieldsCheckResponse_State)).toThrow();
  });
});

describe("addImage", () => {
  it("refuses files over 20 MB", async () => {
    call.mockClear();
    const big = new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)]);
    await expect(addImage(big, "big.png")).rejects.toBeInstanceOf(MediaTooLargeError);
    expect(call).not.toHaveBeenCalled();
  });
});
