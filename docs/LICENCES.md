<!-- Built by Hari - MIT License -->
# Licences: what you may bundle

Built by Hari. The app is MIT. Everything inside it must be compatible with MIT, and must not trap you or the people who use it. This page says what is allowed, what is not, how models are handled, and how the gate checks it. It is a checklist, not legal advice.

## Allowed to bundle

These licences are on the gate's allow list in `scripts/licence-check.js`:

- MIT, MIT-0, ISC
- BSD-2-Clause, BSD-3-Clause, BSD
- 0BSD, Apache-2.0, BlueOak-1.0.0, Python-2.0
- Unlicense, CC0-1.0, WTFPL, Zlib
- CC-BY-4.0, CC-BY-3.0
- OFL-1.1 (fonts)
- MPL-2.0, as long as you do not change the MPL files

Anything else is "unknown" and fails the gate until someone reviews it.

## Not allowed to bundle

The gate fails these outright:

- GPL, AGPL and LGPL of any version.
- Anything "non-commercial", marked `NC`.
- "Source available" licences, such as SSPL and BUSL.
- Licences with a Commons Clause.
- Proprietary or "see licence" terms.
- No licence at all. No licence means all rights reserved.

## Exceptions

`scripts/licence-allow.json` lists reviewed exceptions, by package name or by `name@version`, each with a reason. It is empty today. Add an entry only after you read the licence and decide. Write the reason and the date in it.

Do not link copyleft code into your app to get around the gate. Calling a separate program that the user installs, such as `claude`, is different from shipping its code.

## Models

A model is not code. Its weights, its training data, and its licence can each limit use. Speech models and language models often carry licences that are not MIT, such as non-commercial weights or use limits. The gate does not read them. It reads package metadata only.

The rules for models:

1. **Bundle none by default.** The template ships with no speech or language model.
2. **Download on request.** Fetch a model when the user asks for it, not inside your installer.
3. **Show the licence first.** Before the download starts, show the model's name, its licence and any use limits. The user must say yes. The kit has no such screen and no model downloader (the template ships no models). If you add a model download, build this screen first.
4. **Say so in About.** Name each downloaded model and its licence.
5. **Keep a notice file.** List every model and asset you ship or download in `THIRD-PARTY-NOTICES.txt` in your app. The kit does not generate this file and the template ships no such file. Write it by hand when you add the first asset.

Voices and faces count too. A voice cloned from a real person, or artwork you do not own, is not yours to ship.

## The gate

Run it before every release. It walks the production dependencies and fails on any bad licence.

```powershell
cd template-assistant
npm install --omit=dev
node ../scripts/licence-check.js .
npm install
```

It reads `package.json` metadata only. It does not see models or assets you put in by hand. You must list those yourself, in your notice file.

`OR` expressions pass if one choice is allowed. `AND` expressions need every part to pass.

## Checklist

- [ ] Every new dependency is on the allowed list, or you have reviewed it and written a reason.
- [ ] No GPL, AGPL, LGPL or NC code or model is in the build.
- [ ] Each model is downloaded on request, with its licence shown first.
- [ ] `THIRD-PARTY-NOTICES.txt` lists every model and asset.
- [ ] The gate passes on the release build.
