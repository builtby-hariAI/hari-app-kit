# Privacy and licences: the two gates

Anything you build on this kit may end up in a public repo. Two small checks keep it safe. Both are plain Node
scripts, they work on Windows, Mac and Linux, and neither needs the internet.

## 1. The personal-data gate

`npm run gate:privacy` (or `node scripts/privacy-gate.js`) reads every file git knows about and stops if it finds:

- an email address
- an API key or token (`sk-ant-`, `sk-`, `ghp_`, `AKIA...`, or a private key block)
- a home-folder path such as `C:\Users\<someone>` or `/Users/<someone>/`
- a Tailscale address (the 100.64 to 100.127 range, any ending) or a `*.ts.net` name
- any name or phrase from your own private list (see below)

When it finds something it prints the file, the line number and the rule. It never prints the thing it found,
so the output is safe to paste into a chat or a bug report. Exit code 0 means clean, 1 means a finding.

Check only what you are about to commit: `npm run gate:privacy:staged`. The shipped pre-push hook and
`scripts/scan.ps1` / `scripts/scan.sh` run it for you.

### Your private names list

Put the names you never want published (your own, family, your machine, your tailnet) in a plain text file,
one per line. The kit does not ship any names, and the file must never be committed. Point the gate at it with
either:

- the environment variable `HARI_PRIVATE_NAMES_FILE=/path/to/names.txt`, or
- the file `scripts/private-names.txt`, which is already in `.gitignore`.

Matching ignores upper and lower case. File names and folder names are checked too; if one contains a private
name, the output shows `<path hidden #n>` instead of the path. With no list, the name check is simply off and the
gate says so.

### Allowing deliberate fake values

Tests need fake emails and fake Tailscale addresses. List them in `scripts/privacy-allow.txt`, one per line:

- a piece of the fake value, for example `@example.com` or `100.64.0.`
- or a file pattern to skip a whole file, for example `docs/**`

You can also add `privacy:allow` to the end of a single line. Keep the list short; every entry is a hole in the net.

## 2. The licence gate

`npm run gate:licence` (or `node scripts/licence-check.js . --npm-ls`) asks npm for everything that would be
installed in production (`npm ls --omit=dev --all --json`) and fails on any package whose licence is GPL, AGPL,
LGPL, non-commercial (NC), UNLICENSED, or missing or unknown. Run `npm ci` first. MIT, ISC, BSD, Apache-2.0 and
similar pass. "A OR B" passes if either side is fine.

If you have reviewed one package and decided it is fine, add it to `scripts/licence-allow.json` with the reason:

```json
{ "some-package@1.2.3": "LGPL, optional, user installs it separately, reviewed 2026-01-01" }
```

This reads package labels only. It is a safety net, not legal advice.

## Running both

- `npm run gate` runs both gates.
- `scripts/scan.ps1` (Windows) and `scripts/scan.sh` (Mac/Linux) run the older secret scan, then both gates.
- `npm test` includes tests that plant a fake leak and a fake GPL package and check that the gates catch them.
