import {createHash, randomBytes, randomInt, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: object) => Promise<Buffer>;
const SCRYPT = {N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024};

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [kind, n, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !n || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64url'), expected.length, {...SCRYPT, N: Number(n)});
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function token(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function id(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString('base64url')}`;
}

/** 8 characters, no 0/O/1/I/L, shown as XXXX-XXXX. */
const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function pairCode(): string {
  let code = '';
  for (let i = 0; i < 8; i++) code += PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)];
  return code;
}
