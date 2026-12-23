export { authStorage } from './auth-storage.ts'
export { MIN_PASSPHRASE_LENGTH, VaultError, type VaultProblem } from './crypto.ts'
export {
  createShare,
  deleteShare,
  deleteShareById,
  getShare,
  listShares,
  type OwnShare,
  type Share,
  ShareLimitError,
} from './share.ts'
export {
  createVault,
  deleteCloudAccount,
  fetchVersions,
  type SyncResult,
  syncOnce,
  unlockVault,
} from './sync.ts'
