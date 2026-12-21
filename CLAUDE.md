# Инструкции для AI-агента — роль: исполнитель

Правила проекта — в `.claude/rules/*.md`; Claude Code загружает их в каждую сессию сам.

## Sensitive paths gate

Чувствительные зоны — PR в них требует отдельного согласования с оператором (см. `.claude/rules/pr-policy.md § «Sensitive paths gate»`):

- `plugins/glue/**` — пока действует continuous release (решение С4, см. `docs/2026-08-10-glue-improvements-task_v16.md § «7. Принятые решения»`), merge в main публикует новую версию плагина;
- `.github/workflows/**` — управляет CI-гейтами.

Список активирует правило; отдельные release- и merge-гейты С4 он не заменяет.
