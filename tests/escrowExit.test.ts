import { describe, test, beforeEach, afterEach, assert, clearStore, createMockedFunction } from 'matchstick-as'
import { Address, BigDecimal, BigInt, Bytes, ethereum, store } from '@graphprotocol/graph-ts'
import { Allocator, LeverageStrategyPosition, OsToken, OsTokenConfig, Vault } from '../generated/schema'
import { PositionCreated } from '../generated/OsTokenVaultEscrow/OsTokenVaultEscrow'
import { ExitQueueEntered } from '../generated/AaveLeverageStrategyV1/AaveLeverageStrategy'
import { handlePositionCreated } from '../src/mappings/osTokenVaultEscrow'
import { handleExitQueueEntered } from '../src/mappings/leverageStrategy'
import { handleV1ExitQueueEntered } from '../src/mappings/vault'
import {
  createOrLoadAllocator,
  getAllocatorId,
  increaseAllocatorMintedOsTokenShares,
  updateAllocatorMintedOsTokenShares,
} from '../src/entities/allocator'
import { createOrLoadAave, createOrLoadAavePosition } from '../src/entities/aave'
import { updateLeveragePosition } from '../src/entities/leverageStrategy'
import { encodeContractCall } from '../src/helpers/utils'
import { MULTICALL, WAD } from '../src/helpers/constants'
import { createExitQueueEnteredEvent } from './util/events'
import { callResult, createNetwork, createOsToken, createVault, mockEvent, uint256 } from './util/fixtures'

const VAULT = Address.fromString('0x0000000000000000000000000000000000000aaa')
const USER = Address.fromString('0x0000000000000000000000000000000000000001')
const PROXY = Address.fromString('0x0000000000000000000000000000000000000002')
const ESCROW = Address.fromString('0x00000000000000000000000000000000000000e5')
const STRATEGY = Address.fromString('0x00000000000000000000000000000000000000e6')
const TICKET = BigInt.fromI32(7)
const EXIT_REQUEST_ID = `${VAULT.toHex()}-7`
const tryAggregateSig = 'tryAggregate(bool,(address,bytes)[]):((bool,bytes)[])'

function createPositionCreatedEvent(osTokenShares: i32): PositionCreated {
  return changetype<PositionCreated>(
    mockEvent(
      ESCROW,
      ['vault', 'exitPositionTicket', 'owner', 'osTokenShares', 'cumulativeFeePerShare'],
      [
        ethereum.Value.fromAddress(VAULT),
        ethereum.Value.fromUnsignedBigInt(TICKET),
        ethereum.Value.fromAddress(PROXY),
        ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(osTokenShares)),
        ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1)),
      ],
    ),
  )
}

function createStrategyExitEvent(): ExitQueueEntered {
  return changetype<ExitQueueEntered>(
    mockEvent(
      STRATEGY,
      ['vault', 'user', 'positionTicket', 'timestamp', 'osTokenShares', 'positionPercent'],
      [
        ethereum.Value.fromAddress(VAULT),
        ethereum.Value.fromAddress(USER),
        ethereum.Value.fromUnsignedBigInt(TICKET),
        ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1)),
        ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(500)),
        ethereum.Value.fromUnsignedBigInt(BigInt.fromString(WAD)),
      ],
    ),
  )
}

function mockOsTokenPosition(shares: BigInt): void {
  const positionCall = Bytes.fromHexString('0x4ec96b22').concat(ethereum.encode(ethereum.Value.fromAddress(PROXY))!)
  createMockedFunction(Address.fromString(MULTICALL), 'tryAggregate', tryAggregateSig)
    .withArgs([ethereum.Value.fromBoolean(true), ethereum.Value.fromArray([encodeContractCall(VAULT, positionCall)])])
    .returns([ethereum.Value.fromArray([callResult(true, uint256(shares))])])
}

