import { useTranslation } from 'react-i18next';
import { GraduationCap } from 'lucide-react';
import { LOAN_LEARN_TOPICS } from '../../../backend/src/loanSchedule';

export default function LoanLearn() {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      {LOAN_LEARN_TOPICS.map((id) => (
        <article key={id} className="bg-surface rounded-xl border border-border p-4">
          <h3 className="flex items-center gap-2 font-medium text-accent-300 mb-1">
            <GraduationCap size={14} />
            {t(`loan_learn_${id}_title`)}
          </h3>
          <p className="text-sm text-muted leading-relaxed">{t(`loan_learn_${id}_body`)}</p>
        </article>
      ))}
    </div>
  );
}
