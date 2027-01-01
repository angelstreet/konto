import { useTranslation } from 'react-i18next';

export const CATEGORY_KEYS: Record<string, string> = {
  'alimentation': 'cat_alimentation',
  'logement': 'cat_logement',
  'loyer': 'cat_loyer',
  'location courte durée': 'cat_location_courte_duree',
  'pension': 'cat_pension',
  'charges/syndic': 'cat_charges_syndic',
  'électricité': 'cat_electricite',
  'gaz': 'cat_gaz',
  'eau': 'cat_eau',
  'énergie': 'cat_energie',
  'assurance': 'cat_assurance',
  'assurance emprunteur': 'cat_assurance_emprunteur',
  'prêt': 'cat_pret',
  'telecom': 'cat_telecom',
  'impôts': 'cat_impots',
  'logiciels pro': 'cat_logiciels_pro',
  'hébergement': 'cat_hebergement',
  'frais bancaires': 'cat_frais_bancaires',
  'auto': 'cat_auto',
  'transport': 'cat_transport',
  'loisirs': 'cat_loisirs',
  'shopping': 'cat_shopping',
  'santé': 'cat_sante',
  'investissement': 'cat_investissement',
  'immobilier': 'cat_immobilier',
  'juridique': 'cat_juridique',
  'services': 'cat_services',
  'virement': 'cat_virement',
  'retrait': 'cat_retrait',
  'prélèvement': 'cat_prelevement',
  'salaire': 'cat_salaire',
  'autre': 'cat_autre',
};

export function useCategoryLabel() {
  const { t } = useTranslation();
  return (category: string | null | undefined): string => {
    if (!category) return '';
    const key = CATEGORY_KEYS[category];
    return key ? t(key, category) : category;
  };
}

export const CADENCE_KEYS: Record<string, string> = {
  monthly: 'recurring_cadence_monthly',
  quarterly: 'recurring_cadence_quarterly',
  semiannual: 'recurring_cadence_semiannual',
  annual: 'recurring_cadence_annual',
};
