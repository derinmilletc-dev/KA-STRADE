// Tarayıcıdaki Solana cüzdanı (Phantom / Solflare). Kurtarma kelimesi ya da özel anahtar siteye hiç gelmez.
import {VersionedTransaction} from '@solana/web3.js'

export type Wallet = {connect: () => Promise<{publicKey?: {toString(): string}} | boolean | void>; disconnect?: () => Promise<void>; publicKey?: {toString(): string} | null; signTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>}

export function findWallet(): Wallet | null {
  const w = window as unknown as {phantom?: {solana?: Wallet}; solflare?: Wallet; solana?: Wallet}
  return w.phantom?.solana ?? w.solflare ?? w.solana ?? null
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0))
const toBase64 = (bytes: Uint8Array) => { let s = ''; for (const byte of bytes) s += String.fromCharCode(byte); return btoa(s) }

export async function signSwap(wallet: Wallet, base64: string, address: string): Promise<string> {
  const tx = VersionedTransaction.deserialize(fromBase64(base64))
  const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map(key => key.toBase58())
  if (!signers.includes(address)) throw new Error('mismatch')
  return toBase64((await wallet.signTransaction(tx)).serialize())
}
