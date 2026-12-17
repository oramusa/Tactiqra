import os
from contextlib import asynccontextmanager
import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .evidence_api import router as evidence_router
from .heatmap_api import router as heatmap_router
from match_trends import summarize
BASE = 'https://api.football-data.org/v4'

@asynccontextmanager
async def lifespan(app: FastAPI):
    async with httpx.AsyncClient(timeout=20) as client:
        app.state.client = client
        yield

app = FastAPI(title='FootballIQ API', lifespan=lifespan)
app.include_router(evidence_router)
app.include_router(heatmap_router)
app.add_middleware(CORSMiddleware, allow_origins=['http://localhost:5173'], allow_methods=['GET'], allow_headers=['*'])

@app.get('/api/health')
def health():
    return {'status': 'ok'}

@app.get('/api/laliga/teams')
async def teams():
    token = os.getenv('FOOTBALL_DATA_API_KEY')
    if not token:
        raise HTTPException(503, 'FOOTBALL_DATA_API_KEY is not configured')
    try:
        response = await app.state.client.get(f'{BASE}/competitions/PD/teams', headers={'X-Auth-Token': token})
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        raise HTTPException(429 if status == 429 else 502, 'Football data provider request failed') from exc
    except httpx.RequestError as exc:
        raise HTTPException(502, 'Football data provider unavailable') from exc
    try:
        payload = response.json()
    except ValueError as exc:
        raise HTTPException(502, 'Invalid football data provider response') from exc
    if not isinstance(payload, dict) or not isinstance(payload.get('teams'), list):
        raise HTTPException(502, 'Invalid football data provider team list')
    rows, seen = [], set()
    for t in payload['teams']:
        if not isinstance(t, dict):
            continue
        tid, name = t.get('id'), t.get('name')
        if type(tid) is not int or tid <= 0 or tid in seen or not isinstance(name, str) or not name.strip():
            continue
        seen.add(tid)
        rows.append({'id': tid, 'name': name, 'shortName': t.get('shortName') if isinstance(t.get('shortName'), str) else None, 'crest': t.get('crest') if isinstance(t.get('crest'), str) else None})
    if payload['teams'] and not rows:
        raise HTTPException(502, 'No valid teams in provider response')
    return {'competition': 'PD', 'teams': rows}

def normalize_matches(raw_matches, team_id: int, limit: int, venue: str):
    from datetime import datetime
    def positive_id(value):
        return type(value) is int and value > 0
    def goal(value):
        return value if type(value) is int and value >= 0 else None
    candidates = []
    for m in raw_matches if isinstance(raw_matches, list) else []:
        if not isinstance(m, dict):
            continue
        competition, home, away = (m.get(k) for k in ('competition', 'homeTeam', 'awayTeam'))
        if not all(isinstance(v, dict) for v in (competition, home, away)):
            continue
        if competition.get('code') != 'PD' or m.get('status') != 'FINISHED':
            continue
        if not all(positive_id(v) for v in (m.get('id'), home.get('id'), away.get('id'))) or home['id'] == away['id']:
            continue
        if team_id not in (home['id'], away['id']) or (venue == 'home' and home['id'] != team_id) or (venue == 'away' and away['id'] != team_id):
            continue
        if not all(isinstance(t.get('name'), str) and t['name'].strip() for t in (home, away)):
            continue
        date = m.get('utcDate')
        try:
            parsed = datetime.fromisoformat(date.replace('Z', '+00:00'))
            if parsed.tzinfo is None:
                continue
        except (AttributeError, ValueError, TypeError):
            continue
        score = m.get('score')
        full = score.get('fullTime') if isinstance(score, dict) else None
        full = full if isinstance(full, dict) else {}
        candidates.append((parsed, {'id': m['id'], 'utcDate': date,
            'homeTeam': {'id': home['id'], 'name': home['name']},
            'awayTeam': {'id': away['id'], 'name': away['name']},
            'homeGoals': goal(full.get('home')), 'awayGoals': goal(full.get('away'))}))
    seen, result = set(), []
    for _, m in sorted(candidates, key=lambda item: (item[0], item[1]['id']), reverse=True):
        if m['id'] in seen:
            continue
        seen.add(m['id'])
        result.append(m)
        if len(result) >= limit:
            break
    return result

