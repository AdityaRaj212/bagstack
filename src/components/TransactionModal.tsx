'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '@/context/AppContext';
import { formatMoney, toMinorUnits } from '@/lib/money';
import { transferAccounts } from '@/lib/transfer-accounts';
import { Check, ChevronDown, Loader2, Plus, Trash2, X } from 'lucide-react';
import { PayeeTagManagerModal } from './PayeeTagManagerModal';
import { ModernDatePicker } from './ModernDatePicker';
import { Dot, Field, Modal, Notice, Popover, Segmented } from './ui';
import { formatDateDMY, toDateKey } from '@/lib/date';

interface Account {
  id: string;
  name: string;
  type: string;
  current_balance: number;
  color: string;
  is_default?: boolean | number;
  isLiability?: boolean;
  totalDebt?: number;
}

interface Category {
  id: string;
  name: string;
  type: string;
  icon: string;
  color: string;
  subcategories?: Category[];
}

interface MerchantItem {
  id: string;
  name: string;
  default_category_id?: string;
}

interface TagItem {
  id: string;
  name: string;
  color: string;
  transaction_count?: number;
}

import { evaluateAmountInput, formatIndianNumberString, AmountEvaluation } from '@/lib/amount-evaluator';
export { evaluateAmountInput, formatIndianNumberString };
export type { AmountEvaluation };

interface ListOption {
  key: string;
  label: React.ReactNode;
  detail?: React.ReactNode;
  color?: string;
  indent?: boolean;
  /** Makes a new entry instead of picking one. */
  isNew?: boolean;
  selected?: boolean;
  pick: () => void;
}

/** The suggestions under a search field. The field keeps the focus and moves `active` with the arrow keys. */
const OptionList: React.FC<{
  id: string;
  label: string;
  anchor: React.RefObject<HTMLElement | null>;
  options: ListOption[];
  active: number;
  onActive: (index: number) => void;
  onClose: () => void;
  empty: React.ReactNode;
  footer?: React.ReactNode;
}> = ({ id, label, anchor, options, active, onActive, onClose, empty, footer }) => {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <Popover anchor={anchor} onClose={onClose} matchWidth>
      <div ref={list} id={id} role="listbox" aria-label={label} className="option-list">
        {options.length === 0 && <div className="small muted" style={{ padding: '0.5rem 0.625rem' }}>{empty}</div>}
        {options.map((option, index) => (
          <div
            key={option.key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={Boolean(option.selected)}
            className={`combobox-item ${index === active ? 'active' : ''}`}
            style={option.indent ? { paddingLeft: '1.5rem' } : undefined}
            onMouseEnter={() => onActive(index)}
            // Before the field loses the focus
            onMouseDown={event => { event.preventDefault(); option.pick(); }}
          >
            {option.isNew ? <Plus size={14} aria-hidden /> : option.color !== undefined && <Dot color={option.color} />}
            <span className="truncate" style={{ flex: 1 }}>{option.label}</span>
            {option.detail && <span className="small muted num">{option.detail}</span>}
            {option.selected && <Check size={14} aria-hidden />}
          </div>
        ))}
      </div>
      {footer}
    </Popover>
  );
};

const UNSAVED_SPLITS = () => [
  { categoryId: '', amountStr: '', notes: '' },
  { categoryId: '', amountStr: '', notes: '' },
];

