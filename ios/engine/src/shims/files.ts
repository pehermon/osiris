/**
 * The routes' disk: a few named files the app keeps in its caches folder.
 * Synchronous reads are answered from memory, so whatever a route reads that
 * way has to be warmed first (see engine.ts).
 */
import { Buffer } from 'buffer';
import { host } from './host';

const memory = new Map<string, string>();
const nameOf = (p: unknown) => String(p).split('/').filter(Boolean).pop()!.replace(/\.1\.tmp$/, '');
const missing = (p: unknown) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });

export async function warm(name: string): Promise<boolean> {
  if (memory.has(name)) return true;
  const text = await host.read(name);
  if (text == null) return false;
  memory.set(name, text);
  return true;
}
export const forget = (name: string) => { memory.delete(name); };

export const existsSync = (p: unknown) => memory.has(nameOf(p));
export function readFileSync(p: unknown, enc?: unknown): any {
  const t = memory.get(nameOf(p));
  if (t === undefined) throw missing(p);
  return enc ? t : Buffer.from(t);
}
export function writeFileSync(p: unknown, data: unknown) {
  const name = nameOf(p), text = String(data);
  memory.set(name, text);
  void host.write(name, text);
}
export const mkdirSync = () => undefined;

export async function readFile(p: unknown, enc?: unknown): Promise<any> {
  const name = nameOf(p);
  const t = memory.get(name) ?? await host.read(name);
  if (t == null) throw missing(p);
  return enc ? t : Buffer.from(t);
}
export async function writeFile(p: unknown, data: unknown) { await host.write(nameOf(p), String(data)); }
export const mkdir = async () => undefined;
/* Writes go through under the final name already, so the rename has nothing left to do. */
export const rename = async () => undefined;
export const stat = async (p: unknown) => { throw missing(p); };
export const unlink = async () => undefined;
export const promises = { readFile, writeFile, mkdir, rename, stat, unlink };
export default { existsSync, readFileSync, writeFileSync, mkdirSync, promises };
