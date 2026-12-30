# French tax rules

Konto's assistant looks tax rules up instead of answering from memory. France only.

| Source | Where | Used for |
|---|---|---|
| Code général des impôts (CGI) and Code des impositions sur les biens et services (CIBS), from the LEGI files of DILA | `backend/data/tax-code-fr/`, in this repo | Search, exact article |
| BOFiP-Impôts, from the open data API of the finance ministry | Read live, not stored | The tax office's explanations |

Both are under the [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). Quote the source and its date.

## Files

- `articles.jsonl`: one article version per line, sorted by id, so a diff shows what the law changed. It holds the versions in force,
  the ones already voted for a later date, and those that ended in the last 400 days; the code picks the right one for the day.
  VAT moves from the CGI to the CIBS on 2027-01-01, which is why both are here.
- `meta.json`: date of the last official file read.
- `backend/src/tax/topics.ts`: which articles to read first on common topics. No rate goes there: rates change.
- `backend/src/tax/taxCode.ts`: search and read. `guidance.ts`: BOFiP.

Social contributions (Code de la sécurité sociale), the annexes of the CGI and older versions are not included.

## Use it from a terminal

```bash
npm run -s tax -- search "location meublée amortissement"
npm run -s tax -- article "39 C"
npm run -s tax -- search "franchise TVA" --on 2027-01-01   # the law on another day
npm run -s tax -- guidance "location meublée"
npm run -s tax -- guidance BOI-BIC-CHAMP-40-20
```

## Check the answers

`tests/tax/questions.ts` holds 100 questions, each with the values and the article a right answer needs.

- `npx vitest run tests/unit/tax-questions.test.ts` reads the rule behind each expected answer back in the text of the law, as it was on
  the day set by `TODAY` in that file. It runs in CI.
- `npm run tax:ask -- --out /tmp/tax-answers` puts them to a real model with the assistant's own instructions and tools. It uses
  the signed-in Claude Code, takes a few minutes, and is not in CI. Run it after changing the prompt, the tax tools or the default model.
  It first names the questions whose law has changed since: correct those, then move `TODAY` forward.

Grading matches text (values, yes or no, article cited), so it can still pass a wrong answer: read the failures, the figures reported as "not in the texts read" (worked out
by the model, or made up) and a sample of the passes.

## Update it

```bash
npm run tax:update
```

It reads the daily files published since the last run; commit the result. A weekly job on codebox (`konto-tax-update.timer`) does this
and merges the pull request, except a change of more than 300 article lines, which waits for a review. After 30 days without an update
the lookups carry a warning. If it says that daily files are missing, download the
latest `Freemium_legi_global_*.tar.gz` (1.2 GB) from https://echanges.dila.gouv.fr/OPENDATA/LEGI/ and run
`npm run tax:update -- --archive <file>`.
