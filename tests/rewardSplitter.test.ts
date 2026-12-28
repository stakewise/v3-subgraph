import { describe, test, beforeEach, afterEach, assert, clearStore } from 'matchstick-as'
import { Address, BigInt, ethereum } from '@graphprotocol/graph-ts'
import { RewardSplitter } from '../generated/schema'
import { RewardsWithdrawn } from '../generated/templates/RewardSplitter/RewardSplitter'
import { handleRewardsWithdrawn } from '../src/mappings/rewardSplitter'
import { handleTransfer } from '../src/mappings/erc20Vault'
import { createOrLoadAllocator, getAllocatorId } from '../src/entities/allocator'
import { createOrLoadAave } from '../src/entities/aave'
import { createOrLoadRewardSplitterShareHolder } from '../src/entities/rewardSplitter'
import { createTransferEvent } from './util/events'
import { createNetwork, createOsToken, createVault, mockEvent } from './util/fixtures'

const VAULT = Address.fromString('0x0000000000000000000000000000000000000aaa')
const REWARD_SPLITTER = Address.fromString('0x0000000000000000000000000000000000000bbb')
const SHARE_HOLDER = Address.fromString('0x0000000000000000000000000000000000000001')
const STRANGER = Address.fromString('0x0000000000000000000000000000000000000002')
const SHARE_HOLDER_ID = `${REWARD_SPLITTER.toHex()}-${SHARE_HOLDER.toHex()}`

function createRewardsWithdrawnEvent(account: Address, amount: i32): RewardsWithdrawn {
  return changetype<RewardsWithdrawn>(
    mockEvent(
      REWARD_SPLITTER,
      ['account', 'amount'],
      [ethereum.Value.fromAddress(account), ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))],
    ),
  )
}

describe('reward splitter', () => {
  beforeEach(() => {
    createNetwork()
    createOsToken()
    createOrLoadAave().save()

    // 1 share is worth 2 assets
    const vault = createVault(VAULT, false)
    vault.isErc20 = true
    vault.totalAssets = vault.totalShares.times(BigInt.fromI32(2))
    vault.save()

    const rewardSplitter = new RewardSplitter(REWARD_SPLITTER.toHex())
    rewardSplitter.version = BigInt.fromI32(3)
    rewardSplitter.owner = SHARE_HOLDER
    rewardSplitter.vault = VAULT.toHex()
    rewardSplitter.totalShares = BigInt.fromI32(1)
    rewardSplitter.save()

    const shareHolder = createOrLoadRewardSplitterShareHolder(SHARE_HOLDER, REWARD_SPLITTER, VAULT.toHex())
    shareHolder.shares = BigInt.fromI32(1)
    shareHolder.earnedVaultShares = BigInt.fromI32(50)
    shareHolder.earnedVaultAssets = BigInt.fromI32(90)
    shareHolder.save()
  })

  afterEach(() => {
    clearStore()
  })

  test('withdrawal decreases the shareholder rewards', () => {
    handleRewardsWithdrawn(createRewardsWithdrawnEvent(SHARE_HOLDER, 20))

    assert.fieldEquals('RewardSplitterShareHolder', SHARE_HOLDER_ID, 'earnedVaultShares', '30')
    assert.fieldEquals('RewardSplitterShareHolder', SHARE_HOLDER_ID, 'earnedVaultAssets', '60')
    assert.fieldEquals('Allocator', getAllocatorId(SHARE_HOLDER, VAULT), '_periodStakeEarnedAssets', '10')
    assert.entityCount('Transaction', 1)
  })

  test('withdrawal above the synced rewards leaves zero', () => {
    handleRewardsWithdrawn(createRewardsWithdrawnEvent(SHARE_HOLDER, 51))

    assert.fieldEquals('RewardSplitterShareHolder', SHARE_HOLDER_ID, 'earnedVaultShares', '0')
    assert.fieldEquals('RewardSplitterShareHolder', SHARE_HOLDER_ID, 'earnedVaultAssets', '0')
  })

  test('withdrawal of an account that was never a shareholder is skipped', () => {
    handleRewardsWithdrawn(createRewardsWithdrawnEvent(STRANGER, 0))

    assert.entityCount('RewardSplitterShareHolder', 1)
    assert.entityCount('Allocator', 0)
    assert.entityCount('Transaction', 0)
    assert.fieldEquals('RewardSplitterShareHolder', SHARE_HOLDER_ID, 'earnedVaultShares', '50')
  })

  test('zero transfer from an address without allocator is skipped', () => {
    handleTransfer(createTransferEvent(VAULT, REWARD_SPLITTER, STRANGER, BigInt.zero()))

    assert.entityCount('Allocator', 0)
    assert.entityCount('AllocatorAction', 0)
    assert.entityCount('Transaction', 0)
  })

  test('zero transfer of an existing allocator is skipped', () => {
    const allocator = createOrLoadAllocator(SHARE_HOLDER, VAULT)
    allocator.shares = BigInt.fromI32(10)
    allocator.save()
    handleTransfer(createTransferEvent(VAULT, SHARE_HOLDER, STRANGER, BigInt.zero()))

    assert.fieldEquals('Allocator', allocator.id, 'shares', '10')
    assert.entityCount('Allocator', 1)
    assert.entityCount('AllocatorAction', 0)
  })
})
