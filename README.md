# my-skills

My personal collection of agent skills. Each skill lives in its own folder under `skills/` and is defined by a `SKILL.md` file.

## Skills

| Skill | Description |
| --- | --- |
| [figma-version-diff-v2](skills/figma-version-diff-v2/) | Compare two Figma or FigJam snapshots with resumable batched rendering and conservative screen matching, producing HTML visual differences. |

## Layout

```
my-skills/
├── skills/
│   └── <skill-name>/
│       ├── SKILL.md      # required: the skill itself
│       ├── references/   # optional: supporting docs
│       └── scripts/      # optional: helper scripts
└── templates/
    └── skill-template/   # copy this to start a new skill
```

## Adding a skill

1. Copy `templates/skill-template/` to `skills/<skill-name>/`.
2. Fill in `SKILL.md`: what the skill does, when to use it, and the steps to follow.
3. Add a row to the table above.

## Notes

- Never commit secrets, tokens, or API keys. Reference environment variables or a secret manager instead.
- Shell scripts (e.g. `skills/figma-version-diff-v2/scripts/run_compare.sh`) may lose their executable bit when pushed through the GitHub API. After cloning, either run them with `bash scripts/run_compare.sh ...` or restore the bit once with `chmod +x scripts/*.sh`.
