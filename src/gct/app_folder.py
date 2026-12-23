from pathlib import Path

IN_HOME = "Library/Application Support/Fathom"


def app_folder() -> Path:
    return Path.home() / IN_HOME
