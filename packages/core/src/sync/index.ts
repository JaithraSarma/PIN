export { authStorage } from './auth-storage.ts'
export { MIN_PASSPHRASE_LENGTH, VaultError, type VaultProblem } from './crypto.ts'
export { createShare, deleteShare, getShare, type Share } from './share.ts'
export {
  createVault,
  deleteCloudAccount,
  type SyncResult,
  syncOnce,
  unlockVault,
} from './sync.ts'
