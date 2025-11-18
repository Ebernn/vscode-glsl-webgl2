import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";

const INCLUDE_REGEX = /^\s*#\s*include\s+(?:"([^"]+)"|<([^>]+)>|([^\s]+))/;

function extractIncludePath(line: string): string | undefined {
  const m = line.match(INCLUDE_REGEX);
  if (!m) return undefined;
  // capture group 1 = "file", 2 = <file>, 3 = bare path
  return m[1] || m[2] || m[3];
}

function includeRange(
  document: vscode.TextDocument,
  lineNumber: number
): vscode.Range | undefined {
  const line = document.lineAt(lineNumber);
  const m = line.text.match(INCLUDE_REGEX);
  if (!m) return undefined;

  const matchText = m[1] || m[2] || m[3];
  const startIndex = line.text.indexOf(matchText);
  if (startIndex === -1) return undefined;

  return new vscode.Range(
    new vscode.Position(lineNumber, startIndex),
    new vscode.Position(lineNumber, startIndex + matchText.length)
  );
}

function resolveIncludeUri(
  document: vscode.TextDocument,
  includePath: string
): vscode.Uri | undefined {
  if (document.uri.scheme !== "file") return undefined;
  const baseDir = path.dirname(document.uri.fsPath);
  const resolved = path.resolve(baseDir, includePath);
  return vscode.Uri.file(resolved);
}

// --- Built-in keyword and function lists for WebGL2 ---

const KEYWORDS = [
  "const",
  "in",
  "out",
  "inout",
  "uniform",
  "buffer",
  "shared",
  "layout",
  "flat",
  "smooth",
  "noperspective",
  "centroid",
  "sample",
  "lowp",
  "mediump",
  "highp",
  "precision",
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "return",
  "discard",
];

const TYPES = [
  "void",
  "bool",
  "int",
  "uint",
  "float",
  "double",
  "bvec2",
  "bvec3",
  "bvec4",
  "ivec2",
  "ivec3",
  "ivec4",
  "uvec2",
  "uvec3",
  "uvec4",
  "vec2",
  "vec3",
  "vec4",
  "dvec2",
  "dvec3",
  "dvec4",
  "mat2",
  "mat3",
  "mat4",
  "mat2x3",
  "mat3x2",
  "mat2x4",
  "mat4x2",
  "mat3x4",
  "mat4x3",
  "sampler2D",
  "sampler3D",
  "samplerCube",
  "sampler2DArray",
  "samplerCubeArray",
  "isampler2D",
  "isampler3D",
  "isamplerCube",
  "usampler2D",
  "usampler3D",
  "usamplerCube",
  "sampler2DShadow",
  "samplerCubeShadow",
];

const BUILTIN_FUNCTIONS = [
  "radians",
  "degrees",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "pow",
  "exp",
  "log",
  "exp2",
  "log2",
  "sqrt",
  "inversesqrt",
  "abs",
  "sign",
  "floor",
  "trunc",
  "round",
  "roundEven",
  "ceil",
  "fract",
  "mod",
  "min",
  "max",
  "clamp",
  "mix",
  "step",
  "smoothstep",
  "length",
  "distance",
  "dot",
  "cross",
  "normalize",
  "faceforward",
  "reflect",
  "refract",
  "matrixCompMult",
  "lessThan",
  "lessThanEqual",
  "greaterThan",
  "greaterThanEqual",
  "equal",
  "notEqual",
  "any",
  "all",
  "not",
  "texture",
  "textureProj",
  "textureLod",
  "textureGrad",
  "texelFetch",
  "imageLoad",
  "imageStore",
  "imageSize",
];

const BUILTIN_VARIABLES = [
  "gl_Position",
  "gl_FragCoord",
  "gl_FragColor",
  "gl_FrontFacing",
  "gl_PointSize",
  "gl_InstanceID",
  "gl_VertexID",
  "gl_FragDepth",
  "gl_GlobalInvocationID",
  "gl_LocalInvocationID",
  "gl_WorkGroupID",
  "gl_WorkGroupSize",
];

