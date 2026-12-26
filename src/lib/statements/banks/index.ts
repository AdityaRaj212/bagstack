import type { BankProfile } from '../types';
import { axis } from './axis';
import { hdfc } from './hdfc';
import { icici } from './icici';
import { kotak } from './kotak';
import { sbi } from './sbi';

/** Every bank the parser knows. To support another one, describe it in a file like these and add it here. */
export const BANKS: BankProfile[] = [sbi, hdfc, icici, axis, kotak];
