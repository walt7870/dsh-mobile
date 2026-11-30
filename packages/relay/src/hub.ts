/**
 * Routing between devices (desktop bridges) and app connections (phones).
 *
 * Each app connection is attached to one device of its own account. The hub tags its frames with
 * a connection id `c` for the device and strips it on the way back. When the device drops, every
 * attached app is told it went offline (their streams are gone); when it returns, each attached app
 * is announced again and told it is online, and the app reopens what it was following.
 */
import {randomUUID} from 'node:crypto';
import WebSocket from 'ws';
import {
  CLOSE,
  type AppFrame,
  type DeviceHostInfo,
  type DeviceInfo,
  type DeviceToRelayFrame,
  type PublicUser,
  type RelayToAppFrame,
  type RelayToDeviceFrame,
  SESSION_EVENT_ENDPOINTS,
  slimEventsPage,
  slimFollowItem,
} from '@dsh-mobile/protocol';
import type {DeviceRow, Store} from './db.js';

interface DeviceLink {
  ws: WebSocket;
  row: DeviceRow;
  host: DeviceHostInfo | null;
}

interface AppLink {
  ws: WebSocket;
  user: PublicUser;
  deviceId: string;
  /** Token bucket: frames per second towards the device. */
  tokens: number;
  last: number;
  /** Streams and calls that carry session events, slimmed on the way to the phone. */
  eventStreams: Set<number>;
  eventCalls: Set<number>;
}

const APP_RATE = 60;
const APP_BURST = 120;

export class Hub {
  private readonly devices = new Map<string, DeviceLink>();
  private readonly apps = new Map<string, AppLink>();

  constructor(
    private readonly store: Store,
    private readonly log: (message: string) => void = () => undefined
  ) {}

  isOnline(deviceId: string): boolean {
    return this.devices.has(deviceId);
  }

  hostOf(deviceId: string): DeviceHostInfo | null {
    return this.devices.get(deviceId)?.host ?? null;
  }

  deviceInfo(row: DeviceRow): DeviceInfo {
    const link = this.devices.get(row.id);
    return {
      id: row.id,
      name: row.name,
      online: link !== undefined,
      lastSeen: link ? Date.now() : row.last_seen,
      host: link?.host ?? (row.host_json ? (JSON.parse(row.host_json) as DeviceHostInfo) : null),
    };
  }

  attachDevice(ws: WebSocket, row: DeviceRow): void {
    const previous = this.devices.get(row.id);
    if (previous) {
      this.devices.delete(row.id);
      previous.ws.close(CLOSE.replaced, 'replaced by a newer connection');
      // the newer connection knows nothing of what phones had open on the old one
      const gone = this.deviceInfo(row);
      for (const app of this.apps.values()) if (app.deviceId === row.id) this.sendApp(app, {t: 'device', device: gone});
    }
    const link: DeviceLink = {ws, row, host: row.host_json ? (JSON.parse(row.host_json) as DeviceHostInfo) : null};
    this.devices.set(row.id, link);
    this.store.touchDevice(row.id, Date.now());
    this.log(`device online ${row.id} (${row.name})`);
    this.sendDevice(link, {t: 'welcome', deviceId: row.id, deviceName: row.name});
    for (const [c, app] of this.apps) {
      if (app.deviceId !== row.id) continue;
      this.sendDevice(link, {t: 'client.open', c, user: app.user});
      this.sendApp(app, {t: 'device', device: this.deviceInfo(row)});
    }
    ws.on('message', data => {
      let frame: DeviceToRelayFrame;
      try {
        frame = JSON.parse(String(data)) as DeviceToRelayFrame;
      } catch {
        return;
      }
      if (frame.t === 'device.info') {
        const changed = JSON.stringify(link.host) !== JSON.stringify(frame.info);
        link.host = frame.info;
        this.store.touchDevice(row.id, Date.now(), JSON.stringify(frame.info));
        // phones that connected first saw the previous plugin's details
        if (changed) for (const app of this.apps.values()) if (app.deviceId === row.id) this.sendApp(app, {t: 'device', device: this.deviceInfo(row)});
        return;
      }
      const app = this.apps.get(frame.c);
      if (!app || app.deviceId !== row.id) return;
      const {c: _c, ...rest} = frame;
      const out = slimForPhone(app, rest as RelayToAppFrame);
      if (out) this.sendApp(app, out);
    });
    ws.on('close', () => {
      if (this.devices.get(row.id) !== link) return;
      this.devices.delete(row.id);
      this.store.touchDevice(row.id, Date.now());
      this.log(`device offline ${row.id}`);
      const offline = this.deviceInfo(row);
      for (const app of this.apps.values()) if (app.deviceId === row.id) this.sendApp(app, {t: 'device', device: offline});
    });
  }

