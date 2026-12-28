import { Address, BigDecimal, BigInt, Bytes, ethereum, log } from '@graphprotocol/graph-ts'
import {
  Aave,
  Allocator,
  AllocatorAction,
  AllocatorSnapshot,
  LeverageStrategyPosition,
  OsToken,
  OsTokenConfig,
  Vault,
} from '../../generated/schema'
import { WAD } from '../helpers/constants'
import {
  calculateApy,
  chunkedMulticall,
  encodeContractCall,
  getAnnualReward,
  getSnapshotTimestamp,
} from '../helpers/utils'
import { convertOsTokenSharesToAssets } from './osToken'
import { convertSharesToAssets, getVaultOsTokenMintApy, loadVault } from './vault'
import { loadOsTokenConfig } from './osTokenConfig'
import { getBoostPositionAnnualReward, loadLeverageStrategyPosition } from './leverageStrategy'
import { decreaseUserVaultsCount, increaseUserVaultsCount, loadNetwork } from './network'

// the positions holding less than this are treated as inactive while nothing accrues to them
export const ALLOCATOR_DUST_ASSETS = BigInt.fromI32(1000000000) // 1 gwei
const osTokenPositionsSelector = '0x4ec96b22'

export enum LtvStatus {
  Healthy,
  Moderate,
  Risky,
  Unhealthy,
}

export enum AllocatorActionType {
  VaultCreated,
  Deposited,
  Migrated,
  Redeemed,
  TransferIn,
  TransferOut,
  ExitQueueEntered,
  ExitedAssetsClaimed,
  OsTokenMinted,
  OsTokenBurned,
  OsTokenLiquidated,
  OsTokenRedeemed,
  BoostDeposited,
  BoostExitedAssetsClaimed,
  BoostExitQueueEntered,
}

const LtvStatusStrings = ['Healthy', 'Moderate', 'Risky', 'Unhealthy']

const AllocatorActionTypeStrings = [
  'VaultCreated',
  'Deposited',
  'Migrated',
  'Redeemed',
  'TransferIn',
  'TransferOut',
  'ExitQueueEntered',
  'ExitedAssetsClaimed',
  'OsTokenMinted',
  'OsTokenBurned',
  'OsTokenLiquidated',
  'OsTokenRedeemed',
  'BoostDeposited',
  'BoostExitedAssetsClaimed',
  'BoostExitQueueEntered',
]

export function getAllocatorId(allocatorAddress: Address, vaultAddress: Address): string {
  return `${vaultAddress.toHex()}-${allocatorAddress.toHex()}`
}

export function loadAllocator(allocatorAddress: Address, vaultAddress: Address): Allocator | null {
  return Allocator.load(getAllocatorId(allocatorAddress, vaultAddress))
}

export function createOrLoadAllocator(allocatorAddress: Address, vaultAddress: Address): Allocator {
  const vaultAllocatorAddress = getAllocatorId(allocatorAddress, vaultAddress)
  let vaultAllocator = Allocator.load(vaultAllocatorAddress)

  if (vaultAllocator === null) {
    vaultAllocator = new Allocator(vaultAllocatorAddress)
    vaultAllocator.shares = BigInt.zero()
    vaultAllocator.assets = BigInt.zero()
    vaultAllocator.mintedOsTokenShares = BigInt.zero()
    vaultAllocator.extraBoostOsTokenShares = BigInt.zero()
    vaultAllocator._extraBoostOsTokenAssets = BigInt.zero()
    vaultAllocator._countedAsUser = false
    vaultAllocator.exitingAssets = BigInt.zero()
    vaultAllocator.ltv = BigDecimal.zero()
    vaultAllocator.ltvStatus = LtvStatusStrings[LtvStatus.Healthy]
    vaultAllocator.address = allocatorAddress
    vaultAllocator.vault = vaultAddress.toHex()
    vaultAllocator.apy = BigDecimal.zero()
    vaultAllocator.totalEarnedAssets = BigInt.zero()
    vaultAllocator.totalStakeEarnedAssets = BigInt.zero()
    vaultAllocator.totalBoostEarnedAssets = BigInt.zero()
    vaultAllocator._periodStakeEarnedAssets = BigInt.zero()
    vaultAllocator._periodBoostEarnedAssets = BigInt.zero()
    vaultAllocator._periodBoostEarnedOsTokenShares = BigInt.zero()
    vaultAllocator._periodOsTokenFeeShares = BigInt.zero()
    vaultAllocator.save()
  }

  return vaultAllocator
}

