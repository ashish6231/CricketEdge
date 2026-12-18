# Tennis winner backtest · December 2026

A fraction shows correct picks / picks made. A dash means no pick or no eligible sample. All dates are UTC. [Formula definitions and data sources](README.md)

## Pre-match comparison

1068 fixtures yielded 966 final scores. Of these, 169 had a complete capture before both start times, 300 were reconstructed later, 8 had a timing conflict and 489 lacked a complete ledger.

The 1–11 December selection was **low-layRate**. It scored **44/62 (71.0%)** on 12–18 December, with a 95% Wilson interval of 58.7% to 80.8%. The interval treats picks as independent. Repeat players and tournaments can make it too narrow.

Training used 103 early captures. The test had 66 early captures among 303 finished matches. A second source confirmed 66 of the test scores. Restricting the test to captures at least five minutes before both starts gives 43/61 (70.5%).

Higher Back + Lay scored **51/66 (77.3%)** on the test. On the same 62 matches where both formulas made a pick, it scored 47/62 versus 44/62. Selecting a new winner from this comparison would require a fresh test.

Results are sorted by the training Wilson lower bound. The later replay column is a separate retrospective check covering the whole period.

| Formula | Train | Test | Test accuracy | Late replay |
| --- | --- | --- | --- | --- |
| low-layRate | 81/102 | 44/62 | 71.0% | 204/299 |
| low-blendedRate | 79/103 | 48/66 | 72.7% | 202/300 |
| low-backRate | 77/103 | 46/65 | 70.8% | 198/300 |
| high-back | 69/103 | 47/66 | 71.2% | 190/300 |
| low-total | 69/103 | 39/66 | 59.1% | 185/300 |
| high-pnl | 69/103 | 39/66 | 59.1% | 185/300 |
| low-settlement | 67/103 | 36/66 | 54.5% | 155/300 |
| high-volume | 66/103 | 51/66 | 77.3% | 195/300 |
| high-net | 66/103 | 35/66 | 53.0% | 158/300 |
| high-support | 63/103 | 35/66 | 53.0% | 161/300 |
| high-lay | 57/103 | 39/66 | 59.1% | 184/300 |
| low-lay | 46/103 | 27/66 | 40.9% | 116/300 |
| low-support | 40/103 | 31/66 | 47.0% | 139/300 |
| low-volume | 37/103 | 15/66 | 22.7% | 105/300 |
| low-net | 37/103 | 31/66 | 47.0% | 142/300 |
| high-settlement | 36/103 | 30/66 | 45.5% | 145/300 |
| low-back | 34/103 | 19/66 | 28.8% | 110/300 |
| high-total | 34/103 | 27/66 | 40.9% | 115/300 |
| low-pnl | 34/103 | 27/66 | 40.9% | 115/300 |
| high-backRate | 26/103 | 19/65 | 29.2% | 102/300 |
| high-blendedRate | 24/103 | 18/66 | 27.3% | 98/300 |
| high-layRate | 21/102 | 18/62 | 29.0% | 95/299 |

## One formula per tournament

With five or more training picks and at least 50% coverage, use the tournament’s training leader. Otherwise use the pooled rule. This combination scored **46/62 (74.2%)**. Only 5 tournaments had a local choice and any subsequent test matches. 9 of the 10 local choices tied with other formulas. Ties follow the fixed formula order. A tie ×3 means three co-leaders.

