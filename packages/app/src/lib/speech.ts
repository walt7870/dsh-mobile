/**
 * Reading replies aloud: the Android shell's own speech engine (1.0.3+), else the browser's
 * speechSynthesis. Markdown is reduced to plain sentences; code is skipped.
 */
type Listener = (speaking: boolean) => void;
const listeners = new Set<Listener>();
let speaking = false;

function setSpeaking(value: boolean): void {
  speaking = value;
  for (const l of listeners) l(value);
}

if (typeof window !== 'undefined') {
  window.__dshmSpeech = event => setSpeaking(event === 'start');
}

export function canSpeak(): boolean {
  if (typeof window === 'undefined') return false;
  const app = window.DSHApp;
  if (app?.speak) {
    try {
      return app.canSpeak?.() !== false;
    } catch {
      return false;
    }
  }
  return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
}

export function isSpeaking(): boolean {
  return speaking;
}

export function onSpeaking(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function speak(markdown: string): void {
  const text = plain(markdown);
  if (!text) return;
  const app = window.DSHApp;
  if (app?.speak) {
    setSpeaking(true);
    app.speak(text);
    return;
  }
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.onstart = () => setSpeaking(true);
  u.onend = u.onerror = () => setSpeaking(false);
  setSpeaking(true);
  synth.speak(u);
}

export function stopSpeaking(): void {
  if (window.DSHApp?.stopSpeaking) window.DSHApp.stopSpeaking();
  else if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  setSpeaking(false);
}

const MAX_CHARS = 600;

export function plain(markdown: string): string {
  let t = markdown
    .replace(/```[\s\S]*?(```|$)/g, '（代码略）')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '链接')
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, '')
    .replace(/\|/g, '，')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_~#]+/g, '')
    .replace(/\n{2,}/g, '。\n')
    .replace(/\s+/g, ' ')
    .replace(/([。，！？；：])\s*[。，]+/g, '$1')
    .trim();
  if (t.length > MAX_CHARS) {
    const cut = t.slice(0, MAX_CHARS);
    const end = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
    t = `${end > MAX_CHARS / 2 ? cut.slice(0, end + 1) : cut}后面的内容请在屏幕上查看。`;
  }
  return t;
}
