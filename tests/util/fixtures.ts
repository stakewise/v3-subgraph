import { Address, BigDecimal, BigInt, Bytes, ethereum } from '@graphprotocol/graph-ts'
import { newMockEvent } from 'matchstick-as'
import { Network, OsToken, OsTokenConfig, Vault } from '../../generated/schema'
import { WAD } from '../../src/helpers/constants'

const wad = BigInt.fromString(WAD)
const FEE_RECIPIENT = Address.fromString('0x00000000000000000000000000000000000000fe')

// 100 shares hold 100 assets
export function createVault(address: Address, isMetaVault: boolean): Vault {
  const vault = new Vault(address.toHex())
  vault.factory = address
  vault.admin = FEE_RECIPIENT
  vault.capacity = BigInt.zero()
  vault.feePercent = 0
  vault.feeRecipient = FEE_RECIPIENT
  vault.depositDataManager = FEE_RECIPIENT
  vault.consensusReward = BigInt.zero()
  vault.lockedExecutionReward = BigInt.zero()
  vault.unlockedExecutionReward = BigInt.zero()
  vault.slashedMevReward = BigInt.zero()
  vault.canHarvest = false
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
  vault.isErc20 = false
  vault.isOsTokenEnabled = true
  vault.isMetaVault = isMetaVault
  vault.isCollateralized = true
  vault.isStateUpdateRequired = false
  vault.addressString = address.toHex()
  vault.createdAt = BigInt.zero()
  vault.version = BigInt.fromI32(6)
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

export function createNetwork(): Network {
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
  return network
}

export function createOsToken(): OsToken {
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

export function uint256(value: BigInt): Bytes {
  return ethereum.encode(ethereum.Value.fromUnsignedBigInt(value))!
}

export function callResult(success: boolean, data: Bytes): ethereum.Value {
  const result: Array<ethereum.Value> = [ethereum.Value.fromBoolean(success), ethereum.Value.fromBytes(data)]
  return ethereum.Value.fromTuple(changetype<ethereum.Tuple>(result))
}

export function mockEvent(address: Address, names: Array<string>, values: Array<ethereum.Value>): ethereum.Event {
  const event = newMockEvent()
  event.address = address
  event.parameters = new Array<ethereum.EventParam>()
  for (let i = 0; i < names.length; i++) {
    event.parameters.push(new ethereum.EventParam(names[i], values[i]))
  }
  return event
}
