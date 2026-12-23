import { describe, expect, it } from "vitest";
import React from "react";
import { withAccessibleName } from "./Tooltip";

type Props = { "aria-label"?: string; "aria-labelledby"?: string; children?: React.ReactNode };

function nameOf(node: React.ReactNode): string | undefined {
  return React.isValidElement<Props>(node) ? node.props["aria-label"] : undefined;
}

describe("withAccessibleName", () => {
  it("names an icon-only button after its tooltip", () => {
    const button = React.createElement("button", null, "↩️");
    expect(nameOf(withAccessibleName(button, "Undo"))).toBe("Undo");
  });

  it("keeps a name the control already has", () => {
    const named = React.createElement("button", { "aria-label": "Replace Color" }, "Replace");
    expect(nameOf(withAccessibleName(named, "Something else"))).toBe("Replace Color");
    const labelled = React.createElement("button", { "aria-labelledby": "x" });
    expect(nameOf(withAccessibleName(labelled, "Ignored"))).toBeUndefined();
  });

  it("leaves text and fragments alone", () => {
    expect(withAccessibleName("plain text", "Label")).toBe("plain text");
    expect(withAccessibleName(null, "Label")).toBeNull();
  });
});
