// Built by Hari - MIT License
'use strict';
// Push-to-talk voice interface: a PLUG-IN POINT only. No speech models are bundled.
// Plug in engines that follow these small interfaces (check each engine's licence first, see docs/BUILD-YOUR-OWN.md):
//   stt:  { start(): Promise<void>, stop(): Promise<string> }   // record while held, return the text on release
//   tts:  { speak(text): Promise<void>, stop(): void }
//   wake: { start(onWake), stop() }                              // optional hands-free engine, OFF by default
// press() starts listening, release() stops it and sends the text to onText.
function createVoice({ stt, tts, wake, onText, onState = () => {} } = {}) {
  let listening = false;
  const self = {
    available: () => ({ stt: !!stt, tts: !!tts, wake: !!wake }),
    isListening: () => listening,
    async press() {
      if (!stt) { onState('unavailable'); return false; }
      if (listening) return true;
      listening = true; onState('listening');
      try { await stt.start(); return true; } catch (e) { listening = false; onState('idle'); throw e; }
    },
    async release() {
      if (!listening) return '';
      listening = false; onState('thinking');
      try {
        const text = String((await stt.stop()) || '').trim();
        if (text && onText) await onText(text);
        return text;
      } finally { onState('idle'); }
    },
    async speak(text) {
      if (!tts) return;
      onState('speaking');
      try { await tts.speak(String(text)); } finally { onState('idle'); }
    },
    stopSpeaking() { if (tts) tts.stop(); },
    enableWake(on) {
      if (!wake) return false;
      if (on) wake.start(() => self.press()); else wake.stop();
      return true;
    },
  };
  return self;
}
module.exports = { createVoice };
