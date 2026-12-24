// Property cost matching patterns (label keywords -> Smoobu apartment ID).
//
// The loan-reference patterns come from the loan linked to the asset mapped to
// each Smoobu apartment, verified against the linked loan's monthly insurance:
// the loan for apartment 1981820 carries ~38 monthly insurance, matching the
// debits with reference 480570; the loan for apartment 2105584 carries ~24,
// matching the debits with reference 480589.
export const PROPERTY_COST_PATTERNS: { apartmentId: number; patterns: string[] }[] = [
  { apartmentId: 1981817, patterns: ['maison', '33854'] },
  { apartmentId: 1981820, patterns: ['480570', 'balcon'] },
  { apartmentId: 2105584, patterns: ['480589', 'jardin'] },
];
