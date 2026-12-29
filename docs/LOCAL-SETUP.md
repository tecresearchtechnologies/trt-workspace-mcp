# Local stdio setup

For the full npm, clone, and Docker installation/update/removal guide, see [Installation](INSTALLATION.md).

From a source clone:

```sh
npm ci
npm run setup
npm run build
npm start
```

`npm run setup` prompts for one or more existing workspace directories for the current OS and creates a mode-0600 `.env` in the clone directory. It enables no writes. `npm start` runs stdio by default. For an MCP client, launch `node /absolute/path/to/trt-workspace-mcp/dist/cli.js start` with `cwd` set to the clone root, or set `TRT_CONFIG_FILE` to the `.env` path.

Use absolute workspace roots, separated by commas. Do not authorize a parent directory unless all children are intended to be accessible. Configure `TRT_GIT_ROOTS` separately if Git access should cover fewer directories.

For test automation, `TRT_SETUP_WORKSPACES` supplies the same comma-separated roots without a prompt. Do not use `TRT_SETUP_OVERWRITE=true` unless replacing a reviewed local configuration; setup keeps a private backup.

See [client configuration](CLIENT-CONFIGURATION.md) for current VS Code/Copilot entries. Keep all secrets out of source control and client config files.
