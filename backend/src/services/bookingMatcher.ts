/**
 * Pure booking ↔ bank-credit matching logic.
 *
 * Smoobu reservations are matched to positive bank transactions whose label
 * carries a rental channel (AIRBNB / BOOKING). No database or network access
 * happens here so every rule (payment windows, payout formulas, batch / split
 * matching, property-id learning) can be unit tested with generic fixtures.
 */

export type RentalChannel = 'AIRBNB' | 'BOOKING';
export type BookingChannel = RentalChannel | 'DIRECT' | 'OTHER';

export interface SmoobuReservationLike {
  id: number | string;
  type?: string | null;
  arrival?: string | null;
  departure?: string | null;
  price?: number | string | null;
  'commission-included'?: number | string | null;
  'price-details'?: string | null;
  channel?: { name?: string | null } | string | null;
  apartment?: { id?: number | string | null } | number | string | null;
  [key: string]: any;
}

export interface BookingCandidate {
  bookingId: string;
  assetId: number;
  apartmentId: string;
  channel: BookingChannel;
  bookingType: string;
  arrival: string;
  departure: string;
  /** Primary expected payout (Booking.com: without tourist tax). */
  expectedPayout: number;
  /** All acceptable expected payout variants (with/without tourist tax). */
  expectedPayouts: number[];
}

export interface CreditCandidate {
  id: number;
  date: string;
  amount: number;
  label: string;
  channel: RentalChannel;
  propertyId: string | null;
}

export type MatchMethod = 'single' | 'batch' | 'split';

export interface MatchedLink {
  transaction_id: number;
  asset_id: number;
  smoobu_booking_id: string;
  channel: RentalChannel;
  allocated_amount: number;
  method: MatchMethod;
}

export interface MatchResult {
  links: MatchedLink[];
  matchedBookingIds: Set<string>;
  matchedCreditIds: Set<number>;
  propertyMap: Record<string, number>;
  transactionAssets: Map<number, number | null>;
}

/**
 * Payment windows, in days relative to the stay:
 * - Airbnb pays 0 to 6 days after arrival.
 * - Booking.com pays weekly, 1 to 17 days after checkout.
 */
export const AIRBNB_PAYOUT_WINDOW = { from: 0, to: 6 };
export const BOOKING_PAYOUT_WINDOW = { from: 1, to: 17 };

/** Booking.com payouts are net of a small booking/transfer fee (~1.67%). */
export const BOOKING_PAYOUT_RATE = 0.9833;

export const MAX_BATCH_BOOKINGS = 3;

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function parsePriceDetailLines(raw: string | null | undefined): Array<{ label: string; value: number }> {
  const out: Array<{ label: string; value: number }> = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const match = /^(.*?)\s*-\s*EUR\s*(-?[\d.,]+)/.exec(line.trim());
    if (!match) continue;
    const value = Number(match[2].replace(',', '.'));
    if (Number.isFinite(value)) out.push({ label: match[1].trim(), value });
  }
  return out;
}

export function parsePriceDetails(raw: string | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { label, value } of parsePriceDetailLines(raw)) {
    out[label] = value;
  }
  return out;
}

/** Tourist tax ("taxe de séjour - EUR x") included in some Booking.com payouts. */
export function touristTaxFromPriceDetails(raw: string | null | undefined): number {
  let total = 0;
  for (const { label, value } of parsePriceDetailLines(raw)) {
    const key = label.toLowerCase();
    if (key.includes('taxe de s') || key.includes('tourist tax')) total += value;
  }
  return round2(total);
}

function priceDetailValue(details: Record<string, number>, name: string): number | null {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(details)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return null;
}

export function channelFromName(name: string | null | undefined): BookingChannel {
  const value = String(name || '').toLowerCase();
  if (!value) return 'OTHER';
  if (value.includes('airbnb')) return 'AIRBNB';
  // Smoobu's "Direct booking" contains "booking": check direct first so it is
  // never classified as Booking.com.
  if (value.includes('direct')) return 'DIRECT';
  if (value.includes('booking.com') || value.includes('booking')) return 'BOOKING';
  return 'OTHER';
}