export const TransactionModal = () => {
  const {
    isTransactionModalOpen,
    closeTransactionModal,
    transactionModalType,
    preselectedAccountId,
    showToast,
    triggerRefresh,
    editingTransaction,
    openCategoryModal,
    isCategoryModalOpen,
  } = useApp();

  const [type, setType] = useState<'expense' | 'income' | 'transfer'>(transactionModalType);
  const [amountStr, setAmountStr] = useState('');
  const [accountId, setAccountId] = useState('');
  const [destinationAccountId, setDestinationAccountId] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState(toDateKey(new Date()));
  const [notes, setNotes] = useState('');

  // Merchants & Tags
  const [merchantsList, setMerchantsList] = useState<MerchantItem[]>([]);
  const [merchantDropdownOpen, setMerchantDropdownOpen] = useState(false);
  const [allTags, setAllTags] = useState<TagItem[]>([]);
  const [selectedTags, setSelectedTags] = useState<TagItem[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [tagDropdownOpen, setTagDropdownOpen] = useState(false);
  const [showManageModal, setShowManageModal] = useState(false);
  const [manageInitialTab, setManageInitialTab] = useState<'payees' | 'tags'>('payees');

  // Splits
  const [showSplits, setShowSplits] = useState(false);
  const [splits, setSplits] = useState<Array<{ categoryId: string; amountStr: string; notes: string }>>(UNSAVED_SPLITS);

  // Accounts & Categories
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categoryTree, setCategoryTree] = useState<Category[]>([]);
  const [categorySearch, setCategorySearch] = useState('');
  const [categoryDropdownOpen, setCategoryDropdownOpen] = useState(false);
  const [pendingKeepOpen, setPendingKeepOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<any>(null);

  // Keyboard navigation indices
  const [merchantSelectedIndex, setMerchantSelectedIndex] = useState(0);
  const [categorySelectedIndex, setCategorySelectedIndex] = useState(0);
  const [tagSelectedIndex, setTagSelectedIndex] = useState(0);

  const merchantRef = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const categoryRef = useRef<HTMLDivElement>(null);
  const categoryInputRef = useRef<HTMLInputElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);

  const amountEvaluation = React.useMemo(() => evaluateAmountInput(amountStr), [amountStr]);

  const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const rawVal = input.value;
    const caretPos = input.selectionStart || 0;

    // Count non-comma characters before caret
    const nonCommasBefore = rawVal.substring(0, caretPos).replace(/,/g, '').length;

    // Restrict strictly to numbers, decimal point, +, -, and spaces
    const clean = rawVal.replace(/[^0-9.+\-\s]/g, '');
    const formatted = formatIndianNumberString(clean);
    setAmountStr(formatted);
    setDuplicateWarning(null); // it was about the amount before

    // Maintain accurate caret position after comma insertion/removal
    requestAnimationFrame(() => {
      if (!amountInputRef.current) return;
      let newPos = 0;
      let count = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (count >= nonCommasBefore) break;
        if (formatted[i] !== ',') count++;
        newPos = i + 1;
      }
      amountInputRef.current.setSelectionRange(newPos, newPos);
    });
  };

  const handleAppendOperator = (op: '+' | '-') => {
    setAmountStr(prev => {
      const trimmed = prev.trim();
      if (!trimmed) return '';
      if (/[+\-]$/.test(trimmed)) {
        return trimmed.slice(0, -1).trim() + ` ${op} `;
      }
      return `${trimmed} ${op} `;
    });
    setTimeout(() => amountInputRef.current?.focus(), 20);
  };

  const handleQuickAddAmount = (val: number) => {
    setAmountStr(prev => {
      const trimmed = prev.trim();
      if (!trimmed || trimmed === '0') return formatIndianNumberString(val.toString());
      if (/[+\-]$/.test(trimmed)) {
        return formatIndianNumberString(`${trimmed} ${val}`);
      }
      return formatIndianNumberString(`${trimmed} + ${val}`);
    });
    setTimeout(() => amountInputRef.current?.focus(), 20);
  };

  const loadMerchantsAndTags = async () => {
    try {
      const [merchRes, tagsRes] = await Promise.all([
        fetch('/api/merchants').then(r => r.json()),
        fetch('/api/tags').then(r => r.json()),
      ]);
      if (merchRes.merchants) setMerchantsList(merchRes.merchants);
      if (tagsRes.tags) setAllTags(tagsRes.tags);
    } catch {
      // Non-critical fallback
    }
  };

  useEffect(() => {
    if (isTransactionModalOpen) {
      if (editingTransaction) {
        setType(editingTransaction.type || 'expense');
        setAmountStr(formatIndianNumberString((editingTransaction.amount / 100).toString()));
        const { from, to } = transferAccounts(editingTransaction);
        setAccountId(from);
        setDestinationAccountId(to);
        setMerchantName(editingTransaction.merchant_name || '');
        setCategoryId(editingTransaction.category_id || '');
        setCategorySearch('');
        setCategoryDropdownOpen(false);
        setPendingKeepOpen(false);
        setNotes(editingTransaction.notes || '');
        setSelectedTags(editingTransaction.tags?.map((t: string) => ({ id: t, name: t, color: '#3B82F6' })) || []);
        setTagInput('');
        setDuplicateWarning(null);
        setDate(editingTransaction.date || toDateKey(new Date()));
        if (editingTransaction.splits && editingTransaction.splits.length > 0) {
          setSplits(editingTransaction.splits.map((s: any) => ({
            categoryId: s.category_id,
            amountStr: (s.amount / 100).toString(),
            notes: s.notes || '',
          })));
          setShowSplits(true);
        } else {
          setShowSplits(false);
          setSplits(UNSAVED_SPLITS());
        }
      } else {
        setType(transactionModalType);
        setAmountStr('');
        setMerchantName('');
        setCategoryId('');
        setCategorySearch('');
        setCategoryDropdownOpen(false);
        setPendingKeepOpen(false);
        setNotes('');
        setSelectedTags([]);
        setTagInput('');
        setShowSplits(false);
        setDuplicateWarning(null);
        setDate(toDateKey(new Date()));
        setSplits(UNSAVED_SPLITS());
      }

      // Fetch accounts and categories
      fetch('/api/accounts')
        .then(r => r.json())
        .then(d => {
          if (d.accounts) {
            setAccounts(d.accounts);
            if (!editingTransaction) {
              if (preselectedAccountId) {
                setAccountId(preselectedAccountId);
              } else {
                const defaultAcc = d.accounts.find((a: any) => Boolean(a.is_default)) || d.accounts[0];
                if (defaultAcc) {
                  setAccountId(defaultAcc.id);
                  const otherAcc = d.accounts.find((a: any) => a.id !== defaultAcc.id);
                  if (otherAcc) setDestinationAccountId(otherAcc.id);
                }
              }
            }
          }
        });

      fetch('/api/categories')
        .then(r => r.json())
        .then(d => {
          if (d.tree) setCategoryTree(d.tree);
        });

      loadMerchantsAndTags();
    }
  }, [isTransactionModalOpen, transactionModalType, preselectedAccountId, editingTransaction]);

  // Helper to find selected category object across tree
  const selectedCategory = React.useMemo(() => {
    if (!categoryId) return null;
    for (const parent of categoryTree) {
      if (parent.id === categoryId) {
        return { ...parent, fullName: parent.name, isParent: true };
      }
      if (parent.subcategories) {
        for (const sub of parent.subcategories) {
          if (sub.id === categoryId) {
            return { ...sub, parentName: parent.name, fullName: `${parent.name} › ${sub.name}`, isParent: false };
          }
        }
      }
    }
    return null;
  }, [categoryId, categoryTree]);

  // Filter category tree for searchable dropdown
  const filteredCategories = React.useMemo(() => {
    const query = categorySearch.trim().toLowerCase();
    
    // Filter by type if applicable (expense or income)
    const typeMatchingParents = categoryTree.filter(cat => {
      if (type === 'transfer') return true;
      return !cat.type || cat.type === type;
    });

    if (!query) {
      return typeMatchingParents;
    }

    // When searching, filter both parents and subcategories
    const result: Array<Category & { subcategories?: Category[] }> = [];

    for (const parent of typeMatchingParents) {
      const parentMatches = parent.name.toLowerCase().includes(query);
      const matchingSubs = (parent.subcategories || []).filter(sub =>
        sub.name.toLowerCase().includes(query) || parentMatches
      );

      if (parentMatches || matchingSubs.length > 0) {
        result.push({
          ...parent,
          subcategories: matchingSubs,
        });
      }
    }

    return result;
  }, [categoryTree, categorySearch, type]);

  // Auto suggest category on merchant selection
  const selectMerchant = async (name: string, defaultCatId?: string) => {
    setMerchantName(name);
    setMerchantDropdownOpen(false);

    if (defaultCatId && !categoryId) {
      setCategoryId(defaultCatId);
      setCategorySearch('');
      return;
    }

    if (!categoryId) {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(name)}`);
        const data = await res.json();
        if (data.results?.transactions?.length > 0) {
          const lastTx = data.results.transactions[0];
          if (lastTx.category_id) {
            setCategoryId(lastTx.category_id);
            setCategorySearch('');
          }
        }
      } catch {
        // Ignore background suggestion error
      }
    }
  };

  const handleAddTag = async (tagItem: TagItem) => {
    if (!selectedTags.some(t => t.name.toLowerCase() === tagItem.name.toLowerCase())) {
      setSelectedTags(prev => [...prev, tagItem]);
    }
    setTagInput('');
    setTagDropdownOpen(false);
  };

  const handleCreateAndAddTag = async (tagName: string) => {
    const cleanName = tagName.replace(/^#/, '').trim();
    if (!cleanName) return;

    // Check if tag already exists in allTags
    const existing = allTags.find(t => t.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      handleAddTag(existing);
      return;
    }

    try {
      const colors = ['#3B82F6', '#10B981', '#8B5CF6', '#F59E0B', '#EF4444', '#EC4899', '#06B6D4'];
      const randomColor = colors[Math.floor(Math.random() * colors.length)];
      const res = await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: cleanName, color: randomColor }),
      });
      const data = await res.json();
      if (res.ok && data.tag) {
        setAllTags(prev => [...prev, data.tag]);
        setSelectedTags(prev => [...prev, data.tag]);
      } else {
        // Fallback local tag
        setSelectedTags(prev => [...prev, { id: cleanName, name: cleanName, color: randomColor }]);
      }
    } catch {
      setSelectedTags(prev => [...prev, { id: cleanName, name: cleanName, color: '#3B82F6' }]);
    }
    setTagInput('');
    setTagDropdownOpen(false);
  };

  const handleRemoveTag = (tagName: string) => {
    setSelectedTags(prev => prev.filter(t => t.name !== tagName));
  };

  // Quick Date Helpers
  const setDateToday = () => setDate(toDateKey(new Date()));
  const setDateYesterday = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    setDate(toDateKey(d));
  };

  const handleAddSplit = () => {
    setSplits(prev => [...prev, { categoryId: '', amountStr: '', notes: '' }]);
  };

  const handleRemoveSplit = (idx: number) => {
    setSplits(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSplitChange = (idx: number, field: string, val: string) => {
    setSplits(prev => {
      const next = [...prev];
      (next[idx] as any)[field] = val;
      return next;
    });
  };

  const handleSubmit = async (confirmDup = false, keepOpen = false) => {
    if (loading) return;
    if (!amountEvaluation.isValid || !amountEvaluation.isPositive) {
      showToast(amountEvaluation.errorMessage || 'Enter an amount above zero', 'error');
      return;
    }

    const resolvedAmountStr = amountEvaluation.value.toString();
    const minorAmount = toMinorUnits(resolvedAmountStr);
    if (minorAmount <= 0) {
      showToast('Enter an amount above zero', 'error');
      return;
    }
    if (!accountId) {
      showToast('Choose an account', 'error');
      return;
    }

    if (type === 'transfer') {
      if (!destinationAccountId) {
        showToast('Choose the account the money goes to', 'error');
        return;
      }
      if (accountId === destinationAccountId) {
        showToast('Choose two different accounts', 'error');
        return;
      }
    }

    // Process splits if active
    let formattedSplits: any[] = [];
    if (showSplits) {
      formattedSplits = splits.map(s => ({
        categoryId: s.categoryId || categoryId,
        amount: toMinorUnits(s.amountStr),
        notes: s.notes,
      }));
      const splitTotal = formattedSplits.reduce((sum, s) => sum + s.amount, 0);
      if (splitTotal !== minorAmount) {
        showToast(`The splits add up to ${formatMoney(splitTotal)}, but the total is ${formatMoney(minorAmount)}`, 'error');
        return;
      }
    }

    setLoading(true);
    setPendingKeepOpen(keepOpen);

    try {
      if (editingTransaction) {
        const res = await fetch('/api/transactions', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: editingTransaction.id,
            accountId,
            destinationAccountId: type === 'transfer' ? destinationAccountId : undefined,
            type,
            amount: minorAmount,
            date,
            merchantName: merchantName.trim() || undefined,
            categoryId: categoryId || undefined,
            notes: notes.trim() || undefined,
            splits: showSplits ? formattedSplits : undefined,
            tags: selectedTags.map(t => t.name),
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error);

        triggerRefresh();
        showToast('Transaction updated');
        closeTransactionModal();
        return;
      }

      // Immediately cache any newly typed payee locally so subsequent transactions recognize it right away
      const trimmedMerchant = merchantName.trim();
      if (trimmedMerchant) {
        setMerchantsList(prev => {
          if (prev.some(m => m.name.toLowerCase() === trimmedMerchant.toLowerCase())) return prev;
          return [{ id: `mer_${Date.now()}`, name: trimmedMerchant, default_category_id: categoryId || undefined }, ...prev];
        });
      }

      if (type === 'transfer') {
        const res = await fetch('/api/transfers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fromAccountId: accountId,
            toAccountId: destinationAccountId,
            amount: minorAmount,
            date,
            notes,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);

        triggerRefresh();

        if (keepOpen) {
          showToast(`Transfer of ${formatMoney(minorAmount)} saved. The next one starts on ${formatDateDMY(date)}.`);
          setAmountStr('');
          setNotes('');
          loadMerchantsAndTags();
          setTimeout(() => {
            amountInputRef.current?.focus();
          }, 50);
        } else {
          showToast(`Transfer of ${formatMoney(minorAmount)} saved`);
          closeTransactionModal();
        }
      } else {
        const res = await fetch('/api/transactions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accountId,
            type,
            amount: minorAmount,
            date,
            merchantName: merchantName.trim() || undefined,
            categoryId: categoryId || undefined,
            notes: notes.trim() || undefined,
            splits: showSplits ? formattedSplits : undefined,
            tags: selectedTags.map(t => t.name),
            checkDuplicate: !confirmDup,
            confirmedDuplicate: confirmDup,
          }),
        });

        const data = await res.json();
        if (res.status === 409 && data.duplicateWarning) {
          setDuplicateWarning(data.duplicateWarning);
          setLoading(false);
          return;
        }

        if (!res.ok) throw new Error(data.error);

        triggerRefresh();

        if (keepOpen) {
          showToast(`${type === 'expense' ? 'Expense' : 'Income'} of ${formatMoney(minorAmount)} saved. The next one starts on ${formatDateDMY(date)}.`);
          // Clear inputs for next transaction
          setAmountStr('');
          setMerchantName('');
          setCategoryId('');
          setCategorySearch('');
          setSelectedTags([]);
          setTagInput('');
          setNotes('');
          setSplits(UNSAVED_SPLITS());
          // Reload merchants so autocomplete has fresh database records
          loadMerchantsAndTags();
          setTimeout(() => {
            amountInputRef.current?.focus();
          }, 50);
        } else {
          showToast(`${type === 'expense' ? 'Expense' : 'Income'} of ${formatMoney(minorAmount)} saved`);
          closeTransactionModal();
        }
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to save transaction', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Filtered lists for comboboxes
  const filteredMerchants = merchantsList.filter(m =>
    m.name.toLowerCase().includes(merchantName.toLowerCase())
  );
  const exactMerchantMatch = merchantsList.some(
    m => m.name.toLowerCase() === merchantName.trim().toLowerCase()
  );

  const availableTags = allTags.filter(
    t =>
      !selectedTags.some(sel => sel.name.toLowerCase() === t.name.toLowerCase()) &&
      t.name.toLowerCase().includes(tagInput.toLowerCase().replace(/^#/, ''))
  );
  const exactTagMatch = allTags.some(
    t => t.name.toLowerCase() === tagInput.trim().toLowerCase().replace(/^#/, '')
  );

  // Merchant Combobox Options
  const merchantOptions = React.useMemo(() => {
    const opts: Array<{ type: 'add' | 'existing'; name: string; defaultCategoryId?: string; id?: string }> = [];
    if (merchantName.trim() && !exactMerchantMatch) {
      opts.push({ type: 'add', name: merchantName.trim() });
    }
    for (const m of filteredMerchants) {
      opts.push({ type: 'existing', name: m.name, defaultCategoryId: m.default_category_id, id: m.id });
    }
    return opts;
  }, [merchantName, exactMerchantMatch, filteredMerchants]);

  // Flattened categories for keyboard navigation
  const flattenedCategories = React.useMemo(() => {
    const list: Array<{ id: string; name: string; fullName: string; isParent: boolean; color?: string }> = [];
    for (const parent of filteredCategories) {
      list.push({
        id: parent.id,
        name: parent.name,
        fullName: parent.name,
        isParent: true,
        color: parent.color,
      });
      if (parent.subcategories) {
        for (const sub of parent.subcategories) {
          list.push({
            id: sub.id,
            name: sub.name,
            fullName: `${parent.name} › ${sub.name}`,
            isParent: false,
            color: sub.color || parent.color,
          });
        }
      }
    }
    return list;
  }, [filteredCategories]);

  // Tag Combobox Options
  const tagOptions = React.useMemo(() => {
    const opts: Array<{ type: 'create' | 'existing'; name: string; tag?: TagItem; id?: string }> = [];
    if (tagInput.trim() && !exactTagMatch) {
      opts.push({ type: 'create', name: tagInput.trim().replace(/^#/, '') });
    }
    for (const t of availableTags) {
      opts.push({ type: 'existing', name: t.name, tag: t, id: t.id });
    }
    return opts;
  }, [tagInput, exactTagMatch, availableTags]);

  useEffect(() => {
    setMerchantSelectedIndex(0);
  }, [merchantName]);

  // A main category is listed above the subcategory that matched, so start on the match itself
  useEffect(() => {
    const query = categorySearch.trim().toLowerCase();
    setCategorySelectedIndex(query ? Math.max(0, flattenedCategories.findIndex(cat => cat.name.toLowerCase().includes(query))) : 0);
  }, [categorySearch, flattenedCategories]);

  useEffect(() => {
    setTagSelectedIndex(0);
  }, [tagInput]);

  // Global Ctrl/Cmd + Enter to save transaction
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && isTransactionModalOpen && !showManageModal && !isCategoryModalOpen) {
        e.preventDefault();
        handleSubmit(false, false);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isTransactionModalOpen, showManageModal, isCategoryModalOpen, handleSubmit]);

  if (!isTransactionModalOpen) return null;

  const pickCategory = (id: string) => {
    setCategoryId(id);
    setCategorySearch('');
    setCategoryDropdownOpen(false);
  };

  const addCategory = () => {
    setCategoryDropdownOpen(false);
    setCategorySearch('');
    openCategoryModal(type === 'income' ? 'income' : 'expense', undefined, categorySearch.trim(), false, newCat => {
      fetch('/api/categories')
        .then(r => r.json())
        .then(d => {
          if (d.tree) setCategoryTree(d.tree);
          if (newCat?.id) setCategoryId(newCat.id);
        });
    });
  };

  const merchantListOptions: ListOption[] = merchantOptions.map(opt => opt.type === 'add'
    ? { key: 'add-payee', isNew: true, label: <>Add “{opt.name}”</>, pick: () => selectMerchant(opt.name) }
    : { key: opt.id || opt.name, label: opt.name, selected: merchantName.trim().toLowerCase() === opt.name.toLowerCase(), pick: () => selectMerchant(opt.name, opt.defaultCategoryId) });

  const categoryListOptions: ListOption[] = flattenedCategories.map(cat => ({
    key: cat.id,
    label: cat.name,
    detail: categorySearch && !cat.isParent ? cat.fullName.split(' › ')[0] : undefined,
    color: cat.color ?? '',
    indent: !cat.isParent,
    selected: categoryId === cat.id,
    pick: () => pickCategory(cat.id),
  }));

  const tagListOptions: ListOption[] = tagOptions.map(opt => opt.type === 'create'
    ? { key: 'create-tag', isNew: true, label: <>Create “{opt.name}”</>, pick: () => handleCreateAndAddTag(opt.name) }
    : { key: opt.id || opt.name, label: opt.name, color: opt.tag?.color ?? '', detail: opt.tag?.transaction_count || undefined, pick: () => { if (opt.tag) handleAddTag(opt.tag); } });

  /** Arrow keys, Enter and Tab for a field with a list under it. Returns true when the key was used. */
  const listKeys = (
    e: React.KeyboardEvent,
    { open, setOpen, options, index, setIndex }: { open: boolean; setOpen: (open: boolean) => void; options: ListOption[]; index: number; setIndex: React.Dispatch<React.SetStateAction<number>> }
  ): boolean => {
    if (e.metaKey || e.ctrlKey) return false; // saves the transaction
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setIndex(i => (e.key === 'ArrowDown' ? Math.min(i + 1, options.length - 1) : Math.max(i - 1, 0)));
      return true;
    }
    if (e.key === 'Tab') setOpen(false);
    if (e.key === 'Enter' && open && options[index]) {
      e.preventDefault();
      options[index].pick();
      return true;
    }
    return false;
  };

  const comboProps = (id: string, open: boolean, index: number) => ({
    role: 'combobox',
    autoComplete: 'off',
    'aria-expanded': open,
    'aria-controls': `${id}-list`,
    'aria-activedescendant': open ? `${id}-list-${index}` : undefined,
  });

  const accountOptions = accounts.map(acc => {
    const balance = acc.isLiability ? (acc.totalDebt ?? acc.current_balance) : acc.current_balance;
    return (
      <option key={acc.id} value={acc.id}>
        {acc.name} ({acc.isLiability ? `owes ${formatMoney(balance)}` : formatMoney(balance)})
      </option>
    );
  });

  const sumIsWrong = amountEvaluation.hasExpression && !(amountEvaluation.isValid && amountEvaluation.isPositive);
  const total = amountEvaluation.isValid && amountEvaluation.isPositive ? toMinorUnits(amountEvaluation.value.toString()) : 0;
  const unsplit = total - splits.reduce((sum, split) => sum + toMinorUnits(split.amountStr || '0'), 0);

  return (
    <>
      <Modal
        title={editingTransaction ? 'Edit transaction' : 'Add transaction'}
        busy={loading}
        onClose={closeTransactionModal}
        onSubmit={e => { e.preventDefault(); handleSubmit(false, false); }}
        footer={
          <>
            {!editingTransaction && (
              <button type="button" className="btn-secondary" onClick={() => handleSubmit(false, true)} disabled={loading} title="Saves this one and keeps the form open with the same date">
                Save and add another
              </button>
            )}
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading && <Loader2 size={15} className="animate-spin" aria-hidden />}
              {editingTransaction ? 'Save changes' : type === 'transfer' ? 'Save transfer' : `Save ${type}`}
            </button>
          </>
        }
      >
        <div className="form">
          <Segmented
            block
            label="Type"
            value={type}
            onChange={setType}
            options={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }, { value: 'transfer', label: 'Transfer' }]}
          />

          <div className="form-group">
            <div className="spread">
              <label className="form-label" htmlFor="tx-amount">Amount</label>
              <div className="cluster" style={{ gap: '0.125rem' }}>
                <button type="button" className="btn-ghost btn-sm" onClick={() => handleAppendOperator('+')} aria-label="Plus" title="Add another amount">+</button>
                <button type="button" className="btn-ghost btn-sm" onClick={() => handleAppendOperator('-')} aria-label="Minus" title="Subtract an amount">−</button>
                <button type="button" className="btn-ghost btn-sm num" onClick={() => handleQuickAddAmount(100)}>+100</button>
                <button type="button" className="btn-ghost btn-sm num" onClick={() => handleQuickAddAmount(500)}>+500</button>
              </div>
            </div>
            <div className="input-money input-money-lg">
              <span aria-hidden>₹</span>
              <input
                id="tx-amount"
                ref={amountInputRef}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                autoFocus
                placeholder="0"
                aria-invalid={sumIsWrong || undefined}
                value={amountStr}
                onChange={handleAmountChange}
                onBlur={() => {
                  if (amountEvaluation.hasExpression && amountEvaluation.isValid && amountEvaluation.isPositive) {
                    setAmountStr(formatIndianNumberString(amountEvaluation.value.toString()));
                  }
                }}
              />
            </div>
            {amountEvaluation.hasExpression ? (
              sumIsWrong
                ? <div className="form-error">{amountEvaluation.errorMessage || 'The sum must be above zero'}</div>
                : <div className="form-hint num" role="status">= {formatMoney(total)}</div>
            ) : (
              <div className="form-hint">You can type a sum, such as 1200 + 450 − 50</div>
            )}
          </div>

          {duplicateWarning && (
            <Notice tone="warning" role="alert" title="This may be a duplicate">
              <p>A matching transaction of {formatMoney(total)} was recorded within the last 48 hours.</p>
              <div className="cluster" style={{ marginTop: '0.625rem' }}>
                <button type="button" className="btn-secondary btn-sm" onClick={() => handleSubmit(true, pendingKeepOpen)}>Keep both</button>
                <button type="button" className="btn-ghost btn-sm" onClick={() => setDuplicateWarning(null)}>Don’t add it</button>
              </div>
            </Notice>
          )}

          {type === 'transfer' ? (
            <div className="form-row">
              <Field label="From">
                <select className="form-select" value={accountId} onChange={e => setAccountId(e.target.value)}>{accountOptions}</select>
              </Field>
              <Field label="To">
                <select className="form-select" value={destinationAccountId} onChange={e => setDestinationAccountId(e.target.value)}>{accountOptions}</select>
              </Field>
            </div>
          ) : (
            <>
              <div className={showSplits ? undefined : 'form-row'}>
                <div className="form-group">
                  <div className="spread">
                    <label className="form-label" htmlFor="tx-payee">{type === 'income' ? 'Received from' : 'Paid to'}</label>
                    <button type="button" className="link small" onClick={() => { setManageInitialTab('payees'); setShowManageModal(true); }}>Manage</button>
                  </div>
                  <div ref={merchantRef}>
                    <input
                      id="tx-payee"
                      type="text"
                      className="form-input"
                      {...comboProps('tx-payee', merchantDropdownOpen, merchantSelectedIndex)}
                      value={merchantName}
                      onChange={e => { setMerchantName(e.target.value); setMerchantDropdownOpen(true); }}
                      onClick={() => setMerchantDropdownOpen(true)}
                      onKeyDown={e => listKeys(e, { open: merchantDropdownOpen, setOpen: setMerchantDropdownOpen, options: merchantListOptions, index: merchantSelectedIndex, setIndex: setMerchantSelectedIndex })}
                      placeholder="Search or add"
                    />
                  </div>
                  {merchantDropdownOpen && (
                    <OptionList id="tx-payee-list" label="Payees" anchor={merchantRef} options={merchantListOptions} active={merchantSelectedIndex} onActive={setMerchantSelectedIndex} onClose={() => setMerchantDropdownOpen(false)} empty="No payees yet. Type a name to add one." />
                  )}
                </div>

                {!showSplits && (
                  <div className="form-group">
                    <div className="spread">
                      <label className="form-label" htmlFor="tx-category">Category</label>
                      <button type="button" className="link small" onClick={() => setShowSplits(true)}>Split</button>
                    </div>
                    <div ref={categoryRef} className="combobox-container">
                      <input
                        id="tx-category"
                        ref={categoryInputRef}
                        type="text"
                        className="form-input"
                        style={{ paddingRight: '3.75rem' }}
                        {...comboProps('tx-category', categoryDropdownOpen, categorySelectedIndex)}
                        placeholder={selectedCategory ? selectedCategory.fullName : 'Search'}
                        value={categoryDropdownOpen ? categorySearch : (selectedCategory ? selectedCategory.fullName : '')}
                        onChange={e => { setCategorySearch(e.target.value); setCategoryDropdownOpen(true); }}
                        onFocus={e => e.target.select()} // so that typing starts a new search
                        onClick={() => setCategoryDropdownOpen(true)}
                        onKeyDown={e => listKeys(e, { open: categoryDropdownOpen, setOpen: setCategoryDropdownOpen, options: categoryListOptions, index: categorySelectedIndex, setIndex: setCategorySelectedIndex })}
                      />
                      <div className="input-actions">
                        {categoryId && (
                          <button type="button" aria-label="Clear category" onClick={() => { setCategoryId(''); setCategorySearch(''); categoryInputRef.current?.focus(); }}><X size={14} /></button>
                        )}
                        <button type="button" tabIndex={-1} aria-label="Show categories" onClick={() => { if (!categoryDropdownOpen) categoryInputRef.current?.focus(); setCategoryDropdownOpen(open => !open); }}><ChevronDown size={16} /></button>
                      </div>
                    </div>
                    {categoryDropdownOpen && (
                      <OptionList
                        id="tx-category-list"
                        label="Categories"
                        anchor={categoryRef}
                        options={categoryListOptions}
                        active={categorySelectedIndex}
                        onActive={setCategorySelectedIndex}
                        onClose={() => setCategoryDropdownOpen(false)}
                        empty={<>No category matches “{categorySearch}”.</>}
                        footer={
                          <button type="button" className="menu-item option-list-foot" onMouseDown={e => { e.preventDefault(); addCategory(); }}>
                            <Plus size={14} aria-hidden /> {categorySearch.trim() ? `Create “${categorySearch.trim()}”` : 'New category'}
                          </button>
                        }
                      />
                    )}
                  </div>
                )}
              </div>

              {showSplits && (
                <fieldset className="form-section">
                  <legend className="sr-only">Split between categories</legend>
                  <div className="spread">
                    <span className="form-label">Split between categories</span>
                    <button type="button" className="link small" onClick={() => setShowSplits(false)}>Don’t split</button>
                  </div>
                  {splits.map((split, idx) => (
                    <div key={idx} className="cluster" style={{ flexWrap: 'nowrap' }}>
                      <select className="form-select" aria-label={`Category of split ${idx + 1}`} style={{ flex: 2, minWidth: 0 }} value={split.categoryId} onChange={e => handleSplitChange(idx, 'categoryId', e.target.value)}>
                        <option value="">Category</option>
                        {categoryTree.map(cat => (
                          <optgroup key={cat.id} label={cat.name}>
                            <option value={cat.id}>{cat.name}</option>
                            {cat.subcategories?.map(sub => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                          </optgroup>
                        ))}
                      </select>
                      <input type="text" inputMode="decimal" className="form-input num" aria-label={`Amount of split ${idx + 1}`} style={{ flex: 1, minWidth: 0 }} value={split.amountStr} onChange={e => handleSplitChange(idx, 'amountStr', e.target.value)} placeholder="Amount" />
                      {splits.length > 2 && (
                        <button type="button" className="btn-icon" aria-label={`Remove split ${idx + 1}`} onClick={() => handleRemoveSplit(idx)}><Trash2 size={16} /></button>
                      )}
                    </div>
                  ))}
                  <div className="spread">
                    <button type="button" className="link small" onClick={handleAddSplit}>Add another split</button>
                    {total > 0 && (
                      <span className={`small num ${unsplit === 0 ? 'muted' : 'warn'}`} role="status">
                        {unsplit === 0 ? 'Adds up to the total' : unsplit > 0 ? `${formatMoney(unsplit)} left to split` : `${formatMoney(-unsplit)} too much`}
                      </span>
                    )}
                  </div>
                </fieldset>
              )}
            </>
          )}

          <div className={type === 'transfer' ? undefined : 'form-row form-row-stack'}>
            {type !== 'transfer' && (
              <Field label="Account">
                <select className="form-select" value={accountId} onChange={e => setAccountId(e.target.value)}>{accountOptions}</select>
              </Field>
            )}
            <Field
              label="Date"
              action={
                <span className="cluster small" style={{ gap: '0.625rem' }}>
                  <button type="button" className="link" onClick={setDateToday}>Today</button>
                  <button type="button" className="link" onClick={setDateYesterday}>Yesterday</button>
                </span>
              }
            >
              <ModernDatePicker value={date} onChange={setDate} required />
            </Field>
          </div>

          <div className="form-group">
            <div className="spread">
              <label className="form-label" htmlFor="tx-tags">Tags</label>
              <button type="button" className="link small" onClick={() => { setManageInitialTab('tags'); setShowManageModal(true); }}>Manage</button>
            </div>
            <div ref={tagRef} className="form-input tag-input">
              {selectedTags.map(tag => (
                <span key={tag.name} className="tag-chip">
                  <Dot color={tag.color} />
                  {tag.name}
                  <button type="button" className="tag-chip-remove" aria-label={`Remove tag ${tag.name}`} onClick={() => handleRemoveTag(tag.name)}><X size={12} /></button>
                </span>
              ))}
              <input
                id="tx-tags"
                type="text"
                {...comboProps('tx-tags', tagDropdownOpen, tagSelectedIndex)}
                value={tagInput}
                onChange={e => { setTagInput(e.target.value); setTagDropdownOpen(true); }}
                onClick={() => setTagDropdownOpen(true)}
                onKeyDown={e => {
                  if (listKeys(e, { open: tagDropdownOpen, setOpen: setTagDropdownOpen, options: tagListOptions, index: tagSelectedIndex, setIndex: setTagSelectedIndex })) return;
                  if (e.key === 'Enter' && tagInput.trim() && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    handleCreateAndAddTag(tagInput);
                  } else if (e.key === 'Backspace' && !tagInput && selectedTags.length > 0) {
                    handleRemoveTag(selectedTags[selectedTags.length - 1].name);
                  }
                }}
                placeholder={selectedTags.length === 0 ? 'Search or add' : ''}
              />
            </div>
            {tagDropdownOpen && (
              <OptionList id="tx-tags-list" label="Tags" anchor={tagRef} options={tagListOptions} active={tagSelectedIndex} onActive={setTagSelectedIndex} onClose={() => setTagDropdownOpen(false)} empty="Type a name to create a tag." />
            )}
          </div>

          <Field label="Notes">
            <input type="text" className="form-input" value={notes} onChange={e => setNotes(e.target.value)} />
          </Field>
        </div>
      </Modal>

      <PayeeTagManagerModal
        isOpen={showManageModal}
        onClose={() => setShowManageModal(false)}
        initialTab={manageInitialTab}
        onUpdate={loadMerchantsAndTags}
      />
    </>
  );
};
