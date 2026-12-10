/**
 * Builds and signs the trader's transactions locally. Nothing here sends
 * anything: the caller saves the transaction ID to the ledger first and only
 * then broadcasts the signed body, once.
 *
 * Actions are encoded with the fixed layouts below, and the live contract ABI
 * must match them field for field, so a changed contract stops the trader
 * instead of being signed blindly.
 */

import { ABI, Action, API, PrivateKey, Serializer, Transaction } from '@wharfkit/antelope';
import type { ActionJson } from './actions';
import { CHAIN_ID, ChainError, type ChainPost } from './chain';

/** Short enough that a transaction that did not go through is provably dead within minutes. */
export const EXPIRY_SECONDS = 60;

export class SignerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignerError';
  }
}

export interface SignedTx {
  txId: string;
  /** Chain head time when the transaction was built. */
  createdAtMs: number;
  expiresAtMs: number;
  /** JSON body for `/v1/chain/send_transaction`. */
  body: string;
}

export interface TraderKey {
  sign(digest: Parameters<PrivateKey['signDigest']>[0]): ReturnType<PrivateKey['signDigest']>;
  /** The public key in every text form a node may return. */
  publicForms: string[];
}

/** Never includes the secret in an error. */
export function loadKey(secret: string): TraderKey {
  let key: PrivateKey;
  try {
    key = PrivateKey.from(secret.trim());
  } catch {
    throw new SignerError('The signing key is not a valid WAX private key.');
  }
  const publicKey = key.toPublic();
  return {
    sign: (digest) => key.signDigest(digest),
    publicForms: [...new Set([String(publicKey), publicKey.toLegacyString()])],
  };
}

type Fields = readonly (readonly [name: string, type: string])[];

/** The action layouts the trader signs. Keys are `contract::action`. */
export const LAYOUTS: Record<string, Fields> = {
  'cheeseburger::transfer': [['from', 'name'], ['to', 'name'], ['quantity', 'asset'], ['memo', 'string']],
  'eosio::ramtransfer': [['from', 'name'], ['to', 'name'], ['bytes', 'int64'], ['memo', 'string']],
  'ram.chz::claimvotes': [['caller', 'name']],
};

function layout(action: ActionJson): { key: string; fields: Fields } {
  const key = `${action.account}::${action.name}`;
  const fields = LAYOUTS[key];
  if (!fields) throw new SignerError(`The trader does not sign ${key}.`);
  return { key, fields };
}

function abiFor(action: ActionJson): ABI {
  const { fields } = layout(action);
  return ABI.from({
    version: 'eosio::abi/1.1',
    structs: [{ name: action.name, base: '', fields: fields.map(([name, type]) => ({ name, type })) }],
    actions: [{ name: action.name, type: action.name, ricardian_contract: '' }],
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Throws unless the contract's live ABI gives the action exactly the expected fields. */
export function verifyLiveAbi(response: unknown, action: ActionJson): void {
  const { key, fields } = layout(action);
  const changed = (): never => {
    throw new SignerError(`${key} no longer has the layout the trader was built for. Nothing was signed.`);
  };
  if (!isRecord(response) || response.account_name !== action.account || !isRecord(response.abi)) {
    throw new ChainError(`the node did not return the ${action.account} ABI`);
  }
  const abi = response.abi;
  const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
  const aliases = new Map(list(abi.types).map((item) => [String(item.new_type_name), String(item.type)]));
  const resolve = (type: string): string => aliases.get(type) ?? type;
  const entry = list(abi.actions).find((item) => item.name === action.name);
  if (!entry || typeof entry.type !== 'string') return changed();
  const struct = list(abi.structs).find((item) => item.name === resolve(entry.type as string));
  if (!struct || struct.base !== '') return changed();
  const live = list(struct.fields);
  if (live.length !== fields.length) return changed();
  fields.forEach(([name, type], index) => {
    const field = live[index]!;
    if (field.name !== name || typeof field.type !== 'string' || resolve(field.type) !== type) changed();
  });
}

/** Pure: builds and signs from a `get_info` answer already in hand. */
export function buildSigned(infoResponse: unknown, key: TraderKey, actions: readonly ActionJson[], expirySeconds = EXPIRY_SECONDS): SignedTx {
  if (actions.length === 0) throw new SignerError('A transaction needs at least one action.');
  if (!Number.isInteger(expirySeconds) || expirySeconds < 30 || expirySeconds > 300) throw new SignerError('Expiry must be 30 to 300 seconds.');
  let info: API.v1.GetInfoResponse;
  try {
    info = API.v1.GetInfoResponse.from(infoResponse as never);
  } catch {
    throw new ChainError('chain info could not be read');
  }
  if (String(info.chain_id) !== CHAIN_ID) throw new ChainError('the node is not on WAX mainnet');
  const transaction = Transaction.from({
    ...info.getTransactionHeader(expirySeconds),
    actions: actions.map((action) => Action.from(action, abiFor(action))),
  });
  const signature = key.sign(transaction.signingDigest(info.chain_id));
  return {
    txId: String(transaction.id),
    createdAtMs: info.head_block_time.toMilliseconds(),
    expiresAtMs: transaction.expiration.toMilliseconds(),
    body: JSON.stringify({
      signatures: [String(signature)],
      compression: 0,
      packed_context_free_data: '',
      packed_trx: Serializer.encode({ object: transaction }).hexString,
    }),
  };
}

/**
 * Reads the chain head and each contract's ABI from one node, checks the
 * layouts, and signs. `verified` remembers layouts already checked this run.
 */
export async function signTransaction(
  post: ChainPost,
  key: TraderKey,
  actions: readonly ActionJson[],
  verified: Set<string> = new Set(),
): Promise<SignedTx> {
  for (const action of actions) {
    const { key: name } = layout(action);
    if (verified.has(name)) continue;
    verifyLiveAbi(await post('get_abi', { account_name: action.account }), action);
    verified.add(name);
  }
  return buildSigned(await post('get_info', {}), key, actions);
}
