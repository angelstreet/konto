/**
 * Where to look first for the questions people ask most. Keyword search alone
 * misses key articles: article 219 sets the company tax rate without ever
 * saying "taux de l'impôt sur les sociétés". No rate or threshold is written
 * here, because they change: read them in the article.
 */
export interface TaxTopic {
  id: string;
  title: string;
  /** Unaccented, lower case, in French or English. */
  keywords: string[];
  articles: { num: string; about: string }[];
  note?: string;
}

export const TAX_TOPICS: TaxTopic[] = [
  {
    id: 'furnished_rental',
    title: 'Location meublée (LMNP, LMP)',
    keywords: ['location meublee', 'meuble', 'meublee', 'lmnp', 'lmp', 'micro-bic', 'airbnb', 'gite', 'chambre d hotes', 'furnished rental', 'furnished'],
    articles: [
      { num: '35', about: 'furnished letting is taxed as BIC' },
      { num: '50-0', about: 'micro-BIC: turnover limits and allowances' },
      { num: '39 C', about: 'depreciation of rented property and its limit' },
      { num: '155', about: 'IV: who is a professional landlord (LMP)' },
      { num: '156', about: 'which losses can be deducted, and from what' },
      { num: '151 septies', about: 'gains of small businesses, including LMP' },
      { num: '150 VB', about: 'purchase price used for the gain, and depreciation added back' },
    ],
    note: 'Social contributions are in the Code de la sécurité sociale, which is not in this copy.',
  },
  {
    id: 'property_gains',
    title: 'Plus-values immobilières des particuliers',
    keywords: ['plus-value immobiliere', 'plus-values immobilieres', 'plus value immobiliere', 'vente immobiliere', 'vente appartement', 'vente maison', 'residence principale', 'residence secondaire', 'abattement duree de detention', 'property gain', 'capital gain on property', 'selling a flat', 'selling a house'],
    articles: [
      { num: '150 U', about: 'what is taxed, and exemptions such as the main home' },
      { num: '150 V', about: 'how the gain is computed' },
      { num: '150 VA', about: 'sale price' },
      { num: '150 VB', about: 'purchase price, costs and works' },
      { num: '150 VC', about: 'allowance for years of ownership' },
      { num: '200 B', about: 'income tax rate on the gain' },
      { num: '1609 nonies G', about: 'extra tax on large gains' },
    ],
    note: 'Social contributions on the gain, with their own allowance, are in the Code de la sécurité sociale, which is not in this copy.',
  },
  {
    id: 'company_tax',
    title: 'Impôt sur les sociétés',
    keywords: ['impot sur les societes', 'impot societe', 'impot societes', 'taux is', 'taux reduit', 'sasu', 'sas', 'eurl', 'sarl', 'acompte', 'acomptes', 'charges deductibles', 'corporate tax', 'corporation tax', 'company tax'],
    articles: [
      { num: '206', about: 'which companies pay it' },
      { num: '209', about: 'taxable profit and loss carry-forward' },
      { num: '219', about: 'rates, including the reduced rate for small companies' },
      { num: '39', about: 'deductible costs' },
      { num: '39 A', about: 'declining-balance depreciation' },
      { num: '1668', about: 'payment and instalments' },
    ],
  },
  {
    id: 'dividends',
    title: 'Dividendes et prélèvement forfaitaire unique',
    keywords: ['dividende', 'dividendes', 'pfu', 'flat tax', 'prelevement forfaitaire', 'revenus de capitaux mobiliers', 'mere-fille', 'mere fille', 'holding', 'dividend', 'dividends'],
    articles: [
      { num: '200 A', about: 'flat rate, and the option for the progressive scale' },
      { num: '117 quater', about: 'tax withheld when the dividend is paid' },
      { num: '158', about: '3: allowance when the progressive scale is chosen' },
      { num: '109', about: 'what counts as distributed income' },
      { num: '112', about: 'what does not' },
      { num: '145', about: 'parent company regime: conditions' },
      { num: '216', about: 'parent company regime: effect' },
    ],
    note: 'Social contributions are in the Code de la sécurité sociale, which is not in this copy.',
  },
  {
    id: 'income_tax',
    title: 'Impôt sur le revenu',
    keywords: ['impot sur le revenu', 'bareme progressif', 'bareme de l impot', 'bareme ir', 'tranche d imposition', 'tranches d imposition', 'quotient familial', 'nombre de parts', 'decote', 'domicile fiscal', 'residence fiscale', 'prelevement a la source', 'foyer fiscal', 'income tax', 'tax bracket', 'tax brackets', 'tax residence'],
    articles: [
      { num: '4 A', about: 'who is taxed in France' },
      { num: '4 B', about: 'tax residence' },
      { num: '6', about: 'the tax household' },
      { num: '156', about: 'total income and deductions' },
      { num: '193', about: 'how shares apply' },
      { num: '194', about: 'number of shares' },
      { num: '197', about: 'brackets, cap on the family quotient, and low-income reduction' },
      { num: '204 A', about: 'tax withheld at source' },
    ],
  },
];
