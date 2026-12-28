export const isIPv4 = (s: string) => /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/.test(s);
export const isIPv6 = (s: string) => { if (!s.includes(':')) return false; try { new URL(`http://[${s}]/`); return true; } catch { return false; } };
export const isIP = (s: string) => (isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0);
export default { isIP, isIPv4, isIPv6 };
