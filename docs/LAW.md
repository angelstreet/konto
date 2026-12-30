# Labour, housing and accounting law

Konto's assistant looks these rules up instead of answering from memory, for France and Switzerland. French tax is separate:
see [TAX-CODE.md](TAX-CODE.md).

- `backend/src/law/` and `backend/data/law/` are copied from a separate repo that imports the official texts (LEGI and KALI from DILA,
  Fedlex, and the plan comptable général of the ANC). Do not edit them here: the next copy replaces them.
- Small laws are complete. Of the big codes, only the sections that `topics.ts` points to are here: `meta.json` marks those `partial`,
  and the assistant is told so.
- `meta.json` holds the date of each text. After 30 days without an update, every answer carries a warning.
- A weekly job on the owner's server refreshes the copy through a pull request.
