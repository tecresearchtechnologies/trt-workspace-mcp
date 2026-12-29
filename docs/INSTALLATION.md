# Installation

## Requirements

- Node.js 22 or later and npm.
- Git for local Git tools.
- GitHub fine-grained token only if GitHub tools are used.

The local executable is provided by the package `bin` entry. After the package is published, install it with `npm install -g trt-workspace-mcp` or invoke `npx --yes trt-workspace-mcp`. Until publication, clone this repository, run `npm ci && npm run build`, and execute `node /absolute/path/dist/index.js`.

For Ubuntu 24.04 remote installations, follow [DEPLOYMENT.md](DEPLOYMENT.md). No Docker is required.

## Verify installation

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run validate:deploy
```

Keep local `.env` files out of source control. The tracked `.env.example` contains placeholders only.
