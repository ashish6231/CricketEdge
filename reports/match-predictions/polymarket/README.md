# Polymarket cricket · winner prediction audit

26 December 2026 IST · [61 cutoffs](cricket-timing.csv) · [Har match ki live readings](cricket-opening.csv) · [Pre-match data](cricket.csv) · [184 pre-match misses](cricket-misses.csv) · [Pehle ka board](board-119.md)

## Kitni jaldi winner predict hua

**+18 minute** par is sample ki sabse achhi accuracy mili. +10 minute par 69.0% thi aur +18 par 70.3%. App mein +5, +10 aur +18 par readings update hoti hain. Har reading usi cutoff par lock hoti hai. Buttons se pehle ki pick bhi dekh sakte ho.

| Scheduled start se time | Same 555 mein sahi | Accuracy | Nayi clear reading | Pre-match pick carry hui |
|---|---:|---:|---:|---:|
| −5 min | 371 | 66.8% | — | — |
| Start | 373 | 67.2% | 544 | 11 |
| +30 sec | 373 | 67.2% | 104 | 451 |
| +5 min | 378 | 68.1% | 399 | 156 |
| +10 min | 383 | 69.0% | 460 | 95 |
| +15 min | 382 | 68.8% | 491 | 64 |
| **+18 min** | **390** | **70.3%** | **506** | **49** |
| +30 min | 387 | 69.7% | 524 | 31 |

827 mein 3 fixtures ke close ya finish timestamps scheduled start se bhi pehle the. Unhe timing study se hataaya. 794 settled matches bache, jinmein 555 ki pre-match pick thi. Har cutoff par inhi 555 ko score kiya. Nayi clear reading na milne par purani pre-match pick ka result count hua. Start ki reading mein sirf start se pehle ki trades hain. Positive cutoffs ke liye har contract mein start ke baad kam se kam ek trade chahiye. Jahan teeno app cutoffs par clear nayi pick thi, unhi 386 matches mein pre-match 254 hits, +5 par 261, +10 par 268 aur +18 par 275 hits the.