export function createAllocatorSnapshot(
  osToken: OsToken,
  allocator: Allocator,
  boostedOsTokenShares: BigInt,
  rewardSplitterAssets: BigInt,
  duration: BigInt,
  timestamp: i64,
): AllocatorSnapshot {
  // calculate allocator total assets
  const snapshotTimestamp = getSnapshotTimestamp(timestamp)
  const snapshotId = Bytes.fromHexString(allocator.vault)
    .concat(allocator.address)
    .concat(Bytes.fromByteArray(Bytes.fromI64(snapshotTimestamp)))

  // accrue exchange rate appreciation earned on the extra boosted OsToken shares
  syncAllocatorExtraBoostEarnedAssets(osToken, allocator, boostedOsTokenShares)

  // add extra assets from boosted OsToken shares
  const extraOsTokenAssets = allocator._extraBoostOsTokenAssets

  const allocatorSnapshot = new AllocatorSnapshot(snapshotId)
  allocatorSnapshot.timestamp = snapshotTimestamp
  allocatorSnapshot.allocator = allocator.id
  allocatorSnapshot.stakeEarnedAssets = allocator._periodStakeEarnedAssets.minus(
    convertOsTokenSharesToAssets(osToken, allocator._periodOsTokenFeeShares),
  )
  allocatorSnapshot.boostEarnedAssets = allocator._periodBoostEarnedAssets.plus(
    convertOsTokenSharesToAssets(osToken, allocator._periodBoostEarnedOsTokenShares),
  )
  allocatorSnapshot.earnedAssets = allocatorSnapshot.stakeEarnedAssets.plus(allocatorSnapshot.boostEarnedAssets)
  allocatorSnapshot.totalAssets = allocator.assets
    .plus(rewardSplitterAssets)
    .plus(allocator.exitingAssets)
    .plus(extraOsTokenAssets)
  allocatorSnapshot.apy = calculateApy(
    allocatorSnapshot.earnedAssets,
    allocator.assets.plus(allocator.exitingAssets).plus(extraOsTokenAssets).minus(allocator._periodStakeEarnedAssets),
    duration,
  )
  allocatorSnapshot.ltv = allocator.ltv
  allocatorSnapshot.save()

  allocator.totalEarnedAssets = allocator.totalEarnedAssets.plus(allocatorSnapshot.earnedAssets)
  allocator.totalStakeEarnedAssets = allocator.totalStakeEarnedAssets.plus(allocatorSnapshot.stakeEarnedAssets)
  allocator.totalBoostEarnedAssets = allocator.totalBoostEarnedAssets.plus(allocatorSnapshot.boostEarnedAssets)
  allocator._periodBoostEarnedAssets = BigInt.zero()
  allocator._periodBoostEarnedOsTokenShares = BigInt.zero()
  allocator._periodStakeEarnedAssets = BigInt.zero()
  allocator._periodOsTokenFeeShares = BigInt.zero()
  allocator.save()

  return allocatorSnapshot
}

export function createAllocatorAction(
  event: ethereum.Event,
  vaultAddress: Address,
  actionType: AllocatorActionType,
  owner: Address,
  assets: BigInt | null,
  shares: BigInt | null,
  idSuffix: string = '',
): void {
  const allocatorActionString = AllocatorActionTypeStrings[actionType]
  if (assets === null && shares === null) {
    log.error('[AllocatorAction] Both assets and shares cannot be null for action={}', [allocatorActionString])
    return
  }
  const txHash = event.transaction.hash.toHex()
  let allocatorActionId = `${txHash}-${event.logIndex.toString()}`
  if (idSuffix.length > 0) {
    allocatorActionId = `${allocatorActionId}-${idSuffix}`
  }
  const allocatorAction = new AllocatorAction(allocatorActionId)
  allocatorAction.hash = event.transaction.hash
  allocatorAction.vault = vaultAddress.toHex()
  allocatorAction.address = owner
  allocatorAction.actionType = allocatorActionString
  allocatorAction.assets = assets
  allocatorAction.shares = shares
  allocatorAction.createdAt = event.block.timestamp
  allocatorAction.save()
}

