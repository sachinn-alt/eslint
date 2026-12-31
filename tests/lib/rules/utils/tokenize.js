/**
 * @fileoverview Tests for tokenize utility.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const assert = require("chai").assert;
const {
	tokenize,
	setTokenizer,
	resetTokenizer,
} = require("../../../../lib/rules/utils/tokenize");
const astUtils = require("../../../../lib/rules/utils/ast-utils");

//------------------------------------------------------------------------------
// Tests
//------------------------------------------------------------------------------

describe("tokenize", () => {
	afterEach(() => {
		resetTokenizer();
	});

	it("should tokenize JavaScript snippets by default", () => {
		const tokens = tokenize("const x = 1; // hi", {
			comment: true,
			range: true,
		});

		assert.strictEqual(tokens[0].type, "Keyword");
		assert.strictEqual(tokens[0].value, "const");
		assert.strictEqual(tokens.comments.length, 1);
	});

	it("should allow overriding and resetting the tokenizer", () => {
		const calls = [];

		setTokenizer((code, options) => {
			calls.push({ code, options });

			const result = [
				{
					type: "Identifier",
					value: code,
					start: 0,
					end: code.length,
					range: [0, code.length],
				},
			];

			result.comments = [];
			return result;
		});

		assert.isFalse(astUtils.canTokensBeAdjacent("alpha", "beta"));
		assert.strictEqual(calls.length, 2);
		assert.strictEqual(calls[0].code, "alpha");
		assert.deepStrictEqual(calls[0].options, {
			comment: true,
			range: true,
		});

		resetTokenizer();

		assert.isTrue(astUtils.canTokensBeAdjacent(";", "beta"));
	});

	it("should throw TypeError when setTokenizer receives a non-function", () => {
		assert.throws(() => {
			setTokenizer(null);
		}, TypeError);
	});
});
