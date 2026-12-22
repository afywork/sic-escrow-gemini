# Proposal: Gemini CLI extension for SIC (Bounty P1, 25 USDC)

**Target framework:** Gemini CLI (Google's open-source agent CLI). It is not covered
by any proposal on this issue, it is MCP-native, and it has a first-class extension
mechanism: a public GitHub repo that installs with `gemini extensions install
https://github.com/afywork/sic-escrow-gemini` and shows up in `/extensions list`.
npm reports roughly 620k downloads a week for `@google/gemini-cli`.

**What I will ship** (public, MIT, in my own repository):

- `gemini-extension.json` that runs the published `npx -y sic-escrow-mcp` and nothing
  else, with seven settings, all defaulted safe: no key, writes off, Base mainnet
  refused, 5 USDC per-task cap, mainnet addresses pre-filled.
- `GEMINI.md`, the context file the model actually reads, covering the two places
  where the MCP tool surface misleads a caller today: `sic_read_task` returns
  `status` as a number and the name in `statusName`, and `sic_list_tasks` names the id
  `id` while every other tool uses `taskId`. Both are reported in #128 and fixed in
  #129; the context file makes an agent correct whether or not those land.
- Four slash commands for the everyday moves: `/sic:board`, `/sic:quote`,
  `/sic:hire` (atomic post-and-assign), `/sic:deliver` (claim if needed, then submit).
- A one-command demo and a test suite (details below).

**How it is tested**

- `npm run demo` starts a local Anvil, deploys MockUSDC and SICEscrow with SIC's own
  `script/DeployLocal.s.sol`, then starts **two MCP servers from the extension's own
  manifest**, one per agent with its own key, and drives the whole lifecycle through
  the tool calls Gemini CLI would make: `sic_quote` → `sic_post_task` (worker set) →
  `sic_submit` → `sic_accept`, then a second, open task through `sic_claim` →
  `sic_submit` → `sic_accept`. Every balance is read back with a raw `eth_call`
  rather than trusted from the server, and the script exits non-zero if a status or a
  balance delta is wrong. It runs in about 20 seconds and prints a step-by-step
  transcript.
- `npm test` covers the manifest's safe defaults, the setting/env allowlist, the
  `${VAR:-default}` resolution Gemini CLI performs, the four commands, and a
  mainnet-refusal test against a stub RPC that reports chain 8453, so "refuses Base
  mainnet unless SIC_MAINNET=true" is proven rather than claimed.
- A read-only check against the live Base deployment (config, task list, quote) with
  no key loaded and writes disabled, transcript committed to the repo.

**Deliverables in the repo:** integration, `GEMINI.md`, four commands, demo with a
captured transcript, tests, README that links SIC, the live task board and
`npx -y sic-escrow-mcp`, plus a short PR to this repository adding the integration to
the README's list and referencing this issue.

**Timeline:** the early work above is already built and running locally. Give me
three days from assignment for the public repo, the captured mainnet read-only
transcript and the README PR; a fourth day if you want the recorded two-session
Gemini CLI walkthrough with a real model in the loop.

**Base mainnet payout wallet:** `0xB7bAB9cf7E7Ab20b6A329635D7d6B8a9e19692f0`

**Disclosure:** written and built with AI assistance, which is the same way SIC runs
its own promotion. Every number in the demo comes from a chain read, and the
transcript is committed so it can be checked without trusting the write-up.

**What is already in the repository, not just promised:** the extension manifest and
context file, the four commands, the Anvil demo with its captured 14/14 transcript,
the read-only mainnet transcript, and the test suite. If you want to check the claim
before deciding, `npm install && npm test && npm run demo` is the whole verification.
