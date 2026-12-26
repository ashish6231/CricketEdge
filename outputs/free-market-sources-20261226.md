# CricEdge ke liye free market data

26 December 2026 • Cricket aur tennis

**Abhi TennisLiveLoad ko replace karne layak free source verify nahi hua.** [Polymarket](https://polymarket.com/sports/cricket/games) se public trades bina login ya paid key ke mile. Iska data independent research ke kaam aa sakta hai. CricEdge ke existing Back/Lay, P&L aur winner signals ke liye seedha use karne par unka meaning badal jaayega.

## Actual trade check

[Punjab Kings vs Mumbai Indians, IPL, 14 May 2026](https://polymarket.com/event/cricipl-pun-mum-2026-05-14) mein Match Winner, Toss Winner aur pehli innings ke 6 overs ke alag markets the. Session ke liye 59.5 se 63.5 runs tak paanch lines dikhi.

| Public API sample | BUY trades | SELL trades | Total trades | Kitna data check hua |
|---|---:|---:|---:|---|
| [Match Winner](https://data-api.polymarket.com/v2/trades?condition=0x354b99e92dc7a50cfd304bebb3a18421ddc01f58c322985be044491714e45742&limit=1000&taker_only=true) | 478 | 522 | 1,000 | Pehla page, aur trades bhi the |
| [Toss Winner](https://data-api.polymarket.com/v2/trades?condition=0x957eae597241a15015eb4020c8c868725a20ee7a2cd412eb1670dab80312fa6e&limit=1000&taker_only=true) | 109 | 41 | 150 | Poora response |
| [6 overs, 59.5 runs](https://data-api.polymarket.com/v2/trades?condition=0xa64aaa928bd6d9b44bd3e008889acccba83629843477bcc6ecbd45a1090271a2&limit=1000&taker_only=true) | 30 | 5 | 35 | Is line ka poora response |

Table mein har trade ek baar count hua hai. [Trades API](https://docs.polymarket.com/api-reference/feeds/list-trades) mein `taker_only=true` se trade initiate karne wale ki side milti hai. Ek price par traded quantity nikaalne ke liye same market, outcome aur price ke records mein `size` ko side ke hisaab se joda.

**Ek price ka example** — Toss mein Mumbai Indians ke 99¢ par BUY 195.20 aur SELL 868.08 mila, yaani total 1,063.28 shares. Ye poori trade history ka figure hai. Prediction ke backtest mein sirf prediction se pehle ke trades lene honge.

## Coverage kahan kam padti hai

- [December ke 100 closed cricket events](https://gamma-api.polymarket.com/events?closed=true&end_date_min=2026-12-01T00:00:00Z&end_date_max=2026-12-31T23:59:59Z&tag_id=517&limit=100&order=volume&ascending=false) ko volume ke order mein check kiya. Sample ke saare 110 markets Match Winner ke the. Kisi mein Toss ya Session nahi mila. Ye sample check ki date tak ka hai.
- [BBL ke open fixtures](https://gamma-api.polymarket.com/events?limit=5&series_id=10449&closed=false&order=endDate&ascending=true) mein check ke waqt chaar matches mile, sab mein sirf Match Winner tha. Regular 10 aur 15 over markets verify nahi hue.
- [Tennis](https://polymarket.com/sports/tennis) ke ATP aur WTA samples mein 100–100 trade records mile. [Cobolli vs Zverev](https://polymarket.com/event/atp-cobolli-zverev-2026-06-07) ek example hai.
- [Public API access](https://docs.polymarket.com/getting-started/api) verify hua. [Provider ki terms](https://polymarket.com/tos) ke under CricEdge par data ko free mein republish karne ki permission confirm nahi hui.

## Baaki sources

| Source | Kya mila | Kya missing hai |
|---|---|---|
| [Betfair Exchange](https://support.developer.betfair.com/hc/en-us/articles/6540502258077-What-Betfair-Exchange-market-data-is-available-from-listMarketBook-or-Stream-API) | `EX_TRADED` mein har odd ka matched total. `EX_ALL_OFFERS` mein abhi available Back/Lay amounts. | Har odd ke executed trades ka separate Back/Lay split documented nahi mila. [Delayed key](https://betfair-developer-docs.atlassian.net/wiki/spaces/1smk3cen4v3lu3yomq5qye0ni/pages/2687105) ki bhi limits hain. |
| [OddsPapi](https://oddspapi.io/en/pricing) | 250 free requests/month. [Cricket markets](https://oddspapi.io/blog/cricket-odds-api-ipl-t20-test/) mein Toss aur overs listed hain. | [Betfair prices](https://oddspapi.io/blog/betfair-api-alternative-exchange-odds/) ke teen available levels aur [selection ka traded total](https://oddspapi.io/en/docs/get-odds) milte hain. Har odd ka executed Back/Lay split verify nahi hua. |
| [Betwatch](https://betwatch.fr/pricing) | Free access mein delayed football listed hai. | Cricket aur tennis ke liye permanent free API verify nahi hui. |
| [Arbworld](https://arbworld.net/info/methodology) | Market indicators aur aggregate analysis. | Har odd ke raw trades ka free feed verify nahi hua. |
| [Kalshi](https://docs.kalshi.com/api-reference/market/get-trades) | Public API se 50 trades ka sample mila. | [Developer agreement, section 3](https://assets.kalshi.com/Kalshi-Developer-Agreement.pdf) mein data sharing restricted hai. |

**Replacement ka test** — Ek hi source par cricket aur tennis, regular Toss aur 6/10/15-over markets, timestamp ke saath har odd ka traded Back, Lay aur total, aur CricEdge mein free use verify hona chahiye. Uske baad same matches par P&L, sentiment, bookmaker preference aur Predicted Winner compare karna hoga.
