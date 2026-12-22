from dataclasses import dataclass, field
from typing import Mapping

from app.config import settings
from app.db.models import Player
from app.schemas.plans import TransferMove
from app.schemas.players import DisciplineRisk
from app.schemas.squad import SquadPick, SquadState


@dataclass(frozen=True)
class SeasonRules:
    squad_size: int = settings.squad_size
    max_per_club: int = settings.max_per_club
    transfer_hit_cost: int = settings.transfer_hit_cost
    max_free_transfers: int = settings.max_free_transfers
    position_quotas: Mapping[str, int] = field(
        default_factory=lambda: {"GKP": 2, "DEF": 5, "MID": 5, "FWD": 3}
    )
    min_xi_by_pos: Mapping[str, int] = field(
        default_factory=lambda: {"GKP": 1, "DEF": 3, "MID": 2, "FWD": 1}
    )
    max_xi_gkp: int = 1
    starting_xi_size: int = 11


DEFAULT_RULES = SeasonRules()


def calculate_selling_price(purchase_price: int, current_price: int) -> int:
    """FPL selling price rule: half of profit rounded down to nearest 0.1m (1 tenth)."""
    if current_price <= purchase_price:
        return current_price
    profit = current_price - purchase_price
    return purchase_price + (profit // 2)


def get_pick_selling_price(pick: SquadPick, player: Player) -> int:
    if pick.selling_price is not None:
        return pick.selling_price
    if pick.purchase_price is not None:
        return calculate_selling_price(pick.purchase_price, player.price)
    return player.price


def validate_squad(
    picks: list[SquadPick],
    players_by_id: Mapping[int, Player],
    rules: SeasonRules = DEFAULT_RULES,
) -> list[str]:
    """Validate 15-man squad composition, club limits, starting XI formation, and captaincy."""
    reasons: list[str] = []

    if len(picks) != rules.squad_size:
        reasons.append(f"Squad must contain exactly {rules.squad_size} players (got {len(picks)}).")
        return reasons

    player_ids = [p.player_id for p in picks]
    if len(set(player_ids)) != rules.squad_size:
        reasons.append("Squad contains duplicate players.")

    slots = [p.position_in_squad for p in picks]
    if sorted(slots) != list(range(1, rules.squad_size + 1)):
        reasons.append("Squad positions must uniquely cover slots 1 through 15.")

    pos_counts: dict[str, int] = {"GKP": 0, "DEF": 0, "MID": 0, "FWD": 0}
    xi_pos_counts: dict[str, int] = {"GKP": 0, "DEF": 0, "MID": 0, "FWD": 0}
    club_counts: dict[int, int] = {}

    for pick in picks:
        player = players_by_id.get(pick.player_id)
        if player is None:
            reasons.append(f"Unknown player_id {pick.player_id}.")
            continue

        pos_counts[player.position] = pos_counts.get(player.position, 0) + 1
        club_counts[player.team_id] = club_counts.get(player.team_id, 0) + 1
        if pick.position_in_squad <= rules.starting_xi_size:
            xi_pos_counts[player.position] = xi_pos_counts.get(player.position, 0) + 1

    if any(p.player_id not in players_by_id for p in picks):
        return reasons

    for pos, required in rules.position_quotas.items():
        if pos_counts.get(pos, 0) != required:
            reasons.append(f"Squad must have {required} {pos} players (got {pos_counts.get(pos, 0)}).")

    for club_id, count in club_counts.items():
        if count > rules.max_per_club:
            reasons.append(
                f"Club limit exceeded: {count} players from club_id={club_id} (max {rules.max_per_club})."
            )

    if xi_pos_counts.get("GKP", 0) != rules.max_xi_gkp:
        reasons.append(f"Starting XI must have exactly 1 GKP (got {xi_pos_counts.get('GKP', 0)}).")
    for pos, minimum in rules.min_xi_by_pos.items():
        if xi_pos_counts.get(pos, 0) < minimum:
            reasons.append(
                f"Starting XI must have at least {minimum} {pos} (got {xi_pos_counts.get(pos, 0)})."
            )

    captains = [p for p in picks if p.is_captain]
    vice_captains = [p for p in picks if p.is_vice_captain]
    if len(captains) != 1:
        reasons.append(f"Squad must have exactly 1 captain (got {len(captains)}).")
    elif captains[0].position_in_squad > rules.starting_xi_size:
        reasons.append("Captain must be in the starting XI (slots 1-11).")

    if len(vice_captains) != 1:
        reasons.append(f"Squad must have exactly 1 vice-captain (got {len(vice_captains)}).")
    elif vice_captains[0].position_in_squad > rules.starting_xi_size:
        reasons.append("Vice-captain must be in the starting XI (slots 1-11).")

    if len(captains) == 1 and len(vice_captains) == 1 and captains[0].player_id == vice_captains[0].player_id:
        reasons.append("Captain and vice-captain must be different players.")

    return reasons


def apply_transfers_for_gameweek(
    squad: SquadState,
    transfers: list[TransferMove],
    players_by_id: Mapping[int, Player],
    rules: SeasonRules = DEFAULT_RULES,
    active_chip: str | None = None,
) -> tuple[SquadState, int, int, list[str]]:
    """
    Apply a single gameweek's transfers to a SquadState.
    Returns (next_squad, free_transfers_used, hit_cost, rejection_reasons).
    """
    reasons = validate_squad(squad.picks, players_by_id, rules)
    if reasons:
        return squad, 0, 0, reasons

    picks_by_player = {p.player_id: p.model_copy() for p in squad.picks}
    bank = squad.bank

    for move in transfers:
        if move.out_player_id not in picks_by_player:
            reasons.append(f"Outgoing player_id {move.out_player_id} is not in the current squad.")
            continue
        if move.in_player_id in picks_by_player:
            reasons.append(f"Incoming player_id {move.in_player_id} is already in the squad.")
            continue
        in_player = players_by_id.get(move.in_player_id)
        out_player = players_by_id.get(move.out_player_id)
        if in_player is None:
            reasons.append(f"Unknown incoming player_id {move.in_player_id}.")
            continue
        assert out_player is not None

        out_pick = picks_by_player.pop(move.out_player_id)
        selling_val = get_pick_selling_price(out_pick, out_player)
        bank = bank + selling_val - in_player.price

        picks_by_player[move.in_player_id] = SquadPick(
            player_id=move.in_player_id,
            position_in_squad=out_pick.position_in_squad,
            is_captain=out_pick.is_captain,
            is_vice_captain=out_pick.is_vice_captain,
            purchase_price=in_player.price,
            selling_price=in_player.price,
        )

    if bank < 0:
        reasons.append(f"Insufficient budget: short by £{abs(bank) / 10:.1f}m.")

    new_picks = sorted(picks_by_player.values(), key=lambda p: p.position_in_squad)
    reasons.extend(validate_squad(new_picks, players_by_id, rules))

    if reasons:
        return squad, 0, 0, reasons

    n_transfers = len(transfers)
    if active_chip in ("wildcard", "free_hit"):
        ft_used = 0
        hit_cost = 0
        next_ft = min(rules.max_free_transfers, max(1, squad.free_transfers))
    else:
        ft_used = min(n_transfers, squad.free_transfers)
        extra = max(0, n_transfers - squad.free_transfers)
        hit_cost = extra * rules.transfer_hit_cost

        # Rollover: remaining FTs + 1 for the next GW, capped at max_free_transfers (5)
        remaining_ft = max(0, squad.free_transfers - n_transfers)
        next_ft = min(rules.max_free_transfers, remaining_ft + 1)

    next_squad = SquadState(
        picks=new_picks,
        bank=bank,
        free_transfers=next_ft,
    )
    return next_squad, ft_used, hit_cost, []


def evaluate_yellow_card_risk(
    yellow_cards: int,
    gameweek: int,
    red_cards: int = 0,
) -> DisciplineRisk:
    """
    Evaluate Premier League / FPL yellow-card accumulation suspension rules:
    - 5 yellow cards up to and including GW19 -> 1-match ban
    - 10 yellow cards up to and including GW32 -> 2-match ban
    - 15 yellow cards up to and including GW38 -> 3-match ban (GW38 rule)
    """
    yc = max(0, int(yellow_cards))
    rc = max(0, int(red_cards))
    gw = max(1, min(38, int(gameweek)))

    if gw <= 19 and yc <= 5:
        threshold, cutoff_gw, ban_matches = 5, 19, 1
    elif gw <= 32 and yc <= 10:
        threshold, cutoff_gw, ban_matches = 10, 32, 2
    else:
        threshold, cutoff_gw, ban_matches = 15, 38, 3

    cards_remaining = max(0, threshold - yc)
    is_threshold_reached = yc >= threshold
    is_one_card_away = cards_remaining == 1

    if is_threshold_reached:
        summary = (
            f"{yc} yellow cards: reached {threshold}-card threshold "
            f"({ban_matches}-match ban rule through GW{cutoff_gw})."
        )
    elif is_one_card_away:
        summary = (
            f"{yc} yellow cards: 1 yellow card away from a {ban_matches}-match "
            f"suspension (cutoff GW{cutoff_gw})."
        )
    else:
        summary = (
            f"{yc} yellow cards: {cards_remaining} away from {threshold}-card "
            f"{ban_matches}-match ban (cutoff GW{cutoff_gw})."
        )

    return DisciplineRisk(
        yellow_cards=yc,
        red_cards=rc,
        threshold=threshold,
        cutoff_gameweek=cutoff_gw,
        cards_remaining=cards_remaining,
        ban_matches=ban_matches,
        is_one_card_away=is_one_card_away,
        is_threshold_reached=is_threshold_reached,
        summary=summary,
    )
