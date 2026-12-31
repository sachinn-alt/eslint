/**
 * @fileoverview Tokenizer abstraction for JavaScript rule utilities.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const espree = require("espree");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

/**
 * Default tokenizer backed by Espree.
 * @param {string} code The source text to tokenize.
 * @param {Object} [options] Tokenizer options.
 * @returns {Array<Object>} An array of tokens, optionally with a `.comments` property.
 */
function defaultTokenize(code, options) {
	return espree.tokenize(code, {
		ecmaVersion: espree.latestEcmaVersion,
		...options,
	});
}

let currentTokenize = defaultTokenize;

//------------------------------------------------------------------------------
// Public Interface
//------------------------------------------------------------------------------

/**
 * Tokenizes a JavaScript source snippet using the configured tokenizer.
 * @param {string} code The source text to tokenize.
 * @param {Object} [options] Tokenizer options (e.g., `comment`, `range`).
 * @returns {Array<Object>} The produced tokens.
 */
function tokenize(code, options) {
	return currentTokenize(code, options);
}

/**
 * Overrides the tokenizer used by rule utilities (for example, to integrate
 * an alternative toolchain such as `@eslint/jskit`).
 * @param {(code: string, options?: Object) => Array<Object>} tokenizerFn Custom tokenizer function.
 * @returns {void}
 * @throws {TypeError} If `tokenizerFn` is not a function.
 */
function setTokenizer(tokenizerFn) {
	if (typeof tokenizerFn !== "function") {
		throw new TypeError("Expected tokenizer to be a function.");
	}

	currentTokenize = tokenizerFn;
}

/**
 * Restores the default tokenizer.
 * @returns {void}
 */
function resetTokenizer() {
	currentTokenize = defaultTokenize;
}

module.exports = {
	tokenize,
	setTokenizer,
	resetTokenizer,
};