**+18 par 64 picks badli.** 41 galtiyan sudhri, 22 sahi picks galat hui aur ek three-way match mein dono picks galat thi. Close calls mein hits 98/196 se 120/196 hue. Strong picks mein 178/204 se 177/204 hue. Moderate mein 91/142 se 89/142, three-way mein 4/13 hi rahe. [Sydney Sixers vs Melbourne Renegades](https://polymarket.com/event/cricbbl-sys-mre-2026-12-22) mein −5, +5 aur +10 par Sydney thi. +18 par Melbourne aayi. [Punjab vs Mumbai](https://polymarket.com/event/cricipl-pun-mum-2026-05-14) mein teeno updates Punjab hi dikhate rahe aur Mumbai jeeti.

**Timing ka validation** karne ke liye 30 seconds ke interval par 0 se 30 minute tak test kiya. Pehle 375 matches mein highest accuracy se 1 percentage point ke andar ka sabse pehla positive cutoff chuna. +18 par 231 se 249 hits hue. Alag 180 historical matches mein pre-match 140, +5 par 140, +10 par 142 aur +18 par 141 sahi thi. Yahan sirf ek extra hit mila. Alag sample par +18 sabse achha nahi tha. Ye optimum future leagues mein badal sakta hai.

Har reading mein scheduled start aur us cutoff se strictly pehle ki trades use hui. Pre-match aur opening trades ek history mein jodkar last 5 ka median aur wahi 2-point gap check kiya. Score, settlement, baad ki trades aur final volumes inputs mein nahi hain. Provider ka scheduled start actual first ball se alag ho sakta hai.

## Pre-match baseline

**556 picks mein se 372 sahi thi (66.9%).** Naya rule inmein se 204 ko Strong prediction maanta hai. In 204 mein 178 sahi thi (87.3%). Baaki 352 mein team ka naam aur Hit/Miss ab bhi dikhta hai, lekin unhe lean label kiya hai. All-picks accuracy unchanged hai. Strong filter 36.7% picks aur 25.6% settled matches cover karta hai.

## Miss kahan hue

| Cricket signal | Sahi | Miss | Hit rate |
|---|---:|---:|---:|
| Strong | 178/204 | 26 | 87.3% |
| Moderate | 91/142 | 51 | 64.1% |
| Close call | 99/197 | 98 | 50.3% |
| Three-way, draw included | 4/13 | 9 | 30.8% |
| Sabhi | 372/556 | 184 | 66.9% |

- 184 misses mein 98 close calls the. Original cricket board par 31 misses mein se 17 close, 10 moderate, 3 three-way aur 1 strong tha. Usi board ki 15 strong predictions mein 14 sahi thi. Original 61 picks ka total 30 hits raha.
- Abu Dhabi T10 mein 28 mein se 18 misses, International League T20 mein 32 mein se 13 aur Women’s Big Bash mein 34 mein se 12 misses the. Three-way aur individual league samples chhote hain. Kisi league ka naam rule mein use nahi hota.
- 184 misses mein 104 baar actual winner traded shares mein aage tha. Lekin saari 556 picks mein shares leader sirf 269 baar jeeta. 543 comparable picks mein net BUY leader 262 aur price favourite 368 baar jeeta. Sirf volume dekhkar favourite ko replace karne ka evidence weak hai.
- 165 misses mein opening aur cutoff ka change available tha. Actual winner ka price 101 mein gira, 55 mein badha aur 9 mein flat raha. 53 misses mein winner available price, movement, volume, BUY ya net BUY factors mein kisi ko lead nahi kar raha tha. Result ka on-field cause in market readings se establish nahi hota.

### Teen examples

| Match | Cutoff par kya dikha | Result |
|---|---|---|
| [Punjab vs Mumbai](https://polymarket.com/event/cricipl-pun-mum-2026-05-14) | Punjab 56% par tha. Mumbai ka price 4 points gira, phir bhi uske zyada shares trade hue. | Mumbai jeeti. Close call. |
| [India vs Sri Lanka](https://polymarket.com/event/crint-ind-lka-2026-12-13) | India 77.7% par tha. Sri Lanka 22.3% par thi, price 4.3 points badha aur shares aur net BUY mein lead thi. | Sri Lanka jeeti. Strong miss. |
| [Jersey vs Canada](https://polymarket.com/event/crint-jer-can-2026-12-16) | Canada 75% par tha. Jersey ka price 1 point gira aur kisi measured factor mein lead nahi thi. | Jersey jeeti. Strong miss. |

## Rule aur validation

Har prediction mein provider ke reported start se 5 minute pehle ka cutoff hai. Exact cutoff aur uske baad ki trades exclude hoti hain. Har contract ke liye 5 trades aur pichhle 60 minutes mein ek reading chahiye. Opposite outcome ke price ko 1 minus price mein convert karke dono sides ko same scale par lete hain. Last 5 ka median price favourite deta hai. Gap kam se kam 2 percentage points hona chahiye.

Strong ke liye two-way favourite ka last 5 median aur poori pre-cutoff history ka median dono kam se kam 70% chahiye. Opening 5 aur closing 5 timestamps alag hone chahiye. Latest timestamp ka median aur available last 30 minutes ka median opponent ke favour mein ho to strong signal nahi banta. Last 30 minutes ki reading ke liye us window mein 5 trades chahiye. Favourite 60% se neeche ho ya prices disagree karein to Close call. Baaki two-way leans Moderate hain. Teen Yes/No contracts wale matches alag rakhe hain.

| Sample | Fixtures | Saari picks | Strong | Sirf 70% price threshold, two-way |
|---|---:|---:|---:|---:|
| Rule banane ka sample | 504 | 232/376 | 99/120 | 102/126 |
| Alag historical sample | 323 | 140/180 | 79/84 | 87/93 |
| Total | 827 | 372/556 | 178/204 | 189/219 |

Alag sample mein strong accuracy 94.0% aur simple 70% threshold ki 93.5% thi. Ye chhota difference hai. Extra checks ne 9 picks filter ki, jinmein 8 sahi thi. Most improvement high-priced favourites select karne se aata hai. 323 fixtures September–October ke hain, pehle sample mein May aur October–December ke selected fixtures hain. Ye alag historical matches ka comparison hai. Future matches par live accuracy abhi verify nahi hui hai.

Ek aur test mein 60% se neeche ke favourite ki jagah opponent ko liya jab latest timestamp ya last 30 minutes mein opponent ka price kam se kam 51% tha. Pehle sample mein 5 misses correct hue. Alag sample mein 1 galti sudhri aur 3 sahi picks galat ho gayi. Isliye automatic side switch app mein apply nahi kiya. CSV mein `Rejected switch test` sirf experiment hai.

399 matches par har cutoff ki reading available thi. 60 aur 30 minute pehle 275 picks sahi thi. 15 aur 5 minute pehle 282 sahi thi. 25 favourite flips mein early side 9 aur late side 16 baar jeeti. Toss winner aur match winner 531 mein se 257 baar same the. Toss result, final scores, settlement aur post-cutoff volume prediction ke inputs nahi hain.

## Data coverage aur replay

Polymarket ke 827 completed cricket fixtures ke 975 match-winner contracts aur 1,050 [public trade pages](https://docs.polymarket.com/api-reference/feeds/list-trades) check kiye. 294,356 trades scan hui. Cutoff aur activity checks ke baad 39,198 trades analysis mein aayi. 797 fixtures settled the. 241 settled fixtures mein pick nahi bani. 122 mein cutoff se pehle required contract ki zero trades, 80 mein sirf 1–4 trades, 31 mein stale price aur 8 mein 2 points se kam gap tha. 30 unconfirmed settlements ko hit aur miss se alag rakha hai.

Settlement Polymarket ka hai. Independent scorecard aur actual first-ball time verify nahi hue. Feed mein start revise ho sakta hai. Sparse trade history, league mix aur same competition mein related outcomes ki wajah se future hit rate alag ho sakta hai.

Repo root se `node reports/match-predictions/polymarket/backtest.mjs --replay-cricket` chalane par [offline snapshot](cricket-inputs.json.gz) se chaar cricket CSV aur app ka cricket section rebuild hota hai. Snapshot mein trade timestamps, prices, sizes, side aur outcome index +30 minute tak hain. Har replay apna cutoff lagata hai. Official settlement labels evaluation ke liye alag hain. `--cricket` sirf current board se naya snapshot banata hai aur current cricket report overwrite karta hai. Tennis snapshot dono cricket commands mein preserve hota hai.
