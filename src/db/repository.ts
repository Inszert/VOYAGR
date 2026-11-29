import type { Money } from '@/core/money';
import type { RouteAggregate } from '@/core/cleanup/prune';
import type { Expense } from '@/core/expenses';
import type { IsoDate, IsoDateTime, LocalDateTime, SearchProfile } from '@/core/trip/types';
import type { PlanItemKind, PlanItemStatus } from '@/trip-hub/types';

/**
 * Repository interfaces.
 *
 * The persistence seam. Feature code depends on these interfaces, and an
 * implementation decides whether that means Postgres or an in-memory map. That
 * is what lets the whole foundation run, and its tests pass, with no database.
 *
 * The entities mirror the data model in specification section 21. Only the
 * entities the Phase 1 loop needs are modelled here; the rest arrive with the
 * features that use them.
 */

export interface UserRecord {
  readonly id: string;
  readonly email: string;
  /**
   * The plan this user is on. Entitlements are resolved from it by
   * `src/core/entitlements.ts` and never hard-coded at a call site, so a paid
   * tier later is a new row rather than a rewrite (sections 24.2 and 24.3).
   */
  readonly plan: string;
  readonly createdAt: IsoDateTime;
  /**
   * When this address was last confirmed reachable, or `null` if never.
   *
   * Does not gate sign-in or search - see `AuthService.register` - so this is
   * a fact to display and act on (a banner, a resend prompt), never a check
   * anything in `src/core/` or the search path reads.
   */
  readonly emailVerifiedAt: IsoDateTime | null;
}

/**
 * A user's password material, kept in its own record.
 *
 * Separate from `UserRecord` on purpose: a user is fetched on every request and
 * handed to feature code, and a password hash has no business travelling with
 * it. Nothing outside `src/auth/` should ever need this repository.
 */
export interface UserCredentialRecord {
  readonly userId: string;
  /** Self-describing hash, including algorithm and parameters. Never logged. */
  readonly passwordHash: string;
  readonly updatedAt: IsoDateTime;
}

/**
 * A server-side session.
 *
 * The cookie carries a token; this stores only its SHA-256. A database leak
 * then yields no usable sessions, which is the whole reason the raw token is
 * not persisted.
 */
export interface SessionRecord {
  readonly id: string;
  readonly userId: string;
  /** SHA-256 of the session token, hex encoded. Never the token itself. */
  readonly tokenHash: string;
  readonly createdAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
}

/**
 * An email verification token.
 *
 * Same shape as `SessionRecord` and the same reason: the link in the email
 * carries the raw token, this stores only its SHA-256, and a one-time use is
 * enforced by deleting the row once it has been consumed - see
 * `AuthService.verifyEmail`.
 */
export interface EmailVerificationTokenRecord {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly createdAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
}

/**
 * A password reset token. Same shape and the same reason as
 * `EmailVerificationTokenRecord` - see `AuthService.resetPassword`.
 */
export interface PasswordResetTokenRecord {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly createdAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
}

/**
 * A pending email change. `users.email` is not touched until this is
 * confirmed - see `AuthService.confirmEmailChange` - which is what
 * `newEmail` is for: the address being moved to, not yet the account's own.
 */
export interface EmailChangeTokenRecord {
  readonly id: string;
  readonly userId: string;
  readonly newEmail: string;
  readonly tokenHash: string;
  readonly createdAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
}

/**
 * What a user likes, with explicit and inferred kept apart.
 *
 * Section 31.7 requires the user to be able to see what the system believes
 * about them and why. That is only possible if "you told us this" and "we
 * guessed this" are never mixed into one blob, so they are two fields and it is
 * a schema-level guarantee rather than a convention.
 */
export interface UserPreferencesRecord {
  readonly userId: string;
  /** Set deliberately by the user. Authoritative. */
  readonly explicit: Readonly<Record<string, unknown>>;
  /** Learned from behaviour. Advisory, always overridden by `explicit`. */
  readonly inferred: Readonly<Record<string, unknown>>;
  readonly updatedAt: IsoDateTime;
}

/**
 * Which price-drop alerts a user wants, and about where.
 *
 * Its own record rather than a key in `UserPreferencesRecord.explicit`: these
 * are read on every watch refresh by the alert filter, and a typed row keeps
 * the budget as integer minor units instead of a number inside JSON.
 *
 * A row that does not exist means "no filter, alerts on" - the behaviour before
 * this record existed - so nobody loses an alert by never opening the form.
 */
export interface AlertPreferencesRecord {
  readonly userId: string;
  /** IATA code of the airport the user flies from, or null when not chosen. */
  readonly homeAirport: string | null;
  /** IATA codes alerts are limited to. Empty means anywhere. */
  readonly destinations: readonly string[];
  /** The most the user wants an alerted trip to cost, or null for no limit. */
  readonly budget: Money | null;
  /** The departure window of interest, either end open. Inclusive. */
  readonly earliestDeparture: IsoDate | null;
  readonly latestDeparture: IsoDate | null;
  readonly priceDropAlerts: boolean;
  readonly updatedAt: IsoDateTime;
}