export function bookingChannel(reservation: SmoobuReservationLike): BookingChannel {
  const channel = reservation.channel;
  if (channel && typeof channel === 'object') return channelFromName(channel.name);
  if (typeof channel === 'string') return channelFromName(channel);
  return 'OTHER';
}

export function channelFromBankLabel(label: string | null | undefined): RentalChannel | null {
  const value = String(label || '');
  if (/\bairbnb\b/i.test(value)) return 'AIRBNB';
  if (/\bbooking(?:\.com)?\b/i.test(value)) return 'BOOKING';
  return null;
}

/** Booking.com bank labels carry the Booking property id as `ID.<digits>`. */
export function bookingPropertyIdFromLabel(label: string | null | undefined): string | null {
  const match = /\bID\.(\d+)/i.exec(String(label || ''));
  return match ? match[1] : null;
}

function bookingApartmentId(reservation: SmoobuReservationLike): string | null {
  const apartment = reservation.apartment;
  if (apartment && typeof apartment === 'object') {
    return apartment.id != null ? String(apartment.id) : null;
  }
  return apartment != null ? String(apartment) : null;
}

function isoDay(value: string | null | undefined): string | null {
  const day = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86400000;
}

/**
 * Expected bank payout for one Smoobu reservation, or null when the booking
 * should be skipped (no revenue, cancellation without any payout, unknown
 * channel).
 *
 * - Explicit `Payout - EUR x` line wins when present.
 * - A cancellation entry is revenue only when it carries a `Cancellation
 *   Payout` amount.
 * - Airbnb: price − commission-included.
 * - Booking.com: ~0.9833 × (price − commission-included).
 * - Direct bookings: price, counted in totals but never matched to a channel
 *   credit.
 */
export function expectedPayoutForBooking(reservation: SmoobuReservationLike): number | null {
  const payouts = expectedPayoutsForBooking(reservation);
  return payouts.length > 0 ? payouts[0] : null;
}

/**
 * Acceptable expected payout values for one booking. Booking.com bank payouts
 * are either 0.9833 × (price − commission) or, when the tourist tax is
 * deducted, 0.9833 × (price − commission − tourist tax); both variants are
 * returned so the matcher can pick whichever matches the credit.
 */
export function expectedPayoutsForBooking(reservation: SmoobuReservationLike): number[] {
  const details = parsePriceDetails(reservation['price-details']);
  const type = String(reservation.type || '').trim().toLowerCase();
  const channel = bookingChannel(reservation);

  const explicitPayout = priceDetailValue(details, 'Payout');
  if (explicitPayout != null) return explicitPayout > 0 ? [round2(explicitPayout)] : [];

  if (type === 'cancellation') {
    const cancellationPayout = priceDetailValue(details, 'Cancellation Payout');
    return cancellationPayout != null && cancellationPayout > 0 ? [round2(cancellationPayout)] : [];
  }

  const price = Number(reservation.price) || 0;
  const commission = Number(reservation['commission-included']) || 0;

  if (channel === 'DIRECT') return price > 0 ? [round2(price)] : [];
  const net = price - commission;
  if (net <= 0) return [];
  if (channel === 'AIRBNB') return [round2(net)];

  if (channel === 'BOOKING') {
    const variants: number[] = [];
    const base = round2(net * BOOKING_PAYOUT_RATE);
    if (base > 0) variants.push(base);
    const touristTax = touristTaxFromPriceDetails(reservation['price-details']);
    if (touristTax > 0) {
      const netAfterTax = net - touristTax;
      if (netAfterTax > 0) {
        const withTax = round2(netAfterTax * BOOKING_PAYOUT_RATE);
        if (withTax > 0 && !variants.some((v) => Math.abs(v - withTax) < 0.005)) variants.push(withTax);
      }
    }
    return variants;
  }
  return [];
}

/**
 * Turn raw Smoobu reservations into revenue bookings for the assets that map
 * to a Smoobu apartment (`kozy_property_id`). Bookings with no payout and
 * reservations of unmapped apartments are skipped; duplicate ids keep the
 * first occurrence.
 */