export function activate(context: vscode.ExtensionContext) {
  const selector: vscode.DocumentSelector = {
    language: "glsl-webgl2",
    scheme: "file",
  };

  const diagnostics =
    vscode.languages.createDiagnosticCollection("glsl-webgl2");
  context.subscriptions.push(diagnostics);

  function updateDiagnostics(document: vscode.TextDocument) {
    if (document.languageId !== "glsl-webgl2") return;

    const diags: vscode.Diagnostic[] = [];

    for (let i = 0; i < document.lineCount; i++) {
      const line = document.lineAt(i).text;
      const includePath = extractIncludePath(line);
      if (!includePath) continue;

      const uri = resolveIncludeUri(document, includePath);
      if (!uri) continue;

      if (!fs.existsSync(uri.fsPath)) {
        const range =
          includeRange(document, i) ??
          new vscode.Range(
            new vscode.Position(i, 0),
            new vscode.Position(i, line.length)
          );
        diags.push(
          new vscode.Diagnostic(
            range,
            `Included file not found: ${includePath}`,
            vscode.DiagnosticSeverity.Warning
          )
        );
      }
    }

    diagnostics.set(document.uri, diags);
  }

  // Initial + change diagnostics
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(updateDiagnostics),
    vscode.workspace.onDidSaveTextDocument(updateDiagnostics),
    vscode.workspace.onDidChangeTextDocument((e) =>
      updateDiagnostics(e.document)
    )
  );

  // --- Completion Provider ---
  const completionProvider = vscode.languages.registerCompletionItemProvider(
    selector,
    {
      provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position
      ) {
        const line = document.lineAt(position.line).text;

        // If we are on a #include line, suggest file paths in the current directory
        if (/^\s*#\s*include\b/.test(line)) {
          const includePath = extractIncludePath(line) || "";
          const items: vscode.CompletionItem[] = [];

          if (document.uri.scheme === "file") {
            const baseDir = path.dirname(document.uri.fsPath);
            let prefixDir = includePath;
            let prefixFile = "";

            // split path into directory + partial file part
            const lastSlash = includePath.lastIndexOf("/");
            if (lastSlash !== -1) {
              prefixDir = includePath.slice(0, lastSlash);
              prefixFile = includePath.slice(lastSlash + 1);
            } else {
              prefixDir = ".";
              prefixFile = includePath;
            }

            const absDir = path.resolve(baseDir, prefixDir);
            if (fs.existsSync(absDir) && fs.statSync(absDir).isDirectory()) {
              const files = fs.readdirSync(absDir);
              for (const f of files) {
                const full = path.join(absDir, f);
                const stat = fs.statSync(full);
                if (stat.isDirectory()) continue;
                if (!/\.(glsl|vert|frag|vs|fs)$/i.test(f)) continue;
                if (prefixFile && !f.startsWith(prefixFile)) continue;

                const relativePath =
                  prefixDir === "." ? f : `${prefixDir}/${f}`;

                const item = new vscode.CompletionItem(
                  relativePath,
                  vscode.CompletionItemKind.File
                );
                item.insertText = relativePath;
                items.push(item);
              }
            }
          }

          return items;
        }

        // Normal GLSL completions
        const result: vscode.CompletionItem[] = [];

        for (const k of KEYWORDS) {
          const item = new vscode.CompletionItem(
            k,
            vscode.CompletionItemKind.Keyword
          );
          result.push(item);
        }
        for (const t of TYPES) {
          const item = new vscode.CompletionItem(
            t,
            vscode.CompletionItemKind.Keyword
          );
          result.push(item);
        }
        for (const fn of BUILTIN_FUNCTIONS) {
          const item = new vscode.CompletionItem(
            fn,
            vscode.CompletionItemKind.Function
          );
          item.insertText = new vscode.SnippetString(`${fn}($0)`);
          result.push(item);
        }
        for (const v of BUILTIN_VARIABLES) {
          const item = new vscode.CompletionItem(
            v,
            vscode.CompletionItemKind.Variable
          );
          result.push(item);
        }

        return result;
      },
    },
    ".",
    "_",
    "g",
    "v",
    "f",
    "s" // trigger characters (you can tweak)
  );

  context.subscriptions.push(completionProvider);

  // --- Definition Provider for #include (Ctrl+click to open) ---
  const definitionProvider = vscode.languages.registerDefinitionProvider(
    selector,
    {
      provideDefinition(
        document: vscode.TextDocument,
        position: vscode.Position
      ): vscode.Definition | undefined {
        const line = document.lineAt(position.line).text;
        const includePath = extractIncludePath(line);
        if (!includePath) return;

        const range = includeRange(document, position.line);
        if (!range || !range.contains(position)) return;

        const uri = resolveIncludeUri(document, includePath);
        if (!uri || !fs.existsSync(uri.fsPath)) return;

        return new vscode.Location(uri, new vscode.Position(0, 0));
      },
    }
  );

  context.subscriptions.push(definitionProvider);

  // --- DocumentLink Provider for clickable includes ---
  const linkProvider = vscode.languages.registerDocumentLinkProvider(selector, {
    provideDocumentLinks(document: vscode.TextDocument) {
      const links: vscode.DocumentLink[] = [];

      for (let i = 0; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const includePath = extractIncludePath(line);
        if (!includePath) continue;

        const range = includeRange(document, i);
        const target = resolveIncludeUri(document, includePath);
        if (!range || !target) continue;

        if (!fs.existsSync(target.fsPath)) {
          // still provide the link, but it'll open an empty editor / new file
        }

        const link = new vscode.DocumentLink(range, target);
        links.push(link);
      }

      return links;
    },
  });

  context.subscriptions.push(linkProvider);
}

export function deactivate() {
  // nothing special
}
