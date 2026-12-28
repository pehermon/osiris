export const join = (...p: string[]) => p.filter(Boolean).join('/').replace(/\/+/g, '/');
export const dirname = (p: string) => p.split('/').slice(0, -1).join('/') || '.';
export const basename = (p: string) => p.split('/').pop() ?? '';
export const resolve = join;
export default { join, dirname, basename, resolve };
