import React from 'react';
import {
  Activity, ArrowLeftRight, Award, Bike, Briefcase, Car, CarTaxiFront, CirclePlus, Coffee, Coins, CreditCard, CupSoda, FileText, Film, Fuel, Gamepad2, Gift, HeartPulse, House, KeyRound,
  Laptop, Package, Percent, PiggyBank, Pill, Receipt, RotateCcw, Shield, ShieldCheck, Shirt, ShoppingBag, ShoppingCart, Split, Stethoscope, Tag, Target, Ticket, TrainFront, TrendingUp,
  Tv, Utensils, Wallet, Wifi, Wrench, Zap, type LucideIcon,
} from 'lucide-react';

/** The names stored with a category, see the defaults in src/lib/db.ts. */
const ICONS: Record<string, LucideIcon> = {
  activity: Activity, award: Award, bike: Bike, briefcase: Briefcase, car: Car, 'car-taxi': CarTaxiFront, coffee: Coffee, coins: Coins, 'credit-card': CreditCard, 'cup-soda': CupSoda,
  'file-text': FileText, film: Film, fuel: Fuel, gamepad: Gamepad2, gift: Gift, 'heart-pulse': HeartPulse, home: House, key: KeyRound, laptop: Laptop, package: Package, percent: Percent,
  'piggy-bank': PiggyBank, pill: Pill, 'plus-circle': CirclePlus, receipt: Receipt, 'rotate-ccw': RotateCcw, shield: Shield, 'shield-check': ShieldCheck, shirt: Shirt,
  'shopping-bag': ShoppingBag, 'shopping-cart': ShoppingCart, split: Split, stethoscope: Stethoscope, tag: Tag, target: Target, ticket: Ticket, tool: Wrench, train: TrainFront,
  transfer: ArrowLeftRight, 'trending-up': TrendingUp, tv: Tv, utensils: Utensils, wallet: Wallet, wifi: Wifi, wrench: Wrench, zap: Zap,
};

/** A category's own icon on a tint of its own colour. Always next to the name, so it is hidden from screen readers. */
export const CategoryIcon: React.FC<{ icon?: string | null; color?: string | null; size?: number }> = ({ icon, color, size = 36 }) => {
  const Icon = ICONS[icon || ''] ?? Tag;
  return (
    <span className="cat-icon" aria-hidden style={{ width: size, height: size, ...(color ? { '--dot': color } : {}) } as React.CSSProperties}>
      <Icon size={Math.round(size * 0.48)} />
    </span>
  );
};

/** What to draw for a transaction: transfers and splits have no category of their own. */
export const TransactionIcon: React.FC<{ tx: any; size?: number }> = ({ tx, size }) => {
  if (tx.type === 'transfer') return <CategoryIcon icon="transfer" size={size} />;
  if (!tx.category_name) return <CategoryIcon icon={tx.splits?.length ? 'split' : 'tag'} size={size} />;
  return <CategoryIcon icon={tx.category_icon} color={tx.category_color} size={size} />;
};
