import { readManifest, isUsablePrevManifest, manifestExists } from './manifest.mjs'
import { nativeDeliveryValid } from './gate.mjs'
import { resolveDependencies } from './resolve.mjs'
import { buildTargets } from './plan.mjs'
import { loadContract, loadBundle, PLUGIN_ROOT } from './bundle.mjs'

// Resolved defaults: модули с default:true + их dependsOn.
function resolvedDefaults(registry) {
  const defaults = Object.keys(registry).filter((id) => registry[id].default)
  return resolveDependencies(registry, defaults)
}

// Выбор модулей для fallback-инъекции (R1):
//  - манифест usable (isUsablePrevManifest — наш формат и наш producerPack) + resolve успешно
//    → его modules (в т.ч. [] → пусто);
//  - id вне bundle registry (local/чужие) отфильтровываются до resolve — не «неразрешимо», выбор не сваливается в дефолты;
//  - иначе (corrupt/unsupported/foreign/неразрешимо) → resolved defaults; без манифеста fallback не наступает. Никогда «все» неявно.
//  Единый критерий «наш usable-манифест» по всему коду: хук не читает legacy/foreign-манифест
//  как источник выбора (согласуется с «не читать legacy ради миграции», срез 2).
function selectFallbackModules(projectDir, registry) {
  const m = readManifest(projectDir)
  if (isUsablePrevManifest(m)) {
    // v2: объекты → id; local/неизвестные bundle id пропускаем (лучший effort,
    // не сваливаться в дефолты из-за них).
    const ids = (m.modules ?? []).map((x) => x.id).filter((id) => registry[id])
    try { return resolveDependencies(registry, ids) } catch { return resolvedDefaults(registry) }
  }
  return resolvedDefaults(registry)
}

// systemMessage — UX-канал к пользователю на экран (Claude Code показывает его при exit 0,
// отдельно от additionalContext, который идёт в контекст модели). stderr при exit 0 для
// SessionStart игнорируется, поэтому диагностику непокрытия несёт systemMessage, не stderr.
const SYS_UNINIT = 'Glue в этом проекте не инициализирован — правила не подмешиваются. Доставить правила: /glue:init. Если Glue здесь не нужен — отключите плагин в /plugin.'
const SYS_FALLBACK = '⚠️ Доставка Glue нарушена (нет файлов правил или манифест непригоден) — в контекст введены временные guardrails-инструкции. Прочитать — попроси агента: «процитируй блок <glue>». Проверить: /glue:status, восстановить: /glue:init'
const SYS_EMPTY = '⚠️ Доставка Glue нарушена, модули не выбраны — контроль не применяется. Проверить: /glue:status, восстановить: /glue:init'

function payload(additionalContext, systemMessage) {
  const out = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }
  if (systemMessage) out.systemMessage = systemMessage
  return JSON.stringify(out)
}

// Тестируемое ядро SessionStart-хука. Read-only (ничего не пишет в проект). exit 0 всегда.
export function runSessionStart(projectDir) {
  try {
    if (nativeDeliveryValid(projectDir)) {
      // Правила лежат нативно — ноль инъекции, ноль шума.
      return { stdout: '{}', stderr: '', exitCode: 0 }
    }
    // Манифеста нет — проект Glue не принимал: это не деградация доставки, правила не подмешиваем.
    if (!manifestExists(projectDir)) {
      return { stdout: JSON.stringify({ systemMessage: SYS_UNINIT }), stderr: '', exitCode: 0 }
    }
    const contract = loadContract(PLUGIN_ROOT)
    const registry = loadBundle(PLUGIN_ROOT, contract)
    const modules = selectFallbackModules(projectDir, registry)
    const { targets } = buildTargets({ registry, modules, engines: [], contract, pluginRoot: PLUGIN_ROOT })
    const bodies = targets.filter((t) => t.kind === 'rule').map((t) => t.content)
    const ctx = bodies.length
      ? '<glue>\nАктивные правила проекта (Glue, fallback-инъекция — native-доставка не активна). Соблюдай их:\n\n' + bodies.join('\n\n') + '\n</glue>'
      : '<glue>\nGlue: модули правил не выбраны — контроль не применяется. Сообщаю честно, иллюзии покрытия нет.\n</glue>'
    return { stdout: payload(ctx, bodies.length ? SYS_FALLBACK : SYS_EMPTY), stderr: '', exitCode: 0 }
  } catch (e) {
    // fail-closed: деградированный, но валидный ответ; сессию не валим.
    return { stdout: payload('<glue>\nGlue: ошибка fallback-инъекции — правила не применены.\n</glue>'), stderr: `[glue] fallback error: ${e.message}\n`, exitCode: 0 }
  }
}
