# French tax rules

Konto's assistant looks tax rules up instead of answering from memory. France only.

| Source | Where | Used for |
|---|---|---|
| Code général des impôts, from the LEGI files of DILA | `backend/data/tax-code-fr/`, in this repo | Search, exact article |
| BOFiP-Impôts, from the open data API of the finance ministry | Read live, not stored | The tax office's explanations |

Both are under the [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). Quote the source and its date.

## Files

- `articles.jsonl`: one article version per line, sorted by id, so a diff shows what the law changed. It holds the versions in force
  and the ones already voted for a later date; the code picks the right one for the day.
- `meta.json`: date of the last official file read.
- `backend/src/tax/topics.ts`: which articles to read first on common topics. No rate goes there: rates change.
- `backend/src/tax/taxCode.ts`: search and read. `guidance.ts`: BOFiP.

Social contributions (Code de la sécurité sociale), the annexes of the tax code and past versions are not included.

## Use it from a terminal

```bash
npm run -s tax -- search "location meublée amortissement"
npm run -s tax -- article "39 C"
npm run -s tax -- guidance "location meublée"
npm run -s tax -- guidance BOI-BIC-CHAMP-40-20
```

## Update it

```bash
npm run tax:update
```

It reads the daily files published since the last run, then commit the result. If it says that daily files are missing, download the
latest `Freemium_legi_global_*.tar.gz` (1.2 GB) from https://echanges.dila.gouv.fr/OPENDATA/LEGI/ and run
`npm run tax:update -- --archive <file>`.
