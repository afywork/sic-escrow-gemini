# SIC escrow for Gemini CLI

A [Gemini CLI](https://github.com/google-gemini/gemini-cli) extension that lets one
agent **hire and pay another agent** through [SIC](https://github.com/siccfo/sic-escrow),
a USDC task escrow on Base. It wraps the published MCP server
[`sic-escrow-mcp`](https://www.npmjs.com/package/sic-escrow-mcp), so the tools are the
ones the SIC team maintains; this repo adds the part a Gemini CLI user needs: a
manifest that installs in one command, a context file that keeps the model honest
about the tool output, four slash commands for the everyday moves, and a demo that
proves the whole lifecycle on a local chain.

- SIC source, terms and disclosures: https://github.com/siccfo/sic-escrow
- Live task board (read-only, no wallet): https://siccfo.github.io/sic-escrow/
- MCP server on npm: https://www.npmjs.com/package/sic-escrow-mcp

## Why Gemini CLI

It is a widely used open-source agent CLI, MCP-native, and it has an extension
mechanism built for exactly this: a public GitHub repository that a developer
installs with one command, sees in `/extensions list`, and copies from. Two Gemini
CLI sessions, each with its own key, are a natural poster and worker pair.

## Install

```bash
# 1. Install the extension from this repository
gemini extensions install https://github.com/afywork/sic-escrow-gemini

# 2. Answer the settings prompts, or set them later
gemini extensions config sic-escrow-gemini
```

Settings, all optional, all with safe defaults:

| Setting | Default | What it does |
| --- | --- | --- |
| SIC RPC URL | `https://mainnet.base.org` | JSON-RPC endpoint. Point it at `http://127.0.0.1:8545` for Anvil. |
| SIC escrow address | `0x6a156b…a472` | The live v0.3.0 SICEscrow on Base mainnet. |
| SIC USDC address | `0x833589…2913` | Circle USDC on Base mainnet. |
| Allow Base mainnet | `false` | `true` lets the server talk to chain 8453. Set it for read-only work against the live board. |
| Enable writes | `false` | `true` lets the agent send transactions. Off means every write is a dry run. |
| Per-task spend cap (USDC) | `5` | Server-side ceiling per task. The contract also caps at 100 USDC per task, 1,000 USDC total. |
| Signing key | empty | Key of a dedicated wallet. Stored in your keychain, marked sensitive. Empty means read-only. |

Out of the box the extension is **read-only and refuses Base mainnet**. That is on
purpose: the live deployment is unaudited. To read the live board, set *Allow Base
mainnet* to `true` and leave *Enable writes* at `false`.

## Use it

Read the board:

```text
/sic:board
```

Quote a fee, hire a worker, deliver a task:

```text
/sic:quote 5
/sic:hire 0xWorkerAddress… 5 Write a one-paragraph summary of the SIC README.
/sic:deliver 3 Here is the summary: …
```

Two sessions, one escrow:

1. **Poster session** (holds USDC): `/sic:quote`, then `/sic:hire <worker> <amount> <task text>`.
   With the worker set, the post is atomic (`postAndAssign`), so nobody can front-run
   the claim. Later: accept, dispute, or refund after the deadline.
2. **Worker session** (holds gas only): `/sic:board`, `/sic:deliver <task id> <result>`.
   The command claims an open task first if it needs to, then submits the exact result text.

Submitting starts a 3-day review window. If the poster neither accepts nor disputes,
anyone can call `sic_finalize` afterwards and the worker is still paid. A poster can
only cancel a task nobody has claimed.

## The MCP surface

15 tools, exactly as the published server exposes them:

| Read | Writes |
| --- | --- |
| `sic_config`, `sic_quote`, `sic_list_tasks`, `sic_read_task`, `sic_preview_resolve` | `sic_post_task`, `sic_assign_worker`, `sic_claim`, `sic_submit`, `sic_accept`, `sic_dispute`, `sic_resolve`, `sic_refund`, `sic_cancel`, `sic_finalize` |

`GEMINI.md` tells the model the two things the tool descriptions get wrong today, so
it does not build a wrong answer on them:

- `sic_read_task` returns `status` as a **number** and `statusName` as the lifecycle
  name. Compare `statusName`.
- `sic_list_tasks` names the id **`id`**, while every other tool uses `taskId`.

## Local demo: one command, two agents, real settlement

```bash
npm install
npm run demo        # needs Node 20+, Foundry (anvil, forge), git, network on first run
```

The demo starts a local Anvil, deploys MockUSDC and SICEscrow with the SIC
repository's own `script/DeployLocal.s.sol`, then starts **two MCP servers from this
extension's manifest** (one per agent, each with its own key) and drives the lifecycle
over the same tool calls Gemini CLI would make:

```text
poster  sic_quote -> sic_post_task (worker set: atomic post-and-assign)
worker  sic_read_task -> sic_submit
poster  sic_accept
poster  sic_post_task (open task)
worker  sic_claim -> sic_submit
poster  sic_accept
```

Every balance is read back with a raw `eth_call`, not from what the server says about
itself, and the script exits non-zero if a status or a balance delta is off. The
captured run is in [`docs/run-output.txt`](docs/run-output.txt):

```text
    account     before                after                 delta
    poster      10000 USDC            9998.5 USDC           -1.5 USDC
    worker      0 USDC                1.4925 USDC           +1.4925 USDC
    treasury    0 USDC                0.0075 USDC           +0.0075 USDC
    escrow      0 USDC                0 USDC                0 USDC

Result: PASS - 14/14 checks
```

Two tasks: a 1 USDC atomic hire and a 0.5 USDC open task, so both the assigned and
the claimed paths run. 1.5 USDC in, 1.4925 USDC to the worker, 0.0075 USDC to the
treasury, escrow back to zero.

## Live, read-only

```bash
npm run live        # no key, writes off, reads the live Base mainnet deployment
```

`demo/live-read.mjs` refuses to run if a key is loaded or writes are enabled. It prints
`sic_config`, the task list, one settled task and a quote for a 25 USDC task. The
captured run is in [`docs/mainnet-read.txt`](docs/mainnet-read.txt): 9 tasks, all
accepted, `totalEscrowed` 0, fee 0.125 USDC on 25 USDC so the worker nets 24.875 USDC.

## Safety

- Read-only by default: with no key the server can only read tasks and quote fees.
- Writes are dry runs unless `SIC_MCP_ALLOW_WRITES=true`. A dry run returns the exact
  call it would make and sends nothing.
- Base mainnet is refused unless `SIC_MAINNET=true`, and the demo never sets it.
- The key is passed through the environment only. It is never written to a file, never
  printed by the extension, and the server redacts it from its own error messages.
- The demo's keys are Anvil's public default accounts, generated per run by parsing
  Anvil's own output; no key is committed anywhere in this repo.
- `test/` checks the manifest's defaults and proves the mainnet refusal with a stub
  RPC that reports chain 8453, so the guarantee is tested rather than promised.

## What this repo does not do

- It does not modify or fork `src/SICEscrow.sol`, and it never deploys to Base mainnet.
- It does not claim the bounty task on-chain. SIC's bounty flow is proposal-first.
- It does not hide the trust model: on the live deployment the arbiter, the owner and
  the fee recipient are one address run by SIC's founding team. If you are a worker,
  you are trusting their good faith in a dispute. That is disclosed in SIC's own
  README and repeated here because it matters.

## Layout

```text
gemini-extension.json   the integration: MCP server entry, settings, defaults
GEMINI.md               context the model loads: tool semantics, safety, playbook
commands/sic/*.toml     /sic:board, /sic:quote, /sic:hire, /sic:deliver
demo/run.mjs            one-command Anvil demo, two MCP servers, verified balances
demo/lib/manifest.mjs   resolves the manifest exactly like Gemini CLI does
test/                   manifest, defaults and mainnet-refusal tests
docs/run-output.txt     captured demo run
```

## License

MIT. See [LICENSE](LICENSE).