export type AlertPreferencesInput = Omit<AlertPreferencesRecord, 'userId' | 'updatedAt'>;

export interface TripSearchRecord {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly profile: SearchProfile;
  /**
   * Where the search looks.
   *
   * A `SearchProfile` says what kind of trip is wanted, not where: destinations
   * live on the request. Without them a saved search cannot be replayed, and a
   * watch that cannot replay its own search is not a watch.
   */
  readonly destinations: readonly string[];
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

/**
 * A saved search promoted to an active watch (specification section 17).
 * `nextRunAt` drives adaptive polling: the scheduler picks up whatever is due.
 */
export interface TravelWatchRecord {
  readonly id: string;
  readonly userId: string;
  readonly tripSearchId: string;
  readonly status: 'active' | 'paused' | 'archived';
  readonly priority: 'normal' | 'high';
  readonly lastRunAt: IsoDateTime | null;
  readonly nextRunAt: IsoDateTime;
  /** Best total seen so far, for detecting a material improvement. */
  readonly bestKnownTotal: Money | null;
  readonly createdAt: IsoDateTime;
}

/**
 * A single price observation (specification section 22).
 *
 * Source, timestamp and conditions are mandatory, not optional: a price without
 * provenance cannot honestly be shown to a user.
 */
export interface PriceObservationRecord {
  readonly id: string;
  readonly watchId: string;
  readonly componentType: 'flight' | 'hotel' | 'transfer' | 'trip_total';
  readonly componentId: string;
  readonly amount: Money;
  readonly providerId: string;
  readonly observedAt: IsoDateTime;
  readonly conditions: string | null;
}

export interface NotificationRecord {
  readonly id: string;
  readonly userId: string;
  readonly watchId: string | null;
  readonly severity: 'important' | 'interesting' | 'fyi';
  readonly title: string;
  readonly body: string;
  /**
   * Where tapping this alert lands, relative to the app origin.
   *
   * Decided when the alert is written, from the search that found the deal,
   * rather than rebuilt at delivery time from state that may have moved on.
   */
  readonly url: string | null;
  readonly createdAt: IsoDateTime;
  readonly readAt: IsoDateTime | null;
  readonly deliveredAt: IsoDateTime | null;
}

/** One raised price-drop alert; see `src/core/alerts`. */
export interface PriceAlertRecord {
  readonly id: string;
  readonly watchId: string;
  /** Route and month bucket, e.g. `VIE-LIS-2027-03`. */
  readonly routeKey: string;
  readonly observationId: string;
  readonly notificationId: string | null;
  readonly currency: string;
  readonly newMinor: number;
  readonly medianMinor: number;
  readonly createdAt: IsoDateTime;
}

export interface PushSubscriptionRecord {
  readonly id: string;
  readonly userId: string;
  readonly endpoint: string;
  /** Subscription keys. Treated as a secret and never logged. */
  readonly keys: { readonly p256dh: string; readonly auth: string };
  readonly createdAt: IsoDateTime;
}

// --- Trip hub --------------------------------------------------------------

export interface TripRecord {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  /** What the traveller calls the place: "Lisbon", "the Amalfi coast". */
  readonly destination: string;
  /** ISO 3166-1 alpha-2, when the destination is a country we know. Keys the emergency numbers. */
  readonly destinationCountry: string | null;
  readonly startDate: IsoDate | null;
  readonly endDate: IsoDate | null;
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

/**
 * One person on a trip. `userId` is null for a friend without an account:
 * they can be paid back and owe, but they cannot sign in to read anything.
 */
export interface TripMemberRecord {
  readonly id: string;
  readonly tripId: string;
  readonly userId: string | null;
  readonly name: string;
  readonly createdAt: IsoDateTime;
}

export interface PlanItemRecord {
  readonly id: string;
  readonly tripId: string;
  readonly kind: PlanItemKind;
  readonly title: string;
  readonly date: IsoDate | null;
  /** The wall-clock moment where it happens. When set, `date` is its date. */
  readonly startsAt: LocalDateTime | null;
  /** What the user says it costs. Entered by hand, never read from a partner. */
  readonly price: Money | null;
  readonly partnerOfferId: string | null;
  readonly outboundUrl: string | null;
  readonly status: PlanItemStatus;
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export type TripExpenseRecord = Expense & {
  readonly tripId: string;
  readonly createdAt: IsoDateTime;
};

/** A person to call if something goes wrong. Personal data of the user who stored it. */
export interface EmergencyContactRecord {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly phone: string;
  readonly relation: string;
  readonly createdAt: IsoDateTime;
}

// --- Repository contracts --------------------------------------------------

export interface UserRepository {
  findById(id: string): Promise<UserRecord | null>;
  /** Case-insensitive: nobody registers twice by capitalising their email. */
  findByEmail(email: string): Promise<UserRecord | null>;
  /**
   * Every new account starts unverified - `emailVerifiedAt` is not a
   * constructor input, so there is no call site to get that wrong.
   */
  create(input: Omit<UserRecord, 'createdAt' | 'emailVerifiedAt'>): Promise<UserRecord>;
  update(
    id: string,
    patch: Partial<Pick<UserRecord, 'plan' | 'emailVerifiedAt'>>,
  ): Promise<UserRecord>;
  /**
   * Change the account's email address.
   *
   * Its own method rather than a case inside `update()`: this is the one
   * field `update()`'s simple COALESCE pattern cannot handle safely, because
   * it has a uniqueness constraint another account could already hold - see
   * `users_email_lower_idx`. Re-verifies that address is still free at the
   * moment of the swap, not only when the change was first requested, since
   * `AuthService.confirmEmailChange` may run long after that.
   *
   * Setting `emailVerifiedAt` back to `null` here, rather than leaving the
   * old value, is deliberate: "this address is confirmed reachable" was a
   * claim about the *old* address, which is no longer the one on the
   * account.
   *
   * @throws AppError CONFLICT when another account already holds that email.
   */
  updateEmail(id: string, newEmail: string): Promise<UserRecord>;
  /**
   * Erase one account and everything personally attached to it.
   *
   * One method rather than a sequence the caller assembles, because an
   * erasure that half-succeeds is worse than one that fails: a user told
   * their account is gone, whose Travel Watches are still running and still
   * emailing them, has been lied to. The implementation is responsible for
   * doing it atomically - a transaction in Postgres, a single synchronous
   * pass in memory.
   *
   * Returns what was removed, so the caller can report it and a test can
   * assert it. Erasing an account that does not exist is not an error: it is
   * the state the caller asked for.
   */
  erase(id: string): Promise<ErasureSummary>;
}

/** What an erasure actually removed. Counts, never contents. */
export interface ErasureSummary {
  readonly userExisted: boolean;
  readonly sessions: number;
  readonly savedSearches: number;
  readonly travelWatches: number;
  readonly priceObservations: number;
  readonly notifications: number;
  readonly pushSubscriptions: number;
  readonly preferences: number;
  readonly credentials: number;
  readonly emailVerificationTokens: number;
  readonly passwordResetTokens: number;
  readonly emailChangeTokens: number;
  /** Trips this user owned, which go with the account. */
  readonly trips: number;
  readonly emergencyContacts: number;
}

export interface UserCredentialRepository {
  findByUserId(userId: string): Promise<UserCredentialRecord | null>;
  /** Insert or replace. Replacing is a password change. */
  upsert(userId: string, passwordHash: string): Promise<UserCredentialRecord>;
}

export interface SessionRepository {
  findByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  create(input: Omit<SessionRecord, 'createdAt'>): Promise<SessionRecord>;
  delete(id: string): Promise<void>;
  /** Every session for a user, for "sign out everywhere" and password changes. */
  deleteForUser(userId: string): Promise<void>;
  /** Housekeeping: drop everything already expired at `now`. */
  deleteExpired(now: IsoDateTime): Promise<number>;
}

export interface EmailVerificationRepository {
  findByTokenHash(tokenHash: string): Promise<EmailVerificationTokenRecord | null>;
  create(
    input: Omit<EmailVerificationTokenRecord, 'createdAt'>,
  ): Promise<EmailVerificationTokenRecord>;
  delete(id: string): Promise<void>;
  /** Resending a verification email replaces whatever tokens came before it. */
  deleteForUser(userId: string): Promise<void>;
  /** Housekeeping: drop everything already expired at `now`. */
  deleteExpired(now: IsoDateTime): Promise<number>;
}

export interface PasswordResetRepository {
  findByTokenHash(tokenHash: string): Promise<PasswordResetTokenRecord | null>;
  create(input: Omit<PasswordResetTokenRecord, 'createdAt'>): Promise<PasswordResetTokenRecord>;
  delete(id: string): Promise<void>;
  /** Requesting a new reset link replaces whatever tokens came before it. */
  deleteForUser(userId: string): Promise<void>;
  /** Housekeeping: drop everything already expired at `now`. */
  deleteExpired(now: IsoDateTime): Promise<number>;
}

export interface EmailChangeRepository {
  findByTokenHash(tokenHash: string): Promise<EmailChangeTokenRecord | null>;
  create(input: Omit<EmailChangeTokenRecord, 'createdAt'>): Promise<EmailChangeTokenRecord>;
  delete(id: string): Promise<void>;
  /** Requesting a new change replaces whatever tokens came before it. */
  deleteForUser(userId: string): Promise<void>;
  /** Housekeeping: drop everything already expired at `now`. */
  deleteExpired(now: IsoDateTime): Promise<number>;
}

export interface UserPreferencesRepository {
  find(userId: string): Promise<UserPreferencesRecord | null>;
  /** Merges into the named side; the other is left untouched. */
  save(
    userId: string,
    patch: { explicit?: Record<string, unknown>; inferred?: Record<string, unknown> },
  ): Promise<UserPreferencesRecord>;
}

export interface AlertPreferencesRepository {
  find(userId: string): Promise<AlertPreferencesRecord | null>;
  save(userId: string, input: AlertPreferencesInput): Promise<AlertPreferencesRecord>;
}

export interface TripSearchRepository {
  findById(id: string): Promise<TripSearchRecord | null>;
  listByUser(userId: string): Promise<TripSearchRecord[]>;
  create(input: Omit<TripSearchRecord, 'createdAt' | 'updatedAt'>): Promise<TripSearchRecord>;
  /**
   * Insert a search under a caller-chosen id, or refresh the one already there.
   * Replaces name, profile and destinations and moves `updatedAt` to now;
   * `createdAt` and the owner are kept.
   */
  upsert(input: Omit<TripSearchRecord, 'createdAt' | 'updatedAt'>): Promise<TripSearchRecord>;
  update(
    id: string,
    patch: Partial<Pick<TripSearchRecord, 'name' | 'profile' | 'destinations'>>,
  ): Promise<TripSearchRecord>;
  /**
   * Remove a saved search, and with it the watch on it and everything that
   * watch recorded. Deleting something that is already gone is not an error.
   */
  delete(id: string): Promise<void>;
}

export interface TravelWatchRepository {
  findById(id: string): Promise<TravelWatchRecord | null>;
  listByUser(userId: string): Promise<TravelWatchRecord[]>;
  /** Watches due to run, oldest deadline first. Drives the scheduler. */
  listDue(now: IsoDateTime, limit: number): Promise<TravelWatchRecord[]>;
  /** Every active watch, whatever its schedule. For matching a fresh lookup to its watches. */
  listActive(): Promise<TravelWatchRecord[]>;
  create(input: Omit<TravelWatchRecord, 'createdAt'>): Promise<TravelWatchRecord>;
  update(
    id: string,
    patch: Partial<
      Pick<TravelWatchRecord, 'status' | 'priority' | 'lastRunAt' | 'nextRunAt' | 'bestKnownTotal'>
    >,
  ): Promise<TravelWatchRecord>;
}

export interface PriceHistoryRepository {
  record(observation: Omit<PriceObservationRecord, 'id'>): Promise<PriceObservationRecord>;
  listForWatch(watchId: string, limit?: number): Promise<PriceObservationRecord[]>;
  /**
   * Cheapest observation recorded for a watch, or null when none exist.
   *
   * `currency` is required, not optional. Comparing minor units across
   * currencies is meaningless - 50000 GBP is not cheaper than 60000 EUR - and
   * `src/core/money.ts` refuses to do it, so a repository method that did it
   * silently would contradict the one rule the whole money model rests on.
   */
  findLowest(
    watchId: string,
    componentType: PriceObservationRecord['componentType'],
    currency: string,
  ): Promise<PriceObservationRecord | null>;
  /**
   * Delete observations recorded before `before`, and report how many went.
   *
   * The cheapest observation ever recorded for each watch, component and
   * currency is always kept, however old it is. Without that exception,
   * pruning would raise every watch's best-known total and invent a price rise
   * the user never experienced - `bestKnownTotal` is derived from this table.
   */
  pruneOlderThan(before: IsoDateTime): Promise<number>;
}

export interface NotificationRepository {
  findById(id: string): Promise<NotificationRecord | null>;
  create(input: Omit<NotificationRecord, 'id' | 'createdAt'>): Promise<NotificationRecord>;
  listByUser(userId: string, limit?: number): Promise<NotificationRecord[]>;
  markRead(id: string, readAt: IsoDateTime): Promise<void>;
  /**
   * Stamped only when something was genuinely sent, so "we told you" is a claim
   * backed by an actual delivery rather than by an attempt.
   */
  markDelivered(id: string, deliveredAt: IsoDateTime): Promise<void>;
}

export interface PriceAlertRepository {
  /**
   * Record an alert. Returns null, and writes nothing, when this watch already has an alert for
   * the same observation id: an observation is never alerted twice, even under a race.
   */
  record(input: Omit<PriceAlertRecord, 'id'>): Promise<PriceAlertRecord | null>;
  /** Alerts of one watch and route, newest first, at most `limit` (default 50). */
  listForRoute(watchId: string, routeKey: string, limit?: number): Promise<PriceAlertRecord[]>;
}

export interface PushSubscriptionRepository {
  listByUser(userId: string): Promise<PushSubscriptionRecord[]>;
  create(input: Omit<PushSubscriptionRecord, 'id' | 'createdAt'>): Promise<PushSubscriptionRecord>;
  deleteByEndpoint(endpoint: string): Promise<void>;
}

/** The complete persistence surface, handed to feature code as one object. */
/** How one provider call ended, as the `provider_requests` table records it. */
export type TripInput = Omit<TripRecord, 'id' | 'createdAt' | 'updatedAt'>;

export interface TripRepository {
  findById(id: string): Promise<TripRecord | null>;
  /** Trips the user owns or is a member of, newest first. */
  listForUser(userId: string): Promise<TripRecord[]>;
  /** Creates the trip and its owner's member row together, or neither. */
  create(input: TripInput, ownerName: string): Promise<TripRecord>;
  update(
    id: string,
    patch: Partial<
      Pick<TripRecord, 'name' | 'destination' | 'destinationCountry' | 'startDate' | 'endDate'>
    >,
  ): Promise<TripRecord>;
  /** Takes the trip's members, plan and expenses with it. */
  delete(id: string): Promise<void>;
  listMembers(tripId: string): Promise<TripMemberRecord[]>;
  addMember(input: Omit<TripMemberRecord, 'id' | 'createdAt'>): Promise<TripMemberRecord>;
  removeMember(tripId: string, memberId: string): Promise<void>;
}

/**
 * A shareable link to a trip. `tokenHash` is the SHA-256 of the token; the
 * token itself exists only in the link the owner copies.
 */
export interface TripInviteRecord {
  readonly id: string;
  readonly tripId: string;
  readonly tokenHash: string;
  readonly createdBy: string;
  readonly createdAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
  readonly revokedAt: IsoDateTime | null;
  readonly uses: number;
  readonly maxUses: number;
}

export type TripInviteInput = Pick<
  TripInviteRecord,
  'tripId' | 'tokenHash' | 'createdBy' | 'expiresAt' | 'maxUses'
>;

export interface TripInviteRepository {
  create(input: TripInviteInput): Promise<TripInviteRecord>;
  findByHash(tokenHash: string): Promise<TripInviteRecord | null>;
  /** Links of the trip that are neither revoked nor expired at `at`. */
  listActiveByTrip(tripId: string, at: IsoDateTime): Promise<TripInviteRecord[]>;
  /** Revokes the trip's links, or just one when `inviteId` is given. Returns how many. */
  revoke(tripId: string, at: IsoDateTime, inviteId?: string): Promise<number>;
  /**
   * Takes one use if the link is still good at `at` (not revoked, not expired,
   * uses left), atomically. False when it is not, so two people racing for the
   * last use cannot both get it.
   */
  claim(id: string, at: IsoDateTime): Promise<boolean>;
}

export type PlanItemInput = Omit<PlanItemRecord, 'id' | 'createdAt' | 'updatedAt'>;

/** One stop of a traveller's own day-by-day plan: a plan item that has a day. */
export interface DayStopRecord {
  readonly id: string;
  readonly tripId: string;
  readonly title: string;
  /** Where the place is described (Wikipedia or Wikidata), or null for a stop typed by hand. */
  readonly url: string | null;
  /** 1-based day of the plan. */
  readonly day: number;
  /** 0-based order within the day. */
  readonly position: number;
}

export interface DayStopInput {
  readonly tripId: string;
  readonly title: string;
  readonly url: string | null;
  readonly day: number;
  readonly position: number;
}

export interface DayStopPlacement {
  readonly id: string;
  readonly day: number;
  readonly position: number;
}

export interface PlanItemRepository {
  findById(id: string): Promise<PlanItemRecord | null>;
  listByTrip(tripId: string): Promise<PlanItemRecord[]>;
  create(input: PlanItemInput): Promise<PlanItemRecord>;
  update(id: string, patch: Partial<Omit<PlanItemInput, 'tripId'>>): Promise<PlanItemRecord>;
  /** A day-plan stop: an `activity` idea with a day and a place in it. */
  createStop(input: DayStopInput): Promise<DayStopRecord>;
  /** The trip's day-plan stops, by day and then position. Items with no day are not here. */
  listStops(tripId: string): Promise<DayStopRecord[]>;
  /** Set the day and position of stops of this trip in one step. Other trips' ids are ignored. */
  placeStops(tripId: string, placements: readonly DayStopPlacement[]): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface TripExpenseRepository {
  findById(id: string): Promise<TripExpenseRecord | null>;
  /** Oldest first by expense date, then by creation. */
  listByTrip(tripId: string): Promise<TripExpenseRecord[]>;
  create(input: Omit<TripExpenseRecord, 'id' | 'createdAt'>): Promise<TripExpenseRecord>;
  /** Replaces what was recorded; the id, the trip and the creation time stay. */
  update(
    id: string,
    input: Omit<TripExpenseRecord, 'id' | 'tripId' | 'createdAt'>,
  ): Promise<TripExpenseRecord>;
  delete(id: string): Promise<void>;
}

export interface EmergencyContactRepository {
  findById(id: string): Promise<EmergencyContactRecord | null>;
  listByUser(userId: string): Promise<EmergencyContactRecord[]>;
  create(input: Omit<EmergencyContactRecord, 'id' | 'createdAt'>): Promise<EmergencyContactRecord>;
  delete(id: string): Promise<void>;
}

export type ProviderCallStatus = 'ok' | 'error' | 'timeout' | 'rate_limited';

export interface ProviderRequestRecord {
  readonly providerId: string;
  readonly kind: string;
  readonly status: ProviderCallStatus;
  readonly durationMs: number;
  /** Offers on the page it returned, or null when it returned none. */
  readonly resultCount: number | null;
  readonly createdAt: IsoDateTime;
}

/**
 * One provider's calls over a window, summarised.
 *
 * Enough to tell a degraded search from a broken one without reading logs:
 * how many calls, how many failed and how, and how long they took. The
 * percentiles are nearest-rank over the window's durations - the same method
 * in both backends, so the figure does not depend on where it was stored.
 */
export interface ProviderCallSummary {
  readonly providerId: string;
  readonly kind: string;
  readonly calls: number;
  readonly errors: number;
  readonly timeouts: number;
  readonly rateLimited: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
}

export interface ProviderRequestRepository {
  record(entry: Omit<ProviderRequestRecord, 'createdAt'>): Promise<void>;
  /** Every provider called since `since`, busiest first. */
  summarise(since: IsoDateTime): Promise<ProviderCallSummary[]>;
  /** Drop calls recorded before `before`, reporting how many went. */
  deleteBefore(before: IsoDateTime): Promise<number>;
}

/**
 * The LiteAPI snapshot: our own copy of hotel content and rates, written by the worker's
 * scheduled refresh and read by pages. A visitor never causes a vendor call; see
 * `src/liteapi-snapshot/` and the Part 10 design in `docs/liteapi-migration-plan.md`.
 *
 * Rows hold `unknown` JSON: the repository stores and returns it, and the reader
 * (`src/liteapi-snapshot/stored-schema.ts`) validates it. A reader never trusts a stored row.
 */
export type LiteApiEnvironment = 'sandbox' | 'production';

/** The six columns that identify one destination-and-window answer. */
export interface LiteApiRatesKey {
  readonly destinationCode: string;
  readonly checkIn: IsoDate;
  readonly checkOut: IsoDate;
  /** For example `a2-c0-r1`. */
  readonly occupancySig: string;
  /** Upper-case ISO 4217. */
  readonly currency: string;
  /** Upper-case ISO 3166-1 alpha-2. */
  readonly guestNationality: string;
}

export interface LiteApiRatesRow extends LiteApiRatesKey {
  readonly environment: LiteApiEnvironment;
  readonly schemaVersion: number;
  readonly rates: unknown;
  readonly observedAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
  readonly runId: string;
}

export interface LiteApiHotelRow {
  readonly hotelId: string;
  readonly destinationCode: string;
  readonly content: unknown;
  readonly fetchedAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
}

export type LiteApiRunStatus = 'running' | 'ok' | 'failed' | 'skipped_cap' | 'disabled';

export interface LiteApiRunRecord {
  readonly runId: string;
  readonly job: string;
  readonly destinationCode: string;
  readonly checkIn: IsoDate;
  readonly checkOut: IsoDate;
  readonly environment: LiteApiEnvironment;
  readonly startedAt: IsoDateTime;
  readonly finishedAt: IsoDateTime | null;
  readonly callsMade: number;
  readonly status: LiteApiRunStatus;
  /** An `ErrorCode` only. Never a message, never anything that could hold a key. */
  readonly errorCode: string | null;
}

export type LiteApiRunStart = Pick<
  LiteApiRunRecord,
  'runId' | 'job' | 'destinationCode' | 'checkIn' | 'checkOut' | 'environment'
>;

export interface LiteApiRunFinish {
  readonly status: Exclude<LiteApiRunStatus, 'running'>;
  readonly callsMade: number;
  readonly errorCode?: string | null;
}

/** The columns that identify one flight snapshot row: a route, a pair of days and a party. */
export interface LiteApiFlightsKey {
  readonly origin: string;
  readonly destination: string;
  readonly departureDate: IsoDate;
  readonly returnDate: IsoDate;
  readonly adults: number;
  /** Upper-case ISO 4217. */
  readonly currency: string;
  /** Upper-case, as the vendor names it: `ECONOMY`. */
  readonly cabin: string;
}

export interface LiteApiFlightsRow extends LiteApiFlightsKey {
  readonly environment: LiteApiEnvironment;
  readonly schemaVersion: number;
  /** The validated, mapped offers. Money is `{ amount, currency }`; each offer has its own expiry. */
  readonly offers: unknown;
  readonly observedAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
  readonly runId: string;
}

/**
 * The Kiwi MCP read path's durable copy: the latest offers for one lookup key.
 *
 * Unlike the LiteAPI snapshot, a row is never hidden because it is old: the read path decides
 * what age means (12 h) and serves an old row, labelled, when the MCP fails. Rows leave only
 * through the nightly past-departure cleanup (not built yet).
 */
export interface KiwiOffersKey {
  readonly origin: string;
  readonly destination: string;
  readonly departureDate: IsoDate;
  readonly returnDate: IsoDate;
  readonly adults: number;
  /** Upper-case ISO 4217. */
  readonly currency: string;
}

export interface KiwiOffersRow extends KiwiOffersKey {
  readonly schemaVersion: number;
  /** The mapped offers, as JSON. The reader validates the shape; it never trusts a stored row. */
  readonly offers: unknown;
  readonly observedAt: IsoDateTime;
}

/** What `listForOrigins` reads: rows leaving any of these airports in a departure window. */
export interface KiwiOffersOriginsQuery {
  readonly origins: readonly string[];
  readonly adults: number;
  /** Upper-case ISO 4217. */
  readonly currency: string;
  /** Inclusive bounds on the row's departure date. */
  readonly departFrom: IsoDate;
  readonly departTo: IsoDate;
}

export interface KiwiOffersRepository {
  /**
   * Every stored row leaving one of `origins` for this party size and currency, departing inside
   * the window, whatever its age. Oldest rows are the reader's to judge, not this query's.
   */
  listForOrigins(query: KiwiOffersOriginsQuery): Promise<KiwiOffersRow[]>;
  /** The row for this key whatever its age, or null when none was ever stored. */
  get(key: KiwiOffersKey): Promise<KiwiOffersRow | null>;
  /** Replace the row for its key. */
  put(row: KiwiOffersRow): Promise<void>;
  /** Every row whose departure date is before `day` (the nightly cleanup reads these first). */
  listDepartingBefore(day: IsoDate): Promise<KiwiOffersRow[]>;
  /** Every row whose fetch time (`observedAt`) is before `cutoff`, oldest first. */
  listObservedBefore(cutoff: IsoDateTime): Promise<KiwiOffersRow[]>;
  /** Delete every row whose departure date is before `day`; the number deleted. */
  deleteDepartingBefore(day: IsoDate): Promise<number>;
}

/** One carrier flying one directed route, with the first and last time we saw it. */
export interface RouteGraphEdge {
  readonly origin: string;
  readonly destination: string;
  readonly carrier: string;
  readonly firstSeenAt: IsoDateTime;
  readonly lastSeenAt: IsoDateTime;
}

export interface RouteGraphRepository {
  /** Insert or refresh edges: `lastSeenAt` moves forward, `firstSeenAt` is kept once set. */
  upsertEdges(edges: readonly RouteGraphEdge[]): Promise<void>;
  /** Every edge out of `origin`, ordered by destination then carrier. */
  destinationsFor(origin: string): Promise<RouteGraphEdge[]>;
}

/** One line of a stored recommendation list. Price is integer minor units. */
export interface RecommendationItem {
  readonly destination: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly departureDate: IsoDate;
  readonly returnDate: IsoDate;
  readonly carrier: string | null;
  readonly deepLink: string | null;
  /**
   * Where the way back leaves from, as the offer stated it. Absent on lists stored before this
   * field existed, and null when the offer did not say: both read as "not stated".
   */
  readonly returnFrom?: string | null;
}

export interface RecommendationListKey {
  readonly origin: string;
  /** The date window, `YYYY-MM-DD..YYYY-MM-DD`. */
  readonly window: string;
  readonly adults: number;
  readonly currency: string;
}

export interface RecommendationListRow extends RecommendationListKey {
  readonly items: readonly RecommendationItem[];
  /** When the MCP answered; the age that is judged and shown. */
  readonly generatedAt: IsoDateTime;
}

export interface RecommendationListRepository {
  /** The stored list whatever its age, or null when none exists. */
  get(key: RecommendationListKey): Promise<RecommendationListRow | null>;
  /** Replace the list for its key. */
  put(row: RecommendationListRow): Promise<void>;
}

/** What survives the nightly cleanup; see `src/core/cleanup/prune.ts`. */
export interface RouteAggregatesRepository {
  /**
   * Fold aggregates into the stored ones: minimum and count combine exactly, the median is the
   * count-weighted mean of the old and new medians (see `mergeAggregate`).
   */
  write(aggregates: readonly RouteAggregate[]): Promise<void>;
  list(origin: string, destination: string): Promise<RouteAggregate[]>;
}

export interface LiteApiSnapshotRepository {
  /** The row for this key, or null when there is none or it has expired. */
  getRates(key: LiteApiRatesKey): Promise<LiteApiRatesRow | null>;
  /**
   * Unexpired rates rows of one environment, newest `observedAt` first, at most `limit` (clamped
   * to 1..12).
   */
  recentRates(input: {
    readonly environment: LiteApiEnvironment;
    readonly limit: number;
  }): Promise<LiteApiRatesRow[]>;
  /** Unexpired hotel content for one destination. */
  getHotels(destinationCode: string): Promise<LiteApiHotelRow[]>;
  /** Replace the row for its key, then delete every expired row. */
  putRates(row: LiteApiRatesRow): Promise<void>;
  /** Upsert hotel content by hotel id, then delete every expired row. */
  putHotels(rows: readonly LiteApiHotelRow[]): Promise<void>;
  /** The flights row for this key, or null when there is none or it has expired. */
  getFlights(key: LiteApiFlightsKey): Promise<LiteApiFlightsRow | null>;
  /** Replace the flights row for its key, then delete every expired row. */
  putFlights(row: LiteApiFlightsRow): Promise<void>;
  /** Record a run as `running`, stamped with the repository's clock. */
  startRun(input: LiteApiRunStart): Promise<LiteApiRunRecord>;
  finishRun(runId: string, result: LiteApiRunFinish): Promise<void>;
  /**
   * The most recently started run that was attempted. A `disabled` record is not an attempt.
   * With `job`, only that job's runs: hotels and flights each ask about their own rounds.
   */
  latestRun(job?: string): Promise<LiteApiRunRecord | null>;
  /**
   * Vendor calls made by runs started at or after `since`. The daily ceiling reads this. With
   * `job`, only that job's calls, so each job is held to its own ceiling.
   */
  callsSince(since: IsoDateTime, job?: string): Promise<number>;
}

export interface VisitorSearchInput {
  /** Upper-case IATA city or airport code. */
  readonly destinationCode: string;
  readonly checkIn: IsoDate;
  readonly checkOut: IsoDate;
  readonly partySize: number;
  /** Upper-case ISO 4217. */
  readonly currency: string;
  /** A one-way hash that tells repeats of one search apart. Never personal data. */
  readonly dedupeKey: string;
}

export interface VisitorSearchRecord {
  readonly destinationCode: string;
  readonly checkIn: IsoDate;
  readonly checkOut: IsoDate;
  readonly partySize: number;
  readonly currency: string;
  readonly searchedAt: IsoDateTime;
}

export const VISITOR_SEARCH_DEDUPE_MS = 10 * 60_000;
export const VISITOR_SEARCH_WINDOW_MS = 30 * 86_400_000;

export interface VisitorSearchRepository {
  /**
   * Store a search, stamped with the repository's clock. Returns false, storing nothing, when the
   * same `dedupeKey` was stored in the last ten minutes.
   */
  record(input: VisitorSearchInput): Promise<boolean>;
  /**
   * Searches of the last 30 days, newest first, at most `limit` (clamped to 1..200). With
   * `destinationCodes`, only those destinations.
   */
  listRecent(input: {
    readonly destinationCodes?: readonly string[];
    readonly limit: number;
  }): Promise<VisitorSearchRecord[]>;
}

export interface Repositories {
  readonly users: UserRepository;
  readonly credentials: UserCredentialRepository;
  readonly sessions: SessionRepository;
  readonly emailVerification: EmailVerificationRepository;
  readonly passwordReset: PasswordResetRepository;
  readonly emailChange: EmailChangeRepository;
  readonly preferences: UserPreferencesRepository;
  readonly alertPreferences: AlertPreferencesRepository;
  readonly tripSearches: TripSearchRepository;
  readonly travelWatches: TravelWatchRepository;
  readonly priceHistory: PriceHistoryRepository;
  readonly notifications: NotificationRepository;
  readonly priceAlerts: PriceAlertRepository;
  readonly pushSubscriptions: PushSubscriptionRepository;
  readonly providerRequests: ProviderRequestRepository;
  readonly trips: TripRepository;
  readonly tripInvites: TripInviteRepository;
  readonly planItems: PlanItemRepository;
  readonly tripExpenses: TripExpenseRepository;
  readonly emergencyContacts: EmergencyContactRepository;
  readonly liteapiSnapshot: LiteApiSnapshotRepository;
  readonly kiwiOffers: KiwiOffersRepository;
  readonly routeGraph: RouteGraphRepository;
  readonly recommendationLists: RecommendationListRepository;
  readonly routeAggregates: RouteAggregatesRepository;
  readonly visitorSearches: VisitorSearchRepository;
  /** Identifies the active backend, for diagnostics. */
  readonly backend: 'memory' | 'postgres';
}
