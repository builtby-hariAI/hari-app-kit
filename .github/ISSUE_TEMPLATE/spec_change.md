---
name: Spec change
about: Propose a change to a format, protocol, schema or fixture in spec/
title: "spec: "
labels: spec
---

<!-- Rules: spec/README.md and CONTRIBUTING.md "Changing the spec". -->

**Spec file and section**
<!-- e.g. spec/sync-protocol.md section 6 -->

**Change**

**Why**

**Compatibility**
- [ ] Old code can ignore it (stays spec 1)
- [ ] Old code cannot handle it (raises the spec number and the protocol string, e.g. `hariai-sync/2`)

**Files that must change in the same commit**
- [ ] Spec text (`spec/*.md`)
- [ ] `spec/messages.schema.json` and/or `spec/tools.json`
- [ ] Fixtures in `spec/fixtures/`
- [ ] `spec/test/ref.js` / `spec/test/spec.test.js`

**Implementations affected**
- [ ] Node packages in this repo
- [ ] Windows apps (Electron + Node)
- [ ] Apple apps (Swift test suite must pass the same fixtures)