  attachApp(ws: WebSocket, user: PublicUser, row: DeviceRow): void {
    const c = randomUUID();
    const app: AppLink = {ws, user, deviceId: row.id, tokens: APP_BURST, last: Date.now(), eventStreams: new Set(), eventCalls: new Set()};
    this.apps.set(c, app);
    this.sendApp(app, {t: 'hello', device: this.deviceInfo(row), user});
    const device = this.devices.get(row.id);
    if (device) this.sendDevice(device, {t: 'client.open', c, user});
    ws.on('message', data => {
      let frame: AppFrame;
      try {
        frame = JSON.parse(String(data)) as AppFrame;
      } catch {
        return;
      }
      if (frame.t === 'ping') {
        this.sendApp(app, {t: 'pong'});
        return;
      }
      if (!this.allow(app)) {
        ws.close(1008, 'rate limited');
        return;
      }
      if (frame.t === 'open' && SESSION_EVENT_ENDPOINTS.has(frame.endpoint)) app.eventStreams.add(frame.sid);
      if (frame.t === 'rpc' && SESSION_EVENT_ENDPOINTS.has(frame.endpoint)) app.eventCalls.add(frame.id);
      const target = this.devices.get(app.deviceId);
      if (!target) {
        if (frame.t === 'rpc') {
          this.sendApp(app, {t: 'rpc.result', id: frame.id, result: {ok: false, error: {code: 'relay/device-offline', message: '电脑不在线'}}});
        } else if (frame.t === 'open') {
          this.sendApp(app, {t: 'error', sid: frame.sid, error: {code: 'relay/device-offline', message: '电脑不在线'}});
        }
        return;
      }
      this.sendDevice(target, {...frame, c});
    });
    ws.on('close', () => {
      this.apps.delete(c);
      const target = this.devices.get(app.deviceId);
      if (target) this.sendDevice(target, {t: 'client.close', c});
    });
  }

  /** A device was removed on the phone or unlinked from the desktop. */
  revokeDevice(deviceId: string): void {
    const link = this.devices.get(deviceId);
    if (link) {
      this.devices.delete(deviceId);
      link.ws.close(CLOSE.revoked, 'device revoked');
    }
    for (const app of this.apps.values()) {
      if (app.deviceId === deviceId) app.ws.close(CLOSE.revoked, 'device removed');
    }
  }

  renameDevice(row: DeviceRow): void {
    const link = this.devices.get(row.id);
    if (link) link.row = row;
    for (const app of this.apps.values()) if (app.deviceId === row.id) this.sendApp(app, {t: 'device', device: this.deviceInfo(row)});
  }

  stats(): {devices: number; apps: number} {
    return {devices: this.devices.size, apps: this.apps.size};
  }

  private allow(app: AppLink): boolean {
    const now = Date.now();
    app.tokens = Math.min(APP_BURST, app.tokens + ((now - app.last) / 1000) * APP_RATE);
    app.last = now;
    if (app.tokens < 1) return false;
    app.tokens -= 1;
    return true;
  }

  private sendDevice(link: DeviceLink, frame: RelayToDeviceFrame): void {
    if (link.ws.readyState === WebSocket.OPEN) link.ws.send(JSON.stringify(frame));
  }

  private sendApp(app: AppLink, frame: RelayToAppFrame): void {
    if (app.ws.readyState === WebSocket.OPEN) app.ws.send(JSON.stringify(frame));
  }
}

/** Drop what the phone never shows from session history and live frames (see protocol). */
function slimForPhone(app: AppLink, frame: RelayToAppFrame): RelayToAppFrame | null {
  if (frame.t === 'item' && app.eventStreams.has(frame.sid)) {
    const value = slimFollowItem(frame.value);
    return value === null ? null : {...frame, value};
  }
  if ((frame.t === 'end' || frame.t === 'error') && app.eventStreams.has(frame.sid)) app.eventStreams.delete(frame.sid);
  if (frame.t === 'rpc.result' && app.eventCalls.delete(frame.id) && frame.result.ok) {
    return {...frame, result: {ok: true, value: slimEventsPage(frame.result.value)}};
  }
  return frame;
}
