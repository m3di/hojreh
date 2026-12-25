import type { Readable } from 'node:stream'
import type { z } from 'zod'
import type { AlertProblem, AlertTarget } from '../../shared/alerts'
import type { Money } from '../../shared/money'
import type { PaymentFlow } from '../../shared/orders'
import type { Translated } from '../../shared/translated'

/** What the server gives every driver when it is created. */
export interface DriverRuntime {
  /** Public origin of the shop, for callback addresses. */
  url: string
  uploadsDir: string
  /** Whether drivers with `testOnly` may be used. False on a real shop unless its operator says otherwise. */
  testDrivers?: boolean
  /** Tests only: a fake Zarinpal on this machine. */
  zarinpalUrl?: string
  /** Tests only: a stand-in for Telegram on this machine. */
  telegramUrl?: string
}

// Payment

export interface PaymentRequest {
  /** The order's public reference, such as `O-1042`. */
  order: string
  amount: Money
  description: string
  /** Where the provider sends the customer back. */
  returnUrl: string
  customerPhone?: string
}

export type PaymentStart
  /** Send the customer to `url`, then verify `reference` when they return. */
  = | { type: 'redirect', url: string, reference: string }
    /** Nothing to do online: a person confirms the payment later. */
    | { type: 'offline', reference: string }

export type PaymentResult
  = | { status: 'paid', transactionId: string }
    | { status: 'pending' }
    /** `returned`: the provider says that it gave the money back. That ends a payment also when it was paid before. */
    | { status: 'failed', reason: string, returned?: boolean }
    /** The provider says that the customer has paid, and taking the money had no definite answer. */
    | { status: 'unclear', reason: string }

/** `unconfirmed`: the customer has paid, and `verify` would take the money. */
export type PaymentLook = PaymentResult | { status: 'unconfirmed' }

export interface PaymentDriver {
  /** `online` when left out: `start` sends the customer to a provider. The others never answer `paid`: staff do. */
  flow?: PaymentFlow
  /** The most one payment can be, in the currency's smallest unit. The method is not offered above it. */
  maxAmount?: number
  /** For a transfer: what the customer has to know to send the money. Shown on the order's page. */
  instructions?: { label: Translated, value: Translated }[]
  start(request: PaymentRequest): Promise<PaymentStart>
  /**
   * Asks the provider what happened. Called again for the same reference, it must give the same answer
   * and never charge twice. `amount` is what the order needs: a different paid amount is a failure.
   * `failed` means that the provider said so. When it cannot be asked, or its answer makes no sense, this throws:
   * the payment is asked about again later. Once the provider has said that the customer paid, answer `unclear` instead,
   * whatever goes wrong after that: the order then never ends without a warning.
   */
  verify(payment: { reference: string, amount: Money }): Promise<PaymentResult>
  /**
   * What `verify` would find, without taking money: for an order that does not need it any more. Leave it out when
   * `verify` never takes money itself.
   */
  look?(payment: { reference: string, amount: Money }): Promise<PaymentLook>
  /** Payments that were made and never confirmed, also by other sites with the same account. `complete` is false when there may be more. */
  listUnconfirmed?(): Promise<{ complete: boolean, payments: { reference: string, amount: number | null, site: string | null }[] }>
  /** Present only with the `refund` capability. */
  refund?(payment: { transactionId: string, amount: Money }): Promise<{ refundId: string }>
}

// Messaging

export interface Message {
  to: string
  /** Plain text. A driver never reads marks for bold and the like in it, because customers wrote some of it. */
  text: string
  /** Never deliver after this time. */
  expiresAt: Date
  /** Others may arrive without a sound. */
  urgent: boolean
}

export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed' | 'expired'

/**
 * Why a messenger did not do what was asked. Its text must never hold a token, nor an address with one, and there is no `cause`:
 * errors are logged.
 */
export class MessagingError extends Error {
  constructor(
    /**
     * `gone`: this recipient cannot be written to, such as after blocking the bot. `refused`: this recipient did not get it, for a
     * reason the driver does not know; it may pass. Both say nothing about others. `slow-down`: too many messages.
     */
    readonly kind: AlertProblem | 'gone' | 'refused' | 'slow-down',
    message: string,
    readonly details: {
      /** The message may have arrived all the same. */
      maybeSent?: boolean
      retryAfterSeconds?: number
      /** The recipient has another address now. */
      movedTo?: string
    } = {},
  ) {
    super(message)
    this.name = 'MessagingError'
  }
}

