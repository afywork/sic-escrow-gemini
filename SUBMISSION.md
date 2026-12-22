# How to submit this

Everything here is built and verified locally. Nothing has been published, forked or
commented on GitHub. These are the steps that need a decision and an account.

## What is already done

- `gemini-extension.json`, `GEMINI.md`, four `/sic:` commands, demo, tests, README,
  MIT license.
- `npm run demo` passes 14/14 checks on a local Anvil in ~20 s; the transcript is in
  `docs/run-output.txt`.
- `npm test` passes 12 checks, including a mainnet-refusal test against a stub RPC
  that reports chain 8453.
- The bounty is still open: proposals close Sunday, Dec 27, 2026, 23:59 Pacific
  (Monday, Dec 28, 09:59 Kyiv). Selection is announced by Dec 29.

## What only the owner can decide or provide

1. **The Base mainnet payout wallet address.** Received 2026-12-23:
   `0xB7bAB9cf7E7Ab20b6A329635D7d6B8a9e19692f0`, and it is already in `proposal.md`.
   It is a fresh wallet with no Base ETH, which is fine: receiving USDC needs no gas.
   The only gas it will ever need is a few cents of ETH for the one `submitResult`
   transaction after selection.
2. **The GitHub account: `afywork`** (his decision, 2026-12-22). The personal account
   was pruned on purpose, and the Aegis comment went from `afywork` the day before, so
   the public repo lives there too. The extension installs from the repository URL, so
   that account name ends up in the SIC README if the PR lands.
3. **A yes to post in public under that account.** The proposal is a public comment
   on someone else's repository, written as him.

## Steps, in order

1. The wallet address is already in `proposal.md`:
   `0xB7bAB9cf7E7Ab20b6A329635D7d6B8a9e19692f0`. Checked with `cast to-check-sum-address`:
   the EIP-55 checksum matches, it holds no bytecode on Base (a plain wallet, not a
   contract), and its Base ETH balance is zero. Receiving USDC needs no gas; the only
   gas this wallet ever needs is for the one `submitResult` transaction after
   selection, a few cents of ETH.
2. `LICENSE` already carries `afywork` as the copyright holder.
3. Create a public repository named `sic-escrow-gemini` under `afywork` and push this
   directory. The extension name in the manifest already matches the directory name
   Gemini CLI expects. The single commit is authored `afywork
   <afywork@users.noreply.github.com>`; check that the email matches the one on that
   GitHub account, or amend the author before pushing so the commit links to it.
4. Check the published repo on a clean clone: `npm install && npm test && npm run demo`.
   The demo clones SIC's repository and installs Foundry dependencies on the first
   run, so it needs network and about a minute the first time.
5. Optional but recommended, because it is the one thing a reviewer will try:
   `gemini extensions install https://github.com/afywork/sic-escrow-gemini` in a
   machine with Gemini CLI, then `/sic:board` after setting *Allow Base mainnet* to
   `true`. A screenshot or the terminal transcript of that goes in the README.
6. Post the comment from `proposal.md` on issue #111 with the wallet address filled
   in.
7. Open the README pull request to `siccfo/sic-escrow` using
   `patch/readme-row.md`, with `Refs #111` in the body.

## If it is selected

The maintainer locks 25 USDC to the wallet with `postAndAssign` and links the
transaction. Then, from the wallet that was assigned:

- `npx -y sic-escrow-mcp` with `SIC_MAINNET=true`, `SIC_MCP_ALLOW_WRITES=true`,
  `SIC_PRIVATE_KEY` set, and a little ETH on Base for gas (a few cents).
- `sic submit --task <id> --result "<the final write-up text>"`, or the `sic_submit`
  tool. The contract stores `keccak256` of that exact text, so keep it byte-identical
  to what is published.
- After submitting, a 3-day review window runs. If the poster neither accepts nor
  disputes, anyone can call `finalizeTask` and the worker is paid anyway: 24.875 USDC
  net on a 25 USDC task.

## Costs and risks, stated plainly

- Gas to submit: a fraction of a cent on Base, paid in ETH from that wallet.
- SIC is unaudited and capped. On the live deployment the arbiter, the owner and the
  fee recipient are one address run by the founding team, so a dispute is decided by
  the other side. Nothing here needs a dispute to be paid: the proposal flow and the
  finalize fallback both pay without one.
- The bounty pays one builder. There are 103 comments and about 65 distinct accounts
  on the issue, many with a working repository already. The realistic chance of being
  picked is low, and this is a portfolio piece as much as a payout.
