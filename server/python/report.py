#!/usr/bin/env python3
"""Offline analytics and suspicious-activity report. Needs only Python 3 and psql.

Usage: DATABASE_URL=... python3 server/python/report.py [--record]
Flags are prompts for a human reviewer, never proof of cheating.
--record adds them to the audit log shown on the admin dashboard.
"""
import json
import os
import statistics
import subprocess
import sys


def uniform_timing(times_ms, min_moves=20):
    """Near-identical think times over many moves can indicate automation."""
    if len(times_ms) < min_moves:
        return False
    mean = statistics.mean(times_ms)
    return mean > 500 and statistics.pstdev(times_ms) / mean < 0.15


def analyse(games):
    flags = []
    pairs = {}
    for game in games:
        for colour, offset in (("white", 0), ("black", 1)):
            player = game[colour]
            if uniform_timing(game["times"][offset::2]):
                flags.append(f"user {player}: uniform move timing in game {game['id']}")
        if game["rated"] and game["result"] in ("1-0", "0-1"):
            winner = game["white"] if game["result"] == "1-0" else game["black"]
            loser = game["black"] if game["result"] == "1-0" else game["white"]
            key = (winner, loser)
            record = pairs.setdefault(key, {"wins": 0, "quick": 0})
            record["wins"] += 1
            record["quick"] += len(game["times"]) <= 6
    for (winner, loser), record in pairs.items():
        if record["wins"] >= 4 and record["quick"] >= 3:
            flags.append(f"users {winner}/{loser}: repeated very short rated wins ({record['wins']})")
    return flags


def psql(url, query, *variables):
    args = ["psql", url, "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1"]
    for item in variables:
        args += ["-v", item]
    return subprocess.run(args, input=query, capture_output=True, text=True, check=True).stdout.strip()


def main():
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is required")
    games = json.loads(psql(url, """
        select coalesce(json_agg(json_build_object('id', id, 'white', white_id, 'black', black_id,
               'rated', rated, 'result', result, 'times', move_times)), '[]')
        from games where status = 'finished' and kind <> 'ai' and finished_at > now() - interval '7 days';"""))
    flags = analyse(games)
    decided = sum(1 for g in games if g["result"] != "1/2-1/2")
    print(json.dumps({
        "gamesLast7Days": len(games),
        "decisive": decided,
        "averagePlies": round(statistics.mean(len(g["times"]) for g in games), 1) if games else 0,
        "flags": flags,
    }, indent=2))
    if "--record" in sys.argv:
        for flag in flags:
            psql(url, """insert into audit_log (action, detail)
                 select 'suspicious', :'detail' where not exists
                 (select 1 from audit_log where action = 'suspicious' and detail = :'detail');""", f"detail={flag[:300]}")


if __name__ == "__main__":
    main()
