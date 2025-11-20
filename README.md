# 🎨 GLSL for WebGL2 (VS Code Extension)

A lightweight VS Code extension providing syntax highlighting and validation for **GLSL ES 3.00 (WebGL2)**. Includes support for `#include <path>` to organize shaders across multiple files.

![demo](assets/demo.gif)

## ✨ Features

- Accurate GLSL ES 3.00 syntax highlighting **without argument over-labeling**

- Validation for WebGL2-correct builtins, qualifiers, and types (powered by **spglsl**)

- Support for local **shader includes**

## 🚀 Getting Started

1.  Clone the Repository:

    `git clone https://github.com/Ebernn/vscode-glsl-webgl2.git`

2.  Install dependencies: `npm install`
3.  Transpile TypeScript: `npm run compile`
4.  Build the package: `npx vsce package`
5.  Install the generated VSIX. Open any `.glsl`, `.vert`, `.frag`, `.vs`, or `.fs` file.

Optional: run "GLSL WebGL2: Validate Current File" from the command palette.

Included paths are resolved relative to the current file, e.g.: `#include <./path/to/x.glsl>`

## 🤝 Contributing

Issues and PRs are welcome — this project is evolving as I learn more about VSCode extensions.

## ⚖️ License

MIT
