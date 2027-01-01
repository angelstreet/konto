import {
  ArrowLeftRight, Banknote, Bitcoin, BookOpen, Briefcase, Building2, Calculator, CalendarDays, CalendarRange, Car, CircleHelp,
  Clapperboard, ClipboardList, CloudUpload, CreditCard, Droplet, FileBarChart, FileSpreadsheet, FileText, Flame, Gauge,
  Gem, GitCompareArrows, HandCoins, HeartHandshake, Home, HousePlus, KeyRound, Landmark, Laptop, LayoutDashboard, LayoutGrid, LineChart,
  MessageCircle, Package, Palmtree, Percent, PieChart, PiggyBank, Receipt, Repeat, Scale, ScanLine, Server, Settings, ShieldCheck,
  ShoppingBag, ShoppingCart, Smartphone, Sparkles, Stethoscope, TrainFront, TrendingUp, Trophy, Umbrella, Upload, User, Wallet, Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * The one place that says which icon stands for what. All icons are Lucide outlines; their line weight is set
 * in index.css. Never use an emoji in the interface: each system draws its own.
 */

/** Icon of each page, by route. */
export const PAGE_ICONS = {
  '/': LayoutDashboard,
  '/assistant': MessageCircle,
  '/analyses-ia': Sparkles,
  '/accounts': Landmark,
  '/companies': Building2,
  '/assets': Home,
  '/loans': HandCoins,
  '/crypto': Bitcoin,
  '/actions-fonds': TrendingUp,
  '/property-roi': Percent,
  '/transactions': ArrowLeftRight,
  '/calendar': CalendarDays,
  '/fiscal': FileText,
  '/analyse': LayoutGrid,
  '/income': Banknote,
  '/retirement': Umbrella,
  '/budget': PieChart,
  '/subscriptions': Repeat,
  '/cashflow': CalendarRange,
  '/bilan': FileBarChart,
  '/trends': LineChart,
  '/ranking': Trophy,
  '/ledger': BookOpen,
  '/vat': Receipt,
  '/rapport-patrimoine': FileSpreadsheet,
  '/reconciliation': GitCompareArrows,
  '/invoice-scanner': ScanLine,
  '/simulators': Calculator,
  '/simulateur-immo': HousePlus,
  '/property-arbitrage': Scale,
  '/banking-score': Gauge,
  '/import': Upload,
  '/drive-sync': CloudUpload,
  '/settings': Settings,
} satisfies Record<string, LucideIcon>;

/** Personal, professional and company views. */
export const SCOPE_ICONS = { personal: User, pro: Briefcase, company: Building2 } satisfies Record<string, LucideIcon>;

/** What a holding is: account types and asset types. */
export const HOLDING_ICONS = {
  checking: Landmark,
  savings: PiggyBank,
  investment: TrendingUp,
  crypto: Bitcoin,
  loan: HandCoins,
  real_estate: Home,
  vehicle: Car,
  valuable: Gem,
  other: Package,
} satisfies Record<string, LucideIcon>;

/** How a property is used. */
export const PROPERTY_USAGE_ICONS = {
  principal: Home,
  rented_long: KeyRound,
  rented_short: Palmtree,
  vacant: Package,
} satisfies Record<string, LucideIcon>;

/** Transaction categories, by the name stored in the database (`backend/src/categorizer.ts`). */
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  'alimentation': ShoppingCart,
  'logement': Home,
  'loyer': KeyRound,
  'location courte durée': Home,
  'pension': HeartHandshake,
  'charges/syndic': Building2,
  'électricité': Zap,
  'gaz': Flame,
  'eau': Droplet,
  'énergie': Zap,
  'assurance': ShieldCheck,
  'assurance emprunteur': ShieldCheck,
  'prêt': HandCoins,
  'telecom': Smartphone,
  'impôts': Landmark,
  'logiciels pro': Laptop,
  'hébergement': Server, // no longer offered; may still be saved on a transaction
  'frais bancaires': CreditCard,
  'auto': Car,
  'transport': TrainFront,
  'loisirs': Clapperboard,
  'shopping': ShoppingBag,
  'santé': Stethoscope,
  'investissement': TrendingUp,
  'immobilier': Home,
  'juridique': Scale,
  'services': FileText,
  'virement': ArrowLeftRight,
  'retrait': Wallet,
  'prélèvement': ClipboardList,
  // Names used by the reports and the demo data.
  'courses': ShoppingCart,
  'assurances': ShieldCheck,
  'logiciels': Laptop,
  'matériel': Laptop,
  'fournitures': Package,
  'déplacements': TrainFront,
  'salaire': Banknote,
  'salaires': Banknote,
  'charges sociales': Landmark,
  'services extérieurs': FileText,
};

export function categoryIcon(category: string | null | undefined): LucideIcon {
  return (category && CATEGORY_ICONS[category.toLowerCase()]) || CircleHelp;
}
