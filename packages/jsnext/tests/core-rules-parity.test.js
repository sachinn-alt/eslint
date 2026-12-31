/**
 * @fileoverview Core ESLint rule parity suite verifying `@eslint/jsnext` matches core ESLint across CFA, scope, token, and recommended rules.
 * @author ESLint
 */
"use strict";

/* globals describe, it -- Mocha globals */

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const assert = require("node:assert/strict");
const { Linter } = require("../../../lib/linter");
const js = require("../../js/src/index");
const jsnext = require("../src/index");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

const linter = new Linter();

/**
 * Normalizes ESLint lint messages for structural parity checks.
 * @param {Array<Object>} messages Lint messages from `Linter#verify`.
 * @returns {Array<{ruleId: string|null, line: number, column: number, message: string}>} Comparable records.
 */
function normalizeMessages(messages) {
	return messages.map(({ ruleId, line, column, message }) => ({
		ruleId,
		line,
		column,
		message,
	}));
}

/**
 * Asserts identical diagnostics (and optionally identical autofix output) between core ESLint and `@eslint/jsnext`.
 * @param {string} code Source code snippet.
 * @param {Object<string, any>} rules ESLint rules map.
 * @param {{sourceType?: "module"|"script"|"commonjs", verifyFix?: boolean}} [options] Verification options.
 * @returns {void}
 */
function assertParity(
	code,
	rules,
	{ sourceType = "module", verifyFix = false } = {},
) {
	const coreConfig = [
		{
			languageOptions: { sourceType },
			rules,
		},
	];
	const jsnextConfig = [
		{
			plugins: { jsnext },
			language: "jsnext/js",
			languageOptions: { sourceType },
			rules,
		},
	];

	const coreMessages = normalizeMessages(linter.verify(code, coreConfig));
	const jsnextMessages = normalizeMessages(linter.verify(code, jsnextConfig));

	assert.deepStrictEqual(jsnextMessages, coreMessages);

	if (verifyFix) {
		const coreFix = linter.verifyAndFix(code, coreConfig);
		const jsnextFix = linter.verifyAndFix(code, jsnextConfig);

		assert.strictEqual(jsnextFix.output, coreFix.output);
		assert.deepStrictEqual(
			normalizeMessages(jsnextFix.messages),
			normalizeMessages(coreFix.messages),
		);
	}
}

//------------------------------------------------------------------------------
// Tests
//------------------------------------------------------------------------------

describe("@eslint/jsnext core ESLint rule parity", () => {
	describe("all 15 code-path-analysis core rules", () => {
		it("matches core on no-unreachable and no-fallthrough", () => {
			assertParity(
				[
					"function f(x) {",
					"  switch (x) {",
					"    case 1: foo();",
					"    case 2: return 1; foo();",
					"    default: break;",
					"  }",
					"}",
					"export { f };",
				].join("\n"),
				{
					"no-unreachable": "error",
					"no-fallthrough": "error",
				},
			);
		});

		it("matches core on no-unreachable-loop", () => {
			assertParity(
				[
					"for (let i = 0; i < 10; i++) { break; }",
					"while (cond) { if (a) continue; break; }",
					"do { throw new Error('x'); } while (cond);",
				].join("\n"),
				{ "no-unreachable-loop": "error" },
			);
		});

		it("matches core on consistent-return, array-callback-return, and getter-return", () => {
			assertParity(
				[
					"export function f(flag) {",
					"  if (flag) return 1;",
					"  return;",
					"}",
					"export const mapped = [1, 2].map(item => {",
					"  if (item > 1) return item;",
					"});",
					"export const obj = { get prop() {} };",
				].join("\n"),
				{
					"consistent-return": "error",
					"array-callback-return": "error",
					"getter-return": "error",
				},
			);
		});

		it("matches core on no-constructor-return, no-promise-executor-return, no-invalid-this, and complexity", () => {
			assertParity(
				[
					"export class A {",
					"  constructor() { return {}; }",
					"}",
					"export const p = new Promise(resolve => { return resolve(1); });",
					"export function badThis() { return this; }",
					"export function branching(a, b, c) {",
					"  return a ? (b || c) : 0;",
					"}",
				].join("\n"),
				{
					"no-constructor-return": "error",
					"no-promise-executor-return": "error",
					"no-invalid-this": "error",
					complexity: ["error", 2],
				},
			);
		});

		it("matches core on constructor-super and no-this-before-super", () => {
			assertParity(
				[
					"export class DerivedValid extends Base {",
					"  constructor(x) {",
					"    if (x) { super(); } else { super(); }",
					"    this.x = x;",
					"  }",
					"}",
					"export class DerivedMissing extends Base {",
					"  constructor(x) {",
					"    this.x = x;",
					"    if (x) { super(); }",
					"  }",
					"}",
					"export class DerivedDup extends Base {",
					"  constructor() { super(); super(); }",
					"}",
				].join("\n"),
				{
					"constructor-super": "error",
					"no-this-before-super": "error",
				},
			);
		});

		it("matches core on no-useless-return and no-useless-assignment", () => {
			assertParity(
				[
					"export function redundantReturn(a) {",
					"  if (a) { work(); return; } else { other(); }",
					"}",
					"export function unusedAssign(cond) {",
					"  let v = 'used';",
					"  console.log(v);",
					"  if (cond) { v = 'unused'; }",
					"}",
				].join("\n"),
				{
					"no-useless-return": "error",
					"no-useless-assignment": "error",
				},
				{ verifyFix: true },
			);
		});

		it("matches core on require-atomic-updates", () => {
			assertParity(
				[
					"let count = 0;",
					"export async function race(cond) {",
					"  count += await getDelta();",
					"  let next = cond ? count + 1 : 0;",
					"  await settle();",
					"  count = next;",
					"  count = (await getDelta()) + count;",
					"}",
				].join("\n"),
				{ "require-atomic-updates": "error" },
			);
		});
	});

	describe("scope, token, and recommended rules", () => {
		it("matches core across scope, AST, and autofixable formatting rules", () => {
			assertParity(
				[
					"/* global globalThing */",
					"var a = 1;",
					"let b = 2;",
					"const obj = { 'foo': 1, bar: 2 };",
					"if (a == 1) { console.log(b, missingVar, globalThing, obj); }",
					"function shadow(b) { var b = 3; return beforeDecl + b; }",
					"const beforeDecl = 1;",
					"shadow(1);",
				].join("\n"),
				{
					"no-var": "error",
					"prefer-const": "error",
					"no-unused-vars": "error",
					"no-undef": "error",
					"no-shadow": "error",
					"no-redeclare": "error",
					"no-use-before-define": "error",
					eqeqeq: "error",
					"quote-props": ["error", "as-needed"],
				},
				{ verifyFix: true },
			);
		});

		it("matches core across eslint:recommended ruleset on realistic JS modules", () => {
			assertParity(
				[
					"export class Service extends BaseService {",
					"  constructor(flag) {",
					"    if (flag) { super(); } else { super(); }",
					"    this.flag = flag;",
					"  }",
					"  compute(x) {",
					"    let result = x + 1;",
					"    result = 2;",
					"    if (typeof x === 'undefined') {",
					"      return result;",
					"    }",
					"    switch (x) {",
					"      case 1: return 10;",
					"      case 2: work();",
					"      default: return 0;",
					"    }",
					"  }",
					"}",
				].join("\n"),
				js.configs.recommended.rules,
			);
		});
	});
});