| Tournament | Finished | Early train | Early test | Local candidate | Local train | Local test | Pooled test | Back + Lay test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ATP Challenger Blumenau | 37 | 0 | 14 | — | — | — | 11/14 | 13/14 |
| ATP Challenger Blumenau Doubles | 9 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Bogota | 26 | 6 | 0 | low-total (tie ×2) | 5/6 | — | — | — |
| ATP Challenger Bogota Doubles | 12 | 1 | 0 | — | — | — | — | — |
| ATP Challenger Chisinau | 19 | 6 | 0 | low-backRate (tie ×3) | 5/6 | — | — | — |
| ATP Challenger Chisinau Doubles | 5 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Copenhagen | 42 | 8 | 1 | high-back (tie ×4) | 7/8 | 0/1 | 0/1 | 0/1 |
| ATP Challenger Copenhagen Doubles | 8 | 1 | 0 | — | — | — | — | — |
| ATP Challenger Guanzate | 40 | 0 | 5 | — | — | — | 4/5 | 4/5 |
| ATP Challenger Guanzate Doubles | 9 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Hersonissos 5 | 21 | 3 | 0 | — | — | — | — | — |
| ATP Challenger Hersonissos 5 Doubles | 5 | 0 | 0 | — | — | — | — | — |
| ATP Challenger La Paz | 37 | 9 | 2 | high-back (tie ×5) | 8/9 | 2/2 | 1/2 | 1/2 |
| ATP Challenger La Paz 2 | 40 | 0 | 15 | — | — | — | 11/15 | 11/15 |
| ATP Challenger La Paz 2 Doubles | 7 | 0 | 1 | — | — | — | — | 1/1 |
| ATP Challenger La Paz Doubles | 5 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Monastir 3 | 46 | 8 | 1 | low-total (tie ×4) | 6/8 | 1/1 | 1/1 | 1/1 |
| ATP Challenger Monastir 3 Doubles | 8 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Nonthaburi 3 | 37 | 15 | 0 | high-net (tie ×3) | 11/15 | — | — | — |
| ATP Challenger Nonthaburi 3 Doubles | 14 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Nonthaburi 4 | 43 | 0 | 17 | — | — | — | 10/14 | 12/17 |
| ATP Challenger Nonthaburi 4 Doubles | 10 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Rio de Janeiro | 37 | 11 | 0 | high-lay (tie ×4) | 8/11 | — | — | — |
| ATP Challenger Rio de Janeiro Doubles | 8 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Soma Bay 2 | 16 | 3 | 0 | — | — | — | — | — |
| ATP Challenger Soma Bay 2 Doubles | 13 | 1 | 0 | — | — | — | — | — |
| ATP Challenger Temuco | 24 | 8 | 0 | low-backRate (tie ×3) | 8/8 | — | — | — |
| ATP Challenger Temuco Doubles | 4 | 0 | 0 | — | — | — | — | — |
| ATP Challenger Trnava | 63 | 10 | 1 | low-layRate | 7/9 | 1/1 | 1/1 | 1/1 |
| ATP Challenger Trnava Doubles | 9 | 0 | 0 | — | — | — | — | — |
| Next Gen ATP Finals | 15 | 5 | 2 | high-back (tie ×6) | 5/5 | 2/2 | 1/2 | 2/2 |
| W35 Boca Raton | 22 | 0 | 0 | — | — | — | — | — |
| W35 Lima | 14 | 0 | 1 | — | — | — | 0/1 | 0/1 |
| W35 Sharm ElSheikh | 11 | 0 | 0 | — | — | — | — | — |
| W35 Singapore | 5 | 0 | 0 | — | — | — | — | — |
| W35 Weston | 25 | 3 | 0 | — | — | — | — | — |
| W50 Heraklion | 25 | 0 | 0 | — | — | — | — | — |
| W50 Punta Cana | 71 | 1 | 1 | — | — | — | 0/1 | 0/1 |
| W50 Selva Gardena | 19 | 0 | 0 | — | — | — | — | — |
| W50 Tauranga | 13 | 0 | 0 | — | — | — | — | — |
| WTA 125 Angers | 21 | 3 | 0 | — | — | — | — | — |
| WTA 125 Angers Doubles | 6 | 0 | 0 | — | — | — | — | — |
| WTA 125 Limoges | 28 | 0 | 5 | — | — | — | 4/5 | 5/5 |
| WTA 125 Limoges Doubles | 4 | 0 | 0 | — | — | — | — | — |
| WTA 125 Quito | 26 | 1 | 0 | — | — | — | — | — |
| WTA 125 Quito Doubles | 7 | 0 | 0 | — | — | — | — | — |

## Exploratory tournament splits

This separate experiment uses the pre-match fields from both early and replay rows. It reserves the last quarter of each tournament, with at least three test fixtures. It does not establish that late data was available in time to predict a winner. Small samples and ties between formulas are common.

