import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { diffTextFragments } from "../../src/lib/findings.js";
import { textBlocks } from "../../src/probes/visible-text.js";

/** A synthetic node as snapshotVisibleTree returns it: computed display + children (strings are text nodes). */
const el = (display, ...children) => ({ display, children });

describe("textBlocks (D25)", () => {
  it("joins the inline content of a block, whatever its text-node segmentation", () => {
    const staticPage = el(
      "block",
      el("block", "Total: 5 items"),
      el("block", "Hello ", el("inline", "world"), " again"),
    );
    const reactPage = el("block", el("block", "Total: ", "5", " items"), el("block", "Hello world again"));
    assert.deepEqual(textBlocks(staticPage), ["Total: 5 items", "Hello world again"]);
    assert.deepEqual(textBlocks(reactPage), textBlocks(staticPage));
    const { removed, added } = diffTextFragments(textBlocks(staticPage), textBlocks(reactPage));
    assert.deepEqual([removed, added], [[], []]);
  });

  it("stops at child blocks: text before and after a nested block are separate blocks", () => {
    assert.deepEqual(textBlocks(el("block", "Intro ", el("block", "para"), " outro")), ["Intro", "para", "outro"]);
  });

  it("treats inline-level boxes (inline-block, inline-flex, contents) as inline", () => {
    const tree = el("block", "Price ", el("inline-block", "$5"), " ", el("inline-flex", "Buy"), el("contents", " now"));
    assert.deepEqual(textBlocks(tree), ["Price $5 Buy now"]);
  });

  it("splits block-level boxes: list items, table cells, flex/grid items (blockified)", () => {
    const tree = el(
      "flex",
      el("block", "Home"),
      el("list-item", "About"),
      el("table-cell", "Cell"),
      el("grid", el("block", "A"), el("block", "B")),
    );
    assert.deepEqual(textBlocks(tree), ["Home", "About", "Cell", "A", "B"]);
  });

  it("normalises whitespace and drops empty blocks", () => {
    assert.deepEqual(textBlocks(el("block", "  a \n\t b  ", el("block", "   "), el("block"))), ["a b"]);
  });

  it("an inline element holding a block still splits around the block", () => {
    const tree = el("block", "Read ", el("inline", "the ", el("block", "card"), " more"));
    assert.deepEqual(textBlocks(tree), ["Read the", "card", "more"]);
  });
});
