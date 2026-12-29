import { describe, it, expect } from 'vitest';
import {
  allocateAmounts,
  bookingPropertyIdFromLabel,
  buildBookingCandidates,
  channelFromBankLabel,
  expectedPayoutForBooking,
  expectedPayoutsForBooking,
  channelFromName,
  matchBookings,
  transactionAssetAssignments,
  round2,
  type BookingCandidate,
  type CreditCandidate,
  type SmoobuReservationLike,
} from '../../backend/src/services/bookingMatcher.js';
import { dedupeTransactions } from '../../backend/src/dedupe.js';

const AIRBNB_LABEL = 'VIR AIRBNB PAYMENTS LUXEMBOURG AIRBNB';
const bookingLabel = (propertyId: string) =>
  `VIR BOOKING.COM B.V. 1000000000 NO.ABCDEF/ID.${propertyId}`;

function airbnbReservation(
  id: number,
  apartmentId: number,
  arrival: string,
  departure: string,
  price: number,
  commission: number | null = null,
  extra: Partial<SmoobuReservationLike> = {},
): SmoobuReservationLike {
  return {
    id,
    type: 'reservation',
    arrival,
    departure,
    price,
    'commission-included': commission,
    'price-details': '',
    channel: { name: 'Airbnb' },
    apartment: { id: apartmentId },
    ...extra,
  };
}

function bookingReservation(
  id: number,
  apartmentId: number,
  arrival: string,
  departure: string,
  price: number,
  commission: number,
  extra: Partial<SmoobuReservationLike> = {},
): SmoobuReservationLike {
  return {
    id,
    type: 'reservation',
    arrival,
    departure,
    price,
    'commission-included': commission,
    'price-details': 'frais de ménage - EUR 30',
    channel: { name: 'Booking.com' },
    apartment: { id: apartmentId },
    ...extra,
  };
}

function directReservation(
  id: number,
  apartmentId: number,
  arrival: string,
  departure: string,
  price: number,
): SmoobuReservationLike {
  return {
    id,
    type: 'reservation',
    arrival,
    departure,
    price,
    'commission-included': null,
    'price-details': '',
    channel: { name: 'Direct booking' },
    apartment: { id: apartmentId },
  };
}

function credit(id: number, date: string, amount: number, label: string, propertyId?: string): CreditCandidate {
  const channel = channelFromBankLabel(label);
  if (!channel) throw new Error(`not a rental label: ${label}`);
  return {
    id,
    date,
    amount: round2(amount),
    label,
    channel,
    propertyId: propertyId ?? (channel === 'BOOKING' ? bookingPropertyIdFromLabel(label) : null),
  };
}

const APT_TO_ASSET = new Map<string, number>([
  ['101', 10],
  ['202', 20],
]);

function bookingsFrom(reservations: SmoobuReservationLike[]): BookingCandidate[] {
  return buildBookingCandidates(reservations, APT_TO_ASSET);
}

