import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import AddTextDialog from "./AddTextDialog";
import ShapeDialog from "./ShapeDialog";
import TextDialog from "./TextDialog";

const none = () => {};

it("opens Text on the charted letters, with the monogram ready behind its tab", () => {
  const html = renderToStaticMarkup(<TextDialog onClose={none} onAddText={none} onAddChart={none} />);
  expect(html).toContain("Stitch letters");
  expect(html).toMatch(/<div hidden=""><div[^>]*><span[^>]*>Layout/);
  expect(html).not.toContain("Letter Spacing");
});

it("opens Shapes on the shapes, as before", () => {
  const html = renderToStaticMarkup(<ShapeDialog onClose={none} onAddShape={none} onAddChart={none} />);
  expect(html).toContain("Keep aspect ratio");
  expect(html).toContain("Tulip");
  expect(html).toContain("Scallops");
});

it("leaves the shared dialog alone for an app without tabs", () => {
  const html = renderToStaticMarkup(<AddTextDialog onClose={none} onAddText={none} />);
  expect(html).toContain("Letter Spacing");
});
