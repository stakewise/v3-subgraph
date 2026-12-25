import { describe, test, afterEach, assert, clearStore } from 'matchstick-as'
import { Address, BigDecimal, BigInt } from '@graphprotocol/graph-ts'
import { ExitRequest, Network, OsToken, OsTokenConfig, Vault } from '../generated/schema'

import { createOrLoadAave } from '../src/entities/aave'
import { createOrLoadAllocator, loadAllocator } from '../src/entities/allocator'
import { syncFeeRecipientShares } from '../src/entities/vault'
import { handleTransfer } from '../src/mappings/erc20Vault'
import {
  handleFeeRecipientUpdated,
  handleFeeSharesMinted,
  handleOsTokenMinted,
  handleV1ExitQueueEntered,
} from '../src/mappings/vault'
import { WAD } from '../src/helpers/constants'
import {
  createExitQueueEnteredEvent,
  createFeeRecipientUpdatedEvent,
  createFeeSharesMintedEvent,
  createOsTokenMintedEvent,
  createTransferEvent,
} from './util/events'

const VAULT = Address.fromString('0x0000000000000000000000000000000000000AAA')
const OLD_FEE_RECIPIENT = Address.fromString('0x0000000000000000000000000000000000000001')
const NEW_FEE_RECIPIENT = Address.fromString('0x0000000000000000000000000000000000000002')
const USER = Address.fromString('0x0000000000000000000000000000000000000003')

const wad = BigInt.fromString(WAD)

function createNetwork(): void {
  const network = new Network('0')
  network.factoriesInitialized = true
  network.totalAssets = BigInt.zero()
  network.totalEarnedAssets = BigInt.zero()
  network.vaultsCount = 0
  network.collateralizedVaultsCount = 0
  network.vaultIds = []
  network.osTokenVaultIds = []
  network.oraclesConfigIpfsHash = ''
  network.usersCount = 0
  network.save()
}

function createOsToken(): OsToken {
  const osToken = new OsToken('1')
  osToken.apy = BigDecimal.zero()
  osToken.apys = []
  osToken.feePercent = 0
  osToken.totalAssets = wad.times(BigInt.fromI32(105))
  osToken.totalSupply = wad.times(BigInt.fromI32(100))
  osToken.save()

  const osTokenConfig = new OsTokenConfig('2')
  osTokenConfig.ltvPercent = wad.times(BigInt.fromI32(90)).div(BigInt.fromI32(100))
  osTokenConfig.leverageMaxMintLtvPercent = osTokenConfig.ltvPercent
  osTokenConfig.liqThresholdPercent = wad.times(BigInt.fromI32(92)).div(BigInt.fromI32(100))
  osTokenConfig.save()
  return osToken
}

function createVault(isErc20: boolean): Vault {
  const vault = new Vault(VAULT.toHex())
  vault.factory = VAULT
  vault.admin = OLD_FEE_RECIPIENT
  vault.capacity = BigInt.zero()
  vault.feePercent = 1000
  vault.feeRecipient = OLD_FEE_RECIPIENT
  vault.depositDataManager = OLD_FEE_RECIPIENT
  vault.consensusReward = BigInt.zero()
  vault.lockedExecutionReward = BigInt.zero()
  vault.unlockedExecutionReward = BigInt.zero()
  vault.slashedMevReward = BigInt.zero()
  vault.canHarvest = true
  vault.subVaultsCount = 0
  vault.parentMetaVaults = []
  vault.totalShares = wad.times(BigInt.fromI32(100))
  vault.queuedShares = BigInt.zero()
  vault.score = BigDecimal.zero()
  vault.totalAssets = wad.times(BigInt.fromI32(100))
  vault.rate = wad
  vault.exitingAssets = BigInt.zero()
  vault.exitingTickets = BigInt.zero()
  vault.isPrivate = false
  vault.isBlocklist = false
  vault.isErc20 = isErc20
  vault.isOsTokenEnabled = true
  vault.isMetaVault = false
  vault.isCollateralized = true
  vault.isStateUpdateRequired = false
  vault.addressString = VAULT.toHex()
  vault.createdAt = BigInt.zero()
  vault.version = BigInt.fromI32(5)
  vault.osTokenConfig = '2'
  vault.isGenesis = false
  vault.apy = BigDecimal.zero()
  vault.baseApy = BigDecimal.zero()
  vault.extraApy = BigDecimal.zero()
  vault.allocatorMaxBoostApy = BigDecimal.zero()
  vault.blocklistCount = BigInt.zero()
  vault.whitelistCount = BigInt.zero()
  vault._periodEarnedAssets = BigInt.zero()
  vault.save()
  return vault
}

