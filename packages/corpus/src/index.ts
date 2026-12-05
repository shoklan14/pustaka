import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { compileMdxContent } from "@pustaka/compiler";
import {
  ACTIVE_SIGNING_KEY_ID,
  type CatalogItem,
  type SignedArtifact,
  signArtifact,
} from "@shoklan14/pustaka-contracts";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Canonical corpus root inside Pustaka (`pustaka/packages/corpus`). */
export const PUSTAKA_CORPUS_DIR = path.resolve(__dirname, "..");

/** Resolves the qualifications directory strictly inside Pustaka (never reads consumer repos). */
export function resolveQualificationsDir(customDir?: string): string {
  if (customDir && fs.existsSync(customDir)) {
    return customDir;
  }
  return path.join(PUSTAKA_CORPUS_DIR, "qualifications");
}

export function resolveImatCorpusDir(customDir?: string): string {
  const qualDir = resolveQualificationsDir(customDir);
  if (
    qualDir.endsWith("imat") ||
    qualDir.endsWith("imat/") ||
    qualDir.endsWith("imat\\")
  ) {
    return qualDir;
  }
  return path.join(qualDir, "imat");
}

export function walkDirSync(dir: string, fileList: string[] = []): string[] {
  if (!fs.existsSync(dir)) return fileList;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDirSync(fullPath, fileList);
    } else {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

/**
 * Safely extracts AST literal values from a TypeScript AST node
 * without using `eval` or `new Function()`.
 */
export function extractTsLiteralValue(
  node: ts.Node,
  constants: Record<string, string> = {}
): any {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isIdentifier(node)) {
    const name = node.getText();
    if (name in constants) {
      return constants[name];
    }
    return undefined;
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const span of node.templateSpans) {
      const exprText = span.expression.getText();
      const resolved =
        exprText in constants
          ? constants[exprText]
          : (extractTsLiteralValue(span.expression, constants) ??
            `\${${exprText}}`);
      text += String(resolved) + span.literal.text;
    }
    return text;
  }
  if (ts.isNumericLiteral(node)) {
    return Number(node.text);
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) {
    return true;
  }
  if (node.kind === ts.SyntaxKind.FalseKeyword) {
    return false;
  }
  if (node.kind === ts.SyntaxKind.NullKeyword) {
    return null;
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.map((el) => extractTsLiteralValue(el, constants));
  }
  if (ts.isObjectLiteralExpression(node)) {
    const obj: Record<string, any> = {};
    for (const prop of node.properties) {
      if (ts.isPropertyAssignment(prop)) {
        const key = prop.name.getText().replace(/^["']|["']$/g, "");
        obj[key] = extractTsLiteralValue(prop.initializer, constants);
      }
    }
    return obj;
  }
  return undefined;
}

/**
 * Parses `choices.ts` using static TypeScript AST analysis (zero code execution).
 */
export function readChoicesFile(choicesPath: string): {
  en?: Array<{ label: string; value: boolean }>;
  id?: Array<{ label: string; value: boolean }>;
} | null {
  if (!fs.existsSync(choicesPath)) return null;
  try {
    const content = fs.readFileSync(choicesPath, "utf8");
    const sf = ts.createSourceFile(
      "choices.ts",
      content,
      ts.ScriptTarget.Latest,
      true
    );
    let result: any = null;

    function visit(node: ts.Node) {
      if (
        ts.isVariableDeclaration(node) &&
        node.name.getText() === "choices" &&
        node.initializer
      ) {
        result = extractTsLiteralValue(node.initializer);
      } else if (
        ts.isExportAssignment(node) &&
        ts.isObjectLiteralExpression(node.expression)
      ) {
        result = extractTsLiteralValue(node.expression);
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
    return result;
  } catch {
    return null;
  }
}

export interface MaterialGroupData {
  title: string;
  description?: string;
  href: string;
  items?: Array<{ title: string; href: string }>;
}

/**
 * Parses `_data/en-material.ts` (and `_data/index.ts` for BASE_PATH) using static AST analysis.
 */
export function readMaterialListData(
  filePath: string,
  defaultBasePath = ""
): MaterialGroupData[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const dataDir = path.dirname(filePath);
    const indexPath = path.join(dataDir, "index.ts");
    const constants: Record<string, string> = {};
    if (defaultBasePath) {
      constants.BASE_PATH = defaultBasePath;
    }
    if (fs.existsSync(indexPath)) {
      const indexContent = fs.readFileSync(indexPath, "utf8");
      const match = indexContent.match(
        /BASE_PATH\s*=\s*["'`]([^"'`]+)["'`]/
      );
      if (match?.[1]) {
        constants.BASE_PATH = match[1];
      }
    }

    const content = fs.readFileSync(filePath, "utf8");
    const sf = ts.createSourceFile(
      "material.ts",
      content,
      ts.ScriptTarget.Latest,
      true
    );
    let result: MaterialGroupData[] = [];

    function visit(node: ts.Node) {
      if (
        ts.isVariableDeclaration(node) &&
        node.initializer &&
        ts.isArrayLiteralExpression(node.initializer)
      ) {
        result = extractTsLiteralValue(node.initializer, constants) || [];
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
    return result;
  } catch {
    return [];
  }
}

export function slugToTitle(slug: string): string {
  return slug
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const SUBJECT_ORDER = [
  "biology",
  "chemistry",
  "physics",
  "mathematics",
  "general-knowledge-and-logical-reasoning",
];

/** Discovers all subject folders dynamically under the IMAT corpus root. */
export function discoverCorpusSubjects(imatDir: string): string[] {
  if (!fs.existsSync(imatDir)) return [];
  const entries = fs.readdirSync(imatDir, { withFileTypes: true });
  return entries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith("_") &&
        !entry.name.startsWith(".")
    )
    .map((entry) => entry.name)
    .sort((a, b) => {
      const ia = SUBJECT_ORDER.indexOf(a);
      const ib = SUBJECT_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
}

export interface CompiledCorpusBundle {
  stagedArtifacts: Array<{
    artifactHash: string;
    artifactJson: string;
    signedArtifact: SignedArtifact;
  }>;
  stagedCatalogItems: CatalogItem[];
  stats: {
    totalFiles: number;
    noteFiles: number;
    questionFiles: number;
    answerFiles: number;
  };
}

/**
 * Compiles and signs the entire authored Pustaka corpus into `content-tree` artifacts
 * and denormalized catalog projections (including notes topic hierarchy and try-out sets).
 */
export async function compilePustakaCorpus(options: {
  imatDir?: string;
  privateKey: string;
  keyId?: string;
  silent?: boolean;
}): Promise<CompiledCorpusBundle> {
  const imatDir = resolveImatCorpusDir(options.imatDir);
  const qualificationsRoot = path.dirname(imatDir);
  const keyId = options.keyId ?? ACTIVE_SIGNING_KEY_ID;
  const log = options.silent ? () => {} : console.log;

  log("\nScanning authored Pustaka content corpus...");
  const allFiles = walkDirSync(imatDir)
    .map((f) => f.replace(/\\/g, "/"))
    .sort();
  log(`Total files discovered: ${allFiles.length}`);

  const noteFiles = allFiles.filter(
    (f) => f.includes("/notes/") && f.endsWith("/en.mdx")
  );
  const questionFiles = allFiles.filter(
    (f) => f.includes("/question/") && f.endsWith("/en.mdx")
  );
  const answerFiles = allFiles.filter(
    (f) => f.includes("/answer/") && f.endsWith("/en.mdx")
  );

  log(`- Revision Notes: ${noteFiles.length}`);
  log(`- Exercise Questions: ${questionFiles.length}`);
  log(`- Worked Answers: ${answerFiles.length}`);

  const stagedArtifactsMap = new Map<
    string,
    {
      artifactHash: string;
      artifactJson: string;
      signedArtifact: SignedArtifact;
    }
  >();
  const stagedCatalogItems: CatalogItem[] = [];

  function addArtifact(signed: SignedArtifact) {
    const hash = signed.payload.artifactHash;
    if (!stagedArtifactsMap.has(hash)) {
      stagedArtifactsMap.set(hash, {
        artifactHash: hash,
        artifactJson: JSON.stringify(signed),
        signedArtifact: signed,
      });
    }
  }

  const noteOrderByPublicPath = new Map<string, number>();
  const noteTitleByPublicPath = new Map<string, string>();
  const topicTitleByPublicPath = new Map<string, string>();

  const subjects = discoverCorpusSubjects(imatDir);

  for (let subjectIndex = 0; subjectIndex < subjects.length; subjectIndex++) {
    const subject = subjects[subjectIndex]!;
    const notesDir = path.join(imatDir, subject, "standard", "notes");
    if (!fs.existsSync(notesDir)) continue;
    const basePath = `/imat/notes/${subject}/standard`;
    const materialDataPath = path.join(notesDir, "_data", "en-material.ts");
    const materialGroups = readMaterialListData(materialDataPath, basePath);

    const hubContentKey = `imat/${subject}/standard/notes`;
    const hubPublicPath = `imat/notes/${subject}/standard`;
    const hubParentPath = `imat/notes`;

    const hubCompiled = await compileMdxContent({
      content: "",
      contentKey: hubContentKey,
      locale: "en",
      rendererDomain: "materials",
    });
    const hubSigned = signArtifact(
      hubCompiled.artifactPayload,
      options.privateKey,
      keyId
    );
    addArtifact(hubSigned);

    stagedCatalogItems.push({
      contentKey: hubContentKey,
      publicPath: hubPublicPath,
      locale: "en",
      kind: "notes-group",
      curriculum: "imat",
      subject,
      examBoard: "standard",
      mode: "notes",
      title: `${slugToTitle(subject)} Revision Notes`,
      headings: [],
      artifactHash: hubCompiled.artifactHash,
      order: subjectIndex + 1,
      parentPath: hubParentPath,
    });

    let groupOrder = 0;
    for (const group of materialGroups) {
      if (!group || !group.href) continue;
      groupOrder++;
      const cleanGroupPath = group.href.replace(/^\/+|\/+$/g, "");
      const topicSlug = path.posix.basename(cleanGroupPath);
      const topicContentKey = `imat/${subject}/standard/notes/${topicSlug}`;
      topicTitleByPublicPath.set(cleanGroupPath, group.title);

      const topicCompiled = await compileMdxContent({
        content: "",
        contentKey: topicContentKey,
        locale: "en",
        rendererDomain: "materials",
      });
      const topicSigned = signArtifact(
        topicCompiled.artifactPayload,
        options.privateKey,
        keyId
      );
      addArtifact(topicSigned);

      stagedCatalogItems.push({
        contentKey: topicContentKey,
        publicPath: cleanGroupPath,
        locale: "en",
        kind: "topic-group",
        curriculum: "imat",
        subject,
        examBoard: "standard",
        mode: "notes",
        title: group.title || slugToTitle(topicSlug),
        description: group.description || undefined,
        headings: [],
        artifactHash: topicCompiled.artifactHash,
        order: groupOrder,
        parentPath: hubPublicPath,
      });

      let itemOrder = 0;
      for (const item of group.items || []) {
        if (!item || !item.href) continue;
        itemOrder++;
        const cleanItemPath = item.href.replace(/^\/+|\/+$/g, "");
        noteOrderByPublicPath.set(cleanItemPath, itemOrder);
        if (item.title) {
          noteTitleByPublicPath.set(cleanItemPath, item.title);
        }
      }
    }
  }

  log("\nCompiling & signing Revision Notes into content-tree artifacts...");
  for (const filePath of noteFiles) {
    const rel = path
      .relative(qualificationsRoot, filePath)
      .replace(/\\/g, "/");
    const parts = rel.split("/");
    const curriculum = parts[0] || "imat";
    const subject = parts[1] || "biology";
    const examBoard = parts[2] || "standard";
    const topic = parts[4] || "";
    const section = parts[5] || "";

    const contentKey = `${curriculum}/${subject}/${examBoard}/notes/${topic}/${section}`;
    const publicPath = `${curriculum}/notes/${subject}/${examBoard}/${topic}/${section}`;
    const parentPath = `${curriculum}/notes/${subject}/${examBoard}/${topic}`;

    const content = fs.readFileSync(filePath, "utf8");
    const compiled = await compileMdxContent({
      content,
      contentKey,
      locale: "en",
      rendererDomain: "materials",
      filePath,
    });

    const signed = signArtifact(
      compiled.artifactPayload,
      options.privateKey,
      keyId
    );
    addArtifact(signed);

    stagedCatalogItems.push({
      contentKey,
      publicPath,
      locale: "en",
      kind: "notes",
      curriculum,
      subject,
      examBoard,
      mode: "notes",
      title:
        (compiled.metadata.title as string) ||
        noteTitleByPublicPath.get(publicPath) ||
        slugToTitle(section),
      description: (compiled.metadata.description as string) || undefined,
      chapterTitle:
        (compiled.metadata.subject as string) ||
        topicTitleByPublicPath.get(parentPath) ||
        slugToTitle(topic),
      headings: compiled.headings,
      artifactHash: compiled.artifactHash,
      order: noteOrderByPublicPath.get(publicPath) ?? 0,
      parentPath,
    });
  }

  log("Compiling & signing Try-Out Questions & Solutions into content-tree artifacts...");
  for (const qPath of questionFiles) {
    const rel = path
      .relative(qualificationsRoot, qPath)
      .replace(/\\/g, "/");
    const parts = rel.split("/");
    const curriculum = parts[0] || "imat";
    const subject = parts[1] || "biology";
    const examBoard = parts[2] || "standard";
    const mode = (parts[3] as "try-out") || "try-out";
    const set = parts[4] || "set-1";
    const num = parts[5] || "1";

    const questionDir = path.dirname(path.dirname(qPath));
    const choicesPath = path.join(questionDir, "choices.ts");
    const choicesData = readChoicesFile(choicesPath);

    const formattedChoices = choicesData?.en?.map((c, idx) => ({
      optionKey: String.fromCharCode(65 + idx),
      label: c.label,
      isCorrect: Boolean(c.value),
      order: idx + 1,
    }));

    const qContentKey = `${curriculum}/${subject}/${examBoard}/${mode}/${set}/${num}`;
    const qPublicPath = `${curriculum}/${mode}/${subject}/${examBoard}/${set}/${num}`;
    const qParentPath = `${curriculum}/${mode}/${subject}/${examBoard}/${set}`;

    const qContent = fs.readFileSync(qPath, "utf8");
    const qCompiled = await compileMdxContent({
      content: qContent,
      contentKey: qContentKey,
      locale: "en",
      rendererDomain: "exercises",
      filePath: qPath,
    });

    const qSigned = signArtifact(
      qCompiled.artifactPayload,
      options.privateKey,
      keyId
    );
    addArtifact(qSigned);

    stagedCatalogItems.push({
      contentKey: qContentKey,
      publicPath: qPublicPath,
      locale: "en",
      kind: "single-exercise",
      curriculum,
      subject,
      examBoard,
      mode,
      title: (qCompiled.metadata.title as string) || `Question ${num}`,
      headings: [],
      artifactHash: qCompiled.artifactHash,
      choices: formattedChoices,
      order: Number(num) || 0,
      parentPath: qParentPath,
    });

    const ansPath = path.join(questionDir, "answer", "en.mdx");
    if (fs.existsSync(ansPath)) {
      const aContentKey = `${curriculum}/${subject}/${examBoard}/${mode}/${set}/${num}/answer`;
      const aPublicPath = `${curriculum}/${mode}/${subject}/${examBoard}/${set}/${num}/answer`;

      const aContent = fs.readFileSync(ansPath, "utf8");
      const aCompiled = await compileMdxContent({
        content: aContent,
        contentKey: aContentKey,
        locale: "en",
        rendererDomain: "exercises",
        filePath: ansPath,
      });

      const aSigned = signArtifact(
        aCompiled.artifactPayload,
        options.privateKey,
        keyId
      );
      addArtifact(aSigned);

      stagedCatalogItems.push({
        contentKey: aContentKey,
        publicPath: aPublicPath,
        locale: "en",
        kind: "single-exercise",
        curriculum,
        subject,
        examBoard,
        mode,
        title:
          (aCompiled.metadata.title as string) ||
          `Solution to Question ${num}`,
        headings: aCompiled.headings,
        artifactHash: aCompiled.artifactHash,
        order: Number(num) || 0,
        parentPath: qPublicPath,
      });
    }
  }

  log("Building navigation hierarchy projections (try-out sets & hub)...");
  const modes = ["try-out"] as const;

  for (const subject of subjects) {
    for (const mode of modes) {
      const modeDir = path.join(imatDir, subject, "standard", mode);
      if (!fs.existsSync(modeDir)) continue;

      const basePath = `/imat/${mode}/${subject}/standard`;
      const materialDataPath = path.join(modeDir, "_data", "en-material.ts");
      const materialList = readMaterialListData(materialDataPath, basePath);
      const setTitleMap = new Map<string, string>();
      let hubDescription: string | undefined;

      for (const group of materialList) {
        if (!group) continue;
        if (group.description) {
          hubDescription = group.description;
        }
        for (const item of group.items || []) {
          if (!item || !item.href) continue;
          const setSlug = path.posix.basename(String(item.href));
          if (item.title) setTitleMap.set(setSlug, item.title);
        }
      }

      const hubContentKey = `imat/${subject}/standard/${mode}`;
      const hubPublicPath = `imat/${mode}/${subject}/standard`;
      const hubParentPath = `imat/${mode}`;

      const hubCompiled = await compileMdxContent({
        content: "",
        contentKey: hubContentKey,
        locale: "en",
        rendererDomain: "exercises",
      });
      const hubSigned = signArtifact(
        hubCompiled.artifactPayload,
        options.privateKey,
        keyId
      );
      addArtifact(hubSigned);

      stagedCatalogItems.push({
        contentKey: hubContentKey,
        publicPath: hubPublicPath,
        locale: "en",
        kind: "exercise-group",
        curriculum: "imat",
        subject,
        examBoard: "standard",
        mode,
        title: "Try Out",
        description: hubDescription,
        headings: [],
        artifactHash: hubCompiled.artifactHash,
        order: 1,
        parentPath: hubParentPath,
      });

      const setEntries = fs
        .readdirSync(modeDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith("_"))
        .sort((a, b) => a.name.localeCompare(b.name));

      let setOrder = 0;
      for (const sEntry of setEntries) {
        const setSlug = sEntry.name;
        setOrder++;

        const setContentKey = `imat/${subject}/standard/${mode}/${setSlug}`;
        const setPublicPath = `imat/${mode}/${subject}/standard/${setSlug}`;
        const setParentPath = hubPublicPath;

        const setCompiled = await compileMdxContent({
          content: "",
          contentKey: setContentKey,
          locale: "en",
          rendererDomain: "exercises",
        });
        const setSigned = signArtifact(
          setCompiled.artifactPayload,
          options.privateKey,
          keyId
        );
        addArtifact(setSigned);

        const childQuestionsCount = questionFiles.filter((q) => {
          const rel = path
            .relative(qualificationsRoot, q)
            .replace(/\\/g, "/");
          const parts = rel.split("/");
          return (
            parts[1] === subject &&
            parts[3] === mode &&
            parts[4] === setSlug
          );
        }).length;

        stagedCatalogItems.push({
          contentKey: setContentKey,
          publicPath: setPublicPath,
          locale: "en",
          kind: "exercise-list",
          curriculum: "imat",
          subject,
          examBoard: "standard",
          mode,
          title: setTitleMap.get(setSlug) || slugToTitle(setSlug),
          headings: [],
          artifactHash: setCompiled.artifactHash,
          questionCount: childQuestionsCount,
          order: setOrder,
          parentPath: setParentPath,
        });
      }
    }
  }

  return {
    stagedArtifacts: Array.from(stagedArtifactsMap.values()),
    stagedCatalogItems,
    stats: {
      totalFiles: allFiles.length,
      noteFiles: noteFiles.length,
      questionFiles: questionFiles.length,
      answerFiles: answerFiles.length,
    },
  };
}
