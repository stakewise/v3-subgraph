import { newMockEvent } from 'matchstick-as'
import { Address, BigInt, ethereum } from '@graphprotocol/graph-ts'

import { PoolCreated } from '../../generated/UniswapFactory/UniswapFactory'
import { Swap } from '../../generated/templates/UniswapPool/UniswapPool'
import { Transfer } from '../../generated/templates/Erc20Vault/Erc20Vault'
import {
  ExitQueueEntered,
  FeeRecipientUpdated,
  FeeSharesMinted,
  OsTokenMinted,
} from '../../generated/templates/Vault/Vault'

export function createPoolCreatedEvent(
  factoryAddress: Address,
  token0: Address,
  token1: Address,
  fee: i32,
  tickSpacing: i32,
  pool: Address,
): PoolCreated {
  const mockEvent = newMockEvent()

  const event = new PoolCreated(
    factoryAddress,
    mockEvent.logIndex,
    mockEvent.transactionLogIndex,
    mockEvent.logType,
    mockEvent.block,
    mockEvent.transaction,
    mockEvent.parameters,
    null,
  )

  event.parameters = new Array<ethereum.EventParam>()

  event.parameters.push(new ethereum.EventParam('token0', ethereum.Value.fromAddress(token0)))
  event.parameters.push(new ethereum.EventParam('token1', ethereum.Value.fromAddress(token1)))
  event.parameters.push(new ethereum.EventParam('fee', ethereum.Value.fromI32(fee)))
  event.parameters.push(new ethereum.EventParam('tickSpacing', ethereum.Value.fromI32(tickSpacing)))
  event.parameters.push(new ethereum.EventParam('pool', ethereum.Value.fromAddress(pool)))

  return event
}

export function createSwapEvent(
  poolAddress: Address,
  sender: Address,
  recipient: Address,
  amount0: BigInt,
  amount1: BigInt,
  sqrtPriceX96: BigInt,
  liquidity: BigInt,
  tick: i32,
): Swap {
  const mockEvent = newMockEvent()

  const event = new Swap(
    poolAddress,
    mockEvent.logIndex,
    mockEvent.transactionLogIndex,
    mockEvent.logType,
    mockEvent.block,
    mockEvent.transaction,
    mockEvent.parameters,
    null,
  )

  event.parameters = new Array<ethereum.EventParam>()

  event.parameters.push(new ethereum.EventParam('sender', ethereum.Value.fromAddress(sender)))
  event.parameters.push(new ethereum.EventParam('recipient', ethereum.Value.fromAddress(recipient)))
  event.parameters.push(new ethereum.EventParam('amount0', ethereum.Value.fromSignedBigInt(amount0)))
  event.parameters.push(new ethereum.EventParam('amount1', ethereum.Value.fromSignedBigInt(amount1)))
  event.parameters.push(new ethereum.EventParam('sqrtPriceX96', ethereum.Value.fromUnsignedBigInt(sqrtPriceX96)))
  event.parameters.push(new ethereum.EventParam('liquidity', ethereum.Value.fromUnsignedBigInt(liquidity)))
  event.parameters.push(new ethereum.EventParam('tick', ethereum.Value.fromI32(tick)))

  return event
}

export function createFeeSharesMintedEvent(
  vault: Address,
  receiver: Address,
  shares: BigInt,
  assets: BigInt,
): FeeSharesMinted {
  const mockEvent = newMockEvent()

  const event = new FeeSharesMinted(
    vault,
    mockEvent.logIndex,
    mockEvent.transactionLogIndex,
    mockEvent.logType,
    mockEvent.block,
    mockEvent.transaction,
    mockEvent.parameters,
    null,
  )

  event.parameters = new Array<ethereum.EventParam>()

  event.parameters.push(new ethereum.EventParam('receiver', ethereum.Value.fromAddress(receiver)))
  event.parameters.push(new ethereum.EventParam('shares', ethereum.Value.fromUnsignedBigInt(shares)))
  event.parameters.push(new ethereum.EventParam('assets', ethereum.Value.fromUnsignedBigInt(assets)))

  return event
}