describe('expected payout and booking eligibility', () => {
  it('computes Airbnb payout as price minus commission-included', () => {
    const b = airbnbReservation(1, 101, '2026-03-01', '2026-03-05', 500, 92.82);
    expect(expectedPayoutForBooking(b)).toBe(407.18);
  });

  it('computes Booking.com payout with the 0.9833 factor', () => {
    const b = bookingReservation(2, 101, '2026-03-01', '2026-03-05', 500, 80);
    expect(expectedPayoutForBooking(b)).toBe(412.99); // (500 - 80) * 0.9833
  });

  it('prefers an explicit Payout line when present', () => {
    const b = airbnbReservation(3, 101, '2026-03-01', '2026-03-05', 500, 92.82, {
      'price-details': 'Payout - EUR 399.00\r\nHost fee - EUR 8.00',
    });
    expect(expectedPayoutForBooking(b)).toBe(399);
  });

  it('treats a cancellation with a Cancellation Payout as revenue and skips one without', () => {
    const paidCancel = airbnbReservation(4, 101, '2026-03-01', '2026-03-05', 300, 55, {
      type: 'cancellation',
      'price-details': 'Cancellation Host Fee - EUR 55\r\nCancellation Payout - EUR 245.00',
    });
    expect(expectedPayoutForBooking(paidCancel)).toBe(245);
    const unpaidCancel = airbnbReservation(5, 101, '2026-03-01', '2026-03-05', 300, 55, {
      type: 'cancellation',
      'price-details': 'frais de ménage - EUR 30',
    });
    expect(expectedPayoutForBooking(unpaidCancel)).toBeNull();
    const noPrice = directReservation(6, 101, '2026-03-01', '2026-03-05', 0);
    expect(expectedPayoutForBooking(noPrice)).toBeNull();
  });

  it('skips reservations of unmapped apartments', () => {
    const reservations = [
      airbnbReservation(7, 101, '2026-03-01', '2026-03-05', 500, 92.82),
      airbnbReservation(8, 999, '2026-03-01', '2026-03-05', 500, 92.82),
    ];
    const candidates = bookingsFrom(reservations);
    expect(candidates.map((b) => b.bookingId)).toEqual(['7']);
  });
});

describe('single booking matching', () => {
  it('matches one Airbnb booking to one credit', () => {
    const bookings = bookingsFrom([
      airbnbReservation(11, 101, '2026-03-01', '2026-03-05', 500, 92.82),
    ]);
    const credits = [credit(1001, '2026-03-03', 407.18, AIRBNB_LABEL)];
    const result = matchBookings(bookings, credits);
    expect(result.links).toHaveLength(1);
    expect(result.links[0]).toMatchObject({
      transaction_id: 1001,
      asset_id: 10,
      smoobu_booking_id: '11',
      channel: 'AIRBNB',
      allocated_amount: 407.18,
      method: 'single',
    });
    expect(result.transactionAssets.get(1001)).toBe(10);
  });

  it('respects the Airbnb 0..6 day after-arrival window', () => {
    const bookings = bookingsFrom([
      airbnbReservation(12, 101, '2026-03-01', '2026-03-05', 500, 0),
    ]);
    // arrival + 7 days is outside the window
    expect(matchBookings(bookings, [credit(1002, '2026-03-08', 500, AIRBNB_LABEL)]).links).toHaveLength(0);
    // arrival day itself is inside
    expect(matchBookings(bookings, [credit(1003, '2026-03-01', 500, AIRBNB_LABEL)]).links).toHaveLength(1);
  });

  it('does not double-count when two identical credits could pay the same booking', () => {
    const bookings = bookingsFrom([
      airbnbReservation(13, 101, '2026-03-01', '2026-03-05', 500, 0),
    ]);
    const credits = [
      credit(1004, '2026-03-02', 500, AIRBNB_LABEL),
      credit(1005, '2026-03-02', 500, AIRBNB_LABEL),
    ];
    const result = matchBookings(bookings, credits);
    expect(result.links).toHaveLength(1);
    expect(result.matchedBookingIds.size).toBe(1);
    expect(result.matchedCreditIds.size).toBe(1);
    expect(result.links.reduce((sum, l) => sum + l.allocated_amount, 0)).toBe(500);
  });
});

describe('split booking over two credits', () => {
  it('links one Airbnb booking to two invented credits and keeps each credit full amount', () => {
    const bookings = bookingsFrom([
      airbnbReservation(21, 101, '2025-02-10', '2025-02-15', 840, 98.76),
    ]);
    const credits = [
      credit(2001, '2025-02-12', 512.37, AIRBNB_LABEL),
      credit(2002, '2025-02-14', 228.87, AIRBNB_LABEL),
    ];
    const result = matchBookings(bookings, credits);
    expect(result.links).toHaveLength(2);
    expect(result.links.every((l) => l.method === 'split')).toBe(true);
    expect(result.links.every((l) => l.smoobu_booking_id === '21')).toBe(true);
    expect(result.links.map((l) => l.transaction_id).sort()).toEqual([2001, 2002]);
    expect(round2(result.links.reduce((sum, l) => sum + l.allocated_amount, 0))).toBe(741.24);
    expect(result.transactionAssets.get(2001)).toBe(10);
    expect(result.transactionAssets.get(2002)).toBe(10);
  });
});

