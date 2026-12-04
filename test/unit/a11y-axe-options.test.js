import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { axeErrorsFinding, axeFinding, axeRunOptions, configureAxe, keepConfirmedContrast } from "../../src/lib/axe.js";

const { AxeBuilder } = createRequire(import.meta.url)("@axe-core/playwright");
const DEFAULT_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

describe("axe run options (D50)", () => {
  it("keeps the tag filter and enables target-size for wcag22aa", () => {
    assert.deepEqual(axeRunOptions({ tags: DEFAULT_TAGS, disableRules: [] }), {
      runOnly: { type: "tag", values: DEFAULT_TAGS },
      rules: { "target-size": { enabled: true } },
    });
  });

  it("disables configured rules in the same object", () => {
    const options = axeRunOptions({ tags: DEFAULT_TAGS, disableRules: ["color-contrast", "region"] });
    assert.deepEqual(options.runOnly, { type: "tag", values: DEFAULT_TAGS });
    assert.deepEqual(options.rules, {
      "target-size": { enabled: true },
      "color-contrast": { enabled: false },
      region: { enabled: false },
    });
  });

  it("lets disableRules turn target-size off and leaves it alone without wcag22aa", () => {
    assert.deepEqual(axeRunOptions({ tags: DEFAULT_TAGS, disableRules: ["target-size"] }).rules, {
      "target-size": { enabled: false },
    });
    assert.deepEqual(axeRunOptions({ tags: ["wcag2a"], disableRules: [] }).rules, {});
  });

  it("hands the builder one options object with tags and disabled rules intact", () => {
    const builder = new AxeBuilder({ page: {} });
    const options = { tags: DEFAULT_TAGS, disableRules: ["color-contrast"], exclude: [".ad", "#chat"] };
    configureAxe(builder, options, "[role=dialog]", axeRunOptions(options));
    assert.deepEqual(builder.option.runOnly, { type: "tag", values: DEFAULT_TAGS });
    assert.deepEqual(builder.option.rules["color-contrast"], { enabled: false });
    assert.deepEqual(builder.includes, ["[role=dialog]"]);
    assert.deepEqual(builder.excludes, [".ad", "#chat"]);
  });
});

describe("axe findings (D78)", () => {
  const contrast = (...targets) => ({
    id: "color-contrast",
    impact: "serious",
    help: "Elements must meet minimum color contrast ratio thresholds",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
    nodes: targets.map((target) => ({
      target: [target],
      any: [{ message: `Element has insufficient color contrast of 1.82 (foreground color: #cacaca) on ${target}` }],
      all: [],
      none: [],
    })),
  });

  it("appends axe's own explanation (ratio and colours) for the first node", () => {
    const f = axeFinding(contrast("#bubble"));
    assert.equal(f.rule, "a11y/axe/color-contrast");
    assert.equal(f.severity, "error");
    assert.equal(f.target, "#bubble");
    assert.match(f.message, /insufficient color contrast of 1\.82 \(foreground color: #cacaca\)/);
  });

  it("keeps only contrast nodes that still fail on the recheck", () => {
    const other = { id: "image-alt", nodes: [{ target: ["img"] }] };
    const kept = keepConfirmedContrast([contrast("#fading", "#grey"), other], ["#grey"]);
    assert.deepEqual(
      kept.map((v) => [v.id, v.nodes.map((n) => n.target[0])]),
      [
        ["color-contrast", ["#grey"]],
        ["image-alt", ["img"]],
      ],
    );
  });

  it("drops a contrast violation whose nodes all recovered", () => {
    assert.deepEqual(keepConfirmedContrast([contrast("#fading")], []), []);
  });
});

describe("axe rules that threw", () => {
  it("are reported as a11y/axe-failed, not passed over as incomplete", () => {
    const errored = ["label", "link-name"].map((id) => ({
      id,
      error: { message: "getComputedStyle is broken\n    at stack", stack: "…" },
      nodes: [{}],
    }));
    const f = axeErrorsFinding(errored, "in the dialog: ");
    assert.equal(f.rule, "a11y/axe-failed");
    assert.equal(f.target, "axe");
    assert.equal(
      f.message,
      "in the dialog: 2 axe rule(s) could not run and were not checked: label, link-name — getComputedStyle is broken",
    );
  });
});
