// Page icons: a Lucide icon name with an optional hue, stored as "rocket" or "rocket:blue".
import {
  Archive, Book, BookOpen, Briefcase, Bug, Calendar, Camera, CheckSquare, Code, Coffee, Database, DollarSign, Dumbbell, FileText, Flag, Folder, Gift, Globe, GraduationCap, Heart,
  Home, Inbox, Kanban, Key, Leaf, Lightbulb, ListTodo, Lock, Mail, MapPin, Music, NotebookText, Package, Palette, PenLine, Plane, Rocket, Shield, ShoppingCart, Sparkles, Star, Target,
  Users, Wallet, Wrench, Zap, type LucideIcon,
} from 'lucide-react';
import type { Hue } from './api';
import { cn } from './utils';

export const ICONS: Record<string, LucideIcon> = {
  'file-text': FileText, notebook: NotebookText, folder: Folder, sparkles: Sparkles, rocket: Rocket, star: Star, target: Target, flag: Flag, lightbulb: Lightbulb, zap: Zap,
  briefcase: Briefcase, kanban: Kanban, 'list-todo': ListTodo, 'check-square': CheckSquare, calendar: Calendar, inbox: Inbox, archive: Archive, database: Database, package: Package, wrench: Wrench,
  code: Code, bug: Bug, globe: Globe, users: Users, mail: Mail, book: Book, 'book-open': BookOpen, 'graduation-cap': GraduationCap, 'pen-line': PenLine, palette: Palette,
  home: Home, heart: Heart, key: Key, lock: Lock, shield: Shield, wallet: Wallet, dollar: DollarSign, 'shopping-cart': ShoppingCart, gift: Gift, 'map-pin': MapPin,
  plane: Plane, camera: Camera, music: Music, coffee: Coffee, dumbbell: Dumbbell, leaf: Leaf,
};

export const HUES: Hue[] = ['gray', 'signal', 'red', 'amber', 'green', 'teal', 'blue', 'purple', 'pink'];

export const hueText: Record<Hue, string> = {
  gray: 'text-muted-foreground', signal: 'text-signal', red: 'text-red', amber: 'text-amber', green: 'text-green', teal: 'text-teal', blue: 'text-blue', purple: 'text-purple', pink: 'text-pink',
};
export const hueBg: Record<Hue, string> = {
  gray: 'bg-gray-soft', signal: 'bg-signal-soft', red: 'bg-red-soft', amber: 'bg-amber-soft', green: 'bg-green-soft', teal: 'bg-teal-soft', blue: 'bg-blue-soft', purple: 'bg-purple-soft', pink: 'bg-pink-soft',
};

export function parseIcon(icon: string | null | undefined): { name: string; hue: Hue } | null {
  if (!icon) return null;
  const [name, hue] = icon.split(':');
  if (!name || !ICONS[name]) return null;
  return { name, hue: (HUES as string[]).includes(hue ?? '') ? (hue as Hue) : 'gray' };
}

/** The icon of a page; a database falls back to a database glyph, a page to a document. */
export function PageIcon({ icon, kind, className }: { icon: string | null | undefined; kind?: 'page' | 'database'; className?: string }) {
  const p = parseIcon(icon);
  const Icon = p ? ICONS[p.name]! : kind === 'database' ? Database : FileText;
  return <Icon className={cn('shrink-0', p ? hueText[p.hue] : 'text-muted-foreground', className)} />;
}
