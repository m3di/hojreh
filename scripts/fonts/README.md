# Font files

`app/assets/fonts/*.woff2` are cut from the published fonts, so that a first visit loads little. They are made by
`build.py`, which downloads the originals, checks their SHA-256, and writes the files:

```sh
python3 -m venv /tmp/fonts && /tmp/fonts/bin/pip install -r scripts/fonts/requirements.txt
/tmp/fonts/bin/python scripts/fonts/build.py
```

Running it again gives the same bytes. `characters.json` lists what is kept. To support more letters, add them there and
to `unicode-range` in `app/assets/fonts.css`, run the script, and run `npx vitest run tests/shared/fonts.test.ts`.

- Weights go from 400 to 850. Mikhak also loses two axes that the shop never uses, for stretched and dotless letters.
- A letter that was left out, such as one of Sindhi or Uyghur, is drawn by a font of the visitor's device.
- Both fonts are under the SIL Open Font License 1.1 and declare no Reserved Font Name, so changed files may keep the
  names. `app/assets/fonts/LICENSE.txt` says that they were changed. Look for a Reserved Font Name again when updating.

The script also prints how wide usual device fonts are in comparison. Those numbers are the `size-adjust` of the
fallback fonts in `fonts.css`. Give it the font files to compare: `build.py --compare NotoSansArabic-Regular.ttf`.
