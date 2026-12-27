'use client';

import React, { useState } from 'react';
import { useApp } from '@/context/AppContext';
import { Check, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Field, Modal, MoneyInput, RowMenu, useEscape, type MenuItem } from '@/components/ui';
import { parseIndianNumber } from '@/lib/amount-evaluator';

export const AccountModal = () => {
  const {
    isAccountModalOpen,
    closeAccountModal,
    currentUser,
    availableUsers,
    switchUser,
    registerUser,
    deleteUser,
    updateUserName,
  } = useApp();

  const [mode, setMode] = useState<'switch' | 'create'>('switch');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [baseCurrency, setBaseCurrency] = useState('INR');
  const [initialAccountName, setInitialAccountName] = useState('');
  const [initialBalance, setInitialBalance] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [switchingUserId, setSwitchingUserId] = useState<string | null>(null);

  // Profile renaming state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  // Profile deletion state
  const [profileToDelete, setProfileToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deletingProfile, setDeletingProfile] = useState(false);

  useEscape(isAccountModalOpen && editingUserId !== null, () => setEditingUserId(null));

  if (!isAccountModalOpen) return null;

  const close = () => {
    setMode('switch');
    setEditingUserId(null);
    closeAccountModal();
  };

  const switchTo = async (id: string) => {
    setSwitchingUserId(id);
    const success = await switchUser(id);
    setSwitchingUserId(null);
    if (success) close();
  };

  const saveName = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingUserId || !editingName.trim() || savingRename) return;
    setSavingRename(true);
    await updateUserName(editingUserId, editingName.trim());
    setSavingRename(false);
    setEditingUserId(null);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setSubmitting(true);
    const balanceNum = initialBalance ? parseIndianNumber(initialBalance) : undefined;
    const success = await registerUser({
      name: name.trim(),
      email: email.trim() || currentUser?.email || 'aditya@finance.local',
      baseCurrency,
      initialAccountName: initialAccountName.trim() || undefined,
      initialBalance: balanceNum,
    });

    setSubmitting(false);
    if (success) {
      setName('');
      setEmail('');
      setInitialAccountName('');
      setInitialBalance('');
      setMode('switch');
    }
  };

  const creating = mode === 'create';

  return (
    <>
      <Modal
        key={mode}
        title={creating ? 'New profile' : 'Profiles'}
        description={creating
          ? 'A profile has its own accounts, budgets and history.'
          : currentUser?.email ? `Signed in as ${currentUser.email}` : undefined}
        busy={submitting}
        onClose={close}
        onSubmit={creating ? handleCreateAccount : undefined}
        footer={creating ? (
          <>
            <button type="button" className="btn-secondary" onClick={() => setMode('switch')} disabled={submitting}>Back</button>
            <button type="submit" className="btn-primary" disabled={submitting || !name.trim()}>
              {submitting && <Loader2 size={15} className="animate-spin" aria-hidden />} Create profile
            </button>
          </>
        ) : (
          <button type="button" className="btn-secondary" onClick={() => setMode('create')}><Plus size={15} aria-hidden /> New profile</button>
        )}
      >
        {creating ? (
          <div className="form">
            <div className="form-row">
              <Field label="Profile name">
                <input className="form-input" type="text" required placeholder="e.g. Personal, Freelance" value={name} onChange={e => setName(e.target.value)} autoFocus />
              </Field>
              <Field label="Main currency">
                <select className="form-select" value={baseCurrency} onChange={e => setBaseCurrency(e.target.value)}>
                  <option value="INR">Indian rupee (INR)</option>
                  <option value="USD">US dollar (USD)</option>
                  <option value="EUR">Euro (EUR)</option>
                  <option value="GBP">British pound (GBP)</option>
                  <option value="AED">UAE dirham (AED)</option>
                  <option value="SGD">Singapore dollar (SGD)</option>
                  <option value="CAD">Canadian dollar (CAD)</option>
                  <option value="AUD">Australian dollar (AUD)</option>
                </select>
              </Field>
            </div>
            <fieldset className="form-section">
              <legend className="sr-only">First account</legend>
              <div>
                <div className="form-label">First account</div>
                <div className="form-hint">Optional. You can add accounts later.</div>
              </div>
              <div className="form-row">
                <Field label="Name">
                  <input className="form-input" type="text" placeholder="e.g. HDFC Salary" value={initialAccountName} onChange={e => setInitialAccountName(e.target.value)} />
                </Field>
                <Field label="Opening balance">
                  <MoneyInput symbol={baseCurrency === 'INR' ? '₹' : baseCurrency} value={initialBalance} onValue={setInitialBalance} />
                </Field>
              </div>
            </fieldset>
          </div>
        ) : (
          <div className="manage-list">
            {availableUsers.map(u => {
              const isActive = currentUser?.id === u.id;
              const isDemo = u.id === 'user_default';
              const items: MenuItem[] = [
                { label: 'Rename', icon: Pencil, onSelect: () => { setEditingUserId(u.id); setEditingName(u.name); } },
                ...(!isActive && !isDemo ? [{ label: 'Delete', icon: Trash2, danger: true, onSelect: () => setProfileToDelete({ id: u.id, name: u.name }) }] : []),
              ];
              return (
                <div key={u.id} className="manage-row" style={{ minHeight: 56 }}>
                  {editingUserId === u.id ? (
                    <form className="cluster" style={{ flex: 1, flexWrap: 'nowrap' }} onSubmit={saveName}>
                      <input type="text" className="form-input" aria-label="Profile name" value={editingName} onChange={e => setEditingName(e.target.value)} autoFocus />
                      <button type="submit" className="btn-icon" title="Save" aria-label="Save name" disabled={savingRename}><Check size={15} /></button>
                      <button type="button" className="btn-icon" title="Cancel" aria-label="Cancel" onClick={() => setEditingUserId(null)}><X size={15} /></button>
                    </form>
                  ) : (
                    <>
                      <div style={{ minWidth: 0 }}>
                        <div className="strong truncate">{u.name}</div>
                        <div className="small muted truncate">{isDemo ? 'Demo, ' : ''}{u.baseCurrency || 'INR'}</div>
                      </div>
                      <span className="push" />
                      {isActive ? (
                        <span className="cluster small secondary" style={{ gap: '0.25rem' }}><Check size={14} aria-hidden /> In use</span>
                      ) : (
                        <button type="button" className="btn-secondary btn-sm" disabled={switchingUserId !== null} onClick={() => switchTo(u.id)} aria-label={`Switch to ${u.name}`}>
                          {switchingUserId === u.id && <Loader2 size={13} className="animate-spin" aria-hidden />} Switch
                        </button>
                      )}
                      <RowMenu label={`More for ${u.name}`} items={items} />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(profileToDelete)}
        title={`Delete “${profileToDelete?.name}”?`}
        message="Every account, transaction, budget and goal in this profile is deleted for good."
        confirmText="Delete profile"
        variant="danger"
        isLoading={deletingProfile}
        onConfirm={async () => {
          if (!profileToDelete) return;
          setDeletingProfile(true);
          await deleteUser(profileToDelete.id);
          setDeletingProfile(false);
          setProfileToDelete(null);
        }}
        onCancel={() => setProfileToDelete(null)}
      />
    </>
  );
};
