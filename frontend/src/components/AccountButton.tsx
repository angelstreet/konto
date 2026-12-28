import { UserButton } from '@clerk/clerk-react';
import { ACCOUNT_BUTTON_APPEARANCE } from './AccountButton.constants';
import type { AccountButtonProps } from './AccountButton.types';

export default function AccountButton({ collapsed }: AccountButtonProps) {
  return (
    <div
      className={`relative flex items-center rounded-xl text-muted hover:text-white hover:bg-surface-hover transition-colors ${
        collapsed ? 'justify-center py-2' : 'px-2.5 py-2 gap-2.5'
      }`}
    >
      <UserButton afterSignOutUrl="/konto/" appearance={ACCOUNT_BUTTON_APPEARANCE} />
      {!collapsed && <span className="text-sm">Account</span>}
    </div>
  );
}
