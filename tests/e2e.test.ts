import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {Handshake, SecureChannel, fromBase64, keyPair, phoneCode, prologue, safetyCode, toBase64} from '../packages/protocol/src/e2e';

const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const str = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** From the cacophony vectors (haskell-cryptography/cacophony, public domain). */
const v = JSON.parse(readFileSync(new URL('./noise-xx-vector.json', import.meta.url), 'utf8'));

function pair(id = 'd_1', computer = keyPair(), phone = keyPair()) {
  const a = new Handshake(true, phone, prologue('d_1'));
  const b = new Handshake(false, computer, prologue(id));
  b.read1(a.write1());
  a.read2(b.write2());
  b.read3(a.write3());
  return {a, b, phone: new SecureChannel(a, 'phone'), computer: new SecureChannel(b, 'computer'), computerKey: computer, phoneKey: phone};
}

describe('end-to-end encryption', () => {
  it('matches the published Noise_XX_25519_ChaChaPoly_SHA256 vector', () => {
    const a = new Handshake(true, keyPair(hex(v.init_static)), hex(v.init_prologue), keyPair(hex(v.init_ephemeral)));
    const b = new Handshake(false, keyPair(hex(v.resp_static)), hex(v.resp_prologue), keyPair(hex(v.resp_ephemeral)));
    const m = v.messages.map((x: any) => ({p: hex(x.payload), c: x.ciphertext}));
    const one = a.write1(m[0].p);
    expect(str(one)).toBe(m[0].c);
    expect(b.read1(one)).toEqual(m[0].p);
    const two = b.write2(m[1].p);
    expect(str(two)).toBe(m[1].c);
    expect(a.read2(two)).toEqual(m[1].p);
    const three = a.write3(m[2].p);
    expect(str(three)).toBe(m[2].c);
    expect(b.read3(three)).toEqual(m[2].p);
    const A = a.split(), B = b.split();
    expect(str(A.hash)).toBe(v.handshake_hash);
    const empty = new Uint8Array(0);
    for (let i = 3; i < m.length; i++) {
      // the vector alternates, starting with the responder
      const [from, to] = i % 2 ? [B, A] : [A, B];
      const c = from.send.seal(empty, m[i].p);
      expect(str(c)).toBe(m[i].c);
      expect(to.receive.open(empty, c)).toEqual(m[i].p);
    }
  });

  it('carries frames both ways, compresses long ones, and learns both identities', () => {
    const s = pair();
    expect(s.a.remoteStatic).toEqual(s.computerKey.public);
    expect(s.b.remoteStatic).toEqual(s.phoneKey.public);
    const long = {t: 'item', sid: 1, value: '你好'.repeat(20_000)};
    const sealed = s.computer.seal(long);
    expect(sealed.length).toBeLessThan(5_000);
    expect(s.phone.open(sealed)).toEqual(long);
    expect(s.computer.open(s.phone.seal({t: 'rpc', id: 1}))).toEqual({t: 'rpc', id: 1});
  });

  it('rejects tampering, replay and reordering', () => {
    const s = pair();
    const one = s.computer.seal({n: 1});
    const bytes = fromBase64(one);
    bytes[3]! ^= 1;
    expect(() => s.phone.open(toBase64(bytes))).toThrow();
    const t = pair();
    const x = t.computer.seal({n: 1}), y = t.computer.seal({n: 2});
    expect(() => pair().phone.open(x)).toThrow();
    expect(t.phone.open(x)).toEqual({n: 1});
    expect(() => t.phone.open(x)).toThrow();
    const u = pair();
    u.computer.seal({n: 1});
    expect(() => u.phone.open(u.computer.seal({n: 2}))).toThrow();
    expect(y).not.toBe(x);
  });

  it('a middleman cannot pass as the computer', () => {
    expect(() => pair('d_other')).toThrow(); // bound to the device id
    const real = keyPair(), middle = keyPair();
    expect(safetyCode(real.public)).not.toBe(safetyCode(middle.public));
    expect(safetyCode(real.public)).toMatch(/^(\d{4} ){4}\d{4}$/);
    expect(phoneCode(real.public)).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  });

  it('the computer never inflates what a phone sends', () => {
    const a = new Handshake(true, keyPair(), prologue('d')), b = new Handshake(false, keyPair(), prologue('d'));
    b.read1(a.write1()); a.read2(b.write2()); b.read3(a.write3());
    const evil = new SecureChannel(a, 'computer'); // compresses although it is the phone
    expect(() => new SecureChannel(b, 'computer').open(evil.seal({x: 'a'.repeat(5000)}))).toThrow('compression');
  });
});
