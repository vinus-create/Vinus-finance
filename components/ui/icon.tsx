import { Fragment, type ReactNode } from 'react'
import {
  AlarmClock, Armchair, ArrowLeftRight, Banknote, Bell, Bike, BookOpen, Bot, Briefcase, Bus, Cake, Calculator, Calendar, CalendarDays,
  Camera, Car, ChartColumn, ChartPie, CircleCheck, CircleDollarSign, CircleParking, CircleUser, ClipboardList, Clock, Coffee, Coins, CreditCard, Crown,
  Droplet, Dumbbell, Factory, FileText, Flag, FolderOpen, Fuel, Gamepad2, Gem, Gift, Globe, GraduationCap, Hammer, HandCoins, Handshake, Heart, HeartPulse,
  House, Image, Inbox, Info, Landmark, Laptop, Lightbulb, Link2, Loader, Mail, MapPin, Megaphone, MessageCircle, Mic, Moon, Package, Palette, PartyPopper,
  PawPrint, Pencil, PiggyBank, Pill, Plane, Presentation, Repeat, Rocket, Route, Save, Scale, Search, Settings, Share2, Shield, Shirt, ShoppingBag, ShoppingCart, Siren,
  Smartphone, Smile, Sofa, Sparkles, Square, SquareCheck, Star, Stethoscope, Store, Tag, Target, Ticket, Trash2, TreePalm, TrendingDown, TrendingUp, Trophy, Truck, Tv,
  TriangleAlert, Umbrella, User, Users, Utensils, Volleyball, Wine, Wrench, Zap, Eye, Ban, Download, type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'

// Icons are stored and passed around as emoji (categories, bills and goals keep
// theirs in the database). This is the one place that turns them into drawn
// icons, so old rows change look without a migration.
// An emoji that is not listed is shown as it is.
const TONE = {
  food:   'bg-orange-100 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300',
  move:   'bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300',
  home:   'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300',
  bill:   'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  shop:   'bg-pink-100 text-pink-700 dark:bg-pink-950/50 dark:text-pink-300',
  health: 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300',
  fun:    'bg-violet-100 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300',
  money:  'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  work:   'bg-teal-100 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300',
  plain:  'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
} as const
type Tone = keyof typeof TONE

const MAP: Record<string, [LucideIcon, Tone]> = {
  // food
  '🍽': [Utensils, 'food'], '🍜': [Utensils, 'food'], '🛒': [ShoppingCart, 'food'], '🛵': [Bike, 'food'], '☕': [Coffee, 'food'], '🍺': [Wine, 'food'],
  // transport
  '🛣': [Route, 'move'], '🚗': [Car, 'move'], '⛽': [Fuel, 'move'], '🅿': [CircleParking, 'move'], '🚇': [Bus, 'move'], '✈': [Plane, 'move'], '🏖': [TreePalm, 'move'], '📍': [MapPin, 'move'],
  // home and bills
  '🏠': [House, 'home'], '🏡': [Armchair, 'home'], '🛋': [Sofa, 'home'], '⚡': [Zap, 'bill'], '💡': [Lightbulb, 'bill'], '💧': [Droplet, 'move'], '📱': [Smartphone, 'home'],
  '🌐': [Globe, 'home'], '🔒': [Umbrella, 'home'], '☂': [Umbrella, 'home'], '🧾': [FileText, 'bill'], '🗂': [FolderOpen, 'bill'], '🛡': [Shield, 'home'], '📺': [Tv, 'fun'],
  // shopping
  '🛍': [ShoppingBag, 'shop'], '👗': [Shirt, 'shop'], '👕': [Shirt, 'shop'], '💻': [Laptop, 'shop'], '🎁': [Gift, 'shop'], '🧧': [Gift, 'shop'], '💎': [Gem, 'shop'], '💍': [Gem, 'shop'], '🏷': [Tag, 'plain'],
  // health
  '🏥': [Stethoscope, 'health'], '💊': [Pill, 'health'], '💪': [Dumbbell, 'health'], '🏋': [Dumbbell, 'health'], '💙': [Heart, 'health'], '💚': [Heart, 'health'], '🐾': [PawPrint, 'health'], '🐱': [PawPrint, 'health'], '🐶': [PawPrint, 'health'], '⚽': [Volleyball, 'health'],
  // learning and fun
  '🎓': [GraduationCap, 'fun'], '📚': [BookOpen, 'fun'], '📖': [BookOpen, 'fun'], '🎬': [Tv, 'fun'], '🎮': [Gamepad2, 'fun'], '🎨': [Palette, 'fun'], '🔮': [Moon, 'fun'], '🎂': [Cake, 'fun'],
  // money
  '💰': [CircleDollarSign, 'money'], '💵': [Banknote, 'money'], '💸': [HandCoins, 'food'], '🪙': [Coins, 'money'], '📈': [TrendingUp, 'money'], '📉': [TrendingDown, 'health'], '💹': [TrendingUp, 'money'],
  '📊': [ChartColumn, 'money'], '🏧': [PiggyBank, 'money'], '🏦': [Landmark, 'home'], '🏛': [Landmark, 'plain'], '💳': [CreditCard, 'home'], '🎯': [Target, 'health'], '🚀': [Rocket, 'money'], '☪': [Moon, 'money'],
  '🟡': [Crown, 'bill'], '🔵': [ChartPie, 'move'], '₿': [Coins, 'bill'], '🧮': [Calculator, 'plain'], '🔢': [Calculator, 'plain'],
  // work and business
  '💼': [Briefcase, 'work'], '🏪': [Store, 'work'], '📦': [Package, 'work'], '📣': [Megaphone, 'work'], '🏬': [Store, 'work'], '🚚': [Truck, 'work'], '👷': [Users, 'work'], '⚖': [Scale, 'work'],
  '🎫': [Ticket, 'work'], '🛠': [Hammer, 'work'], '🔧': [Wrench, 'work'], '🤝': [Handshake, 'work'], '🏭': [Factory, 'work'], '↩': [Repeat, 'money'],
  // interface
  '👤': [User, 'move'], '👨': [User, 'move'], '👩': [CircleUser, 'shop'], '🙅': [Ban, 'plain'], '👨‍👩‍👧': [Users, 'move'], '🕊': [Heart, 'plain'], '👋': [Smile, 'food'], '🤖': [Bot, 'fun'],
  '🔄': [ArrowLeftRight, 'plain'], '↔': [ArrowLeftRight, 'plain'], '🔁': [Repeat, 'plain'], '📌': [Tag, 'plain'], '🧹': [Sparkles, 'money'], '✨': [Sparkles, 'fun'], '🎉': [PartyPopper, 'money'], '🎊': [PartyPopper, 'fun'],
  '👌': [CircleCheck, 'money'], '✅': [CircleCheck, 'money'], '☑': [SquareCheck, 'money'], '⬜': [Square, 'plain'], '⚠': [TriangleAlert, 'bill'], '🚨': [Siren, 'health'], '🚫': [Ban, 'health'],
  '⏰': [AlarmClock, 'bill'], '🕐': [Clock, 'home'], '⏳': [Loader, 'plain'], '🔔': [Bell, 'bill'], '📅': [Calendar, 'move'], '📆': [CalendarDays, 'move'], '🗓': [CalendarDays, 'move'],
  '✏': [Pencil, 'plain'], '✍': [Pencil, 'move'], '📝': [ClipboardList, 'plain'], '📋': [ClipboardList, 'plain'], '📄': [FileText, 'plain'], '📂': [FolderOpen, 'bill'], '🗑': [Trash2, 'plain'], '💾': [Save, 'plain'],
  '🔍': [Search, 'plain'], '👀': [Eye, 'move'], '⚙': [Settings, 'plain'], '🔗': [Link2, 'plain'], '📤': [Share2, 'plain'], '📥': [Inbox, 'move'], '📭': [Inbox, 'plain'], '📬': [Mail, 'move'], '📧': [Mail, 'move'], '⬇': [Download, 'plain'],
  '📷': [Camera, 'move'], '📸': [Camera, 'move'], '🖼': [Image, 'move'], '🎤': [Mic, 'health'], '⏹': [Square, 'health'], '🗣': [MessageCircle, 'move'], '🌏': [Globe, 'move'], '⭐': [Star, 'bill'], '🌟': [Star, 'bill'],
  '🏁': [Flag, 'plain'], '🏆': [Trophy, 'bill'], 'ℹ': [Info, 'plain'], '📽': [Presentation, 'plain'], '❤': [HeartPulse, 'health'],
}
const find = (e: string) => MAP[e] ?? MAP[e.replace(/\uFE0F/g, '')]
const EMOJI = /(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)/u

/** One icon, as tall as the text around it (text-2xl makes it bigger). */
export function Icon({ e, className }: { e: string; className?: string }) {
  const [Svg] = find(e) ?? []
  if (!Svg) return <span className={className} aria-hidden>{e}</span>
  return <Svg aria-hidden strokeWidth={1.85} className={cn('inline-block size-[1.2em] shrink-0 align-[-0.22em]', className)} />
}

/** The icon on a soft coloured square: lists, category pickers, menus. */
export function IconTile({ e, className }: { e: string; className?: string }) {
  return (
    <span className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-lg', TONE[find(e)?.[1] ?? 'plain'], className)}>
      <Icon e={e} />
    </span>
  )
}

/** Text that may contain emoji (translations, labels) with every known one drawn. Anything else passes through. */
export function ic(node: ReactNode): ReactNode {
  if (typeof node !== 'string' || !EMOJI.test(node)) return node
  return node.split(EMOJI).map((part, i) => i % 2 && find(part) ? <Icon key={i} e={part} /> : <Fragment key={i}>{part}</Fragment>)
}
