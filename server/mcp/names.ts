import { activeRegistry } from '../operations/registry'

/** Some clients allow only letters, digits, `_` and `-` in tool names, so `theme.set-header` is `theme_set_header`. */
export const toolName = (operation: string) => operation.replace(/[.-]/g, '_')

/** Texts name operations as the code and the panel do. An agent knows them only by the names of its tools. */
export const withToolNames = (text: string) =>
  text.replace(/(?<![\w.-])[a-z]+(?:-[a-z]+)*\.[a-z]+(?:-[a-z]+)*(?![\w-]|\.\w)(?! permission)/g,
    name => activeRegistry().get(name) ? toolName(name) : name)

/** The same for the texts of a JSON schema or an error, wherever they are inside it. */
export function nameToolsIn<Value>(value: Value): Value {
  if (Array.isArray(value)) return value.map(nameToolsIn) as Value
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) =>
    [key, typeof inner === 'string' && (key === 'description' || key === 'message') ? withToolNames(inner) : nameToolsIn(inner)])) as Value
}