// the fee recipient is changed after the rewards update, but before the vault harvest: the pending fee shares are
// synced to the old fee recipient, while the harvest mints them to the new one
function mintFeeSharesToNewFeeRecipient(isErc20: boolean): void {
  createNetwork()
  createOrLoadAave().save()
  const osToken = createOsToken()
  const vault = createVault(isErc20)

  syncFeeRecipientShares(osToken, vault, wad)
  handleFeeRecipientUpdated(createFeeRecipientUpdatedEvent(VAULT, OLD_FEE_RECIPIENT, NEW_FEE_RECIPIENT))
  assert.assertTrue(loadAllocator(NEW_FEE_RECIPIENT, VAULT) === null)

  handleFeeSharesMinted(createFeeSharesMintedEvent(VAULT, NEW_FEE_RECIPIENT, wad, wad))
}

describe('handleFeeSharesMinted', () => {
  afterEach(() => {
    clearStore()
  })

  test('creates the allocator without adding the shares', () => {
    handleFeeSharesMinted(createFeeSharesMintedEvent(VAULT, NEW_FEE_RECIPIENT, wad, wad))

    // the shares are synced with the chain state
    assert.bigIntEquals(loadAllocator(NEW_FEE_RECIPIENT, VAULT)!.shares, BigInt.zero())
  })

  test('keeps the shares of the existing allocator', () => {
    const allocator = createOrLoadAllocator(NEW_FEE_RECIPIENT, VAULT)
    allocator.shares = wad
    allocator.save()

    handleFeeSharesMinted(createFeeSharesMintedEvent(VAULT, NEW_FEE_RECIPIENT, wad, wad))

    assert.bigIntEquals(loadAllocator(NEW_FEE_RECIPIENT, VAULT)!.shares, wad)
  })

  test('does not create the empty allocator when no shares are minted', () => {
    handleFeeSharesMinted(createFeeSharesMintedEvent(VAULT, NEW_FEE_RECIPIENT, BigInt.zero(), BigInt.fromI32(1)))

    assert.assertTrue(loadAllocator(NEW_FEE_RECIPIENT, VAULT) === null)
  })

  test('processes the exit of the new fee recipient', () => {
    mintFeeSharesToNewFeeRecipient(false)

    const positionTicket = BigInt.fromI32(7)
    handleV1ExitQueueEntered(
      createExitQueueEnteredEvent(VAULT, NEW_FEE_RECIPIENT, NEW_FEE_RECIPIENT, positionTicket, wad),
    )

    const exitRequest = ExitRequest.load(`${VAULT.toHex()}-7`)!
    assert.bigIntEquals(exitRequest.totalTickets, wad)
    assert.bigIntEquals(loadAllocator(NEW_FEE_RECIPIENT, VAULT)!.exitingAssets, exitRequest.totalAssets)
  })

  test('processes the ERC-20 shares transfer of the new fee recipient', () => {
    mintFeeSharesToNewFeeRecipient(true)

    handleTransfer(createTransferEvent(VAULT, NEW_FEE_RECIPIENT, USER, wad))

    assert.bigIntEquals(loadAllocator(USER, VAULT)!.shares, wad)
  })

  test('processes the OsToken mint of the new fee recipient', () => {
    mintFeeSharesToNewFeeRecipient(false)

    const osTokenShares = wad.div(BigInt.fromI32(2))
    handleOsTokenMinted(
      createOsTokenMintedEvent(VAULT, NEW_FEE_RECIPIENT, NEW_FEE_RECIPIENT, osTokenShares, osTokenShares, USER),
    )

    assert.bigIntEquals(loadAllocator(NEW_FEE_RECIPIENT, VAULT)!.mintedOsTokenShares, osTokenShares)
  })
})
