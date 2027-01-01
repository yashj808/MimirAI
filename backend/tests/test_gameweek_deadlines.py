from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Season, Team


def test_fixtures_returns_all_gameweeks_1_to_38_ordered_regardless_of_filters(
    client: TestClient,
    db_session: Session,
) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()

    ars = Team(season_id=season.id, fpl_id=1, name="Arsenal", short_name="ARS")
    avl = Team(season_id=season.id, fpl_id=2, name="Aston Villa", short_name="AVL")
    db_session.add_all([ars, avl])
    db_session.flush()

    base_dt = datetime(2026, 8, 15, 11, 0, tzinfo=timezone.utc)
    # Insert gameweeks in reverse order so DB insertion order differs from number ASC
    gws_by_num: dict[int, Gameweek] = {}
    for num in range(38, 0, -1):
        gw = Gameweek(
            season_id=season.id,
            number=num,
            name=f"Gameweek {num}",
            deadline_at=None if num == 38 else base_dt + timedelta(days=7 * (num - 1)),
            status="finished" if num < 10 else "upcoming",
            is_current=num == 9,
            is_next=num == 10,
            finished=num < 10,
        )
        db_session.add(gw)
        gws_by_num[num] = gw
    db_session.flush()

    db_session.add_all(
        [
            Fixture(
                season_id=season.id,
                fpl_id=1001,
                gameweek_id=gws_by_num[10].id,
                home_team_id=ars.id,
                away_team_id=avl.id,
                home_difficulty=3,
                away_difficulty=4,
                finished=False,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=1002,
                gameweek_id=gws_by_num[20].id,
                home_team_id=avl.id,
                away_team_id=ars.id,
                home_difficulty=4,
                away_difficulty=2,
                finished=False,
            ),
        ]
    )
    db_session.add(
        DataSnapshot(
            source="bootstrap-static",
            fetched_at=base_dt,
            season_id=season.id,
            gameweek_id=gws_by_num[9].id,
            payload_hash="gw-1-38",
            parser_version=settings.parser_version,
            status="ok",
        )
    )
    db_session.commit()

    resp = client.get("/api/v1/fixtures?start_gw=10&end_gw=12")
    assert resp.status_code == 200
    body = resp.json()

    # Fixtures respect start_gw/end_gw filter, while gameweeks returns the full 1..38 horizon
    assert body["start_gameweek"] == 10
    assert body["end_gameweek"] == 12
    assert [f["gameweek"] for f in body["fixtures"]] == [10]

    gameweeks = body["gameweeks"]
    assert len(gameweeks) == 38
    assert [g["number"] for g in gameweeks] == list(range(1, 39))
    assert gameweeks[8]["is_current"] is True
    assert gameweeks[8]["finished"] is True
    assert gameweeks[8]["status"] == "finished"
    assert gameweeks[9]["is_next"] is True
    assert gameweeks[9]["name"] == "Gameweek 10"
    assert gameweeks[37]["number"] == 38
    assert gameweeks[37]["deadline_at"] is None


def test_fixtures_serializes_naive_and_aware_deadlines_as_utc_and_preserves_none(
    client: TestClient,
    db_session: Session,
) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()

    naive_dl = datetime(2026, 8, 14, 17, 30)  # naive UTC as returned by SQLite
    aware_plus2_dl = datetime(2026, 8, 21, 19, 30, tzinfo=timezone(timedelta(hours=2)))
    naive_fetched_at = datetime(2026, 8, 14, 12, 0)

    db_session.add_all(
        [
            Gameweek(
                season_id=season.id,
                number=1,
                name="Gameweek 1",
                deadline_at=naive_dl,
                is_current=True,
            ),
            Gameweek(
                season_id=season.id,
                number=2,
                name="Gameweek 2",
                deadline_at=aware_plus2_dl,
                is_next=True,
            ),
            Gameweek(
                season_id=season.id,
                number=3,
                name="Gameweek 3",
                deadline_at=None,
            ),
        ]
    )
    db_session.add(
        DataSnapshot(
            source="bootstrap-static",
            fetched_at=naive_fetched_at,
            season_id=season.id,
            payload_hash="tz-check",
            parser_version=settings.parser_version,
            status="ok",
        )
    )
    db_session.commit()

    resp = client.get("/api/v1/fixtures")
    assert resp.status_code == 200
    body = resp.json()

    assert body["data_as_of"] is not None
    assert body["data_as_of"].endswith(("Z", "+00:00"))
    assert datetime.fromisoformat(body["data_as_of"].replace("Z", "+00:00")) == datetime(
        2026, 8, 14, 12, 0, tzinfo=timezone.utc
    )

    by_num = {g["number"]: g for g in body["gameweeks"]}
    assert set(by_num.keys()) == {1, 2, 3}

    for num in (1, 2):
        raw_dl = by_num[num]["deadline_at"]
        assert isinstance(raw_dl, str)
        assert raw_dl.endswith(("Z", "+00:00"))

    assert datetime.fromisoformat(by_num[1]["deadline_at"].replace("Z", "+00:00")) == datetime(
        2026, 8, 14, 17, 30, tzinfo=timezone.utc
    )
    assert datetime.fromisoformat(by_num[2]["deadline_at"].replace("Z", "+00:00")) == datetime(
        2026, 8, 21, 17, 30, tzinfo=timezone.utc
    )
    # Missing deadline must remain JSON null, never coerced to 0 or a timestamp
    assert by_num[3]["deadline_at"] is None


def test_fixtures_gameweeks_multi_season_isolation(
    client: TestClient,
    db_session: Session,
) -> None:
    other_season = Season(name="2024-25", rules_version="v1")
    db_session.add(other_season)
    db_session.flush()

    for num in range(1, 6):
        db_session.add(
            Gameweek(
                season_id=other_season.id,
                number=num,
                name=f"Old GW {num}",
                deadline_at=datetime(2024, 8, 15 + num, 11, 0, tzinfo=timezone.utc),
            )
        )
    db_session.commit()

    # When active season is absent in DB, gameweeks must be [] (never leak another season)
    resp_missing = client.get("/api/v1/fixtures")
    assert resp_missing.status_code == 200
    assert resp_missing.json()["gameweeks"] == []

    # When active season exists alongside another season, return only active season's 1..total_gameweeks
    active_season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(active_season)
    db_session.flush()

    for num in range(1, settings.total_gameweeks + 1):
        db_session.add(
            Gameweek(
                season_id=active_season.id,
                number=num,
                name=f"Active GW {num}",
                deadline_at=datetime(2026, 8, 14, 17, 30, tzinfo=timezone.utc)
                + timedelta(days=7 * (num - 1)),
            )
        )
    # Out-of-range row on active season should be excluded by 1..total_gameweeks bound
    db_session.add(
        Gameweek(
            season_id=active_season.id,
            number=settings.total_gameweeks + 1,
            name="Extra GW 39",
            deadline_at=None,
        )
    )
    db_session.commit()

    resp_active = client.get("/api/v1/fixtures")
    assert resp_active.status_code == 200
    gameweeks = resp_active.json()["gameweeks"]
    assert len(gameweeks) == settings.total_gameweeks
    assert [g["number"] for g in gameweeks] == list(range(1, settings.total_gameweeks + 1))
    assert all(g["name"].startswith("Active GW ") for g in gameweeks)
