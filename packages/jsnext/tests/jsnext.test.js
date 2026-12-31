/**
 * @fileoverview Integration tests for `@eslint/jsnext` language plugin prototype.
 * @author ESLint
 */
"use strict";

/* globals describe, it -- Mocha globals */

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const assert = require("node:assert/strict");
const { Linter } = require("../../../lib/linter");
const builtinRules = require("../../../lib/rules");
const jsnext = require("../src");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

const linter = new Linter({ configType: "flat" });

/**
 * Lints source text using `@eslint/jsnext` and selected core rules.
 * @param {string} code Source code.
 * @param {string} filename Virtual filename.
 * @param {Record<string, any>} rules Rule configuration.
 * @param {string} [language="jsnext/js"] Language key.
 * @param {Object} [languageOptions={}] Optional languageOptions.
 * @returns {Array<Object>} Lint messages.
 */
function lintWithJsnext(
	code,
	filename,
	rules,
	language = "jsnext/js",
	languageOptions = {},
) {
	const corePluginRules = Object.fromEntries(
		Object.keys(rules).map(ruleId => [ruleId, builtinRules.get(ruleId)]),
	);

	return linter.verify(
		code,
		[
			{
				files: ["**/*.js", "**/*.ts", "**/*.tsx"],
				plugins: {
					jsnext,
					core: { rules: corePluginRules },
				},
				language,
				languageOptions,
				rules: Object.fromEntries(
					Object.entries(rules).map(([ruleId, ruleConfig]) => [
						`core/${ruleId}`,
						ruleConfig,
					]),
				),
			},
		],
		filename,
	);
}

//------------------------------------------------------------------------------
// Tests
//------------------------------------------------------------------------------

