# AGENTS.md

You are an agent. Pick the line that matches your job:

- **Setting up, linking to or troubleshooting Spokes View** for a human: read [`docs/AGENTS.md`](docs/AGENTS.md) (setup, ports, configuration, how each view maps to Spokes data, error codes).
- **Changing what's in the user's tree:** Spokes View is read-only. Use the Spokes MCP tools; see the [Spokes agent manual](https://github.com/brandonnorsworthy/spokes/blob/main/docs/AGENTS.md).
- **Changing this repo's code:** read [`docs/reference.md`](docs/reference.md) (How it works, Development, CI and Layout sections). Turn on the version hooks (`git config core.hooksPath .githooks`); `main` takes changes only through pull requests with `ci` green. Keep the viewer read-only.