| Tournament | Candidate | Earlier | Later |
| --- | --- | --- | --- |
| ATP Challenger Blumenau | high-volume | 18/23 | 6/8 |
| ATP Challenger Bogota | low-total (tie ×2) | 15/17 | 3/5 |
| ATP Challenger Chisinau | low-backRate (tie ×3) | 9/9 | 1/3 |
| ATP Challenger Copenhagen | high-back (tie ×4) | 14/17 | 4/5 |
| ATP Challenger Guanzate | high-back | 16/22 | 5/7 |
| ATP Challenger Hersonissos 5 | high-lay (tie ×2) | 6/7 | 3/3 |
| ATP Challenger La Paz | high-back (tie ×5) | 13/17 | 4/5 |
| ATP Challenger La Paz 2 | high-back (tie ×4) | 15/21 | 4/8 |
| ATP Challenger Monastir 3 | low-back (tie ×4) | 11/17 | 1/5 |
| ATP Challenger Nonthaburi 3 | low-blendedRate | 15/18 | 2/5 |
| ATP Challenger Nonthaburi 4 | low-backRate (tie ×2) | 12/15 | 3/5 |
| ATP Challenger Rio de Janeiro | high-volume | 12/16 | 3/5 |
| ATP Challenger Soma Bay 2 | high-back (tie ×9) | 4/6 | 1/4 |
| ATP Challenger Temuco | low-layRate | 14/15 | 4/4 |
| ATP Challenger Trnava | high-total (tie ×8) | 16/26 | 5/10 |
| Next Gen ATP Finals | high-back (tie ×6) | 6/7 | 3/3 |
| W35 Weston | high-net | 6/8 | 2/3 |
| W50 Punta Cana | low-backRate (tie ×3) | 10/14 | 2/4 |
| WTA 125 Angers | low-layRate | 13/15 | 3/4 |
| WTA 125 Limoges | high-lay | 13/16 | 4/5 |
| WTA 125 Quito | high-lay (tie ×6) | 13/18 | 3/5 |

## When the full ledger is missing

For a separate coverage check, compare only strictly positive, unequal archived totals. Their timestamps can survive an overwrite, so this is descriptive and excluded from the pre-match test.

| Subset | Finals | Lower total | Higher total |
| --- | --- | --- | --- |
| All | 966 | 435/677 (64.3%) | 242/677 (35.7%) |
| Totals only | 489 | 133/200 (66.5%) | 67/200 (33.5%) |
| Totals only · 1–11 Dec | 355 | 94/138 (68.1%) | 44/138 (31.9%) |
| Totals only · 12–18 Dec | 134 | 39/62 (62.9%) | 23/62 (37.1%) |

## Test matches

The result link shows the sets in player order. Picks are reconstructed from the historical captures. They were not issued live.

