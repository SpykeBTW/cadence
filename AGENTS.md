# Repository Guidelines

## Git Commit Messages

Follow the Conventional Commits standard for all commit messages:

```text
<type>[optional scope]: <description>

[optional body]

[optional footer(s)]
```

- Use standard types such as `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, or `revert`.
- Keep `<description>` concise, lowercase, and in the imperative mood (no trailing period).
- Use an optional `(scope)` when helpful to identify the affected area (e.g., `feat(server): ...`, `fix(web): ...`, `ci(docker): ...`).
- Indicate breaking changes with `!` after `<type>[optional scope]` and/or a `BREAKING CHANGE:` footer.
