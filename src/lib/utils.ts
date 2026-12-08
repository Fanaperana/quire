import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14 Mar 2031" for an ISO date: unambiguous in every country. */
export function day(iso: string | null | undefined) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function relative(iso: string | null | undefined) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return day(iso);
}

/** Shows the last `parts` folders of a path, with either separator. */
export function shortPath(path: string, parts = 3) {
  const p = path.split(/[\\/]/).filter(Boolean);
  const sep = path.includes('\\') ? '\\' : '/';
  return p.length <= parts ? path : `…${sep}${p.slice(-parts).join(sep)}`;
}

export const modKey = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl';
