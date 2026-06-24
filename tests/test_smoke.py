from coach.cli import main


def test_cli_runs() -> None:
    assert main([]) == 0