export function buildBookingCandidates(
  reservations: SmoobuReservationLike[],
  apartmentToAsset: Map<string, number>,
): BookingCandidate[] {
  const seen = new Set<string>();
  const out: BookingCandidate[] = [];
  for (const reservation of reservations) {
    if (reservation == null || reservation.id == null) continue;
    const bookingId = String(reservation.id);
    if (seen.has(bookingId)) continue;
    const apartmentId = bookingApartmentId(reservation);
    if (!apartmentId) continue;
    const assetId = apartmentToAsset.get(apartmentId) ?? apartmentToAsset.get(apartmentId.trim());
    if (assetId == null) continue;
    const payouts = expectedPayoutsForBooking(reservation);
    if (payouts.length === 0) continue;
    const expectedPayout = payouts[0];
    if (!(expectedPayout > 0)) continue;
    const arrival = isoDay(reservation.arrival);
    const departure = isoDay(reservation.departure);
    if (!arrival || !departure) continue;
    seen.add(bookingId);
    out.push({
      bookingId,
      assetId,
      apartmentId,
      channel: bookingChannel(reservation),
      bookingType: String(reservation.type || 'reservation'),
      arrival,
      departure,
      expectedPayout,
      expectedPayouts: payouts,
    });
  }
  return out;
}

function inPaymentWindow(channel: RentalChannel, booking: BookingCandidate, creditDate: string): boolean {
  const window = channel === 'AIRBNB' ? AIRBNB_PAYOUT_WINDOW : BOOKING_PAYOUT_WINDOW;
  const anchor = channel === 'AIRBNB' ? booking.arrival : booking.departure;
  const lag = dayNumber(creditDate) - dayNumber(anchor);
  return Number.isFinite(lag) && lag >= window.from && lag <= window.to;
}

function amountTolerance(channel: RentalChannel, bookingCount: number): number {
  // Airbnb amounts are exact to the cent; Booking.com carries a small
  // rounding tolerance on the payout factor, a few cents per booking.
  return channel === 'AIRBNB' ? 0.02 : 0.05 * Math.max(1, bookingCount);
}

/**
 * Split `total` across bookings proportionally to their expected payouts,
 * rounded to cents, with the rounding residual applied to the largest share
 * so the allocations always sum exactly to the bank credit amount.
 */
export function allocateAmounts(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const roundedTotal = round2(total);
  const weightSum = weights.reduce((sum, w) => sum + (Number(w) || 0), 0);
  if (weightSum <= 0) {
    const even = weights.map(() => round2(roundedTotal / weights.length));
    const residual = round2(roundedTotal - even.reduce((a, b) => a + b, 0));
    even[even.length - 1] = round2(even[even.length - 1] + residual);
    return even;
  }
  const scale = roundedTotal / weightSum;
  const allocations = weights.map((w) => round2(Math.max(0, w) * scale));
  const residual = round2(roundedTotal - allocations.reduce((a, b) => a + b, 0));
  if (residual !== 0) {
    let largest = 0;
    for (let i = 1; i < allocations.length; i++) {
      if (allocations[i] > allocations[largest]) largest = i;
    }
    allocations[largest] = round2(allocations[largest] + residual);
  }
  return allocations;
}

interface MatchCandidate {
  score: number;
  diff: number;
  credits: CreditCandidate[];
  bookings: BookingCandidate[];
  payouts: number[];
  method: MatchMethod;
  creditDate: string;
  firstCreditId: number;
  firstBookingId: string;
}

function payoutOptions(booking: BookingCandidate): number[] {
  const list = Array.isArray(booking.expectedPayouts) && booking.expectedPayouts.length > 0
    ? booking.expectedPayouts
    : [booking.expectedPayout];
  return list.filter((v) => Number.isFinite(v) && v > 0);
}