| Dec | Tournament | Players | Pooled pick | Local or pooled pick | Back + Lay pick | Winner | Sets |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 12 | ATP Challenger Trnava | Ivan Ivanov v Milos Karol | Milos Karol | Milos Karol | Milos Karol | Milos Karol | [1-2](https://scorepluslive.com/tenis/mac/ivan-ivanov-milos-karol-n54ql4fw6980rvy) |
| 12 | ATP Challenger Monastir 3 | Karim Bennani v Roberto Carballes Baena | Roberto Carballes Baena | Roberto Carballes Baena | Roberto Carballes Baena | Roberto Carballes Baena | [0-2](https://scorepluslive.com/tenis/mac/karim-bennani-roberto-carballes-baena-2y8m4vfe9n0jml0) |
| 12 | ATP Challenger Copenhagen | Daniel Rincon v Johannus Monday | Daniel Rincon | Daniel Rincon | Daniel Rincon | Johannus Monday | [1-2](https://scorepluslive.com/tenis/mac/daniel-rincon-johannus-monday-1l4rjwfd0389m7v) |
| 12 | ATP Challenger La Paz | Mateus Alves v Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | [1-2](https://scorepluslive.com/tenis/mac/mateus-alves-luis-carlos-alvarez-valdes-vjxm85f762y2m6o) |
| 12 | ATP Challenger La Paz | Lucas Andrade Da Silva v Luciano Emanuel Ambrogi | Luciano Emanuel Ambrogi | Lucas Andrade Da Silva | Luciano Emanuel Ambrogi | Lucas Andrade Da Silva | [2-0](https://scorepluslive.com/tenis/mac/lucas-andrade-da-silva-luciano-emanuel-ambrogi-3glrw2fg5ldordy) |
| 12 | Next Gen ATP Finals | Martin Landaluce v Rei Sakamoto | Martin Landaluce | Martin Landaluce | Martin Landaluce | Martin Landaluce | [3-1](https://scorepluslive.com/tenis/mac/martin-landaluce-rei-sakamoto-zp5rz3fdv4v0m82) |
| 12 | Next Gen ATP Finals | Jan Kumstat v Darwin Blanch | Jan Kumstat | Darwin Blanch | Darwin Blanch | Darwin Blanch | [1-3](https://scorepluslive.com/tenis/mac/jan-kumstat-darwin-blanch-23xmvvfl191gmg8) |
| 13 | ATP Challenger Nonthaburi 4 | Pierre Delage v Penn Charusorn | — | — | Pierre Delage | Pierre Delage | [2-0](https://scorepluslive.com/tenis/mac/pierre-delage-penn-charusorn-3glrw2fg2p3erdy) |
| 13 | ATP Challenger Nonthaburi 4 | Tai Leonard Sach v Aryan Lakshmanan | Tai Leonard Sach | Tai Leonard Sach | Tai Leonard Sach | Tai Leonard Sach | [2-1](https://scorepluslive.com/tenis/mac/tai-sach-aryan-lakshmanan-y0or5ofwyozpmwz) |
| 13 | ATP Challenger Nonthaburi 4 | Naoya Honda v Ali Habib | — | — | Naoya Honda | Naoya Honda | [2-1](https://scorepluslive.com/tenis/mac/naoya-honda-ali-habib-23xmvvfl10pemg8) |
| 13 | ATP Challenger Nonthaburi 4 | Christopher Papa v Josip Simundza | — | — | Josip Simundza | Josip Simundza | [0-2](https://scorepluslive.com/tenis/mac/christopher-papa-josip-simundza-n54ql4fwgzporvy) |
| 13 | ATP Challenger Nonthaburi 4 | Volodymyr Iakubenko v Daniil Sarksian | Daniil Sarksian | Daniil Sarksian | Volodymyr Iakubenko | Daniil Sarksian | [1-2](https://scorepluslive.com/tenis/mac/volodymyr-iakubenko-daniil-sarksian-n54ql4fwgz7ervy) |
| 14 | ATP Challenger Nonthaburi 4 | Naoya Honda v Josip Simundza | Josip Simundza | Josip Simundza | Josip Simundza | Josip Simundza | [0-2](https://scorepluslive.com/tenis/mac/naoya-honda-josip-simundza-318q6jf3yw8lro9) |
| 14 | ATP Challenger Nonthaburi 4 | Parth Aggarwal v S D Prajwal Dev | S D Prajwal Dev | S D Prajwal Dev | S D Prajwal Dev | S D Prajwal Dev | [0-2](https://scorepluslive.com/tenis/mac/parth-aggarwal-s-d-prajwal-dev-965mk4f0dy0vr1g) |
| 14 | ATP Challenger La Paz 2 | Sergio Luis Hernandez R v Lorenzo Sverzut Corsini | Sergio Luis Hernandez R | Sergio Luis Hernandez R | Sergio Luis Hernandez R | Sergio Luis Hernandez R | [2-0](https://scorepluslive.com/tenis/mac/sergio-luis-hernandez-ramirez-lorenzo-sverzut-corsini-k82re9fjpg64mep) |
| 14 | ATP Challenger La Paz 2 | Felipe De Dios v Brandon Perez | Felipe De Dios | Felipe De Dios | Brandon Perez | Brandon Perez | [0-2](https://scorepluslive.com/tenis/mac/felipe-de-dios-brandon-perez-6ypq3pfpyv3erd7) |
| 14 | ATP Challenger La Paz 2 | Valentin Basel v Nicolas Hollender | Valentin Basel | Valentin Basel | Valentin Basel | Nicolas Hollender | [1-2](https://scorepluslive.com/tenis/mac/valentin-basel-nicolas-hollender-318q6jf3yxxzro9) |
| 14 | WTA 125 Limoges | Lisa Pigato v Aneta Laboutkova | Lisa Pigato | Lisa Pigato | Lisa Pigato | Lisa Pigato | [2-1](https://scorepluslive.com/tenis/mac/lisa-pigato-aneta-laboutkova-l7oqdwf9wg3yr51) |
| 14 | ATP Challenger Guanzate | Leonid Sheyngezikht v Giorgio Tabacco | Giorgio Tabacco | Giorgio Tabacco | Giorgio Tabacco | Giorgio Tabacco | [0-2](https://scorepluslive.com/tenis/mac/leonid-sheyngezikht-giorgio-tabacco-23xmvvfl1p8kmg8) |
| 14 | ATP Challenger La Paz 2 | Bruno Fernandez v Tomas Farjat | Bruno Fernandez | Bruno Fernandez | Bruno Fernandez | Bruno Fernandez | [2-1](https://scorepluslive.com/tenis/mac/bruno-fernandez-tomas-farjat-x7lm7nf2y312q2w) |
| 14 | ATP Challenger Blumenau | Tomas Martinez v Enrique Bogo | Tomas Martinez | Tomas Martinez | Tomas Martinez | Tomas Martinez | [2-0](https://scorepluslive.com/tenis/mac/tomas-martinez-enrique-bogo-n54ql4fwgn1zrvy) |
| 14 | ATP Challenger Blumenau | Joao Goncalves v Tsz Fu Wong | Joao Goncalves | Joao Goncalves | Joao Goncalves | Joao Goncalves | [2-0](https://scorepluslive.com/tenis/mac/joao-goncalves-wong-tsz-fu-23xmvvfl169pmg8) |
| 14 | ATP Challenger Blumenau | Enzo Camargo Lima v Bruno Malacarne | Enzo Camargo Lima | Enzo Camargo Lima | Bruno Malacarne | Bruno Malacarne | [1-2](https://scorepluslive.com/tenis/mac/enzo-camargo-lima-bruno-malacarne-y39mpyfeg6w8moj) |
| 14 | ATP Challenger La Paz 2 | Andrey Chepelev v Agustin Eduardo Cuellar | Andrey Chepelev | Andrey Chepelev | Andrey Chepelev | Andrey Chepelev | [2-0](https://scorepluslive.com/tenis/mac/andrey-chepelev-agustin-eduardo-cuellar-lorberg-y0or5ofwyz2dmwz) |
| 14 | ATP Challenger Blumenau | Gabriel Schenekenberg v Ignacio Carou | Gabriel Schenekenberg | Gabriel Schenekenberg | Gabriel Schenekenberg | Gabriel Schenekenberg | [2-0](https://scorepluslive.com/tenis/mac/gabriel-schenekenberg-ignacio-carou-318q6jf3yx2yro9) |
| 14 | ATP Challenger Blumenau | Francisco Fontes D Amor v Vitor Costa Goncalves | Francisco Fontes D Amor | Francisco Fontes D Amor | Francisco Fontes D Amor | Francisco Fontes D Amor | [2-0](https://scorepluslive.com/tenis/mac/francisco-fontes-d-amorim-vitor-costa-goncalves-8yomojf6l1g2q0j) |
| 14 | ATP Challenger Blumenau | Lawrence Bataljin v Mateus Goncalves Dos Sa | Lawrence Bataljin | Lawrence Bataljin | Mateus Goncalves Dos Sa | Mateus Goncalves Dos Sa | [0-2](https://scorepluslive.com/tenis/mac/lawrence-bataljin-mateus-goncalves-dos-santos-y39mpyfeg6zxmoj) |
| 15 | ATP Challenger Nonthaburi 4 | M Rifqi Fitriadi v James Van Herzeele | M Rifqi Fitriadi | M Rifqi Fitriadi | M Rifqi Fitriadi | M Rifqi Fitriadi | [2-0](https://scorepluslive.com/tenis/mac/fitriadi-m-rifqi-james-van-herzeele-1l4rjwfdonokm7v) |
| 15 | ATP Challenger Nonthaburi 4 | Hiroki Moriya v Maximus Jones | Maximus Jones | Maximus Jones | Maximus Jones | Hiroki Moriya | [2-1](https://scorepluslive.com/tenis/mac/hiroki-moriya-maximus-jones-vjxm85f7d5jkm6o) |
| 15 | ATP Challenger Nonthaburi 4 | Max Purcell v Oleg Prihodko | Max Purcell | Max Purcell | Max Purcell | Max Purcell | [2-0](https://scorepluslive.com/tenis/mac/max-purcell-oleg-prihodko-6ypq3pfpy7z7rd7) |
| 15 | ATP Challenger Guanzate | Iván Marrero Curbelo v Buvaysar Gadamauri | Buvaysar Gadamauri | Buvaysar Gadamauri | Buvaysar Gadamauri | Buvaysar Gadamauri | [0-2](https://scorepluslive.com/tenis/mac/ivan-marrero-curbelo-buvaysar-gadamauri-ednm9efpy276ryo) |
| 15 | ATP Challenger La Paz 2 | Nicolas Hollender v Lorenzo Claverie | Lorenzo Claverie | Lorenzo Claverie | Lorenzo Claverie | Lorenzo Claverie | [0-2](https://scorepluslive.com/tenis/mac/nicolas-hollender-lorenzo-claverie-dj2ry1f96pxlr1z) |
| 15 | ATP Challenger Blumenau | Vladyslav Orlov v Fermin Tenti | Vladyslav Orlov | Vladyslav Orlov | Vladyslav Orlov | Vladyslav Orlov | [2-0](https://scorepluslive.com/tenis/mac/vladyslav-orlov-fermin-tenti-y39mpyfeg0nlmoj) |
| 15 | ATP Challenger La Paz 2 | Keshav Chopra v Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | Luis Carlos Alvarez Val | [0-2](https://scorepluslive.com/tenis/mac/keshav-chopra-luis-carlos-alvarez-valdes-n54ql4fwgpo6rvy) |
| 15 | ATP Challenger La Paz 2 | Federico Zeballos v Lucas Andrade Da Silva | Lucas Andrade Da Silva | Lucas Andrade Da Silva | Lucas Andrade Da Silva | Lucas Andrade Da Silva | [0-2](https://scorepluslive.com/tenis/mac/federico-zeballos-lucas-andrade-da-silva-2y8m4vfey7pvml0) |
| 15 | ATP Challenger La Paz 2 | Juan Sebastian Osorio v Boris Arias | Juan Sebastian Osorio | Juan Sebastian Osorio | Juan Sebastian Osorio | Juan Sebastian Osorio | [2-1](https://scorepluslive.com/tenis/mac/juan-sebastian-osorio-boris-arias-4jwq2pf5yz38m0v) |
| 15 | ATP Challenger La Paz 2 | Matteo Covato v Sergio Luis Hernandez R | Sergio Luis Hernandez R | Sergio Luis Hernandez R | Matteo Covato | Sergio Luis Hernandez R | [0-2](https://scorepluslive.com/tenis/mac/matteo-covato-sergio-luis-hernandez-ramirez-l5erg1f7xd88r8k) |
| 15 | ATP Challenger La Paz 2 | Brandon Perez v Manuel Mouilleron Salvo | Brandon Perez | Brandon Perez | Brandon Perez | Brandon Perez | [2-0](https://scorepluslive.com/tenis/mac/brandon-perez-manuel-mouilleron-salvo-jw2r0jfgy306mz8) |
| 15 | ATP Challenger La Paz 2 | Santiago Lora v Adhithya Ganesan | Adhithya Ganesan | Adhithya Ganesan | Adhithya Ganesan | Adhithya Ganesan | [0-2](https://scorepluslive.com/tenis/mac/santiago-lora-adhithya-ganesan-l7oqdwf9wx3or51) |
| 15 | WTA 125 Limoges | Greet Minnen v Gina Feistel | Greet Minnen | Greet Minnen | Greet Minnen | Greet Minnen | [2-0](https://scorepluslive.com/tenis/mac/greet-minnen-gina-feistel-23xmvvfl1p6kmg8) |
| 16 | ATP Challenger Nonthaburi 4 | Seongchan Hong v Marat Sharipov | Marat Sharipov | Marat Sharipov | Seongchan Hong | Marat Sharipov | [0-2](https://scorepluslive.com/tenis/mac/hong-seong-chan-marat-sharipov-l5erg1f7xe09r8k) |
| 16 | ATP Challenger Nonthaburi 4 | James Kent Trotter v Yaroslav Demin | Yaroslav Demin | Yaroslav Demin | James Kent Trotter | James Kent Trotter | [2-0](https://scorepluslive.com/tenis/mac/james-kent-trotter-yaroslav-demin-8yomojf6lv7kq0j) |
| 16 | ATP Challenger Nonthaburi 4 | Robert Strombachs v M Rifqi Fitriadi | Robert Strombachs | Robert Strombachs | Robert Strombachs | Robert Strombachs | [2-0](https://scorepluslive.com/tenis/mac/robert-strombachs-fitriadi-m-rifqi-2y8m4vfey833ml0) |
| 16 | ATP Challenger Guanzate | Juan Cruz Martin Manzan v Andrea Colombo | Juan Cruz Martin Manzan | Juan Cruz Martin Manzan | Juan Cruz Martin Manzan | Juan Cruz Martin Manzan | [2-0](https://scorepluslive.com/tenis/mac/juan-cruz-martin-manzano-andrea-colombo-2y8m4vfey7nxml0) |
| 16 | ATP Challenger Guanzate | Stefano Travaglia v Kenta   Miyoshi | Stefano Travaglia | Stefano Travaglia | Stefano Travaglia | Stefano Travaglia | [2-0](https://scorepluslive.com/tenis/mac/stefano-travaglia-kenta-miyoshi-y39mpyfeg0z4moj) |
| 16 | WTA 125 Limoges | Sara Sorribes Tormo v Elsa Jacquemot | Elsa Jacquemot | Elsa Jacquemot | Sara Sorribes Tormo | Sara Sorribes Tormo | [2-1](https://scorepluslive.com/tenis/mac/sara-sorribes-tormo-elsa-jacquemot-2y8m4vfeywv0ml0) |
| 16 | ATP Challenger Blumenau | Gonzalo Villanueva v Nicolas Zanellato | Gonzalo Villanueva | Gonzalo Villanueva | Gonzalo Villanueva | Gonzalo Villanueva | [2-0](https://scorepluslive.com/tenis/mac/gonzalo-villanueva-nicolas-zanellato-ednm9efpy244ryo) |
| 16 | ATP Challenger Blumenau | Bruno Malacarne v Eduardo Ribeiro | Eduardo Ribeiro | Eduardo Ribeiro | Eduardo Ribeiro | Eduardo Ribeiro | [0-2](https://scorepluslive.com/tenis/mac/bruno-malacarne-eduardo-ribeiro-jw2r0jfgy3dgmz8) |
| 16 | ATP Challenger Blumenau | Mateus Goncalves Dos Sa v Pedro Henrique Chabalgo | Pedro Henrique Chabalgo | Pedro Henrique Chabalgo | Pedro Henrique Chabalgo | Pedro Henrique Chabalgo | [0-2](https://scorepluslive.com/tenis/mac/mateus-goncalves-dos-santos-pedro-henrique-chabalgoity-dj2ry1f96p30r1z) |
| 16 | ATP Challenger La Paz 2 | Andrey Chepelev v Bruno Fernandez | Andrey Chepelev | Andrey Chepelev | Andrey Chepelev | Bruno Fernandez | [0-2](https://scorepluslive.com/tenis/mac/andrey-chepelev-bruno-fernandez-pxwrxjf089womyk) |
| 16 | ATP Challenger Blumenau | Tomas Martinez v Franco Ribero | Tomas Martinez | Tomas Martinez | Tomas Martinez | Franco Ribero | [0-2](https://scorepluslive.com/tenis/mac/tomas-martinez-franco-ribero-l7oqdwf9wxzzr51) |
| 16 | ATP Challenger Blumenau | Joao Vitor Goncalves Ce v Santiago De La Fuente | Santiago De La Fuente | Santiago De La Fuente | Santiago De La Fuente | Santiago De La Fuente | [0-2](https://scorepluslive.com/tenis/mac/joao-goncalves-santiago-de-la-fuente-2y8m4vfey7dyml0) |
| 16 | ATP Challenger Blumenau | Oriol Roca Batalla v Nicolas Oliveira | Oriol Roca Batalla | Oriol Roca Batalla | Oriol Roca Batalla | Oriol Roca Batalla | [2-0](https://scorepluslive.com/tenis/mac/oriol-roca-batalla-nicolas-oliveira-jw2r0jfgy6ynmz8) |
| 17 | ATP Challenger Nonthaburi 4 | Hiroki Moriya v S D Prajwal Dev | Hiroki Moriya | Hiroki Moriya | Hiroki Moriya | Hiroki Moriya | [2-0](https://scorepluslive.com/tenis/mac/hiroki-moriya-s-d-prajwal-dev-vjxm85f7d84xm6o) |
| 17 | ATP Challenger Nonthaburi 4 | Hayato Matsuoka v Max Purcell | Max Purcell | Max Purcell | Hayato Matsuoka | Hayato Matsuoka | [2-1](https://scorepluslive.com/tenis/mac/hayato-matsuoka-max-purcell-3glrw2fg2ywzrdy) |
| 17 | ATP Challenger La Paz 2 | Valerio Aboian v Sergio Luis Hernandez R | Valerio Aboian | Valerio Aboian | Valerio Aboian | Sergio Luis Hernandez R | [1-2](https://scorepluslive.com/tenis/mac/valerio-aboian-sergio-luis-hernandez-ramirez-n54ql4fwgxyvrvy) |
| 17 | W50 Punta Cana | Dune Vaissaud v Aurora Zantedeschi | Aurora Zantedeschi | Aurora Zantedeschi | Aurora Zantedeschi | Dune Vaissaud | [2-0](https://scorepluslive.com/tenis/mac/dune-vaissaud-aurora-zantedeschi-l5erg1f7x1o1r8k) |
| 17 | WTA 125 Limoges | Alice Tubello v Sara Sorribes Tormo | Alice Tubello | Alice Tubello | Alice Tubello | Alice Tubello | [2-0](https://scorepluslive.com/tenis/mac/alice-tubello-sara-sorribes-tormo-zp5rz3fdvzl1m82) |
| 17 | ATP Challenger La Paz 2 | Alex Hernandez v Juan Sebastian Osorio | Alex Hernandez | Alex Hernandez | Alex Hernandez | Alex Hernandez | [2-0](https://scorepluslive.com/tenis/mac/alex-hernandez-juan-sebastian-osorio-vjxm85f7djo1m6o) |
| 17 | W35 Lima | Luna Cinalli v Annabelle Xu | Annabelle Xu | Annabelle Xu | Annabelle Xu | Luna Cinalli | [2-0](https://scorepluslive.com/tenis/mac/luna-maria-cinalli-annabelle-xu-3glrw2fg22xdrdy) |
| 17 | ATP Challenger La Paz 2 Doubles | Dickerson/Osorio v Matta/Urrea | — | — | Dickerson/Osorio | Dickerson/Osorio | [2-1](https://scorepluslive.com/tenis/mac/ryan-dickerson-juan-sebastian-osorio-anders-matta-andres-urrea-1l4rjwfdoz01m7v) |
| 17 | ATP Challenger Blumenau | Pedro Boscardin Dias v Gabriel Schenekenberg | Pedro Boscardin Dias | Pedro Boscardin Dias | Pedro Boscardin Dias | Pedro Boscardin Dias | [2-0](https://scorepluslive.com/tenis/mac/pedro-boscardin-dias-gabriel-schenekenberg-x7lm7nf2y0y1q2w) |
| 18 | ATP Challenger Nonthaburi 4 | Hayato Matsuoka v Hiroki Moriya | Hayato Matsuoka | Hayato Matsuoka | Hayato Matsuoka | Hiroki Moriya | [0-2](https://scorepluslive.com/tenis/mac/hayato-matsuoka-hiroki-moriya-dn1m12fgy3vyqoe) |
| 18 | ATP Challenger Nonthaburi 4 | Ognjen Milic v Jie Cui | Ognjen Milic | Ognjen Milic | Jie Cui | Ognjen Milic | [2-0](https://scorepluslive.com/tenis/mac/ognjen-milic-cui-jie-jw2r0jfgyj4emz8) |
| 18 | ATP Challenger Guanzate | Gabriel Debru v Alec Deckers | Alec Deckers | Alec Deckers | Alec Deckers | Gabriel Debru | [2-1](https://scorepluslive.com/tenis/mac/gabriel-debru-alec-deckers-vjxm85f7dj61m6o) |
| 18 | WTA 125 Limoges | Lisa Pigato v Greet Minnen | Greet Minnen | Greet Minnen | Greet Minnen | Greet Minnen | [0-2](https://scorepluslive.com/tenis/mac/lisa-pigato-greet-minnen-1l4rjwfdozw3m7v) |
