import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";

/**
 * Screen wording gate (ticket #753, spec #707): old names for the GM role
 * and for adventures must stay off every screen. This scan runs inside
 * `npm test`; it parses each non-test `.tsx` file under `src` with the
 * TypeScript parser and flags the banned words in text that can reach a
 * screen: JSX text, label-like props, and string/template literals in JSX
 * expression children. Identifiers, import paths, comments, stored values
 * (`guided`), comparison operands and function-call arguments are never
 * flagged. Prefer rewording (Guide -> GM / "With a GM", playset ->
 * adventure) over an exception below.
 */
const EXCEPTIONS: { file: string; text: string; why: string }[] = [
  // { file: "pages/.../X.tsx", text: "Guide", why: "…" },
];

interface WordingOffender {
  file: string;
  line: number;
  match: string;
}

const BANNED_WORDING = /\b(guide|guides|guided|playset|playsets)\b/gi;

const FLAGGED_PROP_NAMES = new Set([
  "label",
  "title",
  "placeholder",
  "aria-label",
  "helperText",
  "alt",
  "headerLabel",
  "headTitle",
]);

function isFlaggedPropName(name: string): boolean {
  return (
    FLAGGED_PROP_NAMES.has(name) ||
    name.endsWith("Text") ||
    name.endsWith("Label") ||
    name.endsWith("Message")
  );
}

/**
 * Scan one source text for banned wording in screened positions.
 * Pure (no filesystem access) so the self-cases below can feed it
 * in-memory snippets; the real-tree test feeds it each file's contents.
 */
