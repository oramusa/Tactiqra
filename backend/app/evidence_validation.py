"""Validate explicit event references against the same match source."""

SCALAR_KEYS = {"event_id", "shot_id", "goal_event_id", "loss_event_id",
               "shot_event_id", "recovery_event_id", "restart_id"}
LIST_KEYS = {"pass_ids", "goal_event_ids", "event_ids"}
MODULES = ("own", "opponent", "playing_style", "attacking_patterns",
           "goal_origins", "loss_to_shot", "recovery_to_shot", "set_pieces",
           "flank_entries", "fullback_loss_candidates", "transition_intelligence",
           "defensive_weakness", "set_piece_intelligence", "player_intelligence",
           "spatial_network")


def validate_evidence(events, analysis):
    source = {e["id"] for e in events}
    def references(value, module, path=()):
        if isinstance(value, dict):
            for key, item in value.items():
                current = path + (key,)
                if key in SCALAR_KEYS:
                    if item is not None or key != "restart_id":
                        yield item
                elif key in LIST_KEYS or (key == "ids" and module == "spatial_network" and "links" in path):
                    if not isinstance(item, list):
                        yield None
                    else:
                        yield from item
                elif key == "evidence" and module == "player_intelligence":
                    if isinstance(item, list):
                        yield from item
                    else:
                        yield None
                elif key == "evidence" and module == "playing_style":
                    for refs in item.values():
                        yield from refs
                elif key == "id" and ((module == "set_piece_intelligence" and ("restarts" in path or "shots" in path))
                                      or (module == "player_intelligence" and "locations" in path)
                                      or (module == "defensive_weakness" and "located_shots" in path)):
                    yield item
                else:
                    yield from references(item, module, current)
        elif isinstance(value, list):
            for item in value:
                yield from references(item, module, path)
    result = {}
    for module in MODULES:
        if module not in analysis:
            continue
        refs = list(references(analysis[module], module))
        invalid = sum(not isinstance(ref, str) or ref not in source for ref in refs)
        result[module] = {"references": len(refs), "resolved": len(refs) - invalid,
                          "invalid": invalid, "status": "invalid" if invalid else "resolved" if refs else "no_references"}
    return {"version": 1, "modules": result,
            "invalid_references": sum(v["invalid"] for v in result.values()),
            "limitations": ["Reference existence only; semantic correctness and causation are not established."]}
