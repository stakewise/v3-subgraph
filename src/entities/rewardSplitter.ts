import { Address, BigInt, Bytes, ethereum, log } from '@graphprotocol/graph-ts'
import { RewardSplitter, RewardSplitterShareHolder, Vault } from '../../generated/schema'
import { convertSharesToAssets } from './vault'
import { loadV2Pool } from './v2pool'
import { createOrLoadAllocator } from './allocator'
import {
  REWARD_SPLITTER_FACTORY_V1,
  REWARD_SPLITTER_FACTORY_V2,
  REWARD_SPLITTER_FACTORY_V3,
} from '../helpers/constants'
import { chunkedMulticall, encodeContractCall } from '../helpers/utils'

const syncRewardsCallSelector = '0x72c0c211'
const rewardsOfSelector = '0x479ba7ae'

export function loadRewardSplitterShareHolder(
  shareHolderAddress: Address,
  rewardSplitter: Address,
): RewardSplitterShareHolder | null {
  const rewardSplitterShareHolderId = `${rewardSplitter.toHex()}-${shareHolderAddress.toHex()}`
  return RewardSplitterShareHolder.load(rewardSplitterShareHolderId)
}

export function createOrLoadRewardSplitterShareHolder(
  shareHolderAddress: Address,
  rewardSplitter: Address,
  vault: string,
): RewardSplitterShareHolder {
  const rewardSplitterShareHolderId = `${rewardSplitter.toHex()}-${shareHolderAddress.toHex()}`

  let rewardSplitterShareHolder = RewardSplitterShareHolder.load(rewardSplitterShareHolderId)

  if (rewardSplitterShareHolder === null) {
    rewardSplitterShareHolder = new RewardSplitterShareHolder(rewardSplitterShareHolderId)
    rewardSplitterShareHolder.shares = BigInt.zero()
    rewardSplitterShareHolder.address = shareHolderAddress
    rewardSplitterShareHolder.rewardSplitter = rewardSplitter.toHex()
    rewardSplitterShareHolder.vault = vault
    rewardSplitterShareHolder.earnedVaultShares = BigInt.zero()
    rewardSplitterShareHolder.earnedVaultAssets = BigInt.zero()
    rewardSplitterShareHolder.save()
  }

  return rewardSplitterShareHolder
}

export function syncEarnedVaultAssets(vault: Vault, shareHolder: RewardSplitterShareHolder): void {
  const assetsBefore = shareHolder.earnedVaultAssets
  shareHolder.earnedVaultAssets = convertSharesToAssets(vault, shareHolder.earnedVaultShares)

  const allocator = createOrLoadAllocator(Address.fromBytes(shareHolder.address), Address.fromString(vault.id))
  allocator._periodStakeEarnedAssets = allocator._periodStakeEarnedAssets.plus(
    shareHolder.earnedVaultAssets.minus(assetsBefore),
  )
  allocator.save()
}

// The rewards are queried on top of the passed vault state update call
export function updateRewardSplitters(vault: Vault, updateStateCall: ethereum.Value | null): void {
  if (vault.isGenesis && !loadV2Pool()!.migrated) {
    // wait for the migration
    return
  }

  const rewardSplitters: Array<RewardSplitter> = vault.rewardSplitters.load()

  let rewardSplitter: RewardSplitter
  const syncRewardsCall = Bytes.fromHexString(syncRewardsCallSelector)
  for (let i = 0; i < rewardSplitters.length; i++) {
    rewardSplitter = rewardSplitters[i]
    const shareHolders: Array<RewardSplitterShareHolder> = rewardSplitter.shareHolders.load()
    if (shareHolders.length == 0) {
      continue
    }
    let calls: Array<ethereum.Value> = [encodeContractCall(Address.fromString(rewardSplitter.id), syncRewardsCall)]
    for (let j = 0; j < shareHolders.length; j++) {
      calls.push(
        encodeContractCall(
          Address.fromString(rewardSplitter.id),
          _getRewardsOfCall(Address.fromBytes(shareHolders[j].address)),
        ),
      )
    }

    // syncRewards can revert, e.g. while the vault state update is required, the rewards are then updated
    // on the next sync. The failed calls must not abort the sync of the other reward splitters and vaults
    const result = chunkedMulticall(updateStateCall, calls, false)
    const isSynced = result[0] !== null
    if (!isSynced) {
      log.warning('[RewardSplitter] syncRewards reverted, keeping earned shares rewardSplitter={}', [rewardSplitter.id])
    }

    let shareHolder: RewardSplitterShareHolder
    for (let j = 0; j < shareHolders.length; j++) {
      shareHolder = shareHolders[j]
      // the first result is of syncRewards
      const rewards = result[j + 1]
      if (isSynced && rewards !== null) {
        shareHolder.earnedVaultShares = ethereum.decode('uint256', rewards)!.toBigInt()
      }
      // the shares earned before can still be withdrawn, so their assets must follow the vault rate
      syncEarnedVaultAssets(vault, shareHolder)
      shareHolder.save()
    }
  }
}

function _getRewardsOfCall(shareHolder: Address): Bytes {
  const encodedRewardsOfArgs = ethereum.encode(ethereum.Value.fromAddress(shareHolder))
  return Bytes.fromHexString(rewardsOfSelector).concat(encodedRewardsOfArgs as Bytes)
}

export function getRewardSplitterVersion(factoryAddress: Address): BigInt | null {
  if (factoryAddress == Address.fromString(REWARD_SPLITTER_FACTORY_V1)) {
    return BigInt.fromI32(1)
  }
  if (factoryAddress == Address.fromString(REWARD_SPLITTER_FACTORY_V2)) {
    return BigInt.fromI32(2)
  }
  if (factoryAddress == Address.fromString(REWARD_SPLITTER_FACTORY_V3)) {
    return BigInt.fromI32(3)
  }
  return null
}
