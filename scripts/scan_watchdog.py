"""A separate, UTC-scheduled workflow recovers missed primary scan triggers."""
import json
import os
from datetime import datetime, time, timezone
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

SITE = 'https://vol-edge-dashboard-yuehan.netlify.app'
REPO = 'Yan396/vol-edge'
WORKFLOW = 'vol-edge-pages.yml'


def read_json(url: str, token: str = ''):
    headers = {'User-Agent': 'vol-edge-watchdog', 'Accept': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    with urlopen(Request(url, headers=headers), timeout=20) as response:
        return json.load(response)


def parse_time(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def recovery_due(manifest: dict, now: datetime) -> bool:
    local = now.astimezone(ZoneInfo('America/New_York'))
    if local.weekday() >= 5 or not time(9, 30) <= local.time() < time(16, 10):
        return False
    try:
        scanned = parse_time(manifest.get('scanned_at', ''))
        session = scanned.astimezone(ZoneInfo('America/New_York'))
        age = (now - scanned).total_seconds()
        return not (session.date() == local.date() and session.time() >= time(9, 30) and 0 <= age < 17 * 60)
    except (AttributeError, TypeError, ValueError):
        return True


def run(now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    local = now.astimezone(ZoneInfo('America/New_York'))
    if local.weekday() >= 5 or not time(9, 30) <= local.time() < time(16, 10):
        return 'outside_regular_session'
    try:
        manifest = read_json(SITE + '/data/manifest.json')
    except Exception:
        manifest = {}
    if not recovery_due(manifest, now):
        return 'snapshot_recent'
    token = os.environ['GITHUB_TOKEN']
    base = f'https://api.github.com/repos/{REPO}/actions'
    runs = read_json(f'{base}/workflows/{WORKFLOW}/runs?branch=main&per_page=20', token)['workflow_runs']
    for current in runs:
        if current.get('status') == 'completed' or current.get('head_branch') != 'main':
            continue
        age = (now - parse_time(current['created_at'])).total_seconds()
        if not 0 <= age < 15 * 60:
            continue
        jobs = read_json(f"{base}/runs/{current['id']}/jobs", token)['jobs']
        if not jobs or any(job['name'] == 'build' and job['status'] != 'completed' for job in jobs):
            return 'scan_already_running'
    request = Request(
        f'{base}/workflows/{WORKFLOW}/dispatches',
        data=json.dumps({'ref': 'main'}).encode(),
        headers={
            'Authorization': f'Bearer {token}',
            'Accept': 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'vol-edge-watchdog',
        },
        method='POST',
    )
    with urlopen(request, timeout=20) as response:
        if response.status not in (200, 204):
            raise RuntimeError(f'Scan dispatch rejected: HTTP {response.status}')
    return 'recovery_dispatched'


if __name__ == '__main__':
    print(json.dumps({'checked_at': datetime.now(timezone.utc).isoformat(), 'decision': run()}))
