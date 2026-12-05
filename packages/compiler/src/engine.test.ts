import { describe, expect, it } from "vitest";
import {
  compileMdxContent,
  ExecutablePolicyError,
  ForbiddenExportError,
  ForbiddenImportError,
  InvalidMetadataError,
  UnsupportedComponentError,
} from "./index";

describe("@pustaka/compiler — ADR 0001 Strict Content-Tree Compiler", () => {
  it("compiles reviewed MDX into a zero-legacy content-tree artifact without compiledCode", async () => {
    const source = `export const metadata = {
  title: "Cell Membranes",
  subject: "Cell Biology",
};

## Fluid Mosaic Model

Phospholipids form a bilayer with <InlineMath math="H_2O" /> outside.

<Callout type="tip">Key exam concept</Callout>
`;
    const result = await compileMdxContent({
      content: source,
      contentKey: "imat/biology/standard/notes/cell/membranes",
      locale: "en",
      rendererDomain: "materials",
    });

    expect(result.artifactPayload.format).toBe("content-tree");
    expect("compiledCode" in result.artifactPayload).toBe(false);
    expect(result.contentTree.$node).toBe("element");
    expect(result.contentTree.name).toBe("fragment");
    expect(result.metadata.title).toBe("Cell Membranes");
    expect(result.requiredComponents).toEqual(["Callout", "InlineMath"]);
    expect(result.plainText).toContain("Fluid Mosaic Model");
    expect(result.headings[0]?.slug).toBe("fluid-mosaic-model");
  });

  it("rejects EVERY body import statement including design-system imports (ADR 0001)", async () => {
    const source = `import { Callout } from "@repo/design-system/components/markdown/callout";

## Section
`;
    await expect(
      compileMdxContent({
        content: source,
        contentKey: "imat/test/imports",
        locale: "en",
      })
    ).rejects.toThrow(ForbiddenImportError);
  });

  it("rejects non-metadata exports and duplicate metadata declarations", async () => {
    await expect(
      compileMdxContent({
        content: `export const extra = 1;\n\n## Heading`,
        contentKey: "imat/test/export",
        locale: "en",
      })
    ).rejects.toThrow(ForbiddenExportError);

    await expect(
      compileMdxContent({
        content: `export const metadata = { title: "A" };\n\n## Heading\n\nexport const metadata = { title: "B" };`,
        contentKey: "imat/test/dup-meta",
        locale: "en",
      })
    ).rejects.toThrow(InvalidMetadataError);
  });

  it("rejects dynamic metadata expressions without using eval/new Function", async () => {
    await expect(
      compileMdxContent({
        content: `export const metadata = { title: process.env.SECRET };\n\n## Heading`,
        contentKey: "imat/test/dyn-meta",
        locale: "en",
      })
    ).rejects.toThrow(InvalidMetadataError);
  });

  it("rejects forbidden executable expressions and dangerous attributes", async () => {
    const forbiddenCases = [
      `## Bad\n\n{process.env.HOME}`,
      `## Bad\n\n{eval("1+1")}`,
      `## Bad\n\n{globalThis.fetch}`,
      `## Bad\n\n<Callout dangerouslySetInnerHTML={{ __html: "x" }} />`,
      `## Bad\n\n{({}).constructor}`,
    ];

    for (const content of forbiddenCases) {
      await expect(
        compileMdxContent({
          content,
          contentKey: "imat/test/exec-policy",
          locale: "en",
        })
      ).rejects.toThrow(ExecutablePolicyError);
    }
  });

  it("rejects unsupported custom JSX components while ignoring code blocks", async () => {
    await expect(
      compileMdxContent({
        content: `## Section\n\n<UnknownWidget />`,
        contentKey: "imat/test/bad-component",
        locale: "en",
      })
    ).rejects.toThrow(UnsupportedComponentError);

    const codeBlockRes = await compileMdxContent({
      content:
        "## Safe\n\n```tsx\nimport fs from 'node:fs';\n<UnknownWidget />\n```\n",
      contentKey: "imat/test/code-block",
      locale: "en",
    });
    expect(codeBlockRes.requiredComponents).toEqual([]);
  });

  it("compiles v0.2.0 pedagogical components and indexes term, title, and alt into plainText", async () => {
    const source = `export const metadata = {
  title: "Enzymes",
  subject: "Biological Molecules",
};

<LearningObjectives title="Syllabus Outcomes">
  <ul><li>Explain enzyme specificity.</li></ul>
</LearningObjectives>

<Definition term="Activation Energy" symbolOrFormula="E_a">
  Minimum energy required for a reaction.
</Definition>

<Figure src="https://example.com/enzyme.png" alt="Lock and key enzyme diagram" width={640} height={420}>
  Figure 1.1: Enzyme catalysis
</Figure>

<WorkedExample title="Initial Rate Calculation" marks={4}>
  <WorkedExampleProblem>Calculate the rate.</WorkedExampleProblem>
  <WorkedExampleSteps>
    <WorkedExampleStep title="Step 1: Divide by time">
      Use the gradient.
    </WorkedExampleStep>
  </WorkedExampleSteps>
  <WorkedExampleAnswer>0.5 mol/s</WorkedExampleAnswer>
</WorkedExample>

<PracticeQuestion questionType="mcq" marks={1} difficulty="medium">
  <PracticeQuestionPrompt>Which factor lowers activation energy?</PracticeQuestionPrompt>
  <PracticeQuestionExplanation>Enzymes provide an alternative pathway.</PracticeQuestionExplanation>
</PracticeQuestion>
`;

    const result = await compileMdxContent({
      content: source,
      contentKey: "igcse/biology/cie/notes/enzymes/action",
      locale: "en",
      rendererDomain: "materials",
    });

    expect(result.requiredComponents).toEqual([
      "Definition",
      "Figure",
      "LearningObjectives",
      "PracticeQuestion",
      "PracticeQuestionExplanation",
      "PracticeQuestionPrompt",
      "WorkedExample",
      "WorkedExampleAnswer",
      "WorkedExampleProblem",
      "WorkedExampleStep",
      "WorkedExampleSteps",
    ]);
    expect(result.plainText).toContain("Syllabus Outcomes");
    expect(result.plainText).toContain("Activation Energy");
    expect(result.plainText).toContain("Lock and key enzyme diagram");
    expect(result.plainText).toContain("Initial Rate Calculation");
    expect(result.plainText).toContain("Step 1: Divide by time");
    expect(result.plainText).toContain("Minimum energy required for a reaction.");
  });
});
