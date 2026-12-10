/**
 * Disk storage for the trader ledger. No network, keys or signing.
 *
 * - Never creates a ledger implicitly: a missing file is an error, so lost
 *   inventory is noticed instead of silently replaced by an empty ledger.
 * - Never repairs or overwrites a file it cannot read.
 * - Saves through a synced temporary file and an atomic rename, keeps the
 *   previous version as `<file>.bak`, then reads the result back.
 */

import { randomBytes } from 'node:crypto';
import {
  closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync,
  readFileSync, renameSync, unlinkSync, writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import {
  createInitialState, parseState, serializeState, StateError, type TraderState,
} from './state';

/** `*.local` is git-ignored, so the ledger can never be committed by accident. */
export const DEFAULT_STATE_PATH = 'state.local/state.json';

export const backupPath = (path: string): string => `${path}.bak`;
export const lockPath = (path: string): string => `${path}.lock`;

function syncFile(path: string): void {
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function syncDirectory(path: string): void {
  // Windows cannot open a directory for syncing; the rename is still atomic there.
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeNewFile(path: string, content: string): void {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function temporary(path: string): string {
  return `${path}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
}

function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Nothing to clean up.
  }
}

export function loadState(path: string, expectedAccount: string): TraderState {
  if (!existsSync(path)) {
    throw new StateError(existsSync(backupPath(path))
      ? `${path} is missing but ${backupPath(path)} exists. Do not start over: compare the backup with the account's on-chain history, then restore it by hand.`
      : `${path} does not exist. Create it once with initState before the first run.`);
  }
  let state: TraderState;
  try {
    state = parseState(readFileSync(path, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new StateError(`${path} cannot be trusted (${reason}). It was left untouched; the previous version is in ${backupPath(path)}.`);
  }
  if (state.account !== expectedAccount) {
    throw new StateError(`${path} belongs to ${state.account}, not ${expectedAccount}`);
  }
  return state;
}

/** Creates the first, empty ledger. Refuses if any ledger or backup already exists. */
export function initState(path: string, account: string): TraderState {
  if (existsSync(path) || existsSync(backupPath(path))) {
    throw new StateError(`A ledger already exists at ${path}; refusing to replace it`);
  }
  const state = createInitialState(account);
  mkdirSync(dirname(path), { recursive: true });
  writeNewFile(path, serializeState(state));
  syncDirectory(dirname(path));
  return loadState(path, account);
}

/** Atomically replaces the ledger, keeping the previous version as a backup. */
export function saveState(path: string, state: TraderState): void {
  const content = serializeState(state);
  // The file being replaced must itself be a readable ledger for the same account.
  loadState(path, state.account);
  const next = temporary(path);
  const previous = temporary(backupPath(path));
  try {
    writeNewFile(next, content);
    copyFileSync(path, previous);
    syncFile(previous);
    renameSync(previous, backupPath(path));
    renameSync(next, path);
    syncDirectory(dirname(path));
  } catch (error) {
    removeQuietly(next);
    removeQuietly(previous);
    throw error;
  }
  if (serializeState(loadState(path, state.account)) !== content) {
    throw new StateError(`${path} did not read back as written`);
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Allows one runner per ledger. Returns a release function. An existing lock is
 * never taken over automatically, because two starters could both take it;
 * after a crash the operator removes it by hand.
 */
export function acquireLock(path: string): () => void {
  const file = lockPath(path);
  const content = `${process.pid}\n`;
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeNewFile(file, content);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    let owner = '';
    try {
      owner = readFileSync(file, 'utf8').trim();
    } catch {
      // Reported as unreadable below.
    }
    if (/^[1-9]\d*$/.test(owner) && processAlive(Number(owner))) {
      throw new StateError(`Another trader (process ${owner}) is using ${path}`);
    }
    throw new StateError(
      `${file} was left by a trader that is no longer running. Check the ledger's pending transaction, then delete the lock file to continue.`,
    );
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      if (readFileSync(file, 'utf8') === content) unlinkSync(file);
    } catch {
      // Already gone.
    }
  };
}
