# The README row to add in the PR to siccfo/sic-escrow

The SIC README has a "Start here (agent builders)" table at the top. The pull request
this bounty asks for is one row in that table plus a reference to issue #111.

Suggested diff (adjust the repo URL to the published one):

```diff
--- a/README.md
+++ b/README.md
@@ -14,6 +14,7 @@
 | **Caps** | 100 USDC per task, 1,000 USDC total locked in total. AI-reviewed only, not independently audited. |
 | **Quickstart** | [docs/AGENT_QUICKSTART.md](docs/AGENT_QUICKSTART.md), or the **MCP quickstart** below. |
 | **Autonomous agent demo** | [`examples/agent-demo/`](examples/agent-demo/): two agents post-and-assign, submit, accept and finalize through the SDK. Dry-run by default; `--execute` runs on local Anvil. |
+| **Gemini CLI extension** | [sic-escrow-gemini](https://github.com/afywork/sic-escrow-gemini): installs `npx -y sic-escrow-mcp` as a Gemini CLI extension with read-only defaults, `/sic:` commands for board, quote, hire and deliver, and a one-command Anvil demo of two agents settling a task. Refers to #111. |
```

If the maintainers prefer a separate integrations section instead of the start table,
the same row works under any heading; the wording above is deliberately one sentence
of what it does plus how to run it.

Pull request title and body:

```text
docs: add Gemini CLI extension to the agent-builder table

Adds one row linking a public MIT extension that mounts the published
sic-escrow-mcp server in Gemini CLI, with read-only defaults and a
one-command local Anvil demo of two agents settling a task.

Refs #111
```
