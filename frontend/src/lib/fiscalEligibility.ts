/** The API sends eligibility texts in English; the page translates them by aid name. */
export const ELIGIBILITY_KEYS: Record<string, { description: string; conditions: string }> = {
  "Prime d'activité": { description: 'fiscal_elig_activity_desc', conditions: 'fiscal_elig_activity_conditions' },
  'MaPrimeRénov': { description: 'fiscal_elig_renov_desc', conditions: 'fiscal_elig_renov_conditions' },
  'APL': { description: 'fiscal_elig_apl_desc', conditions: 'fiscal_elig_apl_conditions' },
};