/** Somebody opened a link of the shop in the messenger. Nothing else that people write leaves the driver. */
export interface OpenedLink {
  code: string
  address: string
  target: AlertTarget
  /** What the person or group calls itself. Anyone can write anything there. */
  name: string
}

/** For a messenger whose recipients cannot simply be typed in, as a phone number can. */
export interface MessengerConnect {
  /** The account that the shop writes as. Fails when the settings do not work. */
  account(): Promise<{ id: string, name: string }>
  /** Where a person opens the messenger, which then hands `code` to the shop. A code has up to 64 letters, digits, `_` and `-`. */
  link(account: string, code: string, target: AlertTarget): string
  /** The next links that were opened. `next` goes into the following call, and says that everything before is dealt with. */
  opened(after: number | null): Promise<{ links: OpenedLink[], next: number | null, more: boolean }>
}

export interface MessagingDriver {
  /** The longest text, as `length` counts it. Whoever writes the message shortens it, because only they know what matters in it. */
  maxText?: number
  /** How many messages one group may get in a minute. */
  groupPerMinute?: number
  /** Throws a `MessagingError` when the message was not accepted, or when nobody knows. */
  send(message: Message): Promise<{ id: string, status: DeliveryStatus }>
  /** Present only with the `connect` capability. */
  connect?: MessengerConnect
  /** Present only with the `delivery-status` capability. */
  status?(id: string): Promise<DeliveryStatus>
}

// Shipping

export interface ShippingRequest {
  province: string
  city: string
  weightGrams: number
  subtotal: Money
}

export interface ShippingRate {
  id: string
  label: Translated
  price: Money
}

export interface ShippingDriver {
  /** Empty when the driver cannot ship there. */
  rates(request: ShippingRequest): Promise<ShippingRate[]>
  /** Present only with the `tracking` capability. */
  trackingUrl?(code: string): string
}

// Storage

export interface StoredFile {
  stream: Readable
  contentType: string
  /** Size of the whole file, also when a range was asked for. */
  size: number
}

export interface StorageDriver {
  /** Keys are lowercase paths such as `products/ab12.webp`. The extension decides the content type. */
  put(key: string, data: Buffer | Readable): Promise<void>
  /** `range` is inclusive on both ends, as in HTTP. */
  get(key: string, range?: { start: number, end: number }): Promise<StoredFile | null>
  /** Size and type without opening the file. */
  stat(key: string): Promise<Omit<StoredFile, 'stream'> | null>
  /** Deleting a missing file is not an error. */
  delete(key: string): Promise<void>
  publicUrl(key: string): string
}

// Definition

export interface DriverKinds {
  payment: { driver: PaymentDriver, capability: 'refund' }
  messaging: { driver: MessagingDriver, capability: 'delivery-status' | 'connect' }
  shipping: { driver: ShippingDriver, capability: 'tracking' }
  storage: { driver: StorageDriver, capability: never }
}

export type DriverKind = keyof DriverKinds

export interface DriverDefinition<Kind extends DriverKind = DriverKind, Shape extends z.ZodRawShape = z.ZodRawShape> {
  kind: Kind
  id: string
  name: Required<Translated>
  capabilities: DriverKinds[Kind]['capability'][]
  /**
   * Flat object. Mark secrets with `secretField()`; they must be top-level fields. Mark a setting that decides which server they are
   * sent to with `secretsGoTo()`.
   */
  settings: z.ZodObject<Shape>
  /** Only for trying things out: the panel must warn when it is enabled. */
  testOnly?: boolean
  /** The same for a driver that is only real with some settings, such as without a provider's sandbox. */
  isTest?(settings: z.output<z.ZodObject<Shape>>, runtime: DriverRuntime): boolean
  /** Works without being turned on, so the panel offers no switch. */
  alwaysOn?: boolean
  create(settings: z.output<z.ZodObject<Shape>>, runtime: DriverRuntime): DriverKinds[Kind]['driver']
}