export function createFeeRecipientUpdatedEvent(
  vault: Address,
  caller: Address,
  feeRecipient: Address,
): FeeRecipientUpdated {
  const mockEvent = newMockEvent()

  const event = new FeeRecipientUpdated(
    vault,
    mockEvent.logIndex,
    mockEvent.transactionLogIndex,
    mockEvent.logType,
    mockEvent.block,
    mockEvent.transaction,
    mockEvent.parameters,
    null,
  )

  event.parameters = new Array<ethereum.EventParam>()

  event.parameters.push(new ethereum.EventParam('caller', ethereum.Value.fromAddress(caller)))
  event.parameters.push(new ethereum.EventParam('feeRecipient', ethereum.Value.fromAddress(feeRecipient)))

  return event
}

export function createExitQueueEnteredEvent(
  vault: Address,
  owner: Address,
  receiver: Address,
  positionTicket: BigInt,
  shares: BigInt,
): ExitQueueEntered {
  const mockEvent = newMockEvent()

  const event = new ExitQueueEntered(
    vault,
    mockEvent.logIndex,
    mockEvent.transactionLogIndex,
    mockEvent.logType,
    mockEvent.block,
    mockEvent.transaction,
    mockEvent.parameters,
    null,
  )

  event.parameters = new Array<ethereum.EventParam>()

  event.parameters.push(new ethereum.EventParam('owner', ethereum.Value.fromAddress(owner)))
  event.parameters.push(new ethereum.EventParam('receiver', ethereum.Value.fromAddress(receiver)))
  event.parameters.push(new ethereum.EventParam('positionTicket', ethereum.Value.fromUnsignedBigInt(positionTicket)))
  event.parameters.push(new ethereum.EventParam('shares', ethereum.Value.fromUnsignedBigInt(shares)))

  return event
}

export function createOsTokenMintedEvent(
  vault: Address,
  caller: Address,
  receiver: Address,
  assets: BigInt,
  shares: BigInt,
  referrer: Address,
): OsTokenMinted {
  const mockEvent = newMockEvent()

  const event = new OsTokenMinted(
    vault,
    mockEvent.logIndex,
    mockEvent.transactionLogIndex,
    mockEvent.logType,
    mockEvent.block,
    mockEvent.transaction,
    mockEvent.parameters,
    null,
  )

  event.parameters = new Array<ethereum.EventParam>()

  event.parameters.push(new ethereum.EventParam('caller', ethereum.Value.fromAddress(caller)))
  event.parameters.push(new ethereum.EventParam('receiver', ethereum.Value.fromAddress(receiver)))
  event.parameters.push(new ethereum.EventParam('assets', ethereum.Value.fromUnsignedBigInt(assets)))
  event.parameters.push(new ethereum.EventParam('shares', ethereum.Value.fromUnsignedBigInt(shares)))
  event.parameters.push(new ethereum.EventParam('referrer', ethereum.Value.fromAddress(referrer)))

  return event
}

export function createTransferEvent(vault: Address, from: Address, to: Address, value: BigInt): Transfer {
  const mockEvent = newMockEvent()

  const event = new Transfer(
    vault,
    mockEvent.logIndex,
    mockEvent.transactionLogIndex,
    mockEvent.logType,
    mockEvent.block,
    mockEvent.transaction,
    mockEvent.parameters,
    null,
  )

  event.parameters = new Array<ethereum.EventParam>()

  event.parameters.push(new ethereum.EventParam('from', ethereum.Value.fromAddress(from)))
  event.parameters.push(new ethereum.EventParam('to', ethereum.Value.fromAddress(to)))
  event.parameters.push(new ethereum.EventParam('value', ethereum.Value.fromUnsignedBigInt(value)))

  return event
}
