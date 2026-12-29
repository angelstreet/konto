import { hidePrivate } from '../assistant/privacy.js';
import { DIRECTION_NAMES, TOPIC_NAMES } from './templates.js';
import type { Statement } from './types.js';

export const SYSTEM_PROMPT = `Tu rédiges de courtes observations financières en français pour l'application Konto.
Pour chaque élément reçu, écris une seule phrase simple et neutre, adressée à l'utilisateur ("vous").
Règles strictes :
- Recopie chaque marqueur de "placeholders", tel quel entre doubles accolades, exactement une fois. N'en invente aucun.
- N'écris aucun chiffre, aucun nombre même en toutes lettres, aucun montant, pourcentage ou symbole monétaire.
- Respecte le sens indiqué (hausse, baisse, stable).
- Aucun conseil, aucune explication supposée.
Le marqueur d'un montant de variation contient déjà l'unité et le pourcentage. Le marqueur {{unusual_expenses}} contient déjà le nombre et les mots « dépenses inhabituelles ».
Réponds uniquement avec ce JSON : {"lines":[{"id":"...","text":"..."}]}`;

/**
 * Everything the provider is told about the user: topics, directions and
 * placeholders. Figures, names and labels never enter; redaction is a second guard.
 */
export function userPrompt(statements: Statement[], privateNames: string[]): string {
  return JSON.stringify(hidePrivate({
    lines: statements.map((s) => ({
      id: s.id,
      topic: TOPIC_NAMES[s.id],
      direction: DIRECTION_NAMES[s.direction],
      placeholders: s.placeholders.map((p) => `{{${p}}}`),
    })),
  }, privateNames));
}
