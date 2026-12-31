/**
 * @fileoverview Resolves `@eslint/jskit` from node_modules or a sibling `eslint/jsnext` checkout.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const fs = require("node:fs");
const path = require("node:path");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

/**
 * Loads the `@eslint/jskit` package.
 * @returns {Record<string, any>} The loaded `@eslint/jskit` exports.
 * @throws {Error} If `@eslint/jskit` cannot be located.
 */
function loadJskit() {
	const envPath = process.env.ESLINT_JSKIT_PATH;

	if (envPath) {
		return require(envPath);
	}

	try {
		/* eslint-disable n/no-missing-require -- @eslint/jskit is an optional pre-release peer dependency. */
		return require("@eslint/jskit");
		/* eslint-enable n/no-missing-require -- Re-enable missing require checks. */
	} catch {
		const siblingDist = path.resolve(
			__dirname,
			"../../../../jsnext/packages/jskit/dist/jskit-node.js",
		);

		if (fs.existsSync(siblingDist)) {
			return require(siblingDist);
		}

		throw new Error(
			"Unable to load '@eslint/jskit'. Install '@eslint/jskit', set ESLINT_JSKIT_PATH, or build '../jsnext/packages/jskit'.",
		);
	}
}

module.exports = loadJskit();
