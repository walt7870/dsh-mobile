#!/usr/bin/env node
/**
 * Draws the README architecture diagram: docs/images/architecture-{zh,en}-{light,dark}.svg.
 * One layout, two languages, two themes (README picks the theme with <picture>).
 *   node scripts/draw-architecture.mjs
 */
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'images');

const THEMES = {
  light: {
    card: '#f6f8fa',
    cardLine: '#d0d7de',
    row: '#ffffff',
    rowLine: '#d8dee4',
    text: '#1f2328',
    muted: '#59636e',
    wire: '#6e7781',
    accent: '#0e6b5c',
    accentSoft: '#e5f1ee',
    accentLine: '#9fd0c5',
  },
  dark: {
    card: '#161b22',
    cardLine: '#30363d',
    row: '#0d1117',
    rowLine: '#30363d',
    text: '#e6edf3',
    muted: '#9198a1',
    wire: '#8b949e',
    accent: '#5cc3ad',
    accentSoft: '#12302a',
    accentLine: '#2c6b5e',
  },
};

const TEXT = {
  zh: {
    title: 'DSH 随行 架构',
    phone: ['手机', 'packages/app · android/'],
    phoneRows: [
      ['网页应用（PWA）', 'Vite + Preact · 首页预渲染'],
      ['Android 外壳', 'WebView · 麦克风 · 朗读 · 应用内更新'],
      ['语音采集', '16 kHz 单声道 · 每 200 ms 一帧'],
    ],
    relay: ['中转服务', 'packages/relay · Node 24 · 单文件'],
    relayRows: [
      ['账号', '密码 + 邮箱验证码 · 飞书登录'],
      ['配对 · 转发 · 信令', '按账号转发 · 交换直连信息'],
      ['网站 · 下载 · 模型镜像', '官网、APK、插件包、语音模型'],
    ],
    relayNote: 'SQLite 只存账号与设备，不存会话内容',
    desk: ['电脑', 'DSH 桌面版 + dsh-mobile-bridge'],
    deskRows: [
      ['连接', '主动连出中转 · WebRTC（werift）'],
      ['接口白名单', '会话 · 工作区 · 技能 · 审批 · 提问'],
      ['语音识别', 'sherpa-onnx · 26 MB 中文流式模型'],
    ],
    gateway: ['DSH API Gateway', '读写同一份会话，不是副本'],
    l1: ['① HTTPS', '登录 · 注册 · 配对'],
    l2: ['② WSS', '信令', '兜底中转'],
    l2r: ['② WSS', '电脑主动连出', '不开放端口'],
    l3: '③ WebRTC 数据通道 · STUN 打洞 · DTLS 加密',
    l3b: '能直连时会话与语音不经过服务器，打不通自动回退到 ②',
    legend: [['经服务器（TLS）', 'wire'], ['点对点直连', 'accent']],
  },
  en: {
    title: 'DSH Mobile architecture',
    phone: ['Phone', 'packages/app · android/'],
    phoneRows: [
      ['Web app (PWA)', 'Vite + Preact · prerendered home'],
      ['Android shell', 'WebView · mic · read-aloud · updates'],
      ['Voice capture', '16 kHz mono · one frame per 200 ms'],
    ],
    relay: ['Relay server', 'packages/relay · Node 24'],
    relayRows: [
      ['Accounts', 'Password + email code · Feishu'],
      ['Pairing · forwarding · signaling', 'Per-account routing · WebRTC offers'],
      ['Site · downloads · model mirror', 'Website, APK, plugin, speech model'],
    ],
    relayNote: 'SQLite: accounts and devices, no sessions',
    desk: ['Computer', 'DSH desktop + dsh-mobile-bridge'],
    deskRows: [
      ['Connection', 'Dials out to relay · WebRTC (werift)'],
      ['Endpoint allowlist', 'Sessions · workspaces · approvals'],
      ['Speech recognition', 'sherpa-onnx · 26 MB Chinese model'],
    ],
    gateway: ['DSH API Gateway', 'The same sessions, not a copy'],
    l1: ['① HTTPS', 'sign-in · pairing'],
    l2: ['② WSS', 'signaling', '+ fallback relay'],
    l2r: ['② WSS', 'dials out,', 'no open ports'],
    l3: '③ WebRTC data channel · STUN hole punching · DTLS',
    l3b: 'When direct works, sessions and audio skip the server; otherwise it falls back to ②',
    legend: [['Through the server (TLS)', 'wire'], ['Direct peer-to-peer', 'accent']],
  },
};

