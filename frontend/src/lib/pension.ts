/** Retirement documents as the API returns them, and the few figures the page works out from them. */
import type { PensionDocument, SwissCertificate, FrenchStatement } from '../../../backend/src/services/pensionDocuments';

export type { SwissCertificate, FrenchStatement };
export type PensionCountry = PensionDocument['country'];

export interface StoredPensionDocument {
  id: number;
  country: PensionCountry;
  effective_on: string;
  page_count: number;
  created_at: string;
  details: PensionDocument;
}

/** Whole years between two ISO dates. */
export function ageOn(bornOn: string, on: string): number {
  return Number(on.slice(0, 4)) - Number(bornOn.slice(0, 4)) - (on.slice(5) < bornOn.slice(5) ? 1 : 0);
}

/** What a yearly pension pays each calendar year. The first year starts at the retirement month. */
export function yearlyPayments(pension: number, retirementOn: string, from: number, count: number) {
  const [firstYear, month] = retirementOn.split('-').map(Number);
  const monthsFirst = 13 - month;
  return Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return {
      year: firstYear + n,
      paid: pension * (n === 0 ? monthsFirst : 12) / 12,
      total: pension * (12 * n + monthsFirst) / 12,
    };
  });
}