function bestCombination(options: number[][], target: number): { diff: number; payouts: number[] } {
  let bestDiff = Infinity;
  let bestPayouts: number[] = [];
  const walk = (index: number, sum: number, chosen: number[]) => {
    if (index === options.length) {
      const diff = Math.abs(round2(sum) - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestPayouts = [...chosen];
      }
      return;
    }
    for (const value of options[index]) {
      chosen.push(value);
      walk(index + 1, sum + value, chosen);
      chosen.pop();
    }
  };
  walk(0, 0, []);
  return { diff: bestDiff, payouts: bestPayouts };
}

/** Asset locked by a Booking.com property id once that mapping has been learned. */
function propertyMappedAsset(
  credit: CreditCandidate,
  channel: RentalChannel,
  propertyMap: Record<string, number>,
): number | null {
  if (channel !== 'BOOKING' || !credit.propertyId) return null;
  const mapped = propertyMap[credit.propertyId];
  return mapped != null ? Number(mapped) : null;
}

function runMatchingPass(
  bookings: BookingCandidate[],
  credits: CreditCandidate[],
  propertyMap: Record<string, number>,
): MatchCandidate[] {
  const candidates: MatchCandidate[] = [];
  const bookingsByChannel: Record<RentalChannel, BookingCandidate[]> = {
    AIRBNB: bookings.filter((b) => b.channel === 'AIRBNB'),
    BOOKING: bookings.filter((b) => b.channel === 'BOOKING'),
  };

  for (const credit of credits) {
    const channel = credit.channel;
    let pool = bookingsByChannel[channel].filter((b) => inPaymentWindow(channel, b, credit.date));
    const mappedAsset = propertyMappedAsset(credit, channel, propertyMap);
    // A credit carrying a known Booking.com property id must never be
    // allocated to another asset, in the single/batch pass...
    if (mappedAsset != null) {
      pool = pool.filter((b) => b.assetId === mappedAsset);
    }
    const poolSize = pool.length;

    for (let i = 0; i < poolSize; i++) {
      const booking = pool[i];
      const best = bestCombination([payoutOptions(booking)], credit.amount);
      if (best.diff <= amountTolerance(channel, 1)) {
        candidates.push({
          score: best.diff,
          diff: best.diff,
          credits: [credit],
          bookings: [booking],
          payouts: best.payouts,
          method: 'single',
          creditDate: credit.date,
          firstCreditId: credit.id,
          firstBookingId: booking.bookingId,
        });
      }
    }
    for (let i = 0; i < poolSize; i++) {
      for (let j = i + 1; j < poolSize; j++) {
        const best = bestCombination([payoutOptions(pool[i]), payoutOptions(pool[j])], credit.amount);
        if (best.diff <= amountTolerance(channel, 2)) {
          candidates.push({
            score: best.diff + 0.01,
            diff: best.diff,
            credits: [credit],
            bookings: [pool[i], pool[j]],
            payouts: best.payouts,
            method: 'batch',
            creditDate: credit.date,
            firstCreditId: credit.id,
            firstBookingId: pool[i].bookingId,
          });
        }
      }
    }
    for (let i = 0; i < poolSize; i++) {
      for (let j = i + 1; j < poolSize; j++) {
        for (let k = j + 1; k < poolSize; k++) {
          const best = bestCombination(
            [payoutOptions(pool[i]), payoutOptions(pool[j]), payoutOptions(pool[k])],
            credit.amount,
          );
          if (best.diff <= amountTolerance(channel, 3)) {
            candidates.push({
              score: best.diff + 0.02,
              diff: best.diff,
              credits: [credit],
              bookings: [pool[i], pool[j], pool[k]],
              payouts: best.payouts,
              method: 'batch',
              creditDate: credit.date,
              firstCreditId: credit.id,
              firstBookingId: pool[i].bookingId,
            });
          }
        }
      }
    }
  }

  // One booking paid in two credits.
  for (const channel of ['AIRBNB', 'BOOKING'] as RentalChannel[]) {
    const channelCredits = credits.filter((c) => c.channel === channel);
    for (const booking of bookingsByChannel[channel]) {
      const pool = channelCredits.filter(
        (c) =>
          inPaymentWindow(channel, booking, c.date) &&
          // ...and in the split-credit pass too.
          (() => {
            const mappedAsset = propertyMappedAsset(c, channel, propertyMap);
            return mappedAsset == null || mappedAsset === booking.assetId;
          })(),
      );
      for (let i = 0; i < pool.length; i++) {
        for (let j = i + 1; j < pool.length; j++) {
          const sum = round2(pool[i].amount + pool[j].amount);
          const best = bestCombination([payoutOptions(booking)], sum);
          if (best.diff <= amountTolerance(channel, 1)) {
            const ordered = [pool[i], pool[j]].sort(
              (a, b) => a.date.localeCompare(b.date) || a.id - b.id,
            );
            candidates.push({
              score: best.diff + 0.03,
              diff: best.diff,
              credits: ordered,
              bookings: [booking],
              payouts: best.payouts,
              method: 'split',
              creditDate: ordered[0].date,
              firstCreditId: ordered[0].id,
              firstBookingId: booking.bookingId,
            });
          }
        }
      }
    }
  }

  return candidates;
}

