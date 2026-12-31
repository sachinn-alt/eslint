# `@eslint/jsnext` (Experimental Prototype)

Experimental next-generation JavaScript and TypeScript language plugin for ESLint powered by `@eslint/jskit`, prototyping Phase 2 of [eslint/eslint#21783](https://github.com/eslint/eslint/issues/21783).

## Provided Languages

- `jsnext/js` — Auto-detects dialect (`js`/`ts`), JSX, and `.d.ts` ambience from the file extension (or explicit `languageOptions`).
- `jsnext/jsx` — Forces JavaScript + JSX.
- `jsnext/ts` — Forces TypeScript without JSX.
- `jsnext/tsx` — Forces TypeScript + JSX.

## Highlights

- Replaces `espree`, `eslint-scope`, `eslint-visitor-keys`, and legacy `CodePathAnalyzer` event generation with `@eslint/jskit` (`parse()`, `validate()`, `analyze()`, `createGraph()`, `Scopes`, and `FlowBufferReader`).
- Backs `SourceCode#isReachable()`, `SourceCode#isEndReachable()`, and `SourceCode#isSecondIterationReachable()` directly from `@eslint/jskit`'s binary CFG (`FlowBufferReader`) without creating `CodePath` or `CodePathSegment` objects.
- Exposes `sourceCode.scopes`, `sourceCode.flow`, `sourceCode.isCapturedReference()`, and `sourceCode.getBindingOrigins()` from the binary buffers.
