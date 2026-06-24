from coach.facts.speed import SpeedField, SpeedSpec, effective_speed, outspeeds


def test_jolly_max_garchomp_l50() -> None:
    assert (
        effective_speed(SpeedSpec("Garchomp", nature="Jolly", spe_ev=252)).value == 169
    )


def test_choice_scarf_multiplier() -> None:
    scarf = SpeedSpec("Garchomp", nature="Jolly", spe_ev=252, item="Choice Scarf")
    assert effective_speed(scarf).value == 253


def test_paralysis_halves() -> None:
    par = SpeedSpec("Garchomp", nature="Jolly", spe_ev=252, status="par")
    assert effective_speed(par).value == 84


def test_scarf_outspeeds_faster_base() -> None:
    scarf_chomp = SpeedSpec("Garchomp", nature="Jolly", spe_ev=252, item="Choice Scarf")
    dragapult = SpeedSpec("Dragapult", nature="Jolly", spe_ev=252)
    result = outspeeds(scarf_chomp, dragapult)
    assert (result.a.value, result.b.value) == (253, 213)
    assert result.faster == "a"


def test_trick_room_inverts_order() -> None:
    chomp = SpeedSpec("Garchomp", nature="Jolly", spe_ev=252)
    dragapult = SpeedSpec("Dragapult", nature="Jolly", spe_ev=252)
    assert outspeeds(chomp, dragapult).faster == "b"
    assert outspeeds(chomp, dragapult, SpeedField(trick_room=True)).faster == "a"


def test_swift_swim_doubles_in_rain() -> None:
    spec = SpeedSpec("Barraskewda", nature="Jolly", spe_ev=252, ability="Swift Swim")
    dry = effective_speed(spec, SpeedField())
    rain = effective_speed(spec, SpeedField(weather="rain"))
    assert rain.value == 2 * dry.value
