"""Replay the retained price levels offline. Run with python3 backtest.py."""
import csv
import json
from collections import Counter
from datetime import datetime, timedelta, timezone
from math import fsum, isclose, log10, sqrt
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parents[2] / 'server/data/match_dataset.json'
IST = timezone(timedelta(hours=5, minutes=30))


def time_ist(ms):
    return datetime.fromtimestamp(ms / 1000, IST).isoformat(timespec='milliseconds') if ms else ''


def higher(values, names):
    a, b = values
    if isclose(a, b, rel_tol=1e-12, abs_tol=1e-12):
        return ''
    return names[0] if a > b else names[1]


def scores(first, last, volumes):
    # https://arbworld.net/info/methodology  •  share in percentage points
    total = fsum(volumes)
    weight = log10(max(total, 1) + 1)
    return [max(0, 1 / q - 1 / p) * (100 * v / total) * weight
            for p, q, v in zip(first, last, volumes)]


def endpoint(trades, index):
    if not trades:
        return None, None
    time = trades[index]['updatedAt']
    prices = {t['price'] for t in trades if t['updatedAt'] == time}
    return time, prices.pop() if len(prices) == 1 else None


def features(snapshot, names, cutoff):
    """Use only levels strictly before cutoff. No winner or model output here."""
    assert snapshot['teamNames'] == names and set(snapshot['teams']) == set(names)
    f = {}
    for i, name in enumerate(names, 1):
        ticks = sorted((t for t in snapshot['teams'][name]['trades']
                        if 0 < t['updatedAt'] < cutoff and t['price'] > 1 and t['size'] > 0
                        and t['type'] in ('back', 'lay') and t['team'] == name),
                       key=lambda t: t['updatedAt'])
        start, first = endpoint(ticks, 0)
        end, last = endpoint(ticks, -1)
        f[f'team{i}'] = name
        f[f'rows{i}'] = len(ticks)
        f[f'first_time{i}'] = time_ist(start)
        f[f'last_time{i}'] = time_ist(end)
        f[f'first{i}'] = first
        f[f'last{i}'] = last
        f[f'volume{i}'] = fsum(t['size'] for t in ticks)
        # Same-team back + lay, never the cross-team "total". Sensitivity only.
        pre = snapshot['preMatchVolume'][f'team{i}']
        f[f'provider_volume{i}'] = pre['back'] + pre['lay']

    def pair(key):
        return [f[key + str(i)] for i in (1, 2)]

    f.update(score1=None, score2=None, pick='', favourite='', volume_leader='',
             older_minutes=None, provider_pick='', top_score=None)
    if not all(pair('rows')):
        f['signal_status'] = 'No pre-start row for a team'
    elif any(a == b for a, b in zip(pair('first_time'), pair('last_time'))):
        f['signal_status'] = 'Only one timestamp for a team'
    elif None in pair('first') + pair('last'):
        f['signal_status'] = 'Multiple prices at an endpoint'
    else:
        v = scores(pair('first'), pair('last'), pair('volume'))
        f['score1'], f['score2'] = v
        f['top_score'] = max(v)
        f['pick'] = higher(v, names)
        f['signal_status'] = 'Pick' if f['pick'] else 'No unique positive score'
        f['favourite'] = higher([-p for p in pair('last')], names)
        f['volume_leader'] = higher(pair('volume'), names)
        f['older_minutes'] = (cutoff / 1000 - min(datetime.fromisoformat(t).timestamp()
                                                   for t in pair('last_time'))) / 60
        if min(pair('provider_volume')) > 0:
            f['provider_pick'] = higher(scores(pair('first'), pair('last'), pair('provider_volume')), names)
    return f


def replay(m, extra):
    mid = str(m['matchId'])
    names = [m['team1'], m['team2']]
    verification = m.get('resultVerification') or {}
    # For shifted fixtures and multi-day games, use the earlier scheduled start.
    cutoff = min(m['startTime'], verification.get('sourceStartTime') or m['startTime'])
    f = features(m['snapshot'], names, cutoff)
    winner, source, cohort = '', '', 'Unresolved'
    if m['status'] == 'verified':
        assert verification['verification'] == 'verified' and verification['outcome'] == 'winner'
        winner, source, cohort = m['actualWinner'], verification['sourceUrl'], 'Archive'
        assert winner in names
    elif m['status'] == 'abandoned':
        source, cohort = verification['sourceUrl'], 'No result'
    elif mid in extra:
        label = extra[mid]
        assert label['day_ist'] == time_ist(m['startTime'])[:10] and m['status'] == 'pending'
        winner, source = label['winner'], label['source']
        assert not winner or winner in names
        cohort = 'Scorecard' if winner else 'No result'
    outcome = ('Win' if f['pick'] == winner else 'Loss') if f['pick'] and winner else ''
    return dict(id=mid, league=m['competitionName'], scheduled_ist=time_ist(m['startTime']),
                cutoff_ist=time_ist(cutoff), **f, archive_status=m['status'],
                cohort=cohort, winner=winner, result=outcome, source=source)