describe('exit through the leverage strategy', () => {
  beforeEach(() => {
    createNetwork()
    createOsToken()
    const aave = createOrLoadAave()
    aave.leverageMaxBorrowLtvPercent = BigInt.fromString(WAD).times(BigInt.fromI32(9)).div(BigInt.fromI32(10))
    aave.save()
    createVault(VAULT, true)

    createOrLoadAllocator(USER, VAULT)
    // both are created by handleStrategyProxyCreated
    createOrLoadAllocator(PROXY, VAULT)
    const aavePosition = createOrLoadAavePosition(PROXY)
    aavePosition.suppliedOsTokenShares = BigInt.fromI32(1000)
    aavePosition.borrowedAssets = BigInt.fromI32(400)
    aavePosition.save()

    const position = new LeverageStrategyPosition(getAllocatorId(USER, VAULT))
    position.proxy = PROXY
    position.user = USER
    position.vault = VAULT.toHex()
    position.osTokenShares = BigInt.zero()
    position.assets = BigInt.zero()
    position.borrowLtv = BigDecimal.zero()
    position.exitingPercent = BigInt.zero()
    position.exitingOsTokenShares = BigInt.zero()
    position.exitingAssets = BigInt.zero()
    position.version = BigInt.fromI32(2)
    position.save()
  })

  afterEach(() => {
    clearStore()
  })

  test('uses the exit request assets when it exists', () => {
    const allocator = Allocator.load(getAllocatorId(PROXY, VAULT))!
    allocator.shares = BigInt.fromI32(1000)
    allocator.assets = BigInt.fromI32(1000)
    allocator.mintedOsTokenShares = BigInt.fromI32(500)
    allocator.save()

    handleV1ExitQueueEntered(createExitQueueEnteredEvent(VAULT, PROXY, ESCROW, TICKET, BigInt.fromI32(1000)))
    handlePositionCreated(createPositionCreatedEvent(500))
    handleExitQueueEntered(createStrategyExitEvent())

    // 500 osToken shares are worth 525 assets
    assert.fieldEquals('OsTokenExitRequest', EXIT_REQUEST_ID, 'ltv', '0.525')
    assert.fieldEquals('LeverageStrategyPosition', getAllocatorId(USER, VAULT), 'exitingAssets', '600')
  })

  test('is handled before the events of the vault created in the same block', () => {
    handlePositionCreated(createPositionCreatedEvent(500))
    handleExitQueueEntered(createStrategyExitEvent())

    assert.fieldEquals('OsTokenExitRequest', EXIT_REQUEST_ID, 'osTokenShares', '500')
    assert.fieldEquals('OsTokenExitRequest', EXIT_REQUEST_ID, 'ltv', '0')
    assert.fieldEquals('LeverageStrategyPosition', getAllocatorId(USER, VAULT), 'exitRequest', EXIT_REQUEST_ID)
  })

  test('creates the missing allocator of the position owner', () => {
    store.remove('Allocator', getAllocatorId(PROXY, VAULT))
    handlePositionCreated(createPositionCreatedEvent(500))
    assert.fieldEquals('Allocator', getAllocatorId(PROXY, VAULT), 'mintedOsTokenShares', '0')
    assert.fieldEquals('OsTokenExitRequest', EXIT_REQUEST_ID, 'osTokenShares', '500')
  })

  test('the position is recovered after the vault events are handled', () => {
    handlePositionCreated(createPositionCreatedEvent(500))
    handleExitQueueEntered(createStrategyExitEvent())
    handleV1ExitQueueEntered(createExitQueueEnteredEvent(VAULT, PROXY, ESCROW, TICKET, BigInt.fromI32(1000)))

    const position = LeverageStrategyPosition.load(getAllocatorId(USER, VAULT))!
    updateLeveragePosition(createOrLoadAave(), OsToken.load('1')!, position)
    assert.bigIntEquals(BigInt.fromI32(600), position.exitingAssets)
  })

  test('minted shares are corrected after the full exit', () => {
    handlePositionCreated(createPositionCreatedEvent(500))
    const osToken = OsToken.load('1')!
    const osTokenConfig = OsTokenConfig.load('2')!
    const allocator = Allocator.load(getAllocatorId(PROXY, VAULT))!
    increaseAllocatorMintedOsTokenShares(osToken, osTokenConfig, allocator, BigInt.fromI32(500))
    allocator.save()
    assert.bigIntEquals(BigInt.zero(), allocator.shares)

    mockOsTokenPosition(BigInt.zero())
    updateAllocatorMintedOsTokenShares(osToken, osTokenConfig, Vault.load(VAULT.toHex())!)
    assert.fieldEquals('Allocator', allocator.id, 'mintedOsTokenShares', '0')
    assert.fieldEquals('Allocator', allocator.id, '_isOsTokenPositionSyncRequired', 'false')
  })

  test('minted shares are corrected when the burn was handled before the mint', () => {
    handlePositionCreated(createPositionCreatedEvent(300))

    const osToken = OsToken.load('1')!
    const osTokenConfig = OsTokenConfig.load('2')!
    const allocator = Allocator.load(getAllocatorId(PROXY, VAULT))!
    allocator.shares = BigInt.fromI32(1000)
    allocator.assets = BigInt.fromI32(1000)
    increaseAllocatorMintedOsTokenShares(osToken, osTokenConfig, allocator, BigInt.fromI32(500))
    allocator.save()

    mockOsTokenPosition(BigInt.fromI32(200))
    updateAllocatorMintedOsTokenShares(osToken, osTokenConfig, Vault.load(VAULT.toHex())!)

    assert.fieldEquals('Allocator', allocator.id, 'mintedOsTokenShares', '200')
    assert.fieldEquals('Allocator', allocator.id, '_periodOsTokenFeeShares', '0')
  })
})
