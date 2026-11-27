/**
 * dsh-mobile-bridge — lets the DSH 随行 phone app read and drive this desktop DSH.
 *
 * `/mobile pair <配对码>` links this computer to the account that showed the code on the phone.
 * From then on the plugin keeps one outbound WebSocket to the relay whenever DSH runs
 * (`/mobile off` pauses it, `/mobile forget` unlinks). Nothing listens on this computer.
 */
import {hostname, platform} from 'node:os';
import type {CommandRuntime, DshContext} from './dsh.js';
import {DEFAULT_RELAY_URL, clearStore, loadStore, saveStore, type BridgeStore} from './store.js';
import {BRIDGE_VERSION, Tunnel, type TunnelState} from './tunnel.js';

export const name = 'dsh-mobile-bridge';
export const inject = ['commands'];

const COMMAND = 'mobile';

export function apply(ctx: DshContext): void {
  const run = () => {
    const bridge = new Bridge(ctx);
    bridge.autoStart();
    const commands = ctx.get('commands') as CommandRuntime;
    const unregister = commands.register({
      name: COMMAND,
      description: 'DSH 随行：让手机查看和操作这台电脑上的 DSH（pair <配对码> | status | on | off | forget）',
      input: {hint: 'pair <配对码> | status | on | off | forget'},
      handler: async invocation => {
        try {
          return {kind: 'success', text: await bridge.command(invocation.rawInput.trim())};
        } catch (error) {
          return {kind: 'error', text: error instanceof Error ? error.message : String(error)};
        }
      },
    });
    return async () => {
      unregister();
      await bridge.stop();
    };
  };
  if (ctx.effect) ctx.effect(run);
  else run();
}

class Bridge {
  private tunnel: Tunnel | undefined;

  constructor(private readonly ctx: DshContext) {}

  autoStart(): void {
    const store = loadStore();
    if (store?.enabled) this.startTunnel(store);
  }

  async stop(): Promise<void> {
    await this.tunnel?.stop();
    this.tunnel = undefined;
  }

  async command(input: string): Promise<string> {
    const [action = 'status', ...rest] = input.split(/\s+/).filter(Boolean);
    switch (action.toLowerCase()) {
      case 'pair':
        return this.pair(rest[0], rest[1]);
      case 'on': {
        const store = loadStore();
        if (!store) return '还没有配对。先在手机上「添加电脑」拿到配对码，再运行 /mobile pair <配对码>。';
        saveStore({...store, enabled: true});
        this.startTunnel({...store, enabled: true});
        return `正在连接 ${store.relayUrl} …`;
      }
      case 'off': {
        const store = loadStore();
        if (store) saveStore({...store, enabled: false});
        await this.stop();
        return '已断开。手机暂时看不到这台电脑；/mobile on 可重新连接。';
      }
      case 'forget': {
        const store = loadStore();
        await this.stop();
        if (store) await revoke(store).catch(() => undefined);
        clearStore();
        return '已解除配对，并删除本机保存的凭据。';
      }
      case 'status':
        return this.status();
      default:
        return '用法：/mobile pair <配对码> | status | on | off | forget';
    }
  }

  private status(): string {
    const store = loadStore();
    if (!store) return '未配对。在手机上打开 DSH 随行 →「添加电脑」，拿到配对码后运行 /mobile pair <配对码>。';
    const state = this.tunnel?.current ?? ({kind: 'stopped'} as TunnelState);
    const voice = this.tunnel?.asr.modelReady() ? '语音识别模型已就绪' : '语音识别模型将在手机首次使用语音时下载（约 26 MB）';
    const head = `设备「${store.deviceName}」· ${store.relayUrl}\n${voice}`;
    switch (state.kind) {
      case 'online':
        return `${head}\n在线，${state.clients} 个手机连接中。`;
      case 'connecting':
        return `${head}\n正在连接（第 ${state.attempt} 次）。`;
      case 'offline':
        return `${head}\n离线：${state.reason}，${Math.round((state.retryInMs ?? 0) / 1000)} 秒后重试。`;
      case 'revoked':
        return `${head}\n凭据已失效（可能在手机上移除了这台电脑）。请重新配对。`;
      case 'stopped':
        return `${head}\n已暂停（/mobile on 重新连接）。`;
    }
  }

  private async pair(code: string | undefined, relay: string | undefined): Promise<string> {
    if (!code) return '用法：/mobile pair <配对码>（在手机上「添加电脑」获取）';
    const relayUrl = normalizeRelay(relay ?? loadStore()?.relayUrl ?? process.env.DSH_MOBILE_RELAY ?? DEFAULT_RELAY_URL);
    const response = await fetch(new URL('api/devices/claim', relayUrl), {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        code: code.replace(/[\s-]/g, '').toUpperCase(),
        host: {hostname: hostname(), platform: platform(), bridgeVersion: BRIDGE_VERSION},
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {error?: string; deviceId?: string; deviceName?: string; token?: string};
    if (!response.ok || !body.token || !body.deviceId) throw new Error(`配对失败：${body.error ?? `HTTP ${response.status}`}`);
    await this.stop();
    const store: BridgeStore = {relayUrl, deviceId: body.deviceId, deviceName: body.deviceName ?? hostname(), token: body.token, enabled: true};
    saveStore(store);
    this.startTunnel(store);
    return `已配对为「${store.deviceName}」。手机上刷新即可看到这台电脑的会话。`;
  }

  private startTunnel(store: BridgeStore): void {
    void this.tunnel?.stop();
    this.tunnel = new Tunnel(this.ctx, {
      relayUrl: store.relayUrl,
      token: store.token,
      allowNamespaces: store.allowNamespaces,
      log: message => console.info(message),
      onState: state => {
        if (state.kind === 'online' || state.kind === 'revoked') console.info(`[dsh-mobile] ${state.kind}`);
      },
    });
    this.tunnel.start();
  }
}

function normalizeRelay(url: string): string {
  const parsed = new URL(url);
  if (!parsed.pathname.endsWith('/')) parsed.pathname += '/';
  return parsed.toString();
}

async function revoke(store: BridgeStore): Promise<void> {
  await fetch(new URL('api/device/revoke', store.relayUrl), {
    method: 'POST',
    headers: {authorization: `Bearer ${store.token}`},
  });
}
