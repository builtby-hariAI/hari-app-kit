// Built by Hari - MIT License
// Example AI plugin (HariAI ships the real one with its model wizard). Pass it as configure({ai: createExampleAi(t)}).
// Text lives in examples/en.ai.json; load it with addStrings() BEFORE calling createExampleAi.
export function createExampleAi(t) {
  return {
    // Shown as the last first-run card (strings already translated).
    firstRun: {
      title: t('ai.setup'), body: t('ai.setup.body'),
      points: [t('ai.setup.point1'), t('ai.setup.point2'), t('ai.setup.point3')],
      yes: t('ai.setup.yes'), no: t('ai.setup.no')
    },
    // Draws the Settings > AI tab. ctx = {api, settings, save, t, h, toggle, ...core helpers}. May return a cleanup function.
    mountSection(pane, { settings, save, t, h, toggle }) {
      pane.append(h('p', { class: 'hu-hint' }, t('ai.neverAuto')), h('p', { class: 'hu-label' }, t('ai.model.none')),
        toggle(t('ai.voice'), !!settings.voice, (v) => save({ voice: v }), t('ai.voice.hint')));
    }
  };
}