export function updateAllocatorMintedOsTokenShares(osToken: OsToken, osTokenConfig: OsTokenConfig, vault: Vault): void {
  if (!vault.isOsTokenEnabled) {
    return
  }

  // Prepare all calls for retrieving minted shares from OsToken positions
  let calls: Array<ethereum.Value> = []
  let allocator: Allocator
  const allocatorsToUpdate: Array<Allocator> = []
  const allocators: Array<Allocator> = vault.allocators.load()
  const vaultAddress = Address.fromString(vault.id)
  for (let i = 0; i < allocators.length; i++) {
    allocator = allocators[i]
    // the minted shares left after the full exit are wrong when the burn was handled before the mint
    const isStaleMint = allocator._isOsTokenPositionSyncRequired && allocator.mintedOsTokenShares.gt(BigInt.zero())
    if (allocator.shares.le(BigInt.zero()) && !isStaleMint) {
      continue
    }
    // the vault accrues the OsToken fee only to the positions with shares, and all the position
    // changes are handled through the events, so the other positions cannot change
    if (allocator.mintedOsTokenShares.gt(BigInt.zero()) || allocator._isOsTokenPositionSyncRequired) {
      allocatorsToUpdate.push(allocator)
      calls.push(encodeContractCall(vaultAddress, _getOsTokenPositionsCall(allocator)))
    }
  }

  // Execute calls in chunks of size 100
  let response = chunkedMulticall(null, calls, true, 100)

  let mintedOsTokenSharesDiff: BigInt
  let allocatorNewMintedOsTokenShares: BigInt
  for (let i = 0; i < response.length; i++) {
    allocator = allocatorsToUpdate[i]
    allocatorNewMintedOsTokenShares = ethereum.decode('uint256', response[i]!)!.toBigInt()

    mintedOsTokenSharesDiff = allocatorNewMintedOsTokenShares.minus(allocator.mintedOsTokenShares)
    if (mintedOsTokenSharesDiff.lt(BigInt.zero())) {
      if (!allocator._isOsTokenPositionSyncRequired) {
        log.error(
          '[Allocator] minted OsToken shares update failed for allocator={} osTokenConfig={} mintedOsTokenSharesDiff={}',
          [allocator.id, osTokenConfig.id, mintedOsTokenSharesDiff.toString()],
        )
        continue
      }
      // the burn was handled before the mint, there is no fee accrued
      mintedOsTokenSharesDiff = BigInt.zero()
    }

    allocator.mintedOsTokenShares = allocatorNewMintedOsTokenShares
    allocator._isOsTokenPositionSyncRequired = false
    if (allocator.extraBoostOsTokenShares.gt(BigInt.zero())) {
      // minted shares growth reclassifies part of the extra boosted OsToken shares
      const position = loadLeverageStrategyPosition(vaultAddress, Address.fromBytes(allocator.address))
      syncAllocatorExtraBoostEarnedAssets(osToken, allocator, getBoostedOsTokenShares(position))
    }
    allocator.ltv = getAllocatorLtv(allocator, osToken)
    allocator.ltvStatus = getAllocatorLtvStatus(allocator, osTokenConfig)
    allocator._periodOsTokenFeeShares = allocator._periodOsTokenFeeShares.plus(mintedOsTokenSharesDiff)
    allocator.save()
  }
}

export function getAllocatorLtvStatus(allocator: Allocator, osTokenConfig: OsTokenConfig): string {
  const disabledLiqThresholdPercent = BigInt.fromI32(2).pow(64).minus(BigInt.fromI32(1))
  if (osTokenConfig.liqThresholdPercent.equals(disabledLiqThresholdPercent)) {
    return LtvStatusStrings[LtvStatus.Healthy]
  }
  const ltv = allocator.ltv
  const step = new BigDecimal(osTokenConfig.liqThresholdPercent.minus(osTokenConfig.ltvPercent))
    .div(BigDecimal.fromString('3'))
    .div(BigDecimal.fromString(WAD))
  const healthyLimit = new BigDecimal(osTokenConfig.ltvPercent).div(BigDecimal.fromString(WAD)).plus(step)
  const moderateLimit = healthyLimit.plus(step)
  const riskyLimit = moderateLimit.plus(step)
  if (ltv.le(healthyLimit)) {
    return LtvStatusStrings[LtvStatus.Healthy]
  } else if (ltv.le(moderateLimit)) {
    return LtvStatusStrings[LtvStatus.Moderate]
  } else if (ltv.le(riskyLimit)) {
    return LtvStatusStrings[LtvStatus.Risky]
  }
  return LtvStatusStrings[LtvStatus.Unhealthy]
}

