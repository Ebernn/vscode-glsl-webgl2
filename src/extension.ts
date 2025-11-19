import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import {
  spglslAngleCompile,
  SpglslAngleCompileError,
  SpglslCompileMode,
  inspectSpglslAngleCompileResult,
  GlslInfoLogArray,
} from "spglsl";

const GLSL_EXTS = [".glsl", ".vert", ".frag", ".vs", ".fs"];
const INCLUDE_REGEX = /^\s*#\s*include\s+(?:"([^"]+)"|<([^>]+)>|([^\s]+))/;

// --------- small helpers ----------

function isGlslFile(document: vscode.TextDocument): boolean {
  if (document.uri.scheme !== "file") return false;
  const ext = path.extname(document.uri.fsPath).toLowerCase();
  return GLSL_EXTS.includes(ext);
}

function extractIncludePath(line: string): string | undefined {
  const m = line.match(INCLUDE_REGEX);
  if (!m) return undefined;
  let p = m[1] || m[2] || m[3];
  if (!p) return undefined;
  // strip trailing ; / quotes / spaces for bare forms
  p = p.replace(/[;"'\s]+$/g, "");
  return p;
}

function resolveIncludePath(baseFile: string, includePath: string): string {
  const baseDir = path.dirname(baseFile);
  return path.resolve(baseDir, includePath);
}

function mapPreLineToOrig(preLine: number, lineMap?: number[]): number {
  if (!lineMap || preLine < 0 || preLine >= lineMap.length) return preLine;
  const mapped = lineMap[preLine];
  return typeof mapped === "number" ? mapped : preLine;
}

// ---------- INCLUDE PREPROCESSOR WITH LINEMAP ----------

function inlineFileWithIncludes(
  filePath: string,
  originDocLine: number,
  visited: Set<string>,
  outLines: string[],
  lineMap: number[]
) {
  const abs = path.resolve(filePath);
  if (visited.has(abs)) {
    outLines.push(`// [glsl-webgl2-lite] cyclic include ignored: ${abs}`);
    lineMap.push(originDocLine);
    return;
  }
  visited.add(abs);

  let text: string;
  try {
    text = fs.readFileSync(abs, "utf8");
  } catch {
    outLines.push(`#error "Included file not found: ${abs}"`);
    lineMap.push(originDocLine);
    return;
  }

  const lines = text.split(/\r?\n/);
  for (const fileLine of lines) {
    const incl = extractIncludePath(fileLine);
    if (!incl) {
      outLines.push(fileLine);
      lineMap.push(originDocLine);
      continue;
    }

    const resolved = resolveIncludePath(abs, incl);
    if (!fs.existsSync(resolved)) {
      outLines.push(`#error "Included file not found: ${incl}"`);
      lineMap.push(originDocLine);
      continue;
    }

    outLines.push(`// [glsl-webgl2-lite] begin include ${incl}`);
    lineMap.push(originDocLine);

    inlineFileWithIncludes(resolved, originDocLine, visited, outLines, lineMap);

    outLines.push(`// [glsl-webgl2-lite] end include ${incl}`);
    lineMap.push(originDocLine);
  }
}

function preprocessDocumentWithIncludes(document: vscode.TextDocument): {
  source: string;
  lineMap: number[];
} {
  const visited = new Set<string>();
  const outLines: string[] = [];
  const lineMap: number[] = [];

  const isFile = document.uri.scheme === "file";
  const mainPath = isFile ? document.uri.fsPath : "<memory>";
  if (isFile) visited.add(path.resolve(mainPath));

  const lines = document.getText().split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const incl = extractIncludePath(line);

    if (!incl || !isFile) {
      outLines.push(line);
      lineMap.push(i);
      continue;
    }

    const resolved = resolveIncludePath(document.uri.fsPath, incl);
    if (!fs.existsSync(resolved)) {
      outLines.push(`#error "Included file not found: ${incl}"`);
      lineMap.push(i);
      continue;
    }

    outLines.push(`// [glsl-webgl2-lite] begin include ${incl}`);
    lineMap.push(i);

    inlineFileWithIncludes(resolved, i, visited, outLines, lineMap);

    outLines.push(`// [glsl-webgl2-lite] end include ${incl}`);
    lineMap.push(i);
  }

  return { source: outLines.join("\n"), lineMap };
}

// ---------- LOG -> DIAGNOSTICS (with lineMap) ----------

const LOG_LINE_REGEX = /^\s*(ERROR|WARNING)\s*:\s*\d+:(\d+)(?::(\d+))?:(.*)$/i;

function infoLogToDiagnostics(
  document: vscode.TextDocument,
  infoLog?: GlslInfoLogArray,
  lineMap?: number[]
): vscode.Diagnostic[] {
  const diags: vscode.Diagnostic[] = [];
  if (!infoLog) return diags;

  const entries = Array.isArray(infoLog) ? infoLog : [infoLog];

  for (const e of entries) {
    if (!e) continue;

    const msg = e.message;

    const severityStr = (e.type || "").toString().toLowerCase();
    const severity = severityStr.includes("warn")
      ? vscode.DiagnosticSeverity.Warning
      : vscode.DiagnosticSeverity.Error;

    const lineRaw = e.line;
    const colRaw = 1;

    const preLine = Math.max(0, Number(lineRaw) - 1);
    const origLine = mapPreLineToOrig(preLine, lineMap);

    const safeLine = Math.max(0, Math.min(document.lineCount - 1, origLine));
    const textLine = document.lineAt(safeLine).text;

    const preCol = Math.max(0, Number(colRaw) - 1);
    const safeCol = Math.max(0, Math.min(textLine.length, preCol));

    const range = new vscode.Range(
      new vscode.Position(safeLine, safeCol),
      new vscode.Position(safeLine, textLine.length)
    );

    diags.push(new vscode.Diagnostic(range, msg, severity));
  }

  return diags;
}

function parseSpglslLogToDiagnostics(
  document: vscode.TextDocument,
  log: string,
  lineMap?: number[]
): vscode.Diagnostic[] {
  const diags: vscode.Diagnostic[] = [];
  if (!log || !log.trim()) return diags;

  const lines = log.split(/\r?\n/);

  for (const line of lines) {
    const m = line.match(LOG_LINE_REGEX);
    if (!m) continue;

    const severity =
      m[1].toUpperCase() === "ERROR"
        ? vscode.DiagnosticSeverity.Error
        : vscode.DiagnosticSeverity.Warning;

    const preLine = parseInt(m[2], 10) - 1;
    const preCol = m[3] ? parseInt(m[3], 10) - 1 : 0;

    const origLine = mapPreLineToOrig(preLine, lineMap);

    if (document.lineCount === 0) continue;

    const safeLine = Math.max(0, Math.min(document.lineCount - 1, origLine));
    const textLine = document.lineAt(safeLine).text;
    const safeCol = Math.max(0, Math.min(textLine.length, preCol));

    const message = m[4].trim();

    const range = new vscode.Range(
      new vscode.Position(safeLine, safeCol),
      new vscode.Position(safeLine, textLine.length)
    );

    diags.push(new vscode.Diagnostic(range, message, severity));
  }

  return diags;
}

// ---------- spglsl runner ----------

async function runSpglslOnDocument(
  document: vscode.TextDocument
): Promise<vscode.Diagnostic[]> {
  if (!isGlslFile(document)) return [];

  const mainFilePath =
    document.uri.scheme === "file" ? document.uri.fsPath : "<memory>";
  const cwd =
    document.uri.scheme === "file" ? path.dirname(mainFilePath) : process.cwd();

  const { source, lineMap } = preprocessDocumentWithIncludes(document);

  let hadError = false;
  let infoLog: GlslInfoLogArray | null = null;
  let textLog = "";

  try {
    const result = await spglslAngleCompile({
      mainFilePath,
      mainSourceCode: source,
      cwd,
      compileMode: SpglslCompileMode.Validate,
      minify: false,
      mangle: false,
      beautify: false,
    });

    infoLog = result.infoLog;
    textLog = inspectSpglslAngleCompileResult(result);
    hadError = !result.valid;
  } catch (err) {
    if (err instanceof SpglslAngleCompileError) {
      const r = err.spglslResult;
      infoLog = r.infoLog;
      textLog = inspectSpglslAngleCompileResult(r);
      hadError = true;
    } else {
      console.error("spglslAngleCompile error:", err);
      const diag = new vscode.Diagnostic(
        new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, 0)),
        `spglslAngleCompile crashed: ${String(err)}`,
        vscode.DiagnosticSeverity.Error
      );
      return [diag];
    }
  }

  let diags = infoLogToDiagnostics(document, infoLog, lineMap);
  if (diags.length > 0) return diags;

  diags = parseSpglslLogToDiagnostics(document, textLog, lineMap);
  if (diags.length > 0) return diags;

  if (hadError) {
    const msg =
      textLog && textLog.trim().length > 0
        ? `GLSL validation failed:\n${textLog}`
        : "GLSL validation failed but no precise location was parsed.";
    return [
      new vscode.Diagnostic(
        new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, 0)),
        msg,
        vscode.DiagnosticSeverity.Error
      ),
    ];
  }

  return [];
}