const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace`;

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function draw(lang, themeName) {
  const t = TEXT[lang];
  const c = THEMES[themeName];
  const W = 1000;
  const H = 580;
  const parts = [];
  const add = s => parts.push(s);

  const text = (x, y, s, {size = 13, weight = 400, fill = c.text, anchor = 'start', mono = false} = {}) =>
    add(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${mono ? ` font-family="${MONO}"` : ''}>${esc(s)}</text>`);

  const card = (x, y, w, h, [title, sub]) => {
    add(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${c.card}" stroke="${c.cardLine}"/>`);
    text(x + 18, y + 30, title, {size: 16, weight: 600});
    text(x + 18, y + 50, sub, {size: 11, fill: c.muted, mono: true});
  };

  const row = (x, y, w, [title, sub], accent = false) => {
    add(`<rect x="${x}" y="${y}" width="${w}" height="50" rx="9" fill="${accent ? c.accentSoft : c.row}" stroke="${accent ? c.accentLine : c.rowLine}"/>`);
    text(x + 12, y + 21, title, {size: 13, weight: 600, fill: accent ? c.accent : c.text});
    text(x + 12, y + 39, sub, {size: 11.5, fill: c.muted});
  };

  const label = (x, y, [head, ...subs], color, anchor = 'middle') => {
    text(x, y, head, {size: 11.5, weight: 600, fill: color, anchor});
    subs.forEach((sub, i) => text(x, y + 15 * (i + 1), sub, {size: 11, fill: c.muted, anchor}));
  };

  // geometry
  const cw = 250;
  const phone = {x: 20, y: 140, w: cw, h: 268};
  const relay = {x: 375, y: 20, w: cw, h: 300};
  const desk = {x: 730, y: 140, w: cw, h: 340};

  add(`<defs>
    <marker id="aw" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1 L9,5 L1,9 z" fill="${c.wire}"/></marker>
    <marker id="aa" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1 L9,5 L1,9 z" fill="${c.accent}"/></marker>
  </defs>`);

  // ③ direct channel (drawn first so cards sit on top of its ends)
  const yDirect = 525;
  add(`<path d="M${phone.x + phone.w / 2},${phone.y + phone.h + 4} V${yDirect - 14} Q${phone.x + phone.w / 2},${yDirect} ${phone.x + phone.w / 2 + 14},${yDirect} H${desk.x + desk.w / 2 - 14} Q${desk.x + desk.w / 2},${yDirect} ${desk.x + desk.w / 2},${yDirect - 14} V${desk.y + desk.h + 4}" fill="none" stroke="${c.accent}" stroke-width="2.25" stroke-dasharray="7 5" stroke-linecap="round" marker-start="url(#aa)" marker-end="url(#aa)"/>`);
  add(`<rect x="${W / 2 - 250}" y="${yDirect - 13}" width="500" height="26" rx="13" fill="${c.accentSoft}" stroke="${c.accentLine}"/>`);
  text(W / 2, yDirect + 4.5, t.l3, {size: 12, weight: 600, fill: c.accent, anchor: 'middle'});
  text(W / 2, yDirect + 34, t.l3b, {size: 11.5, fill: c.muted, anchor: 'middle'});

  // cards
  card(phone.x, phone.y, phone.w, phone.h, t.phone);
  t.phoneRows.forEach((r, i) => row(phone.x + 14, phone.y + 70 + i * 62, phone.w - 28, r));

  card(relay.x, relay.y, relay.w, relay.h, t.relay);
  t.relayRows.forEach((r, i) => row(relay.x + 14, relay.y + 70 + i * 62, relay.w - 28, r));
  text(relay.x + relay.w / 2, relay.y + relay.h - 18, t.relayNote, {size: 11, fill: c.muted, anchor: 'middle'});

  card(desk.x, desk.y, desk.w, desk.h, t.desk);
  t.deskRows.forEach((r, i) => row(desk.x + 14, desk.y + 70 + i * 62, desk.w - 28, r));
  // gateway sits below the plugin rows, joined by a short connector
  const gy = desk.y + 70 + 3 * 62 + 18;
  add(`<line x1="${desk.x + desk.w / 2}" y1="${gy - 18}" x2="${desk.x + desk.w / 2}" y2="${gy}" stroke="${c.accentLine}" stroke-width="2"/>`);
  row(desk.x + 14, gy, desk.w - 28, t.gateway, true);

  // ① and ② between phone and relay
  const gapL = [phone.x + phone.w, relay.x];
  const y1 = 190;
  const y2 = 270;
  add(`<line x1="${gapL[0] + 4}" y1="${y1}" x2="${gapL[1] - 4}" y2="${y1}" stroke="${c.wire}" stroke-width="1.75" marker-end="url(#aw)"/>`);
  label((gapL[0] + gapL[1]) / 2, y1 - 26, t.l1, c.text);
  add(`<line x1="${gapL[0] + 4}" y1="${y2}" x2="${gapL[1] - 4}" y2="${y2}" stroke="${c.wire}" stroke-width="1.75" marker-start="url(#aw)" marker-end="url(#aw)"/>`);
  label((gapL[0] + gapL[1]) / 2, y2 + 20, t.l2, c.text);

  // ② between relay and desktop (the computer dials out)
  const gapR = [relay.x + relay.w, desk.x];
  add(`<line x1="${gapR[0] + 4}" y1="${y2}" x2="${gapR[1] - 4}" y2="${y2}" stroke="${c.wire}" stroke-width="1.75" marker-start="url(#aw)" marker-end="url(#aw)"/>`);
  label((gapR[0] + gapR[1]) / 2, y2 + 20, t.l2r, c.text);

  // legend (top-left)
  const lx = 20;
  let ly = 30;
  for (const [name, kind] of t.legend) {
    const color = kind === 'accent' ? c.accent : c.wire;
    add(`<line x1="${lx}" y1="${ly}" x2="${lx + 26}" y2="${ly}" stroke="${color}" stroke-width="2.25"${kind === 'accent' ? ' stroke-dasharray="7 5"' : ''}/>`);
    text(lx + 34, ly + 4, name, {size: 11.5, fill: c.muted});
    ly += 22;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(t.title)}" font-family="${FONT}">
<title>${esc(t.title)}</title>
${parts.join('\n')}
</svg>
`;
}

mkdirSync(out, {recursive: true});
for (const lang of Object.keys(TEXT)) {
  for (const theme of Object.keys(THEMES)) {
    const file = join(out, `architecture-${lang}-${theme}.svg`);
    writeFileSync(file, draw(lang, theme));
    console.log(file);
  }
}
