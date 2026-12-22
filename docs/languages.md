# Languages

Persian and English ship first, and neither is a special case.

- **Interface text** lives in message files, one per language.
- **Shop content** is translated per field, with a fallback to the shop's default language. The panel and
  MCP can list what is missing.
- **Direction** follows the language. Styles use logical properties (`margin-inline-start`, never
  `margin-left`), and directional icons mirror. Phone numbers, codes and prices are isolated in mixed text.
- **URLs** carry the language and a translated slug.
- **Digits and dates** follow the locale. Persian and Arabic digits are accepted in every input and normalized.
- **Search** treats Arabic and Persian forms of the same letter (ي/ی, ك/ک) and half-spaces as equal.
- **Calendar** is Jalali or Gregorian for display; storage is always UTC.
- **Currency:** each install has one. Iranian prices are stored in rial and can be shown in toman. The unit
  is always written, and payment drivers convert explicitly.
