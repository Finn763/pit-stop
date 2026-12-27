"""Register the bundled pit-stop skill with Hermes."""

from pathlib import Path


def _skill_md() -> Path:
    """Resolve a repository plugin or a flattened bundle within its own root."""
    here = Path(__file__).resolve().parent
    root = here.parent if here.name == ".hermes-plugin" else here
    skill = root / "skills" / "pit-stop" / "SKILL.md"
    if not skill.is_file() or skill.resolve() != skill:
        raise RuntimeError("Install pit-stop with its bundled skills/pit-stop/SKILL.md.")
    return skill


def register(ctx):
    ctx.register_skill("pit-stop", _skill_md())