function candidateSort(a: MatchCandidate, b: MatchCandidate): number {
  return (
    a.score - b.score ||
    a.credits.length - b.credits.length ||
    a.bookings.length - b.bookings.length ||
    a.creditDate.localeCompare(b.creditDate) ||
    a.firstCreditId - b.firstCreditId ||
    a.firstBookingId.localeCompare(b.firstBookingId)
  );
}

function selectLinks(candidates: MatchCandidate[]): MatchedLink[] {
  const sorted = [...candidates].sort(candidateSort);
  const usedCredits = new Set<number>();
  const usedBookings = new Set<string>();
  const links: MatchedLink[] = [];

  for (const candidate of sorted) {
    if (candidate.credits.some((c) => usedCredits.has(c.id))) continue;
    if (candidate.bookings.some((b) => usedBookings.has(b.bookingId))) continue;
    for (const credit of candidate.credits) usedCredits.add(credit.id);
    for (const booking of candidate.bookings) usedBookings.add(booking.bookingId);

    if (candidate.method === 'split') {
      const booking = candidate.bookings[0];
      for (const credit of candidate.credits) {
        links.push({
          transaction_id: credit.id,
          asset_id: booking.assetId,
          smoobu_booking_id: booking.bookingId,
          channel: booking.channel as RentalChannel,
          allocated_amount: round2(credit.amount),
          method: 'split',
        });
      }
      continue;
    }

    const credit = candidate.credits[0];
    const allocations = allocateAmounts(
      credit.amount,
      candidate.payouts.length === candidate.bookings.length
        ? candidate.payouts
        : candidate.bookings.map((b) => b.expectedPayout),
    );
    candidate.bookings.forEach((booking, index) => {
      links.push({
        transaction_id: credit.id,
        asset_id: booking.assetId,
        smoobu_booking_id: booking.bookingId,
        channel: booking.channel as RentalChannel,
        allocated_amount: allocations[index],
        method: candidate.method,
      });
    });
  }

  links.sort(
    (a, b) =>
      a.transaction_id - b.transaction_id ||
      a.smoobu_booking_id.localeCompare(b.smoobu_booking_id) ||
      a.asset_id - b.asset_id,
  );
  return links;
}