function scanWording(
  text: string,
  fileName = "snippet.tsx"
): WordingOffender[] {
  // Local parse mirroring scripts/source-scan.mjs:29-31 (always TSX here);
  // the test reimplements rather than importing the .mjs module.
  const sourceFile = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const offenders: WordingOffender[] = [];

  function checkText(cooked: string, basePos: number): void {
    BANNED_WORDING.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = BANNED_WORDING.exec(cooked)) !== null) {
      offenders.push({
        file: fileName,
        line:
          sourceFile.getLineAndCharacterOfPosition(basePos + match.index)
            .line + 1,
        match: match[0],
      });
    }
  }

  // An expression in a screened position (a flagged prop's value or a JSX
  // expression child) is walked only where its string/template text can
  // reach the screen. Comparison operands, function-call arguments,
  // identifiers, object literals and callbacks stop the walk.
  function walkScreenExpr(node: ts.Node): void {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkText(node.text, node.getStart(sourceFile) + 1);
    } else if (ts.isTemplateExpression(node)) {
      checkText(node.head.text, node.getStart(sourceFile) + 1);
      for (const span of node.templateSpans) {
        checkText(span.literal.text, span.literal.getStart(sourceFile) + 1);
        walkScreenExpr(span.expression);
      }
    } else if (ts.isTaggedTemplateExpression(node)) {
      // The template text can reach the screen; the tag is call-like.
      walkScreenExpr(node.template);
    } else if (ts.isConditionalExpression(node)) {
      // Both branches can reach the screen; the condition cannot (it is
      // where comparisons against stored values like "guided" live).
      walkScreenExpr(node.whenTrue);
      walkScreenExpr(node.whenFalse);
    } else if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
        // The left side is a condition the operator never yields.
        walkScreenExpr(node.right);
      } else if (
        operator === ts.SyntaxKind.BarBarToken ||
        operator === ts.SyntaxKind.QuestionQuestionToken ||
        operator === ts.SyntaxKind.PlusToken
      ) {
        // Deliberate deviation (#753): `||` walks both sides because a
        // truthy literal on the left is itself displayed (`{"Guide" || x}`).
        walkScreenExpr(node.left);
        walkScreenExpr(node.right);
      }
      // All other operators (comparisons, arithmetic, ...) stop the walk.
    } else if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    ) {
      walkScreenExpr(node.expression);
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) {
        walkScreenExpr(element);
      }
    } else if (ts.isCallExpression(node)) {
      // Arguments stop the walk, but a method-call receiver can itself
      // reach the screen (`` `Guide`.toLowerCase() `` in a label prop).
      if (
        ts.isPropertyAccessExpression(node.expression) ||
        ts.isElementAccessExpression(node.expression)
      ) {
        walkScreenExpr(node.expression.expression);
      }
    }
    // Everything else stops: identifiers, property/element access, object
    // literals, functions, JSX elements (the global walk owns those).
  }

  function visit(node: ts.Node): void {
    if (ts.isJsxText(node)) {
      checkText(node.text, node.getStart(sourceFile));
    } else if (ts.isJsxAttribute(node)) {
      const propName = ts.isIdentifier(node.name)
        ? node.name.text
        : `${node.name.namespace.text}.${node.name.name.text}`;
      if (isFlaggedPropName(propName) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) {
          checkText(node.initializer.text, node.initializer.getStart(sourceFile) + 1);
        } else if (
          ts.isJsxExpression(node.initializer) &&
          node.initializer.expression
        ) {
          walkScreenExpr(node.initializer.expression);
        }
      }
      // Still recurse below: nested JSX in any initializer (for example
      // icon={<span>Guide</span>}) is on screen regardless of the prop.
    } else if (ts.isJsxSpreadAttribute(node)) {
      if (ts.isObjectLiteralExpression(node.expression)) {
        for (const property of node.expression.properties) {
          if (ts.isPropertyAssignment(property)) {
            const name = property.name
              .getText(sourceFile)
              .replace(/^["']|["']$/g, "");
            if (isFlaggedPropName(name)) {
              walkScreenExpr(property.initializer);
            }
          }
        }
      }
    } else if (ts.isJsxExpression(node)) {
      const parent = node.parent;
      if (
        (ts.isJsxElement(parent) || ts.isJsxFragment(parent)) &&
        node.expression
      ) {
        walkScreenExpr(node.expression);
      }
      // A JsxExpression that is an attribute initializer is handled by
      // the attribute rule above, so unlisted props stay unscreened.
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return offenders;
}

describe("screen wording self-cases", () => {
  it.each([
    { name: "flags Guide in JSX text", code: `const a = <Typography>Guide notes</Typography>;`, flagged: true, line: 1 },
    { name: "flags playset in a label prop expression", code: `const b = <X label={"Playset name"} />;`, flagged: true, line: 1 },
    { name: "flags playset in a literal label attribute", code: `const b2 = <X label="Playset name" />;`, flagged: true, line: 1 },
    { name: "flags playset in a template string inside a label-like prop", code: "const c = <X aria-label={`Playset ${n} tools`} />;", flagged: true, line: 1 },
    { name: "flags Guide in a template string in alt", code: "const c2 = <X alt={`Guide`} />;", flagged: true, line: 1 },
    { name: "flags a string literal in a JSX expression child", code: `const d = <div>{"No Guide Found"}</div>;`, flagged: true, line: 1 },
    { name: "flags Guide in the true branch of a ternary child", code: `const e = <div>{ok ? "Guide" : "Fine"}</div>;`, flagged: true, line: 1 },
    { name: "flags playset in the false branch of a ternary child", code: `const e2 = <div>{ok ? "Fine" : "playset"}</div>;`, flagged: true, line: 1 },
    { name: "flags Guide on the right of && in a JSX child", code: `const e3 = <div>{ok && "Guide"}</div>;`, flagged: true, line: 1 },
    { name: "flags playset on the right of || in a JSX child", code: `const e4 = <div>{ok || "playset"}</div>;`, flagged: true, line: 1 },
    { name: "flags a truthy Guide literal on the left of || in a JSX child", code: `const e5 = <div>{"Guide" || fallback}</div>;`, flagged: true, line: 1 },
    { name: "flags Guide after ?? in a JSX child", code: `const e6 = <div>{name ?? "Guide"}</div>;`, flagged: true, line: 1 },
    { name: "flags Guide in a prop ending in Text", code: `const f = <X emptyText={"Guide"} />;`, flagged: true, line: 1 },
    { name: "flags playset in a prop ending in Label", code: `const g = <X backLabel={"Playset"} />;`, flagged: true, line: 1 },
    { name: "flags Guide in a prop ending in Message", code: `const h = <X noConversationMessage={"Guide"} />;`, flagged: true, line: 1 },
    { name: "flags Guide in a template string in title", code: "const i = <X title={`Guide ${x}`} />;", flagged: true, line: 1 },
    { name: "flags Guide in a template receiver of a method call in a flagged prop", code: "const j = <X label={`Guide`.toLowerCase()} />;", flagged: true, line: 1 },
    { name: "flags Guide in a placeholder prop", code: `const j2 = <X placeholder="Guide name" />;`, flagged: true, line: 1 },
    { name: "flags playset in helperText", code: `const j3 = <X helperText={"Playset help"} />;`, flagged: true, line: 1 },
    { name: "flags Guides in headTitle", code: `const j4 = <X headTitle={"Guides"} />;`, flagged: true, line: 1 },
    { name: "flags uppercase PLAYSETS in JSX text", code: `const j5 = <div>PLAYSETS</div>;`, flagged: true, line: 1 },
    { name: "flags Guide in a label-like prop carried by a spread object", code: `const j6 = <X {...{ label: "Guide" }} />;`, flagged: true, line: 1 },
    { name: "passes a longer word containing guide", code: `const j7 = <div>guideline</div>;`, flagged: false, line: 0 },
    {
      name: "reports the line of a banned word in multiline JSX text",
      code: ["const k = (", "  <div>", "    Guide notes", "  </div>", ");"].join("\n"),
      flagged: true,
      line: 3,
    },
    { name: "passes an identifier", code: `const l = CampaignType.Guided;`, flagged: false, line: 0 },
    { name: "passes an identifier in a JSX child", code: `const m = <div>{CampaignType.Guided}</div>;`, flagged: false, line: 0 },
    { name: "passes an identifier condition guarding clean JSX", code: `const n = <div>{isGuide && <span>Fine</span>}</div>;`, flagged: false, line: 0 },
    { name: "passes an import path", code: `import { PlaysetsPage } from "pages/Playsets";`, flagged: false, line: 0 },
    { name: "passes a dynamic import path", code: `const o = lazy(() => import("pages/Playsets/PlaysetPage"));`, flagged: false, line: 0 },
    { name: "passes a comment", code: `// a playset here\nconst p = 1;`, flagged: false, line: 0 },
    { name: "passes a JSX comment", code: `const q = <div>{/* Guided */}</div>;`, flagged: false, line: 0 },
    { name: "passes a comparison with the stored value guided", code: `const r = type === "guided";`, flagged: false, line: 0 },
    { name: "passes a comparison condition in a JSX child ternary", code: `const s = <div>{type === "guided" ? "Fine" : "Also fine"}</div>;`, flagged: false, line: 0 },
    { name: "passes a stored-value comparison guarding clean ternary branches", code: `const t = <div>{targetKind === "playset" ? "Edit the adventure" : "Edit the ruleset"}</div>;`, flagged: false, line: 0 },
    { name: "passes a function-call argument", code: `foo("Guide");`, flagged: false, line: 0 },
    { name: "passes a function-call argument inside a flagged prop", code: `const u = <X label={foo("Guide")} />;`, flagged: false, line: 0 },
    { name: "passes a method-call pattern argument in a flagged prop", code: `const v = <X label={"x".replace("Guide", "y")} />;`, flagged: false, line: 0 },
    { name: "passes a DOM id string in an unlisted prop", code: `const w = <X id={"playset-content-filter-advanced"} />;`, flagged: false, line: 0 },
    { name: "passes an object literal in an unlisted prop", code: `const x = <X options={[{ key: "playset", label: "Adventure" }]} />;`, flagged: false, line: 0 },
    { name: "passes a DOM id ternary in aria-controls", code: `const y = <X aria-controls={open ? "playset-x" : undefined} />;`, flagged: false, line: 0 },
  ])("$name", ({ code, flagged, line }) => {
    const found = scanWording(code);
    expect(found.length > 0).toBe(flagged);
    if (line > 0) {
      expect(found[0].line).toBe(line);
    }
  });

  it("names the exact banned match", () => {
    const found = scanWording("const z = <div>Guides</div>;");
    expect(found).toHaveLength(1);
    expect(found[0].match).toBe("Guides");
    expect(found[0].line).toBe(1);
  });
});

describe("screen wording gate", () => {
  // vitest shims __dirname in both its node and jsdom environments.
  const srcRoot = __dirname;

  function wordingSourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      if (entry === "__tests__") {
        return [];
      }
      if (statSync(path).isDirectory()) {
        return wordingSourceFiles(path);
      }
      return /\.tsx$/.test(entry) && !/\.(test|spec)\.tsx$/.test(entry)
        ? [path]
        : [];
    });
  }

  it("holds at most five justified exceptions", () => {
    expect(EXCEPTIONS.length).toBeLessThanOrEqual(5);
    for (const exception of EXCEPTIONS) {
      expect(exception.why.trim()).not.toBe("");
      expect(exception.file.trim()).not.toBe("");
      expect(exception.text.trim()).not.toBe("");
    }
  });

  it("keeps Guide and playset wording off every screen", () => {
    const offenders: WordingOffender[] = [];
    const usedExceptions = new Set<number>();
    const files = wordingSourceFiles(srcRoot);
    // A filter regression must not silently disarm the gate by
    // scanning zero files.
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const relFile = relative(srcRoot, file).split(sep).join("/");
      for (const offender of scanWording(readFileSync(file, "utf8"), file)) {
        const exceptionIndex = EXCEPTIONS.findIndex(
          (exception) =>
            exception.file === relFile &&
            exception.text.toLowerCase() === offender.match.toLowerCase()
        );
        if (exceptionIndex >= 0) {
          usedExceptions.add(exceptionIndex);
        } else {
          offenders.push({ ...offender, file: relFile });
        }
      }
    }
    // No exception may rot unused: each must suppress a real offender.
    expect([...usedExceptions].sort()).toEqual(
      EXCEPTIONS.map((_, index) => index)
    );
    expect(
      offenders.map(
        (offender) => `${offender.file}:${offender.line} "${offender.match}"`
      ),
      "Reword each flagged text (GM / \"With a GM\" for Guide, adventure for " +
        "playset), or add a short justified exception at the top of " +
        "src/screenWording.test.tsx"
    ).toEqual([]);
  });
});