export function getAllocatorLtv(allocator: Allocator, osToken: OsToken): BigDecimal {
  if (allocator.assets.isZero()) {
    return BigDecimal.zero()
  }
  const mintedOsTokenAssets = convertOsTokenSharesToAssets(osToken, allocator.mintedOsTokenShares)
  return new BigDecimal(mintedOsTokenAssets).div(new BigDecimal(allocator.assets))
}

export function getAllocatorApy(
  aave: Aave,
  osToken: OsToken,
  osTokenConfig: OsTokenConfig,
  vault: Vault,
  allocator: Allocator,
): BigDecimal {
  // boost position can exist only in the vaults with OsToken
  const boostPosition = vault.isOsTokenEnabled
    ? loadLeverageStrategyPosition(Address.fromString(allocator.vault), Address.fromBytes(allocator.address))
    : null
  return getAllocatorApyWithBoostPosition(aave, osToken, osTokenConfig, vault, allocator, boostPosition)
}

// Same as getAllocatorApy, but with the boost position resolved by the caller.
// Used by the passes over all the vault allocators to avoid a store read per allocator.
export function getAllocatorApyWithBoostPosition(
  aave: Aave,
  osToken: OsToken,
  osTokenConfig: OsTokenConfig,
  vault: Vault,
  allocator: Allocator,
  boostPosition: LeverageStrategyPosition | null,
): BigDecimal {
  let totalAssets = allocator.assets
  if (!vault.isOsTokenEnabled) {
    return totalAssets.isZero() ? BigDecimal.zero() : vault.apy
  }
  // base APY from vault
  let totalEarnedAssets = getAnnualReward(totalAssets, vault.apy)

  // subtract APY from minted OsToken shares
  if (allocator.mintedOsTokenShares.gt(BigInt.zero())) {
    const mintedOsTokenAssets = convertOsTokenSharesToAssets(osToken, allocator.mintedOsTokenShares)
    const vaultOsTokenMintApy = getVaultOsTokenMintApy(osToken, osTokenConfig)
    totalEarnedAssets = totalEarnedAssets.minus(getAnnualReward(mintedOsTokenAssets, vaultOsTokenMintApy))
  }

  let hasExtraBoostOsTokenShares = false
  if (boostPosition !== null) {
    totalEarnedAssets = totalEarnedAssets.plus(
      getBoostPositionAnnualReward(osToken, aave, vault, osTokenConfig, boostPosition),
    )
    const boostedOsTokenShares = boostPosition.osTokenShares.plus(boostPosition.exitingOsTokenShares)
    if (boostedOsTokenShares.gt(allocator.mintedOsTokenShares)) {
      // extra OsToken shares earn OsToken APY
      hasExtraBoostOsTokenShares = true
      const extraOsTokenShares = boostedOsTokenShares.minus(allocator.mintedOsTokenShares)
      const extraOsTokenAssets = convertOsTokenSharesToAssets(osToken, extraOsTokenShares)
      totalEarnedAssets = totalEarnedAssets.plus(getAnnualReward(extraOsTokenAssets, osToken.apy))
      totalAssets = totalAssets.plus(convertOsTokenSharesToAssets(osToken, extraOsTokenShares))
    }
  }

  if (totalAssets.isZero()) {
    return BigDecimal.zero()
  }

  const allocatorApy = totalEarnedAssets.divDecimal(totalAssets.toBigDecimal()).times(BigDecimal.fromString('100'))

  // allocatorMaxBoostApy models a freshly opened max-leverage position funded purely from the
  // allocator's own stake, so it does not bound allocators who boost extra OsToken shares
  if (hasExtraBoostOsTokenShares) {
    return allocatorApy
  }

  // allocatorMaxBoostApy models a freshly opened max-leverage position: debt equals the strategy
  // deposit and the mint drag is taken at current ratios. Aged positions legitimately drift above
  // it as debt and mint drag compound slower than the vault stake, so only clamp when the
  // calculated APY exceeds the reference max by more than 10% (a data anomaly rather than drift).
  const maxAllocatorApy = vault.allocatorMaxBoostApy.times(BigDecimal.fromString('1.1'))
  if (vault.apy.lt(vault.allocatorMaxBoostApy) && allocatorApy.gt(maxAllocatorApy)) {
    log.warning(
      '[getAllocatorApy] Calculated APY is higher than max boost APY: maxBoostApy={} allocatorApy={} vault={} allocator={}',
      [vault.allocatorMaxBoostApy.toString(), allocatorApy.toString(), vault.id, allocator.address.toHex()],
    )
    return vault.allocatorMaxBoostApy
  }
  return allocatorApy
}

