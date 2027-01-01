interface TransferEntry {
  account_id?: string | null;
  destination_account_id?: string | null;
  transfer_peer_account_id?: string | null;
}

/**
 * Where the money of an entry comes from and goes to. A transfer is saved as two entries, and the
 * received one has the receiver as its own account, with the sender in `transfer_peer_account_id`.
 */
export function transferAccounts(entry: TransferEntry): { from: string; to: string } {
  const own = entry.account_id || '';
  if (entry.transfer_peer_account_id) return { from: entry.transfer_peer_account_id, to: own };
  return { from: own, to: entry.destination_account_id || '' };
}
