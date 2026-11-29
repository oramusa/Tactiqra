"""Field coverage for historical event data; not a confidence or prediction score."""
from math import isfinite


def valid_xy(value):
    return isinstance(value, list) and len(value) >= 2 and all(
        type(v) in (int, float) and isfinite(v) and 0 <= v <= bound
        for v, bound in zip(value[:2], (120, 80))
    )


def coverage(rows, predicate):
    known = sum(bool(predicate(e)) for e in rows)
    total = len(rows)
    return {"known": known, "total": total, "missing": total - known,
            "ratio": known / total if total else None}


def event_reliability(events, team_id, opponent_id):
    result = {}
    for side, tid in (("own", team_id), ("opponent", opponent_id)):
        rows = [e for e in events if (e.get("team") or {}).get("id") == tid]
        passes = [e for e in rows if e["type"]["name"] == "Pass"]
        shots = [e for e in rows if e["type"]["name"] == "Shot"]
        completed = [e for e in passes if isinstance(e.get("pass"), dict)
                     and e["pass"].get("outcome") is None]
        def xg_known(e):
            x = (e.get("shot") or {}).get("statsbomb_xg")
            return type(x) in (int, float) and isfinite(x) and 0 <= x <= 1
        result[side] = {
            "events": len(rows),
            "event_location": coverage(rows, lambda e: valid_xy(e.get("location"))),
            "pass_payload": coverage(passes, lambda e: isinstance(e.get("pass"), dict)),
            "pass_geometry": coverage(passes, lambda e: valid_xy(e.get("location")) and valid_xy((e.get("pass") or {}).get("end_location"))),
            "completed_pass_recipient": coverage(completed, lambda e: type(((e.get("pass") or {}).get("recipient") or {}).get("id")) is int),
            "shot_location": coverage(shots, lambda e: valid_xy(e.get("location"))),
            "shot_xg": coverage(shots, xg_known),
            "shot_possession": coverage(shots, lambda e: type(e.get("period")) is int and type(e.get("possession")) is int and (e.get("possession_team") or {}).get("id") == tid),
        }
    return {"version": 1, "basis": "observed_event_field_coverage", "sides": result,
            "limitations": ["Coverage is not source accuracy or match completeness.",
                            "Event data does not establish off-ball positions.",
                            "Missing fields are not zero-valued observations."]}


def window_reliability(matches, requested):
    """Aggregate observed field counts, never impute unavailable matches."""
    if type(requested) is not int or requested < 1:
        raise ValueError("Invalid requested match count")
    ids = [m["match_id"] for m in matches]
    if len(set(ids)) != len(ids) or len(ids) > requested:
        raise ValueError("Invalid match window")
    usable = [m for m in matches if m.get("status") == "provisional"
              and m.get("data_reliability", {}).get("version") == 1]
    sides = {}
    for side in ("own", "opponent"):
        rows = [m["data_reliability"]["sides"][side] for m in usable]
        metrics = {}
        for key in ("event_location", "pass_payload", "pass_geometry",
                    "completed_pass_recipient", "shot_location", "shot_xg",
                    "shot_possession"):
            known = sum(r[key]["known"] for r in rows)
            total = sum(r[key]["total"] for r in rows)
            metrics[key] = {"known": known, "total": total,
                            "missing": total - known,
                            "ratio": known / total if total else None}
        sides[side] = {"events": sum(r["events"] for r in rows), **metrics}
    return {"version": 1, "requested_matches": requested,
            "returned_matches": len(matches), "covered_matches": len(usable),
            "unavailable_matches": sum(m.get("status") != "provisional" for m in matches),
            "missing_reliability_matches": sum(m.get("status") == "provisional" and m not in usable for m in matches),
            "unreturned_matches": requested - len(matches),
            "match_coverage_ratio": len(usable) / requested,
            "covered_match_ids": [m["match_id"] for m in usable],
            "sides": sides}