@app.get('/api/laliga/teams/{team_id}/recent-matches')
async def recent_matches(team_id: int, limit: int = Query(20, ge=1, le=100), venue: str = 'all'):
    if venue not in ('all', 'home', 'away'):
        raise HTTPException(422, 'venue must be all, home or away')
    token = os.getenv('FOOTBALL_DATA_API_KEY')
    if not token:
        raise HTTPException(503, 'FOOTBALL_DATA_API_KEY is not configured')
    try:
        # Request a broader window for venue filtering. Provider may impose its own limits.
        response = await app.state.client.get(
            f'{BASE}/teams/{team_id}/matches',
            params={'competitions': 'PD', 'status': 'FINISHED', 'limit': min(100, limit * (3 if venue != 'all' else 1))},
            headers={'X-Auth-Token': token},
        )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(429 if exc.response.status_code == 429 else 502, 'Football data provider request failed') from exc
    except httpx.RequestError as exc:
        raise HTTPException(502, 'Football data provider unavailable') from exc
    try:
        payload = response.json()
    except ValueError as exc:
        raise HTTPException(502, 'Invalid football data provider response') from exc
    if not isinstance(payload, dict) or not isinstance(payload.get('matches'), list):
        raise HTTPException(502, 'Invalid football data provider match list')
    provider_matches = payload['matches']
    matches = normalize_matches(provider_matches, team_id, limit, venue)
    return {'teamId': team_id, 'competition': 'PD', 'requestedCount': limit,
            'selectedCount': len(matches), 'venue': venue, 'matches': matches,
            'coverageNote': 'Provider response does not contain enough eligible matches; this does not prove older matches do not exist.' if len(matches) < limit else None,
            'coverage': {'requested': limit, 'selected': len(matches),
                         'ratio': round(len(matches) / limit, 4),
                         'complete': len(matches) == limit,
                         'providerReturned': len(provider_matches),
                         'providerRequestLimit': min(100, limit * (3 if venue != 'all' else 1)),
                         'source': 'football-data.org', 'competition': 'PD',
                         'scoreOnly': True}}


@app.get('/api/v1/opponentiq/match-windows')
async def independent_match_windows(
    own_team_id: int = Query(..., gt=0), opponent_team_id: int = Query(..., gt=0),
    own_match_limit: int = Query(20, ge=1, le=100),
    opponent_match_limit: int = Query(10, ge=1, le=100),
    own_venue: str = 'all', opponent_venue: str = 'all',
):
    """Separate team-specific history windows; no invented event-based metrics."""
    if own_team_id == opponent_team_id:
        raise HTTPException(422, 'Select two distinct teams')
    if own_venue not in ('all', 'home', 'away') or opponent_venue not in ('all', 'home', 'away'):
        raise HTTPException(422, 'Invalid venue filter')
    own = await recent_matches(own_team_id, own_match_limit, own_venue)
    opponent = await recent_matches(opponent_team_id, opponent_match_limit, opponent_venue)
    return {
        'status': 'match_selection_only',
        'own': own, 'opponent': opponent,
        'trends': {'own': summarize(own), 'opponent': summarize(opponent)},
        'comparison_ready': bool(own['selectedCount'] and opponent['selectedCount']),
        'coverage': {'ownComplete': own['selectedCount'] == own['requestedCount'],
                     'opponentComplete': opponent['selectedCount'] == opponent['requestedCount'],
                     'bothComplete': own['selectedCount'] == own['requestedCount'] and opponent['selectedCount'] == opponent['requestedCount']},
        'warning': 'Scoreline trends only; event heatmaps and tactical metrics require separately licensed, matched event data. Current provider endpoint is LaLiga-only.',
    }

from app.event_coverage_api import router as event_coverage_router
app.include_router(event_coverage_router)

from .tactical_batch_api import router as tactical_batch_router
app.include_router(tactical_batch_router)

from app.event_explorer_api import router as event_explorer_router
app.include_router(event_explorer_router)

from app.evidence_chain_api import router as evidence_chain_router
app.include_router(evidence_chain_router)

from .data_quality_api import router as data_quality_router
app.include_router(data_quality_router)

from .match_event_report_api import router as match_event_report_router
app.include_router(match_event_report_router)

from .possession_sequence_api import router as possession_sequence_router
app.include_router(possession_sequence_router)

from .transition_candidate_api import router as transition_candidate_router
app.include_router(transition_candidate_router)

from .historical_multi_match_api import router as historical_multi_match_router
app.include_router(historical_multi_match_router)