describe('channel classification', () => {
  it('classifies Smoobu "Direct booking" as DIRECT, not Booking.com', () => {
    expect(channelFromName('Direct booking')).toBe('DIRECT');
    expect(channelFromName('Booking.com')).toBe('BOOKING');
    expect(channelFromName('Airbnb')).toBe('AIRBNB');
  });
});

describe('Booking.com payout variants with tourist tax', () => {
  it('returns both payout variants and matches the tourist-tax-adjusted credit', () => {
    const reservation = bookingReservation(23, 101, '2025-03-01', '2025-03-05', 500, 80, {
      'price-details': 'frais de ménage - EUR 30\r\ntaxe de séjour - EUR 20',
    });
    const payouts = expectedPayoutsForBooking(reservation);
    expect(payouts).toEqual([412.99, 393.32]);
    const bookings = bookingsFrom([reservation]);
    const result = matchBookings(bookings, [
      credit(2101, '2025-03-12', 393.32, bookingLabel('5555')),
    ]);
    expect(result.links).toHaveLength(1);
    expect(result.links[0].allocated_amount).toBe(393.32);
  });

  it('still matches the variant without tourist tax', () => {
    const reservation = bookingReservation(24, 101, '2025-03-01', '2025-03-05', 500, 80, {
      'price-details': 'frais de ménage - EUR 30\r\ntaxe de séjour - EUR 20',
    });
    const result = matchBookings(bookingsFrom([reservation]), [
      credit(2102, '2025-03-12', 412.99, bookingLabel('5555')),
    ]);
    expect(result.links).toHaveLength(1);
    expect(result.links[0].allocated_amount).toBe(412.99);
  });
});

describe('Booking.com property id enforcement', () => {
  it('never allocates a known property id credit to another asset in single or batch', () => {
    const reservations = [
      bookingReservation(81, 101, '2025-04-01', '2025-04-03', 1234, 0),
      bookingReservation(82, 202, '2025-04-01', '2025-04-03', 300, 0),
      bookingReservation(83, 202, '2025-04-02', '2025-04-04', 400, 0),
    ];
    const bookings = bookingsFrom(reservations);
    const credits = [
      // matches only the asset 20 booking, but carries the id learned for asset 10
      credit(4101, '2025-04-10', expectedPayoutForBooking(reservations[1])!, bookingLabel('1111')),
      // matches the sum of both asset 20 bookings, same known id for asset 10
      credit(4102, '2025-04-14', round2(294.99 + 393.32), bookingLabel('1111')),
    ];
    const result = matchBookings(bookings, credits, { initialPropertyMap: { '1111': 10 } });
    expect(result.links).toHaveLength(0);
  });

  it('never allocates a known property id credit to another asset in the split pass', () => {
    const reservations = [
      bookingReservation(84, 202, '2025-05-01', '2025-05-05', 840, 98.76),
    ];
    const bookings = bookingsFrom(reservations);
    const credits = [
      credit(4103, '2025-05-12', 512.37, bookingLabel('1111')),
      credit(4104, '2025-05-14', 228.87, bookingLabel('1111')),
    ];
    const result = matchBookings(bookings, credits, { initialPropertyMap: { '1111': 10 } });
    expect(result.links).toHaveLength(0);
  });

  it('learns the property id from an unambiguous match and uses it afterwards', () => {
    const reservations = [
      bookingReservation(85, 202, '2025-06-01', '2025-06-03', 300, 0),
      bookingReservation(86, 101, '2025-06-08', '2025-06-10', 300, 0),
      bookingReservation(87, 202, '2025-06-08', '2025-06-10', 300, 0),
    ];
    const bookings = bookingsFrom(reservations);
    const credits = [
      credit(4105, '2025-06-10', expectedPayoutForBooking(reservations[0])!, bookingLabel('2222')),
      credit(4106, '2025-06-16', expectedPayoutForBooking(reservations[1])!, bookingLabel('2222')),
    ];
    const result = matchBookings(bookings, credits);
    expect(result.propertyMap['2222']).toBe(20);
    const second = result.links.filter((l) => l.transaction_id === 4106);
    expect(second).toHaveLength(1);
    expect(second[0].asset_id).toBe(20);
    expect(second[0].smoobu_booking_id).toBe('87');
  });
});

