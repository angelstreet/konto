/** Fixed French wording, used when the provider cannot or may not write it. */
import type { Direction, Topic } from './types.js';

export const TOPIC_NAMES: Record<Topic, string> = {
  net_worth: 'patrimoine net',
  spending: 'dépenses',
  rental: 'revenus locatifs',
  portfolio: 'portefeuille de placements',
  unusual: 'dépenses inhabituelles',
};

export const DIRECTION_NAMES: Record<Direction, string> = {
  up: 'hausse', down: 'baisse', stable: 'stable', none: 'indisponible', info: 'à vérifier',
};

export const PLACEHOLDERS: Record<Topic, Partial<Record<Direction, string[]>>> = {
  net_worth: { up: ['net_worth_change'], down: ['net_worth_change'], stable: ['net_worth_value'] },
  spending: { up: ['spending_total', 'spending_change'], down: ['spending_total', 'spending_change'], stable: ['spending_total'] },
  rental: { up: ['rental_total', 'rental_change'], down: ['rental_total', 'rental_change'], stable: ['rental_total'] },
  portfolio: { up: ['portfolio_value', 'portfolio_change'], down: ['portfolio_value', 'portfolio_change'], stable: ['portfolio_value'] },
  unusual: { info: ['unusual_expenses'] },
};

export const TEMPLATES: Record<Topic, Partial<Record<Direction, string>>> = {
  net_worth: {
    up: 'Votre patrimoine net est en hausse de {{net_worth_change}} par rapport à la période précédente.',
    down: 'Votre patrimoine net est en baisse de {{net_worth_change}} par rapport à la période précédente.',
    stable: 'Votre patrimoine net est stable, à {{net_worth_value}}.',
    none: 'Pas encore assez d’historique pour comparer votre patrimoine net.',
  },
  spending: {
    up: 'Vos dépenses atteignent {{spending_total}}, en hausse de {{spending_change}}.',
    down: 'Vos dépenses atteignent {{spending_total}}, en baisse de {{spending_change}}.',
    stable: 'Vos dépenses sont stables, à {{spending_total}}.',
    none: 'Aucune dépense enregistrée sur ces deux périodes.',
  },
  rental: {
    up: 'Vos revenus locatifs atteignent {{rental_total}}, en hausse de {{rental_change}}.',
    down: 'Vos revenus locatifs atteignent {{rental_total}}, en baisse de {{rental_change}}.',
    stable: 'Vos revenus locatifs sont stables, à {{rental_total}}.',
    none: 'Aucun revenu locatif repéré sur ces deux périodes.',
  },
  portfolio: {
    up: 'Vos placements valent {{portfolio_value}}, en hausse de {{portfolio_change}}.',
    down: 'Vos placements valent {{portfolio_value}}, en baisse de {{portfolio_change}}.',
    stable: 'Vos placements sont stables, à {{portfolio_value}}.',
    none: 'Pas encore assez d’historique pour comparer vos placements.',
  },
  unusual: {
    info: '{{unusual_expenses}} à vérifier.',
    none: 'Aucune dépense inhabituelle repérée sur la période.',
  },
};
