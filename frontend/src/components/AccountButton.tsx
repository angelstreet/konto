import { UserButton } from '@clerk/clerk-react';
import { useTranslation } from 'react-i18next';
import { ACCOUNT_BUTTON_APPEARANCE, ACCOUNT_PROFILE_PROPS } from './AccountButton.constants';
import type { AccountButtonProps } from './AccountButton.types';

export default function AccountButton({ collapsed }: AccountButtonProps) {
  const { t } = useTranslation();
  return (
    <div
      className={`relative flex items-center rounded-xl text-muted hover:text-white hover:bg-surface-hover transition-colors ${
        collapsed ? 'justify-center py-2' : 'px-2.5 py-2 gap-2.5'
      }`}
    >
      <UserButton afterSignOutUrl="/konto/" appearance={ACCOUNT_BUTTON_APPEARANCE} userProfileProps={ACCOUNT_PROFILE_PROPS} />
      {!collapsed && <span className="text-sm">{t('account')}</span>}
    </div>
  );
}
