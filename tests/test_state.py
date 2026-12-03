from coach.battlelog import read_battle
from coach.parse import parse
from coach.state import reconstruct

_LOG = """|gen|9
|gametype|doubles
|player|p1|Alice|
|player|p2|Bob|
|start|
|switch|p1a: Pelipper|Pelipper, L50, M|137/137
|switch|p1b: Garchomp|Garchomp, L50, M|183/183
|switch|p2a: Whimsicott|Whimsicott, L50, F|100/100
|switch|p2b: Dragapult|Dragapult, L50, M|100/100
|turn|1
|-weather|RainDance|[from] ability: Drizzle|[of] p1a: Pelipper
|move|p1b: Garchomp|Earthquake|p2a: Whimsicott
|-damage|p2a: Whimsicott|40/100
|-sidestart|p2: Bob|move: Tailwind
|-boost|p1b: Garchomp|atk|1
|turn|2
|move|p2b: Dragapult|Dragon Darts|p1b: Garchomp
|-damage|p1b: Garchomp|0 fnt
|faint|p1b: Garchomp
|switch|p1b: Sinistcha|Sinistcha, L50, F|140/140
|turn|3
|win|Alice
"""


def _states():
    return reconstruct(parse(_LOG))


def test_asymmetric_hp_exact_vs_percent() -> None:
    s = _states()[0]
    pelipper = s.sides["p1"].active["a"].hp
    whimsicott = s.sides["p2"].active["a"].hp
    assert (pelipper.cur, pelipper.max, pelipper.exact) == (137, 137, True)
    assert (whimsicott.cur, whimsicott.max, whimsicott.exact) == (100, 100, False)


def test_weather_set() -> None:
    assert _states()[1].field.weather == "rain"


def test_damage_updates_hp_and_records_observed() -> None:
    turn1 = _states()[1]
    assert turn1.sides["p2"].active["a"].hp.cur == 40
    eq = turn1.moves[0]
    assert (eq.move, eq.from_hp.cur, eq.to_hp.cur) == ("Earthquake", 100, 40)


def test_boost_accumulates() -> None:
    assert _states()[1].sides["p1"].active["b"].boosts["atk"] == 1


def test_sidestart_tailwind() -> None:
    assert _states()[1].sides["p2"].tailwind is True


def test_faint_then_switch_replaces_active() -> None:
    turn2 = _states()[2]
    assert "Garchomp" in turn2.sides["p1"].fainted
    new = turn2.sides["p1"].active["b"]
    assert new.species == "Sinistcha"
    assert new.hp.cur == 140 and new.fainted is False


_ILLUSION = """|gen|9
|gametype|doubles
|player|p1|Alice|
|player|p2|Bob|
|switch|p1a: Pelipper|Pelipper, L50, M|137/137
|switch|p2a: Garchomp|Garchomp, L50, M|100/100
|turn|1
|move|p2a: Garchomp|Shadow Ball|p1a: Pelipper
|-damage|p1a: Pelipper|90/137
|replace|p2a: Zoroark|Zoroark-Hisui, L50, M
|-end|p2a: Zoroark|Illusion
|turn|2
|win|Alice
"""


def test_illusion_marks_slot_without_guessing() -> None:
    turn1 = reconstruct(parse(_ILLUSION))[1]
    mon = turn1.sides["p2"].active["a"]
    assert mon.species == "Zoroark-Hisui"
    assert mon.illusion is True
    assert any("Ilusión" in n for n in turn1.notes)


def test_a_mega_that_switches_back_in_keeps_its_base_species() -> None:
    ts = reconstruct(
        parse("|start\n|switch|p2a: Latios|Latios-Mega, L50, M|100/100\n|turn|1\n")
    )
    mon = ts[0].sides["p2"].active["a"]
    assert (mon.species, mon.base_species) == ("Latios-Mega", "Latios")


def test_the_colour_of_the_hp_bar_is_not_part_of_the_number() -> None:
    log = "\n".join(
        [
            "|switch|p1b: Incineroar|Incineroar, L50|100/100",
            "|turn|1",
            "|-damage|p1b: Incineroar|50/100y|[from] Recoil",
            "|turn|2",
            "|-damage|p1b: Incineroar|20/100r brn|[from] brn",
        ]
    )
    states = reconstruct(parse(log))
    hp = [s.sides["p1"].active["b"].hp for s in states[1:]]
    assert [(h.cur, h.max, h.exact) for h in hp] == [(50, 100, False), (20, 100, False)]
    read_battle(parse(log))