function learnPropertyMap(
  credits: CreditCandidate[],
  links: MatchedLink[],
  previous: Record<string, number>,
  candidateAssetsByCredit: Map<number, Set<number>>,
): Record<string, number> {
  const creditById = new Map(credits.map((c) => [c.id, c]));
  const assetsByCredit = new Map<number, Set<number>>();
  for (const link of links) {
    let set = assetsByCredit.get(link.transaction_id);
    if (!set) {
      set = new Set();
      assetsByCredit.set(link.transaction_id, set);
    }
    set.add(link.asset_id);
  }
  const votes = new Map<string, Map<number, number>>();
  for (const [txId, assets] of assetsByCredit) {
    const credit = creditById.get(txId);
    if (!credit || !credit.propertyId || credit.channel !== 'BOOKING') continue;
    // Only a credit whose bookings all belong to one asset is a clean vote.
    if (assets.size !== 1) continue;
    // The credit must also be unambiguous across every candidate match: if it
    // could equally pay a booking of another asset, it cannot teach the map.
    const possibleAssets = candidateAssetsByCredit.get(txId);
    if (!possibleAssets || possibleAssets.size !== 1) continue;
    const assetId = [...assets][0];
    if (!votes.has(credit.propertyId)) votes.set(credit.propertyId, new Map());
    const counts = votes.get(credit.propertyId)!;
    counts.set(assetId, (counts.get(assetId) || 0) + 1);
  }
  const next: Record<string, number> = { ...previous };
  for (const [propertyId, counts] of votes) {
    // Never overwrite an existing mapping, and only learn when every vote for
    // this property id points to the same asset (unambiguous).
    if (next[propertyId] != null) continue;
    if (counts.size === 1) next[propertyId] = [...counts.keys()][0];
  }
  return next;
}

function mapsEqual(a: Record<string, number>, b: Record<string, number>): boolean {
  const aKeys = Object.keys(a).sort();
  const bKeys = Object.keys(b).sort();
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key, i) => key === bKeys[i] && a[key] === b[key]);
}

export function transactionAssetAssignments(links: MatchedLink[]): Map<number, number | null> {
  const assetsByTx = new Map<number, Set<number>>();
  for (const link of links) {
    let set = assetsByTx.get(link.transaction_id);
    if (!set) {
      set = new Set();
      assetsByTx.set(link.transaction_id, set);
    }
    set.add(link.asset_id);
  }
  const out = new Map<number, number | null>();
  for (const [txId, assets] of assetsByTx) {
    out.set(txId, assets.size === 1 ? [...assets][0] : null);
  }
  return out;
}

/**
 * Match revenue bookings to rental bank credits.
 *
 * Accepted shapes:
 * - single booking ↔ one credit,
 * - up to 3 bookings (same or different assets) ↔ one credit,
 * - one booking ↔ two credits (split payout).
 *
 * Each credit and each booking is used at most once. Booking.com credits use
 * the `ID.<digits>` property id to disambiguate once a mapping has been
 * learned from clean matches; the mapping is learned iteratively.
 */
export function matchBookings(
  bookings: BookingCandidate[],
  credits: CreditCandidate[],
  options: { initialPropertyMap?: Record<string, number> } = {},
): MatchResult {
  const matchableBookings = bookings.filter(
    (b) => (b.channel === 'AIRBNB' || b.channel === 'BOOKING') && b.expectedPayout > 0,
  );
  const seenCredits = new Set<number>();
  const usableCredits = credits.filter((c) => {
    if (seenCredits.has(c.id) || !(c.amount > 0)) return false;
    seenCredits.add(c.id);
    return true;
  });

  let propertyMap: Record<string, number> = { ...(options.initialPropertyMap || {}) };
  let links: MatchedLink[] = [];

  for (let iteration = 0; iteration < 5; iteration++) {
    const candidates = runMatchingPass(matchableBookings, usableCredits, propertyMap);
    links = selectLinks(candidates);
    const candidateAssetsByCredit = new Map<number, Set<number>>();
    for (const candidate of candidates) {
      for (const credit of candidate.credits) {
        let set = candidateAssetsByCredit.get(credit.id);
        if (!set) {
          set = new Set();
          candidateAssetsByCredit.set(credit.id, set);
        }
        for (const booking of candidate.bookings) set.add(booking.assetId);
      }
    }
    const nextMap = learnPropertyMap(usableCredits, links, propertyMap, candidateAssetsByCredit);
    if (mapsEqual(nextMap, propertyMap)) break;
    propertyMap = nextMap;
  }

  const matchedBookingIds = new Set(links.map((l) => l.smoobu_booking_id));
  const matchedCreditIds = new Set(links.map((l) => l.transaction_id));
  return {
    links,
    matchedBookingIds,
    matchedCreditIds,
    propertyMap,
    transactionAssets: transactionAssetAssignments(links),
  };
}
