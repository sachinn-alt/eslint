/**
 * @fileoverview Main entrypoint for the `@eslint/jsnext` language plugin prototype.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const { name, version } = require("../package.json");
const { JSNextLanguage } = require("./jsnext-language");
const { JSNextSourceCode } = require("./jsnext-source-code");

//------------------------------------------------------------------------------
// Public Interface
//------------------------------------------------------------------------------

module.exports = {
	meta: {
		name,
		version,
	},
	languages: {
		js: new JSNextLanguage(),
		jsx: new JSNextLanguage({ dialect: "js", jsx: true }),
		ts: new JSNextLanguage({ dialect: "ts", jsx: false }),
		tsx: new JSNextLanguage({ dialect: "ts", jsx: true }),
	},
	JSNextLanguage,
	JSNextSourceCode,
};
