# Tennis match winner study

[Open the tournament tables and all 66 test matches](results.md) · [Review the 1,068 fixtures](matches.tsv)

## Which formula to carry forward

For a single pre-match rule, compare **Lay exposure ÷ Lay stake** for the two players or pairs. Pick the lower value. Both inputs must come from the same locked pre-match capture. Skip incomplete data, zero stakes and ties. For example, 45 ÷ 100 beats 80 ÷ 100 because 0.45 is lower than 0.80.

The rule led on 1–11 December 2026 with 81/102 correct. On 12–18 December it picked **44/62 correctly (71.0%)** and skipped four ties. Only 66 of 303 completed fixtures in that later period had the required early capture. The rule therefore produced a pick on **20.5%** of the completed fixtures. The 71.0% is conditional on getting a pick.

**Higher Back stake + Lay stake** is the strongest challenger. It scored 66/103 in training and 51/66 on the later sample. On matches where both rules made a pick the difference was three correct calls, 47 versus 44. This rule emerged from reviewing the test results and needs a fresh comparison. It also works as a candidate for a study that excludes price-derived inputs.

Tournament-specific choices plus the shared fallback scored **46/62**. Only seven test fixtures had their own tournament rule. Both extra wins came from groups where several formulas tied in training, La Paz and Next Gen. Choosing the pooled rule in training ties removes the entire improvement. There is too little evidence to switch the live rules by tournament.

| Test segment | Early fixtures | Lower Lay ratio | Higher Back + Lay |
| --- | ---: | ---: | ---: |
| ATP Challenger singles | 56 | 39/53 | 43/56 |
| WTA 125 singles | 5 | 4/5 | 5/5 |
| Next Gen singles | 2 | 1/2 | 2/2 |
| ITF singles | 2 | 0/2 | 0/2 |
| Doubles | 1 | No pick | 1/1 |

The sample is concentrated in Challenger singles. These results cannot establish reliability for regular ATP or WTA tour events, Grand Slams, ITF events or doubles. The experiment leaves the existing app rules in place. The saved data does not include timestamped opening in-play P/L, so it cannot test the existing La Paz live rule.

## How the comparison works

- The source archive was the local tennis subset of `server/data/provider_totals.json`. It contains player names, match IDs, scheduled times and market fields. The file changes during ingestion. [matches.tsv](matches.tsv) preserves the comparisons without copying raw stakes, credentials or provider responses.
- I matched players and opponents to [Score+ daily results](https://scorepluslive.com/tenis/15-12-2026), allowing for accents, abbreviated names, reversed name order and rescheduling. For doubles I checked both pairs. The archive's order controls the score columns. Secondary checks used [Tennis Cooleurs](https://www.tenniscooleurs.com/tennis-aujourdhui/resultats/2026-12-02) and [Flashscore](https://www.flashscore.mobi/tennis/). Each test score has two sources. The publishers may share an underlying feed. Some older training results have only one source.
- The audit keeps 966 decisive scores. It excludes 83 rows with no qualifying final score, 18 pending or unmatched fixtures and [one cancelled fixture with a conflicting score](https://orcascore.com/en/tennis/match/ana-grubor-victoria-hu-2026-12-09). A full match needs two sets won, or three at Next Gen. No winner is inferred from prices or an incomplete score.
- Tournament groups use public competition names because the archived provider rows lack league labels. Singles and doubles stay separate. Repeated weeks can share a label, such as Trnava. Numbered editions such as Nonthaburi 3 and 4 stay separate when the source distinguishes them.
- Dates use UTC. The Score+ pages show Turkey time. For the December pages, listings from 19:00 through 23:59 generally appeared under the following day's heading relative to the matching fixtures. I moved those times back one day before conversion to UTC. This estimates the schedule and cannot verify the exact first-serve time.
- Both observation and lock must precede the earlier of the archived start and the score listing. Eight otherwise eligible rows failed this timing check. The 300 late reconstructions are shown separately, even though their inputs have a pre-match label. The remaining 489 results lack the full ledger. Archived totals alone have weaker timing evidence and are only a descriptive comparison.
- The 22 candidates are the higher and lower directions of each metric below. Selection uses the highest 95% Wilson lower bound on earlier picks, then more picks, then table order with high before low. Local selection requires at least five picks and half the eligible training fixtures. This is a screening threshold. Equal player values within 0.000001 cause an abstention. The separate exploratory tournament splits include replays and do not affect the main selection.

## Inputs and definitions

Each row in the evidence file stores +1 if the first side has the larger value, −1 if the second does, and 0 for a tie or missing comparison. The high rule follows the sign and the low rule reverses it. All 11 metrics use the locked capture. The separate `archiveTotal` comparison requires two positive outer totals.

| Metric | Value for each player or pair |
| --- | --- |
| back | Back stake |
| lay | Lay stake |
| volume | Back stake + Lay stake |
| total | Frozen provider total |
| pnl | Lay stake − Back exposure |
| net | Back exposure − Lay exposure |
| support | Back stake + opponent's Lay stake |
| settlement | Opponent's Back stake − opponent's Lay stake − Back exposure + Lay exposure |
| backRate | Back exposure ÷ Back stake |
| layRate | Lay exposure ÷ Lay stake |
| blendedRate | (Back exposure + Lay exposure) ÷ (Back stake + Lay stake) |

For recorded trades, [the ledger](../../server/utils/bookiePl.mjs) computes exposure as the sum of stake × (decimal price − 1). The Lay ratio is therefore the stake-weighted average Lay price minus one. It tends to follow the market favourite. Accuracy alone says nothing about profit. The P/L and total comparisons can also coincide algebraically, so agreement across formulas is not independent confirmation.

## Reproduce

Run from the project root using Node 22 or newer. The first command runs offline. The optional second command checks every signal against the original local captures and will flag records that have since changed. The last command runs the research tests.

```sh
node reports/tennis-predictions/backtest.mjs --write
node reports/tennis-predictions/backtest.mjs --verify
node --test reports/tennis-predictions/backtest.test.mjs
```

For a single local tennis record, `predict(record, listedStart)` in [formulas.mjs](formulas.mjs) returns a player name or null. Pass a separate scheduled start for the time check. An optional third argument selects another formula, for example `high-volume`.
