'use client';

import React, { useState, useEffect } from 'react';
import { useApp } from '@/context/AppContext';
import { Loader2 } from 'lucide-react';
import { Field, Modal, Notice, Segmented } from './ui';

interface CategoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType?: 'expense' | 'income';
  initialParentId?: string;
  initialName?: string;
  initialIsSubcategory?: boolean;
  onCategoryCreated?: (category: any) => void;
}

const COLORS = [
  { value: '#EF4444', name: 'Red' },
  { value: '#F59E0B', name: 'Amber' },
  { value: '#10B981', name: 'Green' },
  { value: '#06B6D4', name: 'Cyan' },
  { value: '#3B82F6', name: 'Blue' },
  { value: '#6366F1', name: 'Indigo' },
  { value: '#8B5CF6', name: 'Purple' },
  { value: '#EC4899', name: 'Pink' },
  { value: '#14B8A6', name: 'Teal' },
  { value: '#64748B', name: 'Slate' },
];

export const CategoryModal: React.FC<CategoryModalProps> = ({
  isOpen,
  onClose,
  initialType = 'expense',
  initialParentId = '',
  initialName = '',
  initialIsSubcategory = false,
  onCategoryCreated,
}) => {
  const { showToast, triggerRefresh } = useApp();

  const [type, setType] = useState<'expense' | 'income'>(initialType);
  const [isSubcategory, setIsSubcategory] = useState<boolean>(initialIsSubcategory);
  const [parentId, setParentId] = useState<string>(initialParentId);
  const [name, setName] = useState<string>(initialName);
  const [color, setColor] = useState<string>('#3B82F6');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [existingCategories, setExistingCategories] = useState<any[]>([]);

  // Fetch existing categories whenever modal opens
  useEffect(() => {
    if (isOpen) {
      setType(initialType);
      setIsSubcategory(initialIsSubcategory || Boolean(initialParentId));
      setParentId(initialParentId || '');
      setName(initialName || '');
      setColor(initialType === 'income' ? '#10B981' : '#EF4444');
      setError(null);

      fetch('/api/categories')
        .then(res => res.json())
        .then(data => {
          if (data.categories) {
            setExistingCategories(data.categories);
          }
        })
        .catch(() => {});
    }
  }, [isOpen, initialType, initialParentId, initialName, initialIsSubcategory]);

  if (!isOpen) return null;

  // Filter top-level parents matching the selected type
  const parentCandidates = existingCategories.filter(
    c => !c.parent_id && c.type === type
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Give the category a name');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          type,
          isSubcategory,
          parentId: isSubcategory ? (parentId || null) : null,
          icon: 'tag',
          color,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create category');
      }

      const createdCat = data.category;
      if (isSubcategory && !parentId) {
        showToast(`“${cleanName}” added under Others`);
      } else if (isSubcategory) {
        const parentObj = parentCandidates.find(p => p.id === parentId);
        showToast(`“${cleanName}” added under ${parentObj?.name || 'its category'}`);
      } else {
        showToast(`“${cleanName}” added`);
      }

      triggerRefresh();
      if (onCategoryCreated) {
        onCategoryCreated(createdCat);
      }
      onClose();
    } catch (err: any) {
      setError(err.message || 'The category could not be saved');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title={isSubcategory ? 'New subcategory' : 'New category'}
      size="sm"
      busy={loading}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={loading}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={loading || !name.trim()}>
            {loading && <Loader2 size={15} className="animate-spin" aria-hidden />}
            {isSubcategory ? 'Add subcategory' : 'Add category'}
          </button>
        </>
      }
    >
      <div className="form">
        {error && <Notice tone="danger" role="alert">{error}</Notice>}

        <Field label="Name">
          <input type="text" className="form-input" value={name} onChange={e => setName(e.target.value)} placeholder={isSubcategory ? 'e.g. Groceries' : 'e.g. Pet care'} autoFocus />
        </Field>

        <div className="form-group">
          <span className="form-label">For</span>
          <Segmented
            block
            label="For"
            value={type}
            onChange={next => {
              setType(next);
              setParentId('');
              if (next === 'income' && color === '#EF4444') setColor('#10B981');
              if (next === 'expense' && color === '#10B981') setColor('#EF4444');
            }}
            options={[{ value: 'expense', label: 'Expenses' }, { value: 'income', label: 'Income' }]}
          />
        </div>

        <label className="check">
          <input type="checkbox" checked={isSubcategory} onChange={e => setIsSubcategory(e.target.checked)} />
          <span>Put it under another category</span>
        </label>

        {isSubcategory && (
          <Field label="Under" hint={parentId ? undefined : 'Goes under Others unless you choose one'}>
            <select
              className="form-select"
              value={parentId}
              onChange={e => {
                const val = e.target.value;
                setParentId(val);
                const sel = parentCandidates.find(p => p.id === val);
                if (sel?.color) setColor(sel.color);
              }}
            >
              <option value="">Others</option>
              {parentCandidates.filter(p => p.name !== 'Others').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}

        <div className="form-group">
          <span className="form-label">Colour</span>
          <div className="swatches" role="group" aria-label="Colour">
            {COLORS.map(c => (
              <button key={c.value} type="button" className="swatch" style={{ '--dot': c.value } as React.CSSProperties} aria-label={c.name} aria-pressed={color.toLowerCase() === c.value.toLowerCase()} onClick={() => setColor(c.value)} />
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
};

export const GlobalCategoryModal: React.FC = () => {
  const { isCategoryModalOpen, closeCategoryModal, categoryModalOptions } = useApp();

  if (!isCategoryModalOpen) return null;

  return (
    <CategoryModal
      isOpen={isCategoryModalOpen}
      onClose={closeCategoryModal}
      initialType={categoryModalOptions.initialType}
      initialParentId={categoryModalOptions.initialParentId}
      initialName={categoryModalOptions.initialName}
      initialIsSubcategory={categoryModalOptions.initialIsSubcategory}
      onCategoryCreated={categoryModalOptions.onCategoryCreated}
    />
  );
};