def wilson(w, n):
    z = 1.96
    p = w / n
    center = p + z*z / (2*n)
    half = z * sqrt((p*(1-p) + z*z / (4*n)) / n)
    return [round(100 * (center + sign * half) / (1 + z*z/n), 1) for sign in (-1, 1)]


def summarize(rows):
    def tally(group, key='pick'):
        valid = [r for r in group if r[key]]
        return [sum(r[key] == r['winner'] for r in valid), len(valid)]

    tested = [r for r in rows if r['result']]
    paired = [r for r in tested if r['favourite']]
    split = [r for r in paired if r['pick'] != r['favourite']]
    assert all(r['winner'] or r['cohort'] == 'No result' for r in rows if r['pick'])
    assert len({r['id'] for r in rows}) == len(rows)
    assert len({(r['scheduled_ist'], frozenset((r['team1'], r['team2']))) for r in tested}) == len(tested)
    assert all(r['top_score'] > 0 and max(r['last_time1'], r['last_time2']) < r['cutoff_ist']
               for r in tested)
    groups = {
        'All scored': tested,
        'Original verified': [r for r in tested if r['cohort'] == 'Archive'],
        'Extra scorecards': [r for r in tested if r['cohort'] == 'Scorecard'],
        'Paired': paired,
        'Agree': [r for r in paired if r['pick'] == r['favourite']],
        'Disagree': split,
        'Score 15+': [r for r in paired if r['top_score'] >= 15],
        'Score 35+': [r for r in paired if r['top_score'] >= 35],
        'Both within 30 min': [r for r in paired if r['older_minutes'] <= 30],
        'Both within 5 min': [r for r in paired if r['older_minutes'] <= 5],
        'Volume 100+': [r for r in paired if r['volume1'] + r['volume2'] >= 100],
        'Volumes agree': [r for r in paired if all(abs(r[f'volume{i}'] - r[f'provider_volume{i}']) < .01
                                                  for i in (1, 2))],
        'Alternate volume available': [r for r in paired if r['provider_pick']],
    }
    return dict(records=len(rows), coverage=Counter(r['signal_status'] for r in rows),
                unscored=Counter(r['cohort'] for r in rows if r['pick'] and not r['result']),
                interval95=wilson(*tally(tested)),
                groups={k: {key: tally(group, key) for key in ('pick','favourite','volume_leader','provider_pick')}
                        for k, group in groups.items()})


if __name__ == '__main__':
    assert scores([2, 1.9], [1.65, 2.5], [75000, 25000])[1] == 0
    assert round(scores([2, 1.9], [1.65, 2.5], [75000, 25000])[0], 2) == 39.77
    with (HERE / 'extra-results.csv').open(encoding='utf-8') as file:
        labels = list(csv.DictReader(file))
    extra = {r['match_id']: r for r in labels}
    data = json.loads(DATA.read_text())['records']
    rows = sorted([replay(m, extra) for m in data], key=lambda r: (r['scheduled_ist'], r['id']))
    assert len(extra) == len(labels) and set(extra) == {
        r['id'] for r in rows if r['archive_status'] == 'pending' and r['pick']}
    stats = summarize(rows)
    print(json.dumps(stats, ensure_ascii=False))
    with (HERE / 'matches.csv').open('w', newline='', encoding='utf-8-sig') as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]), lineterminator='\n')
        writer.writeheader()
        for r in rows:
            writer.writerow({k: round(v, 9) if isinstance(v, float) else v for k, v in r.items()})
    template = HERE / 'template.html'
    if template.exists():
        payload = json.dumps([stats, rows], ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
        (HERE / 'report.html').write_text(template.read_text().replace('__PAYLOAD__', payload))

