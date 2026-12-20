"""
Leakage-safe historical backtest comparing the explainable projection baseline
against a naive rolling-average baseline.

Usage:
    python scripts/backtest.py
"""

from dataclasses import dataclass
import math
from types import SimpleNamespace
from typing import Iterable

from app.db.models import Fixture, Player
from app.services.projection import project_player_gameweek


@dataclass(frozen=True)
class HistoricalRecord:
    player_id: int
    team_id: int
    position: str
    price: int
    gameweek: int
    minutes: int
    points: float
    opponent_team_id: int
    is_home: bool
    difficulty: int


@dataclass(frozen=True)
class BacktestMetrics:
    samples: int
    model_mae: float
    model_rmse: float
    naive_mae: float
    naive_rmse: float
    top_k_overlap: float


def run_leakage_safe_backtest(
    records: Iterable[HistoricalRecord],
    min_train_gws: int = 2,
    top_k: int = 5,
) -> BacktestMetrics:
    """
    Evaluate predictions for each GW using strictly pre-deadline records (gw' < gw).
    """
    by_player: dict[int, list[HistoricalRecord]] = {}
    gws: set[int] = set()
    for r in records:
        by_player.setdefault(r.player_id, []).append(r)
        gws.add(r.gameweek)

    for plist in by_player.values():
        plist.sort(key=lambda x: x.gameweek)

    sorted_gws = sorted(gws)
    model_errors: list[float] = []
    naive_errors: list[float] = []
    overlaps: list[float] = []

    for gw in sorted_gws:
        if gw <= min_train_gws:
            continue

        gw_preds: list[tuple[int, float, float]] = []  # (player_id, model_xp, actual_pts)

        for pid, plist in by_player.items():
            # STRICT LEAKAGE GUARD: only use records strictly before `gw`
            history = [r for r in plist if r.gameweek < gw]
            target = next((r for r in plist if r.gameweek == gw), None)
            if not history or target is None:
                continue

            total_mins = sum(r.minutes for r in history)
            recent = history[-5:]
            form = sum(r.points for r in recent) / len(recent)
            naive_pred = sum(r.points for r in history) / len(history)

            pre_deadline_player: Player = SimpleNamespace(  # type: ignore[assignment]
                id=pid,
                team_id=target.team_id,
                position=target.position,
                price=target.price,
                availability="a",
                chance_of_playing_next_round=100,
                form=form,
                minutes=total_mins,
            )
            pre_deadline_fixture: Fixture = SimpleNamespace(  # type: ignore[assignment]
                home_team_id=target.team_id if target.is_home else target.opponent_team_id,
                away_team_id=target.opponent_team_id if target.is_home else target.team_id,
                home_difficulty=target.difficulty if target.is_home else 3,
                away_difficulty=3 if target.is_home else target.difficulty,
            )

            proj = project_player_gameweek(
                player=pre_deadline_player,
                gameweek=gw,
                team_fixtures=[pre_deadline_fixture],
                gw_has_any_fixtures=True,
            )
            model_errors.append(proj.expected_points - target.points)
            naive_errors.append(naive_pred - target.points)
            gw_preds.append((pid, proj.expected_points, target.points))

        if len(gw_preds) >= top_k:
            pred_top = {pid for pid, _, _ in sorted(gw_preds, key=lambda x: x[1], reverse=True)[:top_k]}
            actual_top = {pid for pid, _, _ in sorted(gw_preds, key=lambda x: x[2], reverse=True)[:top_k]}
            overlaps.append(len(pred_top & actual_top) / top_k)

    n = len(model_errors)
    if n == 0:
        return BacktestMetrics(0, 0.0, 0.0, 0.0, 0.0, 0.0)

    return BacktestMetrics(
        samples=n,
        model_mae=round(sum(abs(e) for e in model_errors) / n, 4),
        model_rmse=round(math.sqrt(sum(e * e for e in model_errors) / n), 4),
        naive_mae=round(sum(abs(e) for e in naive_errors) / n, 4),
        naive_rmse=round(math.sqrt(sum(e * e for e in naive_errors) / n), 4),
        top_k_overlap=round(sum(overlaps) / len(overlaps), 4) if overlaps else 0.0,
    )


def _demo_records() -> list[HistoricalRecord]:
    recs: list[HistoricalRecord] = []
    for gw in range(1, 9):
        for pid, pos, base_pts, diff in [
            (1, "MID", 7.0, 2),
            (2, "FWD", 6.0, 3),
            (3, "DEF", 4.5, 2),
            (4, "MID", 3.5, 4),
            (5, "GKP", 3.8, 3),
            (6, "FWD", 2.5, 5),
        ]:
            recs.append(
                HistoricalRecord(
                    player_id=pid,
                    team_id=pid,
                    position=pos,
                    price=60 + pid * 5,
                    gameweek=gw,
                    minutes=90,
                    points=base_pts + (0.5 if gw % 2 == 0 else -0.5),
                    opponent_team_id=20,
                    is_home=(gw % 2 == 1),
                    difficulty=diff,
                )
            )
    return recs


if __name__ == "__main__":
    metrics = run_leakage_safe_backtest(_demo_records())
    print(f"Backtest samples={metrics.samples}")
    print(f"Model MAE={metrics.model_mae} RMSE={metrics.model_rmse}")
    print(f"Naive MAE={metrics.naive_mae} RMSE={metrics.naive_rmse}")
    print(f"Top-5 overlap={metrics.top_k_overlap}")
