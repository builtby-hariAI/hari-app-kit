<!-- Built by Hari - MIT License -->
# Make a persona

Built by Hari. A persona is how your assistant talks: its name, tone, length, rules and look. It is plain text you write. This page says what goes in it, what stays out, and how to share one without sharing yourself.

## Where the persona lives

The app reads one file: `personality.md`, in your data folder. Settings opens it for you with **Edit my personality file**. The first time, the app copies `template-assistant/personality.example.md` into place.

The app reads the file before every answer. It caps the text at 8,000 characters and cuts the rest. It never writes to the file. If the file is missing or empty, the app uses a short built-in default.

## What goes in a persona

Style only:

- The assistant's name, if you want one. The template uses "Sparky" as a placeholder. Change it.
- Tone and length: "Keep answers short and friendly."
- Language and register.
- How it handles not knowing: "Say so instead of guessing."
- Rules about behaviour: "Ask before doing anything that changes something."
- The face style, if you want to note it. The face is set in `src/index.html` (`face-style`: `minimal`, `metallic`, `pixel` or `hologram`).

## What never goes in a persona

Your private facts. Examples:

- Your name, address, employer, family, health, money, passwords, or account numbers.
- Real contacts, real places you go, or who you talk to.
- Anything you would not want a stranger to read.

These belong in your own data, and only if you say yes. The assistant's memory asks before it saves anything. See [PRIVACY-LINE.md](PRIVACY-LINE.md).

## Packs: share style, not you

A **pack** is a persona you can share with someone else. A pack is a folder with one file, `personality.md`, and nothing else. A pack holds style only.

Before you share a pack, check it line by line:

- [ ] Every line describes how the assistant behaves, not who you are.
- [ ] No names of people, places, employers or accounts.
- [ ] No email addresses, phone numbers, or links to private pages.
- [ ] No memories copied from `memory.json`.
- [ ] No text from your `notes.json`.
- [ ] It is under 8,000 characters.

The kit does not load packs yet. Nothing reads a pack folder. A user installs a pack by copying its `personality.md` into their own data folder. A future loader must keep the same rule: style in, facts out.

## Write one

1. Start from `personality.example.md`.
2. Replace the placeholder name.
3. Write three to six short lines about tone, length and rules.
4. Save. Ask the assistant something simple, and check the reply sounds right.
5. Change one line at a time. Keep the rest.

Keep it plain Markdown. Headings and short bullets work well. The assistant reads the text as instructions, so write rules as rules.

## Limits to know

- A persona shapes tone, not truth. The brain can still be wrong. Say so in the rules if that matters.
- A persona cannot turn off the app's safety rules. Confirm and undo still apply, however the persona reads.
- The 8,000-character cap is in `src/core/personality.js`. Change it there if you have a reason.

## Checklist

- [ ] Style only, no private facts.
- [ ] Placeholder name changed.
- [ ] Under the cap.
- [ ] Checked line by line before any share.
