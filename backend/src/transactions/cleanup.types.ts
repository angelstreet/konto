export interface DuplicatePair {
  duplicateId: number;
  keptId: number;
}

export interface AccountDuplicates {
  bankAccountId: number;
  pairs: DuplicatePair[];
}
