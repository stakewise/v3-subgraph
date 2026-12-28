import { describe, test, beforeEach, afterEach, assert, clearStore, createMockedFunction } from 'matchstick-as'
import { Address, BigInt, Bytes, ethereum } from '@graphprotocol/graph-ts'
import { RewardSplitter, Vault } from '../generated/schema'
import { createOrLoadRewardSplitterShareHolder, updateRewardSplitters } from '../src/entities/rewardSplitter'
import { getUpdateStateCall } from '../src/entities/vault'
import { getAllocatorId } from '../src/entities/allocator'
import { encodeContractCall } from '../src/helpers/utils'
import { MULTICALL } from '../src/helpers/constants'
import { callResult, createNetwork, createOsToken, createVault, uint256 } from './util/fixtures'

const VAULT = Address.fromString('0x0000000000000000000000000000000000000aaa')
const SPLITTER_1 = Address.fromString('0x0000000000000000000000000000000000000bb1')
const SPLITTER_2 = Address.fromString('0x0000000000000000000000000000000000000bb2')
const HOLDER = Address.fromString('0x0000000000000000000000000000000000000001')
const tryAggregateSig = 'tryAggregate(bool,(address,bytes)[]):((bool,bytes)[])'

function createRewardSplitter(address: Address): void {
  const rewardSplitter = new RewardSplitter(address.toHex())
  rewardSplitter.version = BigInt.fromI32(2)
  rewardSplitter.owner = HOLDER
  rewardSplitter.vault = VAULT.toHex()
  rewardSplitter.totalShares = BigInt.fromI32(1)
  rewardSplitter.save()

  const shareHolder = createOrLoadRewardSplitterShareHolder(HOLDER, address, VAULT.toHex())
  shareHolder.shares = BigInt.fromI32(1)
  shareHolder.earnedVaultShares = BigInt.fromI32(50)
  shareHolder.earnedVaultAssets = BigInt.fromI32(50)
  shareHolder.save()
}

function mockRewards(address: Address, isSynced: boolean, rewards: BigInt | null): void {
  const empty = new Bytes(0)
  const rewardsOfCall = Bytes.fromHexString('0x479ba7ae').concat(ethereum.encode(ethereum.Value.fromAddress(HOLDER))!)
  createMockedFunction(Address.fromString(MULTICALL), 'tryAggregate', tryAggregateSig)
    .withArgs([
      ethereum.Value.fromBoolean(false),
      ethereum.Value.fromArray([
        getUpdateStateCall(Vault.load(VAULT.toHex())!)!,
        encodeContractCall(address, Bytes.fromHexString('0x72c0c211')),
        encodeContractCall(address, rewardsOfCall),
      ]),
    ])
    .returns([
      ethereum.Value.fromArray([
        callResult(true, empty),
        callResult(isSynced, empty),
        callResult(rewards !== null, rewards !== null ? uint256(rewards) : empty),
      ]),
    ])
}

// 1 share is worth 2 assets
function assertRewards(address: Address, rewards: i32): void {
  const id = `${address.toHex()}-${HOLDER.toHex()}`
  assert.fieldEquals('RewardSplitterShareHolder', id, 'earnedVaultShares', rewards.toString())
  assert.fieldEquals('RewardSplitterShareHolder', id, 'earnedVaultAssets', (rewards * 2).toString())
}

function assertPeriodEarned(assets: string): void {
  assert.fieldEquals('Allocator', getAllocatorId(HOLDER, VAULT), '_periodStakeEarnedAssets', assets)
}

function sync(): void {
  const vault = Vault.load(VAULT.toHex())!
  updateRewardSplitters(vault, getUpdateStateCall(vault))
}

describe('updateRewardSplitters', () => {
  beforeEach(() => {
    createNetwork()
    createOsToken()
    const vault = createVault(VAULT, false)
    vault.rewardsRoot = Bytes.fromHexString('0x' + '11'.repeat(32))
    vault.proofReward = BigInt.fromI32(1)
    vault.proofUnlockedMevReward = BigInt.zero()
    vault.totalAssets = vault.totalShares.times(BigInt.fromI32(2))
    vault.proof = ['0x' + '22'.repeat(32)]
    vault.save()
    createRewardSplitter(SPLITTER_1)
    createRewardSplitter(SPLITTER_2)
  })

  afterEach(() => {
    clearStore()
  })

  test('syncs the rewards', () => {
    mockRewards(SPLITTER_1, true, BigInt.fromI32(70))
    mockRewards(SPLITTER_2, true, BigInt.fromI32(80))
    sync()
    assertRewards(SPLITTER_1, 70)
    assertRewards(SPLITTER_2, 80)
    // from 50 + 50 to 140 + 160 assets
    assertPeriodEarned('200')
  })

  test('keeps the earned shares of the reward splitter that cannot be synced', () => {
    mockRewards(SPLITTER_1, false, BigInt.fromI32(70))
    mockRewards(SPLITTER_2, true, BigInt.fromI32(80))
    sync()
    assertRewards(SPLITTER_1, 50)
    assertRewards(SPLITTER_2, 80)
    // from 50 + 50 to 100 + 160 assets
    assertPeriodEarned('160')
  })

  test('keeps the earned shares of the shareholder with the failed rewards call', () => {
    mockRewards(SPLITTER_1, true, null)
    mockRewards(SPLITTER_2, true, BigInt.fromI32(80))
    sync()
    assertRewards(SPLITTER_1, 50)
    assertRewards(SPLITTER_2, 80)
  })
})