export function increaseAllocatorShares(
  osToken: OsToken,
  osTokenConfig: OsTokenConfig,
  vault: Vault,
  allocator: Allocator,
  shares: BigInt,
): void {
  syncAllocatorPeriodStakeEarnedAssets(vault, allocator)

  allocator.shares = allocator.shares.plus(shares)
  allocator.assets = convertSharesToAssets(vault, allocator.shares)
  syncAllocatorUserCount(allocator)
  if (vault.isOsTokenEnabled) {
    allocator.ltv = getAllocatorLtv(allocator, osToken)
    allocator.ltvStatus = getAllocatorLtvStatus(allocator, osTokenConfig)
  }
}

export function decreaseAllocatorShares(
  osToken: OsToken,
  osTokenConfig: OsTokenConfig,
  vault: Vault,
  allocator: Allocator,
  shares: BigInt,
): void {
  syncAllocatorPeriodStakeEarnedAssets(vault, allocator)

  allocator.shares = allocator.shares.minus(shares)
  allocator.assets = convertSharesToAssets(vault, allocator.shares)
  syncAllocatorUserCount(allocator)
  if (vault.isOsTokenEnabled) {
    allocator.ltv = getAllocatorLtv(allocator, osToken)
    allocator.ltvStatus = getAllocatorLtvStatus(allocator, osTokenConfig)
  }
}

export function updateAllocatorsLtvStatus(): void {
  const network = loadNetwork()!
  let vault: Vault | null
  let vaultAddress: Address
  let osTokenConfig: OsTokenConfig
  let allocators: Array<Allocator>
  const vaultIds = network.vaultIds
  for (let i = 0; i < vaultIds.length; i++) {
    vaultAddress = Address.fromString(vaultIds[i])
    vault = loadVault(vaultAddress)
    if (!vault) {
      log.error('[updateAllocatorsLtvStatus] vault={} not found', [vaultAddress.toHex()])
      continue
    }
    osTokenConfig = loadOsTokenConfig(vault.osTokenConfig)!
    allocators = vault.allocators.load()
    for (let j = 0; j < allocators.length; j++) {
      const allocator = allocators[j]
      allocator.ltvStatus = getAllocatorLtvStatus(allocator, osTokenConfig)
      allocator.save()
    }
  }
}

export function isLeverageStrategyPositionEmpty(position: LeverageStrategyPosition | null): boolean {
  return (
    position === null ||
    (position.osTokenShares.isZero() &&
      position.exitingOsTokenShares.isZero() &&
      position.assets.isZero() &&
      position.exitingAssets.isZero())
  )
}

// The allocator holds dust at most, has no OsToken position, no boost position and nothing accrued
// for the current period, so the APY is zero and the snapshot would repeat the dust balance with zero
// earnings. Once something accrues, the snapshot is written and the period counters are reset,
// so nothing is lost by skipping the inactive allocator
export function isAllocatorInactive(
  allocator: Allocator,
  rewardSplitterAssets: BigInt,
  boostPosition: LeverageStrategyPosition | null,
): boolean {
  return (
    allocator.assets.plus(allocator.exitingAssets).plus(rewardSplitterAssets).lt(ALLOCATOR_DUST_ASSETS) &&
    allocator.mintedOsTokenShares.isZero() &&
    allocator.extraBoostOsTokenShares.isZero() &&
    isLeverageStrategyPositionEmpty(boostPosition) &&
    allocator._periodStakeEarnedAssets.isZero() &&
    allocator._periodBoostEarnedAssets.isZero() &&
    allocator._periodBoostEarnedOsTokenShares.isZero() &&
    allocator._periodOsTokenFeeShares.isZero()
  )
}

export function syncAllocatorPeriodStakeEarnedAssets(vault: Vault, allocator: Allocator): void {
  const assetsBefore = allocator.assets
  const assetsAfter = convertSharesToAssets(vault, allocator.shares)
  allocator._periodStakeEarnedAssets = allocator._periodStakeEarnedAssets.plus(assetsAfter.minus(assetsBefore))
}

