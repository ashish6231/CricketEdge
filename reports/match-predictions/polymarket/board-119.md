# Polymarket pre-match backtest

26 December 2026 IST • [119 matches ki CSV](matches.csv)

**Cricket mein har favourite ko pick karna is sample mein weak raha.** 61 clear picks mein 30 sahi the. Jab favourite ka implied chance 60% ya usse zyada tha, tab 31 mein se 20 picks sahi the. Tennis mein total 32 mein se 24 sahi the. In results ko future accuracy ki guarantee mat samjho.

## Kya check hua

Polymarket board snapshot mein 69 cricket aur 50 tennis fixtures completed dikh rahe the. Inke 150 Match aur Toss contracts se [public trade history](https://docs.polymarket.com/api-reference/feeds/list-trades) ki 188 pages mili. 81,260 trades check kiye. Ek trade ko ek baar uske initiator ki side se count kiya. Match prediction ke liye 5-minute cutoff aur activity checks ke baad 6,500 cricket aur 1,227 tennis trades analysis mein aaye. Har fixture ka source link CSV mein hai.

| Sample | Cricket | Tennis |
|---|---:|---:|
| Completed fixtures | 69 | 50 |
| Confirmed Polymarket settlement | 68 | 45 |
| Sufficient pre-match trades, including close calls | 62 | 32 |
| Clear predictions | 61 | 32 |
| Correct | 30 | 24 |
| Incorrect | 31 | 8 |

Cricket sample May, November aur December ke selected fixtures ka hai. Ismein recent board ke saath purane Toss aur Session markets wale fixtures bhi hain. Tennis sample sirf 24–25 December UTC ka hai. Date se selection, league mix aur thin markets ki wajah se ye results saari leagues ko represent nahi karte. Actual winner ka source Polymarket settlement hai. Independent scorecard verification is analysis mein include nahi hai.

## Common factors

Har row usi factor ke clear observations ko count karti hai. Volume shares mein hai. Net BUY ka matlab buyer-initiated shares minus seller-initiated shares hai.

| Kis side ko check kiya | Cricket wins | Tennis wins |
|---|---:|---:|
| 5 min pehle ka price favourite | 30/61 | 24/32 |
| Favourite ka implied chance ≥60% | 20/31 | 22/28 |
| Favourite ka implied chance <60% | 10/30 | 2/4 |
| Sabse zyada implied price rise | 19/54 | 8/26 |
| Sabse zyada traded shares | 25/62 | 18/32 |
| Sabse zyada BUY shares | 24/58 | 18/32 |
| Sabse zyada net BUY | 25/58 | 18/32 |

**Same fixtures par comparison** — Net BUY aur favourite dono clear hone par cricket mein net BUY leader 24/57 aur favourite 29/57 baar jeeta. Tennis mein numbers 18/32 aur 24/32 the. Cricket mein 19 settled Toss–Match pairs mein 5 baar same team jeeti. Toss ka result match prediction mein use nahi hua.

**Ek interesting pattern** — Sirf 2-outcome markets mein jahan favourite ka cutoff par implied chance ≥60% tha, price girne ke baad bhi favourite cricket mein 9/11 aur tennis mein 12/12 baar jeeta. Price badhne par ye numbers 6/14 aur 8/12 the. Ye chhote groups results dekhne ke baad identify hue. Fresh sample par validation baaki hai, isliye isse prediction rule mein include nahi kiya.

**Har winner mein ek jaisa signal nahi tha.** Cricket ke 9 aur tennis ke 4 clear picks mein winner ne check kiye gaye available factors mein se kisi ko lead nahi kiya. Price aur order flow se performance ka cause establish nahi hota.

## Match se kitni der pehle

Sirf wahi fixtures include hue jahan chaaron cutoffs par ek clear pick thi.

| Start se pehle | Cricket | Tennis |
|---|---:|---:|
| 60 minutes | 25/40 | 19/24 |
| 30 minutes | 25/40 | 19/24 |
| 15 minutes | 23/40 | 19/24 |
| 5 minutes | 23/40 | 19/24 |

Cricket mein 60 aur 5 minute ke beech 6 favourites badle. Pehli side 4 baar jeeti aur late favourite 2 baar. Tennis mein dono points par favourite same tha. Chronological order mein pehli 42 cricket picks mein 16 aur aakhri 19 mein 14 sahi thi. Ye variation sampling risk dikhata hai.

## Ek miss ka breakdown

[Punjab Kings vs Mumbai Indians, 14 May 2026](https://polymarket.com/event/cricipl-pun-mum-2026-05-14) mein 707 trades cutoff se pehle the. Punjab 56% par favourite tha aur Mumbai 44% par thi. Mumbai ke 53,215.41 shares trade hue, Punjab ke 41,463.09. Punjab ka net BUY 39,410.85 tha aur Mumbai ka 25,077.95. Mumbai jeeti. Price aur net BUY dono signals ne yahan galat side dikhayi.

## Rules aur limitations

- Ye historical replay hai. Match se pehle publish ki hui prediction ka record nahi hai.
- Provider ke reported match start se 5 minute pehle tak ke trades liye. Cutoff ke exact time ka trade bhi exclude kiya. Start time revise hua ho to actual first ball ya serve ka time alag ho sakta hai.
- Har contract mein kam se kam 5 trades aur cutoff ke pichhle 60 minutes mein ek reading zaroori hai. Missing price, incomplete history aur 2 percentage points se kam gap par koi pick nahi.
- Do outcomes mein opposite side ka price 1 minus price se same side par convert hota hai. Last 5 ka median use hota hai. Three-way markets mein teen Yes/No contracts ke implied prices ko normalize karte hain. Draw eligible hai. Unke BUY/SELL ko teams ke beech compare nahi kiya.
- Price change pehli aur aakhri 5 alag trades ke median ka difference hai. Volume ya movement ka use prediction ko outcome dekhne ke baad change karne mein nahi hua.
- Toss time available nahi tha. Match se 60 minute pehle ka estimate sirf proxy hai. Do clear toss estimates ka sample prediction evaluate karne ke liye kaafi nahi hai.
- App mein backtest ek dated snapshot hai. Naya board evaluate karne ke liye repo root se `node reports/match-predictions/polymarket/backtest.mjs` chalane par CSV aur frontend study snapshot regenerate hote hain.
