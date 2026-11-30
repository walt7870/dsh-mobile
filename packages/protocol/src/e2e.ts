/**
 * End-to-end encryption of what the relay forwards between one phone and one computer.
 *
 * Handshake: Noise_XX_25519_ChaChaPoly_SHA256 (checked against the published test vectors), phone
 * as initiator. Both ends have a long-lived key: the phone remembers the computer's (and refuses a
 * different one later), the computer can be told to accept only phones it knows. WebRTC signaling
 * travels inside, so the direct channel is tied to the same identities.
 *
 * Messages after the handshake are JSON, deflated when long (computer → phone only: the computer
 * never inflates what a phone sent), then sealed. The sockets keep order, so the nonce is a counter.
 * The libraries are plain JavaScript: WebCrypto is missing on plain-HTTP (LAN) pages.
 */
import {chacha20poly1305} from '@noble/ciphers/chacha.js';
import {x25519} from '@noble/curves/ed25519.js';
import {hmac} from '@noble/hashes/hmac.js';
import {sha256} from '@noble/hashes/sha2.js';
import {concatBytes, randomBytes, utf8ToBytes} from '@noble/hashes/utils.js';
import {deflateSync, inflateSync} from 'fflate';

const NAME = utf8ToBytes('Noise_XX_25519_ChaChaPoly_SHA256');
const EMPTY = new Uint8Array(0);
const TAG = 16;
const DH = 32;
const DEFLATE_FROM = 400;

export interface KeyPair {
  secret: Uint8Array;
  public: Uint8Array;
}

export function keyPair(secret: Uint8Array = randomBytes(DH)): KeyPair {
  return {secret, public: x25519.getPublicKey(secret)};
}

/** Counter-nonce AEAD, one per direction. */
class Cipher {
  private n = 0;
  constructor(private readonly key: Uint8Array) {}
  private nonce(): Uint8Array {
    const out = new Uint8Array(12);
    new DataView(out.buffer).setUint32(4, this.n, true);
    this.n += 1;
    if (this.n > 0xffff_fff0) throw new Error('e2e: session exhausted');
    return out;
  }
  seal(ad: Uint8Array, plain: Uint8Array): Uint8Array {
    return chacha20poly1305(this.key, this.nonce(), ad).encrypt(plain);
  }
  open(ad: Uint8Array, sealed: Uint8Array): Uint8Array {
    return chacha20poly1305(this.key, this.nonce(), ad).decrypt(sealed);
  }
}

function hkdf(ck: Uint8Array, input: Uint8Array): [Uint8Array, Uint8Array] {
  const temp = hmac(sha256, ck, input);
  const a = hmac(sha256, temp, Uint8Array.of(1));
  return [a, hmac(sha256, temp, concatBytes(a, Uint8Array.of(2)))];
}

/** The three XX messages. Calls must come in protocol order; any failure throws. */
export class Handshake {
  private ck: Uint8Array = NAME;
  private h: Uint8Array = NAME;
  private cipher: Cipher | undefined;
  private readonly e: KeyPair;
  private re: Uint8Array = EMPTY;
  /** The other side's long-lived public key, known once its handshake message was read. */
  remoteStatic: Uint8Array = EMPTY;

  constructor(
    private readonly initiator: boolean,
    private readonly s: KeyPair,
    prologue: Uint8Array,
    ephemeral: KeyPair = keyPair()
  ) {
    this.e = ephemeral;
    this.mixHash(prologue);
  }

  private mixHash(data: Uint8Array): void {
    this.h = sha256(concatBytes(this.h, data));
  }
  private mixKey(a: KeyPair, b: Uint8Array): void {
    // x25519 in @noble/curves rejects all-zero shared secrets (low-order points)
    const [ck, k] = hkdf(this.ck, x25519.getSharedSecret(a.secret, b));
    this.ck = ck;
    this.cipher = new Cipher(k);
  }
  private seal(plain: Uint8Array): Uint8Array {
    const out = this.cipher ? this.cipher.seal(this.h, plain) : plain;
    this.mixHash(out);
    return out;
  }
  private open(data: Uint8Array): Uint8Array {
    const out = this.cipher ? this.cipher.open(this.h, data) : data;
    this.mixHash(data);
    return out;
  }