// ---------- VSCode diagnostics wiring ----------

async function updateDiagnostics(
  document: vscode.TextDocument,
  collection: vscode.DiagnosticCollection
) {
  if (!isGlslFile(document)) {
    collection.set(document.uri, []);
    return;
  }

  const diags: vscode.Diagnostic[] = [];

  // Missing include warnings on the ORIGINAL doc
  if (document.uri.scheme === "file") {
    for (let i = 0; i < document.lineCount; i++) {
      const line = document.lineAt(i).text;
      const incl = extractIncludePath(line);
      if (!incl) continue;

      const resolved = resolveIncludePath(document.uri.fsPath, incl);
      if (!fs.existsSync(resolved)) {
        const range = new vscode.Range(
          new vscode.Position(i, 0),
          new vscode.Position(i, line.length)
        );
        diags.push(
          new vscode.Diagnostic(
            range,
            `Included file not found: ${incl}`,
            vscode.DiagnosticSeverity.Warning
          )
        );
      }
    }
  }

  const spglslDiags = await runSpglslOnDocument(document);
  diags.push(...spglslDiags);

  collection.set(document.uri, diags);
}

export function activate(context: vscode.ExtensionContext) {
  const collection = vscode.languages.createDiagnosticCollection("glsl-webgl2");
  context.subscriptions.push(collection);

  const validate = (doc: vscode.TextDocument) =>
    updateDiagnostics(doc, collection);

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(validate),
    vscode.workspace.onDidChangeTextDocument((e) => validate(e.document)),
    vscode.workspace.onDidSaveTextDocument(validate)
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "glslWebgl2Lite.validateCurrentFile",
      async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          vscode.window.showInformationMessage("No active editor.");
          return;
        }
        await validate(editor.document);
        vscode.window.showInformationMessage("GLSL validation finished.");
      }
    )
  );

  vscode.workspace.textDocuments.forEach(validate);
}

export function deactivate() {}