export function getBoostedOsTokenShares(position: LeverageStrategyPosition | null): BigInt {
  if (position === null) {
    return BigInt.zero()
  }
  return position.osTokenShares.plus(position.exitingOsTokenShares)
}

export function syncAllocatorExtraBoostEarnedAssets(
  osToken: OsToken,
  allocator: Allocator,
  boostedOsTokenShares: BigInt,
): void {
  // the extra boosted OsToken shares have no offsetting minted position, so their
  // exchange rate appreciation since the last sync is earned by the allocator
  allocator._periodBoostEarnedAssets = allocator._periodBoostEarnedAssets.plus(
    convertOsTokenSharesToAssets(osToken, allocator.extraBoostOsTokenShares).minus(allocator._extraBoostOsTokenAssets),
  )

  let extraBoostOsTokenShares = boostedOsTokenShares.minus(allocator.mintedOsTokenShares)
  if (extraBoostOsTokenShares.lt(BigInt.zero())) {
    extraBoostOsTokenShares = BigInt.zero()
  }
  allocator.extraBoostOsTokenShares = extraBoostOsTokenShares
  allocator._extraBoostOsTokenAssets = convertOsTokenSharesToAssets(osToken, extraBoostOsTokenShares)
}

export function syncAllocatorUserCount(allocator: Allocator): void {
  let counted = allocator.shares.gt(BigInt.zero())
  if (!counted) {
    const position = loadLeverageStrategyPosition(
      Address.fromString(allocator.vault),
      Address.fromBytes(allocator.address),
    )
    counted = !isLeverageStrategyPositionEmpty(position)
  }

  if (counted == allocator._countedAsUser) {
    return
  }
  if (counted) {
    increaseUserVaultsCount(allocator.address)
  } else {
    decreaseUserVaultsCount(allocator.address)
  }
  allocator._countedAsUser = counted
}

export function increaseAllocatorMintedOsTokenShares(
  osToken: OsToken,
  osTokenConfig: OsTokenConfig,
  allocator: Allocator,
  shares: BigInt,
): void {
  allocator.mintedOsTokenShares = allocator.mintedOsTokenShares.plus(shares)
  if (allocator.extraBoostOsTokenShares.gt(BigInt.zero())) {
    // minted shares growth reclassifies part of the extra boosted OsToken shares
    const position = loadLeverageStrategyPosition(
      Address.fromString(allocator.vault),
      Address.fromBytes(allocator.address),
    )
    syncAllocatorExtraBoostEarnedAssets(osToken, allocator, getBoostedOsTokenShares(position))
  }
  allocator.ltv = getAllocatorLtv(allocator, osToken)
  allocator.ltvStatus = getAllocatorLtvStatus(allocator, osTokenConfig)
}

export function decreaseAllocatorMintedOsTokenShares(
  osToken: OsToken,
  osTokenConfig: OsTokenConfig,
  allocator: Allocator,
  shares: BigInt,
): void {
  allocator.mintedOsTokenShares = allocator.mintedOsTokenShares.minus(shares)
  if (allocator.mintedOsTokenShares.le(BigInt.zero())) {
    allocator.mintedOsTokenShares = BigInt.zero()
    // minted shares lag behind the vault by the fee accrued since the last sync, so the vault
    // position can still hold the fee leftover. Verify it during the next OsToken sync.
    allocator._isOsTokenPositionSyncRequired = true
  }
  const position = loadLeverageStrategyPosition(
    Address.fromString(allocator.vault),
    Address.fromBytes(allocator.address),
  )
  if (position !== null) {
    // minted shares reduction reclassifies boosted OsToken shares into extra
    syncAllocatorExtraBoostEarnedAssets(osToken, allocator, getBoostedOsTokenShares(position))
  }
  allocator.ltv = getAllocatorLtv(allocator, osToken)
  allocator.ltvStatus = getAllocatorLtvStatus(allocator, osTokenConfig)
}

function _getOsTokenPositionsCall(allocator: Allocator): Bytes {
  const encodedArgs = ethereum.encode(ethereum.Value.fromAddress(Address.fromBytes(allocator.address)))
  return Bytes.fromHexString(osTokenPositionsSelector).concat(encodedArgs as Bytes)
}