describe('Booking.com weekly batches', () => {
  it('matches a credit covering two bookings of the same property', () => {
    const b1 = bookingReservation(31, 101, '2026-04-01', '2026-04-04', 300, 48);
    const b2 = bookingReservation(32, 101, '2026-04-02', '2026-04-06', 400, 64);
    const bookings = bookingsFrom([b1, b2]);
    const e1 = expectedPayoutForBooking(b1)!;
    const e2 = expectedPayoutForBooking(b2)!;
    const creditAmount = round2(e1 + e2 + 0.02); // small payout factor tolerance
    const credits = [credit(3001, '2026-04-12', creditAmount, bookingLabel('5555'))];
    const result = matchBookings(bookings, credits);
    expect(result.links).toHaveLength(2);
    expect(result.links.every((l) => l.method === 'batch')).toBe(true);
    expect(result.links.map((l) => l.smoobu_booking_id).sort()).toEqual(['31', '32']);
    expect(round2(result.links.reduce((sum, l) => sum + l.allocated_amount, 0))).toBe(creditAmount);
    expect(result.transactionAssets.get(3001)).toBe(10);
  });

  it('matches a credit covering three bookings', () => {
    const reservations = [
      bookingReservation(41, 101, '2026-05-01', '2026-05-03', 250, 40),
      bookingReservation(42, 101, '2026-05-02', '2026-05-05', 300, 48),
      bookingReservation(43, 101, '2026-05-03', '2026-05-06', 350, 56),
    ];
    const bookings = bookingsFrom(reservations);
    const sum = round2(reservations.reduce((acc, r) => acc + expectedPayoutForBooking(r)!, 0));
    const credits = [credit(3002, '2026-05-15', round2(sum - 0.03), bookingLabel('5555'))];
    const result = matchBookings(bookings, credits);
    expect(result.links).toHaveLength(3);
    expect(result.links.every((l) => l.method === 'batch')).toBe(true);
    expect(round2(result.links.reduce((acc, l) => acc + l.allocated_amount, 0))).toBe(round2(sum - 0.03));
  });

  it('respects the Booking.com 1..17 day after-checkout window', () => {
    const bookings = bookingsFrom([
      bookingReservation(44, 101, '2026-05-01', '2026-05-03', 250, 0),
    ]);
    // same day as checkout is too early; 18 days after checkout is too late
    expect(matchBookings(bookings, [credit(3003, '2026-05-03', 245.83, bookingLabel('5555'))]).links).toHaveLength(0);
    expect(matchBookings(bookings, [credit(3004, '2026-05-21', 245.83, bookingLabel('5555'))]).links).toHaveLength(0);
    expect(matchBookings(bookings, [credit(3005, '2026-05-10', 245.83, bookingLabel('5555'))]).links).toHaveLength(1);
  });

  it('uses the learned Booking property id mapping to disambiguate assets', () => {
    const reservations = [
      // Clean credit below uniquely matches the booking of asset 20 → learns 7777 -> 20
      bookingReservation(51, 202, '2026-06-01', '2026-06-03', 150, 0),
      // Next credit could match one booking of each asset; the id must pick asset 20.
      bookingReservation(52, 101, '2026-06-08', '2026-06-10', 300, 0),
      bookingReservation(53, 202, '2026-06-08', '2026-06-10', 300, 0),
    ];
    const bookings = bookingsFrom(reservations);
    const credits = [
      credit(4001, '2026-06-10', expectedPayoutForBooking(reservations[0])!, bookingLabel('7777')),
      credit(4002, '2026-06-16', expectedPayoutForBooking(reservations[2])!, bookingLabel('7777')),
    ];
    const result = matchBookings(bookings, credits);
    expect(result.propertyMap['7777']).toBe(20);
    const second = result.links.filter((l) => l.transaction_id === 4002);
    expect(second).toHaveLength(1);
    expect(second[0].asset_id).toBe(20);
    expect(second[0].smoobu_booking_id).toBe('53');
  });
});

