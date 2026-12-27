'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useApp } from '@/context/AppContext';
import { normalizeDate, processCsvRows } from '@/lib/csv-importer';
import { formatDateDMY } from '@/lib/date';
import { formatMoney } from '@/lib/money';
import { Loader2, Upload } from 'lucide-react';
import { Field, Modal } from './ui';

type Column = 'dateColumn' | 'descriptionColumn' | 'amountColumn' | 'typeColumn' | 'debitColumn' | 'creditColumn';

const COLUMNS: Array<{ key: Column; label: string; none?: string }> = [
  { key: 'dateColumn', label: 'Date' },
  { key: 'descriptionColumn', label: 'Description or payee' },
  { key: 'amountColumn', label: 'Amount', none: 'None: use the money out and money in columns' },
  { key: 'typeColumn', label: 'Type, or Dr/Cr', none: 'None: a minus means money out' },
  { key: 'debitColumn', label: 'Money out (debit)', none: 'None' },
  { key: 'creditColumn', label: 'Money in (credit)', none: 'None' },
];

export const ImportModal = () => {
  const { isImportModalOpen, closeImportModal, showToast, triggerRefresh } = useApp();

  const [step, setStep] = useState<1 | 2>(1); // 1: the file, 2: its columns and a preview
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [sampleRows, setSampleRows] = useState<any[]>([]);
  const [mapping, setMapping] = useState({
    dateColumn: '',
    descriptionColumn: '',
    amountColumn: '',
    debitColumn: '',
    creditColumn: '',
    categoryColumn: '',
    typeColumn: '',
  });

  const [accounts, setAccounts] = useState<any[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [importDuplicates, setImportDuplicates] = useState(false);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (isImportModalOpen) {
      setStep(1);
      setCsvText('');
      setHeaders([]);
      setSampleRows([]);

      fetch('/api/accounts')
        .then(r => r.json())
        .then(d => {
          if (d.accounts?.length > 0) {
            setAccounts(d.accounts);
            setSelectedAccountId(d.accounts[0].id);
          }
        });
    }
  }, [isImportModalOpen]);

  if (!isImportModalOpen) return null;

  const readFile = (file?: File) => {
    if (!file || loading) return;

    const reader = new FileReader();
    reader.onload = event => {
      const content = event.target?.result as string;
      setCsvText(content);
      handleParsePreview(content);
    };
    reader.readAsText(file);
  };

  const handleParsePreview = async (text: string) => {
    setLoading(true);
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'preview', csvText: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setHeaders(data.headers);
      setSampleRows(data.sampleRows);
      setMapping({
        dateColumn: data.suggestedMapping?.dateColumn || data.headers[0] || '',
        descriptionColumn: data.suggestedMapping?.descriptionColumn || data.headers[1] || '',
        amountColumn: data.suggestedMapping?.amountColumn || '',
        debitColumn: data.suggestedMapping?.debitColumn || '',
        creditColumn: data.suggestedMapping?.creditColumn || '',
        categoryColumn: data.suggestedMapping?.categoryColumn || '',
        typeColumn: data.suggestedMapping?.typeColumn || '',
      });
      setStep(2);
    } catch (err: any) {
      showToast(err.message || 'This file could not be read as CSV', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleExecuteImport = async () => {
    if (!selectedAccountId) {
      showToast('Choose an account', 'error');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'execute',
          csvText,
          mapping,
          accountId: selectedAccountId,
          importDuplicates,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      const notes = [
        data.duplicateCount > 0 && `${data.duplicateCount} duplicates skipped`,
        data.skippedCount > 0 && `${data.skippedCount} ${data.skippedCount === 1 ? 'row' : 'rows'} left out: no clear amount or direction`,
      ].filter(Boolean);
      showToast(`Imported ${data.importedCount} transactions${notes.length ? ` (${notes.join('; ')})` : ''}`);
      triggerRefresh();
      closeImportModal();
    } catch (err: any) {
      showToast(err.message || 'Import failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="Import transactions from CSV"
      description={step === 1 ? 'Most banks let you download your statement as a CSV file.' : 'Check that each column was recognised.'}
      size="lg"
      busy={loading}
      onClose={closeImportModal}
      footer={step === 1 ? (
        <>
          <button type="button" className="btn-secondary" onClick={closeImportModal}>Cancel</button>
          <button type="button" className="btn-primary" disabled={!csvText.trim() || loading} onClick={() => handleParsePreview(csvText)}>
            {loading && <Loader2 size={15} className="animate-spin" aria-hidden />} Continue
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn-ghost push" onClick={() => setStep(1)} disabled={loading}>Back</button>
          <button type="button" className="btn-primary" onClick={handleExecuteImport} disabled={loading}>
            {loading && <Loader2 size={15} className="animate-spin" aria-hidden />} Import transactions
          </button>
        </>
      )}
    >
      {step === 1 ? (
        <div className="form">
          <label
            className={`drop-zone ${dragging ? 'is-over' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={e => { e.preventDefault(); setDragging(false); readFile(e.dataTransfer.files[0]); }}
          >
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={e => { readFile(e.target.files?.[0]); e.target.value = ''; }} />
            <Upload size={20} aria-hidden />
            <span><span className="link">Choose a CSV file</span> or drop it here</span>
          </label>

          <Field label="Or paste its contents">
            <textarea className="form-input" rows={4} style={{ resize: 'vertical' }} value={csvText} onChange={e => setCsvText(e.target.value)} placeholder={'Date,Description,Amount\n2026-03-01,Swiggy,-850\n2026-03-02,Salary,120000'} />
          </Field>

          <p className="small muted">
            Is your statement a PDF? <Link href="/assistant" onClick={closeImportModal} className="link">Import it on the Assistant page</Link>, which also checks that it adds up.
          </p>
        </div>
      ) : (
        <div className="form">
          <Field label="Import into">
            <select className="form-select" value={selectedAccountId} onChange={e => setSelectedAccountId(e.target.value)}>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>

          <div className="form-row">
            {COLUMNS.map(({ key, label, none }) => (
              <Field key={key} label={label}>
                <select className="form-select" value={mapping[key]} onChange={e => setMapping({ ...mapping, [key]: e.target.value })}>
                  {none && <option value="">{none}</option>}
                  {headers.map(h => <option key={h} value={h}>{h}</option>)}
                </select>
              </Field>
            ))}
          </div>

          <div>
            <div className="form-label" style={{ marginBottom: '0.375rem' }}>{sampleRows.length === 1 ? 'How the first row will be saved' : `How the first ${sampleRows.length} rows will be saved`}</div>
            <div className="table-wrap panel">
              <table className="table">
                <tbody>
                  {sampleRows.map((row, idx) => {
                    // The same code the import runs, so the preview can't disagree with what gets saved
                    const [saved] = processCsvRows([row], mapping);
                    return (
                      <tr key={idx}>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>{row[mapping.dateColumn] ? formatDateDMY(normalizeDate(row[mapping.dateColumn])) : 'No date'}</td>
                        <td style={{ maxWidth: 260 }}><div className="truncate">{row[mapping.descriptionColumn] || 'No description'}</div></td>
                        <td className="right">
                          {saved ? (
                            <span className={`num ${saved.type === 'income' ? 'income' : ''}`}>{saved.type === 'income' ? '+' : '−'}{formatMoney(saved.amount)}</span>
                          ) : (
                            <span className="warn small">Left out: no clear amount or direction</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <label className="check">
            <input type="checkbox" checked={importDuplicates} onChange={e => setImportDuplicates(e.target.checked)} />
            <span>Import rows that look like transactions already recorded</span>
          </label>
        </div>
      )}
    </Modal>
  );
};