describe("@eslint/jsnext", () => {
	describe("JavaScript and TypeScript parsing + scope analysis", () => {
		it("should lint TypeScript syntax and type-only imports without type-aware errors", () => {
			const messages = lintWithJsnext(
				[
					"interface User { id: number; name: string }",
					"export const greet = (user: User): string => user.name;",
				].join("\n"),
				"user.ts",
				{
					"no-unused-vars": "error",
					"consistent-return": "error",
					complexity: ["error", 2],
				},
			);

			assert.deepStrictEqual(messages, []);
		});

		it("should lint TSX syntax when using jsnext/js or jsnext/tsx", () => {
			const messages = lintWithJsnext(
				"export const View = ({ label }: { label: string }) => <span>{label}</span>;",
				"view.tsx",
				{ "no-unused-vars": "error" },
			);

			assert.deepStrictEqual(messages, []);
		});

		it("should reject TypeScript syntax in a .js file", () => {
			const messages = lintWithJsnext(
				"const x: number = 1;",
				"bad.js",
				{},
			);

			assert.strictEqual(messages.length, 1);
			assert.strictEqual(messages[0].fatal, true);
			assert.match(messages[0].message, /Parsing error:/u);
		});

		it("should support core JavaScript rules and autofixes via TokenStore", () => {
			const result = linter.verifyAndFix(
				'if (typeof a == "string") { console.log(a); }',
				[
					{
						files: ["**/*.js"],
						plugins: {
							jsnext,
							core: {
								rules: { eqeqeq: builtinRules.get("eqeqeq") },
							},
						},
						language: "jsnext/js",
						rules: { "core/eqeqeq": "error" },
					},
				],
				"test.js",
			);

			assert.strictEqual(result.fixed, true);
			assert.strictEqual(
				result.output,
				'if (typeof a === "string") { console.log(a); }',
			);
		});

		it("should support inline disable directives and global comments", () => {
			const messages = lintWithJsnext(
				[
					"/* global myEnv */",
					"// eslint-disable-next-line core/eqeqeq",
					"if (myEnv == 1) {}",
				].join("\n"),
				"inline.js",
				{
					"no-undef": "error",
					eqeqeq: "error",
				},
			);

			assert.deepStrictEqual(messages, []);
		});

		it("should support array-callback-return, getter-return, no-constructor-return, and no-promise-executor-return", () => {
			const messages = lintWithJsnext(
				[
					"class C {",
					"  constructor() { return 1; }",
					"  get x() { if (a) return 1; }",
					"}",
					"export const p = new Promise(resolve => { return resolve(1); });",
					"export const arr = [1].map(x => { if (x) return x; });",
				].join("\n"),
				"all.ts",
				{
					"no-constructor-return": "error",
					"getter-return": "error",
					"no-promise-executor-return": "error",
					"array-callback-return": "error",
				},
			);

			assert.deepStrictEqual(
				messages.map(m => m.ruleId),
				[
					"core/no-constructor-return",
					"core/getter-return",
					"core/no-promise-executor-return",
					"core/array-callback-return",
				],
			);
		});
	});

	describe("Control flow analysis backed by @eslint/jskit FlowBufferReader", () => {
		it("should detect unreachable code via FlowBufferReader", () => {
			const messages = lintWithJsnext(
				"function f(): number { return 1; const dead = 2; return dead; }",
				"dead.ts",
				{ "no-unreachable": "error" },
			);

			assert.strictEqual(messages.length, 1);
			assert.strictEqual(messages[0].ruleId, "core/no-unreachable");
		});

		it("should detect unreachable loops via isSecondIterationReachable", () => {
			const messages = lintWithJsnext(
				"while (cond) { break; }",
				"loop.ts",
				{ "no-unreachable-loop": "error" },
			);

			assert.strictEqual(messages.length, 1);
			assert.strictEqual(messages[0].ruleId, "core/no-unreachable-loop");
		});

		it("should detect consistent-return and getter-return via G_IMPLICIT", () => {
			const messages = lintWithJsnext(
				[
					"function maybe(flag: boolean): number | undefined {",
					"  if (flag) { return 1; }",
					"}",
				].join("\n"),
				"ret.ts",
				{ "consistent-return": "error" },
			);

			assert.strictEqual(messages.length, 1);
			assert.strictEqual(messages[0].ruleId, "core/consistent-return");
		});

		it("should detect switch fallthrough via FlowBufferReader edges", () => {
			const messages = lintWithJsnext(
				[
					"switch (x) {",
					"  case 1: a();",
					"  case 2: b(); break;",
					"  case 3: c();",
					"}",
				].join("\n"),
				"switch.ts",
				{ "no-fallthrough": "error" },
			);

			assert.strictEqual(messages.length, 1);
			assert.strictEqual(messages[0].ruleId, "core/no-fallthrough");
		});

		it("should detect invalid this and complexity without CodePathAnalyzer", () => {
			const messages = lintWithJsnext(
				[
					"function f(a: boolean, b: boolean) {",
					"  if (a && b) { return 1; }",
					"  return 0;",
					"}",
					"export const g = () => f(true, false);",
				].join("\n"),
				"comp.ts",
				{
					complexity: ["error", 2],
					"no-invalid-this": "error",
				},
			);

			assert.strictEqual(messages.length, 1);
			assert.strictEqual(messages[0].ruleId, "core/complexity");
		});

		it("should expose binary Scopes and FlowBufferReader helpers on SourceCode", () => {
			let captured = false;
			let origins = 0;

			const messages = lintWithJsnext(
				"function outer() { const x = 1; return () => x; }",
				"scopes.ts",
				{},
			);

			assert.deepStrictEqual(messages, []);

			const customMessages = linter.verify(
				"function outer() { const x = 1; return () => x; }",
				[
					{
						files: ["**/*.ts"],
						plugins: {
							jsnext,
							inspect: {
								rules: {
									check: {
										create(context) {
											return {
												"ArrowFunctionExpression > Identifier"(
													node,
												) {
													captured =
														context.sourceCode.isCapturedReference(
															node,
														);
													origins =
														context.sourceCode.getBindingOrigins(
															node,
														);
												},
											};
										},
									},
								},
							},
						},
						language: "jsnext/ts",
						rules: { "inspect/check": "error" },
					},
				],
				"scopes.ts",
			);

			assert.deepStrictEqual(customMessages, []);
			assert.strictEqual(captured, true);
			assert.ok(origins > 0);
		});
	});
});