describe('mixed-property credits', () => {
  it('allocates one Airbnb credit across two assets and leaves asset_id unset', () => {
    const bookings = bookingsFrom([
      airbnbReservation(61, 101, '2026-07-01', '2026-07-04', 400, 0),
      airbnbReservation(62, 202, '2026-07-02', '2026-07-05', 600, 0),
    ]);
    const credits = [credit(5001, '2026-07-03', 1000, AIRBNB_LABEL)];
    const result = matchBookings(bookings, credits);
    expect(result.links).toHaveLength(2);
    expect(result.links.map((l) => l.method).sort()).toEqual(['batch', 'batch']);
    const byAsset = new Map(result.links.map((l) => [l.asset_id, l.allocated_amount]));
    expect(byAsset.get(10)).toBe(400);
    expect(byAsset.get(20)).toBe(600);
    expect(result.transactionAssets.get(5001)).toBeNull();
    expect(transactionAssetAssignments(result.links).get(5001)).toBeNull();
  });
});

describe('duplicate transactions', () => {
  it('collapses duplicate credit rows before matching and counts the credit once', () => {
    const bookings = bookingsFrom([
      airbnbReservation(71, 101, '2026-08-01', '2026-08-05', 500, 92.82),
    ]);
    const rawRows = [
      {
        id: 1,
        bank_account_id: 9,
        date: '2026-08-03',
        amount: 407.18,
        label: 'VIR AIRBNB PAYMENTS LUXEMBOURG',
        tx_hash: null,
      },
      {
        id: 2,
        bank_account_id: 9,
        date: '2026-08-03',
        amount: 407.18,
        label: 'VIR AIRBNB PAYMENTS LUXEMBOURG',
        tx_hash: null,
      },
      {
        id: 3,
        bank_account_id: 9,
        date: '2026-08-04',
        amount: 407.18,
        label: AIRBNB_LABEL,
        tx_hash: null,
      },
    ];
    const deduped = dedupeTransactions(rawRows);
    const credits = deduped.map((r) => credit(Number(r.id), String(r.date), Number(r.amount), String(r.label)));
    const result = matchBookings(bookings, credits);
    expect(deduped.length).toBe(2); // duplicate collapsed, different date kept
    expect(result.links).toHaveLength(1);
    const linkedTx = result.links[0].transaction_id;
    expect(result.matchedCreditIds.size).toBe(1);
    // total linked revenue is one credit, not 2 or 3
    const revenue = result.links.reduce((sum, l) => sum + l.allocated_amount, 0);
    expect(revenue).toBe(407.18);
    expect([1, 2, 3]).toContain(linkedTx);
  });
});

describe('allocation rounding', () => {
  it('allocates proportional shares that sum exactly to the credit amount', () => {
    const allocations = allocateAmounts(100, [1, 1, 1]);
    expect(allocations.reduce((a, b) => a + b, 0)).toBe(100);
    const uneven = allocateAmounts(685, [342.34, 342.69]);
    expect(round2(uneven.reduce((a, b) => a + b, 0))).toBe(685);
  });
});