  write1(payload: Uint8Array = EMPTY): Uint8Array {
    this.mixHash(this.e.public);
    return concatBytes(this.e.public, this.seal(payload));
  }
  read1(msg: Uint8Array): Uint8Array {
    this.re = take(msg, 0, DH);
    this.mixHash(this.re);
    return this.open(msg.slice(DH));
  }
  write2(payload: Uint8Array = EMPTY): Uint8Array {
    this.mixHash(this.e.public);
    this.mixKey(this.e, this.re);
    const s = this.seal(this.s.public);
    this.mixKey(this.s, this.re);
    return concatBytes(this.e.public, s, this.seal(payload));
  }
  read2(msg: Uint8Array): Uint8Array {
    this.re = take(msg, 0, DH);
    this.mixHash(this.re);
    this.mixKey(this.e, this.re);
    this.remoteStatic = this.open(take(msg, DH, DH + TAG));
    this.mixKey(this.e, this.remoteStatic);
    return this.open(msg.slice(DH + DH + TAG));
  }
  write3(payload: Uint8Array = EMPTY): Uint8Array {
    const s = this.seal(this.s.public);
    this.mixKey(this.s, this.re);
    return concatBytes(s, this.seal(payload));
  }
  read3(msg: Uint8Array): Uint8Array {
    this.remoteStatic = this.open(take(msg, 0, DH + TAG));
    this.mixKey(this.e, this.remoteStatic);
    return this.open(msg.slice(DH + TAG));
  }

  /** After message 3: the two transport ciphers, and the transcript hash. */
  split(): {send: Cipher; receive: Cipher; hash: Uint8Array} {
    const [a, b] = hkdf(this.ck, EMPTY);
    const [mine, theirs] = this.initiator ? [a, b] : [b, a];
    return {send: new Cipher(mine), receive: new Cipher(theirs), hash: this.h};
  }
}

function take(msg: Uint8Array, at: number, n: number): Uint8Array {
  if (msg.length < at + n) throw new Error('e2e: short message');
  return msg.slice(at, at + n);
}

/** An established session: frames in, base64 text out, and back. */
export class SecureChannel {
  private readonly tx: Cipher;
  private readonly rx: Cipher;
  constructor(
    hs: Handshake,
    /** The computer compresses what it sends; only the phone accepts compressed messages. */
    private readonly role: 'phone' | 'computer'
  ) {
    const {send, receive} = hs.split();
    this.tx = send;
    this.rx = receive;
  }
  seal(frame: unknown): string {
    const json = utf8ToBytes(JSON.stringify(frame));
    const deflate = this.role === 'computer' && json.length >= DEFLATE_FROM;
    const body = deflate ? deflateSync(json, {level: 4}) : json;
    return toBase64(this.tx.seal(EMPTY, concatBytes(Uint8Array.of(deflate ? 1 : 0), body)));
  }
  open(text: string): unknown {
    const plain = this.rx.open(EMPTY, fromBase64(text));
    if (plain[0] === 1 && this.role !== 'phone') throw new Error('e2e: unexpected compression');
    const body = plain.subarray(1);
    return JSON.parse(new TextDecoder().decode(plain[0] === 1 ? inflateSync(body) : body));
  }
}

export function prologue(deviceId: string): Uint8Array {
  return utf8ToBytes(`dsh-mobile.e2e.v1:${deviceId}`);
}

/** 20 digits both ends show for the computer's key; equal codes mean nobody sits in between. */
export function safetyCode(computerPublic: Uint8Array): string {
  const d = sha256(concatBytes(utf8ToBytes('dsh-mobile safety code v1'), computerPublic));
  const view = new DataView(d.buffer, d.byteOffset);
  let out = '';
  for (let i = 0; i < 5; i++) out += `${i ? ' ' : ''}${String(view.getUint32(i * 4) % 10_000).padStart(4, '0')}`;
  return out;
}

/** 10 characters (50 bits) a phone shows so the computer can be told to accept it. */
export function phoneCode(phonePublic: Uint8Array): string {
  const d = sha256(concatBytes(utf8ToBytes('dsh-mobile phone code v1'), phonePublic));
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += `${i === 5 ? '-' : ''}${alphabet[d[i]! & 31]}`;
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
