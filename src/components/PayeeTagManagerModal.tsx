'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '@/context/AppContext';
import { Check, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { Dot, Modal, Segmented, useEscape } from './ui';

interface PayeeTagManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'categories' | 'payees' | 'tags';
  onUpdate?: () => void;
}

const TAG_COLORS = [
  { value: '#3B82F6', name: 'Blue' },
  { value: '#10B981', name: 'Green' },
  { value: '#8B5CF6', name: 'Purple' },
  { value: '#F59E0B', name: 'Amber' },
  { value: '#EF4444', name: 'Red' },
  { value: '#EC4899', name: 'Pink' },
  { value: '#06B6D4', name: 'Cyan' },
  { value: '#64748B', name: 'Slate' },
];

const Swatches: React.FC<{ label: string; value: string; onChange: (color: string) => void }> = ({ label, value, onChange }) => (
  <div className="swatches swatches-sm" role="group" aria-label={label}>
    {TAG_COLORS.map(c => (
      <button key={c.value} type="button" className="swatch" style={{ '--dot': c.value } as React.CSSProperties} aria-label={c.name} aria-pressed={value.toLowerCase() === c.value.toLowerCase()} onClick={() => onChange(c.value)} />
    ))}
  </div>
);

export const PayeeTagManagerModal: React.FC<PayeeTagManagerModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'categories',
  onUpdate,
}) => {
  const { showToast, openCategoryModal } = useApp();
  const [activeTab, setActiveTab] = useState<'categories' | 'payees' | 'tags'>(initialTab);
  const [categories, setCategories] = useState<any[]>([]);
  const [categoryTree, setCategoryTree] = useState<any[]>([]);
  const [payees, setPayees] = useState<any[]>([]);
  const [tags, setTags] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#3B82F6');
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editTagName, setEditTagName] = useState('');
  const [editTagColor, setEditTagColor] = useState('#3B82F6');
  const [loading, setLoading] = useState(false);

  const [deleting, setDeleting] = useState<{ kind: 'category' | 'tag'; id: string; name: string; count?: number; hasSubs?: boolean } | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEscape(isOpen && editingTagId !== null, () => setEditingTagId(null));

  const loadData = useCallback(async () => {
    try {
      const [merchRes, tagsRes, catRes] = await Promise.all([
        fetch('/api/merchants').then(r => r.json()),
        fetch('/api/tags').then(r => r.json()),
        fetch('/api/categories').then(r => r.json()),
      ]);
      setPayees(merchRes.merchants || []);
      setTags(tagsRes.tags || []);
      setCategories(catRes.categories || []);
      setCategoryTree(catRes.tree || []);
    } catch {
      showToast('Categories, payees and tags did not load', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSearchQuery('');
      setEditingTagId(null);
      loadData();
    }
  }, [isOpen, initialTab, loadData]);

  if (!isOpen) return null;

  const handleDeletePayee = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/merchants?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast(`“${name}” removed from suggestions`);
        setPayees(prev => prev.filter(p => p.id !== id));
        onUpdate?.();
      } else throw new Error();
    } catch {
      showToast('Failed to delete payee', 'error');
    }
  };

  const handleDeleteTag = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/tags?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast(`Tag “${name}” deleted`);
        setTags(prev => prev.filter(t => t.id !== id));
        if (editingTagId === id) setEditingTagId(null);
        onUpdate?.();
      } else throw new Error();
    } catch {
      showToast('Failed to delete tag', 'error');
    }
  };

  const handleDeleteCategory = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/categories?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast(`“${name}” deleted`);
        loadData();
        onUpdate?.();
      } else throw new Error();
    } catch {
      showToast('Failed to delete category', 'error');
    }
  };

  const handleStartEditTag = (tag: any) => {
    setEditingTagId(tag.id);
    setEditTagName(tag.name);
    setEditTagColor(tag.color || '#3B82F6');
  };

  const handleUpdateTag = async (id: string, originalName: string) => {
    const cleanName = editTagName.trim().replace(/^#/, '');
    if (!cleanName) {
      showToast('Tag name cannot be empty', 'error');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/tags', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, name: cleanName, color: editTagColor }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(
          cleanName !== originalName
            ? `Tag renamed to “${cleanName}” everywhere`
            : `Tag “${cleanName}” updated`
        );
        setEditingTagId(null);
        loadData();
        onUpdate?.();
      } else {
        showToast(data.error || 'Failed to update tag', 'error');
      }
    } catch {
      showToast('Failed to update tag', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newTagName.trim().replace(/^#/, '');
    if (!cleanName) return;

    try {
      const res = await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: cleanName, color: newTagColor }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(`Tag “${cleanName}” added`);
        setNewTagName('');
        loadData();
        onUpdate?.();
      } else {
        showToast(data.error || 'Failed to create tag', 'error');
      }
    } catch {
      showToast('Failed to create tag', 'error');
    }
  };

  const filteredPayees = payees.filter(p =>
    p.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredTags = tags.filter(t =>
    t.name.toLowerCase().includes(searchQuery.toLowerCase().replace(/^#/, ''))
  );

  const filteredCategoryTree = categoryTree.filter(cat => {
    const matchesParent = cat.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesSub = cat.subcategories?.some((s: any) =>
      s.name.toLowerCase().includes(searchQuery.toLowerCase())
    );
    return matchesParent || matchesSub;
  });

  const nothing = (what: string) => (
    <p className="muted" style={{ padding: '1.5rem 0', textAlign: 'center' }}>{searchQuery ? `No ${what} match “${searchQuery}”.` : `No ${what} yet.`}</p>
  );

  return (
    <>
      <Modal title="Categories, payees and tags" onClose={onClose}>
        <div className="stack" style={{ gap: '0.875rem' }}>
          <Segmented
            block
            label="Show"
            value={activeTab}
            onChange={tab => { setActiveTab(tab); setSearchQuery(''); setEditingTagId(null); }}
            options={[
              { value: 'categories', label: <>Categories <span className="num muted">{categories.length}</span></> },
              { value: 'payees', label: <>Payees <span className="num muted">{payees.length}</span></> },
              { value: 'tags', label: <>Tags <span className="num muted">{tags.length}</span></> },
            ]}
          />

          <div className="cluster" style={{ flexWrap: 'nowrap' }}>
            <div className="input-icon" style={{ flex: 1 }}>
              <Search size={15} aria-hidden />
              <input type="search" className="form-input" aria-label={`Search ${activeTab}`} placeholder={`Search ${activeTab}`} value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            {activeTab === 'categories' && (
              <button type="button" className="btn-secondary" onClick={() => openCategoryModal('expense', undefined, '', false, () => loadData())}><Plus size={15} aria-hidden /> New category</button>
            )}
          </div>

          <div className="manage-list">
            {activeTab === 'categories' && (filteredCategoryTree.length === 0 ? nothing('categories') : filteredCategoryTree.map(parent => (
              <div key={parent.id} className="manage-group">
                <div className="manage-row">
                  <Dot color={parent.color} />
                  <span className="strong truncate">{parent.name}</span>
                  <span className="small muted">{parent.type === 'income' ? 'Income' : 'Expense'}</span>
                  <span className="push" />
                  <button type="button" className="btn-icon" title="Add a subcategory" aria-label={`Add a subcategory to ${parent.name}`} onClick={() => openCategoryModal(parent.type, parent.id, '', true, () => loadData())}><Plus size={15} /></button>
                  {!parent.id.startsWith('cat-') && (
                    <button type="button" className="btn-icon" title="Delete" aria-label={`Delete ${parent.name}`} onClick={() => setDeleting({ kind: 'category', id: parent.id, name: parent.name, hasSubs: parent.subcategories?.length > 0 })}><Trash2 size={15} /></button>
                  )}
                </div>
                {parent.subcategories?.map((sub: any) => (
                  <div key={sub.id} className="manage-row manage-sub">
                    <Dot color={sub.color || parent.color} />
                    <span className="truncate">{sub.name}</span>
                    <span className="push" />
                    {!sub.id.startsWith('cat-') && (
                      <button type="button" className="btn-icon" title="Delete" aria-label={`Delete ${sub.name}`} onClick={() => setDeleting({ kind: 'category', id: sub.id, name: sub.name })}><Trash2 size={15} /></button>
                    )}
                  </div>
                ))}
              </div>
            )))}

            {activeTab === 'payees' && (filteredPayees.length === 0 ? nothing('payees') : filteredPayees.map(p => (
              <div key={p.id} className="manage-row">
                <div style={{ minWidth: 0 }}>
                  <div className="truncate">{p.name}</div>
                  <div className="small muted">{p.transaction_count || 0} {p.transaction_count === 1 ? 'transaction' : 'transactions'}{p.default_category_name ? `, usually ${p.default_category_name}` : ''}</div>
                </div>
                <span className="push" />
                <button type="button" className="btn-icon" title="Remove from suggestions" aria-label={`Remove ${p.name} from suggestions`} onClick={() => handleDeletePayee(p.id, p.name)}><X size={15} /></button>
              </div>
            )))}

            {activeTab === 'tags' && (
              <>
                <form onSubmit={handleCreateTag} className="cluster" style={{ paddingBottom: '0.75rem' }}>
                  <input type="text" className="form-input" style={{ flex: '1 1 110px' }} aria-label="New tag" placeholder="New tag, e.g. vacation" value={newTagName} onChange={e => setNewTagName(e.target.value)} />
                  <Swatches label="Colour of the new tag" value={newTagColor} onChange={setNewTagColor} />
                  <button type="submit" className="btn-secondary" disabled={!newTagName.trim()}>Add tag</button>
                </form>
                {filteredTags.length === 0 ? nothing('tags') : filteredTags.map(t => editingTagId === t.id ? (
                  <form key={t.id} className="cluster" style={{ padding: '0.5rem 0' }} onSubmit={e => { e.preventDefault(); handleUpdateTag(t.id, t.name); }}>
                    <input type="text" className="form-input" style={{ flex: '1 1 160px' }} aria-label="Tag name" value={editTagName} onChange={e => setEditTagName(e.target.value)} autoFocus />
                    <Swatches label="Colour" value={editTagColor} onChange={setEditTagColor} />
                    <button type="submit" className="btn-icon" title="Save" aria-label="Save tag" disabled={loading}><Check size={15} /></button>
                    <button type="button" className="btn-icon" title="Cancel" aria-label="Cancel" onClick={() => setEditingTagId(null)}><X size={15} /></button>
                  </form>
                ) : (
                  <div key={t.id} className="manage-row">
                    <Dot color={t.color} />
                    <span className="truncate">{t.name}</span>
                    <span className="small muted">{t.transaction_count || 0} {t.transaction_count === 1 ? 'transaction' : 'transactions'}</span>
                    <span className="push" />
                    <button type="button" className="btn-icon" title="Rename or recolour" aria-label={`Edit tag ${t.name}`} onClick={() => handleStartEditTag(t)}><Pencil size={15} /></button>
                    <button type="button" className="btn-icon" title="Delete" aria-label={`Delete tag ${t.name}`} onClick={() => setDeleting({ kind: 'tag', id: t.id, name: t.name, count: t.transaction_count || 0 })}><Trash2 size={15} /></button>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={deleting !== null}
        title={deleting?.kind === 'tag' ? `Delete the tag “${deleting.name}”?` : `Delete “${deleting?.name}”?`}
        message={deleting?.kind === 'tag'
          ? `It comes off ${deleting.count} ${deleting.count === 1 ? 'transaction' : 'transactions'}. The transactions stay.`
          : `Its transactions stay, but become uncategorized. A budget for it is deleted too.${deleting?.hasSubs ? ' Its subcategories become main categories.' : ''}`}
        confirmText="Delete"
        variant="danger"
        isLoading={confirming}
        onConfirm={async () => {
          if (!deleting) return;
          setConfirming(true);
          await (deleting.kind === 'tag' ? handleDeleteTag : handleDeleteCategory)(deleting.id, deleting.name);
          setConfirming(false);
          setDeleting(null);
        }}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
};
